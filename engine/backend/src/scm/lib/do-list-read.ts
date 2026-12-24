import { DO_STATUS_BUCKETS } from './do-status-buckets';
import { escapeForOr, phoneSearchOrParts } from './postgrest-search';
import { normalizePhone } from '../shared/phone';
import { scopeToCompany, type CompanyScopeCtx } from './companyScope';
import { inArm } from './so-ref-search';

const BUCKETS: Readonly<Record<string, string[] | undefined>> = DO_STATUS_BUCKETS;

const DO_ENUM: ReadonlySet<string> = new Set(Object.values(DO_STATUS_BUCKETS).flat());
export function knownDoStatuses(csv: string): string[] {
  return [...new Set(csv.split(',').map((v) => v.trim().toUpperCase()).filter((v) => DO_ENUM.has(v)))];
}

export const DO_LIST_TYPES = ['works_pod', 'furniture', 'loose'] as const;

export type DoListParams = {
  status: string | null;
  type: string | null;
  q: string | null;
  sort: string | null;
  from: string | null;
  to: string | null;
  debtorNames: string[] | null;
  currencies: string[] | null;
  soRefDocNos: string[];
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

export function readDoListParams(query: (key: string) => string | undefined): DoListParams {
  return {
    status: param(query('status')),
    type: (DO_LIST_TYPES as readonly string[]).includes(query('type') ?? '') ? query('type')! : null,
    q: param(query('q')),
    sort: param(query('sort')),
    from: param(query('from')),
    to: param(query('to')),
    debtorNames: jsonArrayParam(query('debtorNames')),
    currencies: jsonArrayParam(query('currencies')),
    soRefDocNos: [],
  };
}

const SORT_COLS = new Set(['do_date', 'do_number', 'debtor_name', 'status', 'customer_delivery_date']);

export function doListSort(sort: string | null): { col: string; asc: boolean } {
  const [rawCol, rawDir] = (sort ?? 'do_date:desc').split(':');
  return { col: SORT_COLS.has(rawCol) ? rawCol : 'do_date', asc: rawDir === 'asc' };
}

type Filterable = {
  order(col: string, opts: { ascending: boolean }): Filterable;
  in(col: string, vals: string[]): Filterable;
  eq(col: string, val: unknown): Filterable;
  or(filters: string): Filterable;
  gte(col: string, val: unknown): Filterable;
  lte(col: string, val: unknown): Filterable;
};

export function orderDoList<Q>(q: Q, sort: string | null): Q {
  const { col, asc } = doListSort(sort);
  let out = (q as unknown as Filterable).order(col, { ascending: asc });
  if (col !== 'do_number') out = out.order('do_number', { ascending: asc });
  return out as unknown as Q;
}

export function fromDoList(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout (see salesScope.ts)
  sb: any,
  cols: string,
  opts?: { count: 'exact' },
) {
  return sb.from('delivery_orders').select(cols, opts);
}

export function filterDoList<Q>(q: Q, p: DoListParams, c: CompanyScopeCtx, scopeIds: string[] | null): Q {
  let out = scopeToCompany(q, c) as unknown as Filterable;
  if (scopeIds) out = out.in('salesperson_id', scopeIds);
  const status = p.status;
  if (status && status !== 'all') {
    if (status === 'on_hold') out = out.eq('on_hold', true);
    else if (BUCKETS[status]) out = out.in('status', BUCKETS[status]);
    else if (status.includes(',')) out = out.in('status', knownDoStatuses(status));
    else out = out.eq('status', status);
  }
  if (p.type) out = out.eq('do_list_type', p.type);
  if (p.q) {
    const s = escapeForOr(p.q);
    if (s) out = out.or([
      `do_number.ilike.%${s}%`, `so_doc_no.ilike.%${s}%`, `debtor_name.ilike.%${s}%`,
      `debtor_code.ilike.%${s}%`, `ref.ilike.%${s}%`, `branding.ilike.%${s}%`,
      `sales_location.ilike.%${s}%`, `driver_name.ilike.%${s}%`,
      ...phoneSearchOrParts(s, p.q, normalizePhone),
      ...inArm('so_doc_no', p.soRefDocNos),
    ].join(','));
  }
  if (p.from) out = out.gte('do_date', p.from);
  if (p.to) out = out.lte('do_date', p.to);
  if (p.debtorNames && p.debtorNames.length > 0) out = out.in('debtor_name', p.debtorNames);
  if (p.currencies && p.currencies.length > 0) out = out.in('currency', p.currencies);
  return out as unknown as Q;
}
