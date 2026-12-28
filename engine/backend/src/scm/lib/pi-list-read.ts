import { PI_STATUS_BUCKETS } from './pi-status-buckets';
import { HELD_OR_TERM, HOLD_COLUMNS } from './document-hold';
import { escapeForOr } from './postgrest-search';
import { scopeToCompany, type CompanyScopeCtx } from './companyScope';

export const PI_HEADER_COLS =
  'id, invoice_number, supplier_invoice_ref, supplier_id, purchase_order_id, grn_id, invoice_date, due_date, currency, exchange_rate, subtotal_sen, tax_sen, total_sen, paid_sen, status, notes, posted_at, created_at, created_by, updated_at, ' + HOLD_COLUMNS;

export const PI_LIST_SELECT =
  `${PI_HEADER_COLS}, supplier:suppliers(id, code, name, contact_person, phone, email, address), purchase_order:purchase_orders(id, po_number), grn:grns(id, grn_number, delivery_note_ref), linked_ac_docno`;

export type PiListFilters = {
  status: string | null;
  q: string | null;
  from: string | null;
  to: string | null;
  sort: string | null;
  creditorNames: string[] | null;
  creditorCodes: string[] | null;
  currencies: string[] | null;
};

const param = (v: string | undefined): string | null => (v === undefined || v === '' ? null : v);

function jsonArrayParam(v: string | undefined): string[] | null {
  if (v === undefined || v === '') return null;
  try {
    const parsed = JSON.parse(v) as unknown;
    if (!Array.isArray(parsed)) return null;
    const out = parsed.filter((x): x is string => typeof x === 'string' && x.length > 0);
    return out.length ? out : null;
  } catch {
    return null;
  }
}

export function readPiListFilters(query: (key: string) => string | undefined): PiListFilters {
  return {
    status: param(query('status')),
    q: param(query('q')),
    from: param(query('from')),
    to: param(query('to')),
    sort: param(query('sort')),
    creditorNames: jsonArrayParam(query('creditorNames')),
    creditorCodes: jsonArrayParam(query('creditorCodes')),
    currencies: jsonArrayParam(query('currencies')),
  };
}

export function piListSelect(f: PiListFilters): string {
  const creditorFilter =
    (f.creditorNames !== null && f.creditorNames.length > 0) ||
    (f.creditorCodes !== null && f.creditorCodes.length > 0);
  const supplierEmbed = creditorFilter
    ? 'supplier:suppliers!inner(id, code, name, contact_person, phone, email, address)'
    : 'supplier:suppliers(id, code, name, contact_person, phone, email, address)';
  return `${PI_HEADER_COLS}, ${supplierEmbed}, purchase_order:purchase_orders(id, po_number), grn:grns(id, grn_number, delivery_note_ref), linked_ac_docno`;
}

const BUCKETS: Readonly<Record<string, string[] | undefined>> = PI_STATUS_BUCKETS;

const SORT_COLS = new Set(['invoice_date', 'invoice_number', 'status', 'total_sen']);

export function piListSort(sort: string | null): { col: string; asc: boolean } {
  const [rawCol, rawDir] = (sort ?? 'invoice_date:desc').split(':');
  return { col: SORT_COLS.has(rawCol) ? rawCol : 'invoice_date', asc: rawDir === 'asc' };
}

type Filterable = {
  order(col: string, opts: { ascending: boolean }): Filterable;
  in(col: string, vals: string[]): Filterable;
  eq(col: string, val: unknown): Filterable;
  or(filters: string): Filterable;
  gte(col: string, val: unknown): Filterable;
  lte(col: string, val: unknown): Filterable;
};

export function orderPiList<Q>(q: Q, sort: string | null): Q {
  const { col, asc } = piListSort(sort);
  let out = (q as unknown as Filterable).order(col, { ascending: asc });
  if (col !== 'invoice_number') out = out.order('invoice_number', { ascending: asc });
  return out as unknown as Q;
}

export function filterPiList<Q>(q: Q, f: PiListFilters, c: CompanyScopeCtx): Q {
  let out = q as unknown as Filterable;
  if (f.status && f.status !== 'all') {
    if (f.status === 'on_hold') out = out.or(HELD_OR_TERM);
    else if (BUCKETS[f.status]) out = out.in('status', BUCKETS[f.status]!);
    else out = out.eq('status', f.status);
  }
  out = scopeToCompany(out, c);
  if (f.q) {
    const s = escapeForOr(f.q);
    if (s) out = out.or(`invoice_number.ilike.%${s}%,supplier_invoice_ref.ilike.%${s}%,notes.ilike.%${s}%`);
  }
  if (f.from) out = out.gte('invoice_date', f.from);
  if (f.to) out = out.lte('invoice_date', f.to);
  if (f.creditorNames && f.creditorNames.length > 0) out = out.in('supplier.name', f.creditorNames);
  if (f.creditorCodes && f.creditorCodes.length > 0) out = out.in('supplier.code', f.creditorCodes);
  if (f.currencies && f.currencies.length > 0) out = out.in('currency', f.currencies);
  return out as unknown as Q;
}

export const PI_PAYABLE_STATUSES = ['POSTED', 'PARTIALLY_PAID'];
const PAYABLE_PAGE = 1000;
const PAYABLE_MAX_PAGES = 20;

type PayableRow = { id: string; total_sen?: number | null; paid_sen?: number | null } & Record<string, unknown>;
type RangeQuery = {
  eq(col: string, val: unknown): RangeQuery;
  in(col: string, vals: string[]): RangeQuery;
  order(col: string, opts: { ascending: boolean }): RangeQuery;
  range(from: number, to: number): PromiseLike<{ data: PayableRow[] | null; error: { message: string } | null }>;
};

export async function readSupplierPayablePis(
  from: () => unknown,
  c: CompanyScopeCtx,
  supplierId: string,
): Promise<{ rows: PayableRow[]; truncated: boolean; error: string | null }> {
  const rows: PayableRow[] = [];
  for (let p = 0; p < PAYABLE_MAX_PAGES; p++) {
    let q = (from() as RangeQuery).eq('supplier_id', supplierId).in('status', PI_PAYABLE_STATUSES);
    q = scopeToCompany(q, c);
    const { data, error } = await q
      .order('invoice_date', { ascending: true })
      .order('invoice_number', { ascending: true })
      .range(p * PAYABLE_PAGE, p * PAYABLE_PAGE + PAYABLE_PAGE - 1);
    if (error) return { rows: [], truncated: false, error: error.message };
    const page = data ?? [];
    for (const r of page) if (Number(r.total_sen ?? 0) - Number(r.paid_sen ?? 0) > 0) rows.push(r);
    if (page.length < PAYABLE_PAGE) return { rows, truncated: false, error: null };
  }
  return { rows, truncated: true, error: null };
}
