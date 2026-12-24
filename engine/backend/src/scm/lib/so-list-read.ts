import { HELD_OR_TERM } from './document-hold';
import { effectiveStatusFilter } from './so-list-filters';
import { SO_TAB_STATUSES, soStatusesForTab } from './so-tab-statuses';
import { escapeForOr, phoneSearchOrParts } from './postgrest-search';
import { normalizePhone } from '../shared/phone';
import { APPROVAL_CODE_SEARCH_CAP, approvalCodeOrPart } from './so-list-approval-codes';
import { applySoScope } from './salesScope';
import { scopeToCompany, type CompanyScopeCtx } from './companyScope';
import { prepareSoListFilters } from './so-list-query-filters';
import { SO_STATUSES } from './so-lifecycle-guards';

export type SoListParams = {
  status: string | null;
  q: string | null;
  sort: string | null;
  from: string | null;
  to: string | null;
  f: string[];
  debtorNames: string[] | null;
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

export function readSoListParams(
  query: (key: string) => string | undefined,
  queries: (key: string) => string[] | undefined,
): SoListParams {
  return {
    status: param(query('status')),
    q: param(query('q')),
    sort: param(query('sort')),
    from: param(query('from')),
    to: param(query('to')),
    f: queries('f') ?? [],
    debtorNames: jsonArrayParam(query('debtorNames')),
    currencies: jsonArrayParam(query('currencies')),
  };
}

const SO_ENUM: ReadonlySet<string> = new Set([...SO_STATUSES, ...Object.values(SO_TAB_STATUSES).flat()]);
export function knownSoStatuses(csv: string): string[] {
  return [...new Set(csv.split(',').map((v) => v.trim().toUpperCase()).filter((v) => SO_ENUM.has(v)))];
}

const SORT_COLS = new Set(['so_date', 'doc_no', 'debtor_name', 'status', 'local_total_sen', 'customer_delivery_date']);

export function soListSort(sort: string | null): { col: string; asc: boolean } {
  const [rawCol, rawDir] = (sort ?? 'so_date:desc').split(':');
  return { col: SORT_COLS.has(rawCol) ? rawCol : 'so_date', asc: rawDir === 'asc' };
}

type Orderable = { order(col: string, opts: { ascending: boolean }): Orderable };

export function orderSoList<Q>(q: Q, sort: string | null): Q {
  const { col, asc } = soListSort(sort);
  let out = (q as unknown as Orderable).order(col, { ascending: asc });
  if (col !== 'doc_no') out = out.order('doc_no', { ascending: asc });
  return out as unknown as Q;
}

export type SoListRead =
  | {
      ok: true;
      header: <T>(q: T) => T;
      /** Sales scope + company + second-level filters only — the status counts,
       *  which must not narrow by the tab they are counting. */
      scoped: <T>(q: T) => T;
      countFrom: 'mfg_sales_orders' | 'mfg_sales_orders_with_payment_totals';
    }
  | { ok: false; status: 400 | 500; body: { error: string; invalid?: string[]; reason?: string } };

type Filterable = {
  eq(col: string, val: unknown): Filterable;
  in(col: string, vals: string[]): Filterable;
  or(filters: string): Filterable;
  gte(col: string, val: unknown): Filterable;
  lte(col: string, val: unknown): Filterable;
};

export function fromSoList(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout (see salesScope.ts)
  sb: any,
  cols: string,
  opts?: { count: 'exact'; head?: boolean },
) {
  return sb.from('mfg_sales_orders_with_payment_totals').select(cols, opts);
}

/**
 * Validate and resolve the list's filters ONCE: the second-level rows (400 on a
 * refused row, 500 when the "is me" lookup fails) and the approval-code search
 * (500 when that read fails — a search that silently dropped its matches would
 * be a wrong answer, not an empty one). `scopeIds` is the caller's row-level
 * sales scope (resolveSalesScopeIds; null = view-all).
 */
export async function prepareSoListRead(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout (see salesScope.ts)
  sb: any,
  c: CompanyScopeCtx,
  p: SoListParams,
  scopeIds: string[] | null,
  houzsUserId: number | null,
  now: Date,
): Promise<SoListRead> {
  const soFilter = await prepareSoListFilters(sb, p.f, houzsUserId, now);
  if (!soFilter.ok) return soFilter;

  const code = await readApprovalCodePart(sb, c, p.q);
  if (!code.ok) return code;
  const codePart = code.part;

  const scoped = <T>(q: T): T => soFilter.apply(scopeToCompany(applySoScope(q, scopeIds), c));

  const status = effectiveStatusFilter(p.status);
  const otherStatusOr = `status.is.null,status.not.in.(${[...SO_STATUSES].join(',')})`;
  const search = p.q;

  const header = <T>(q0: T): T => {
    let q = scoped(q0) as unknown as Filterable;
    if (status === 'ON_HOLD') q = q.or(HELD_OR_TERM);
    else if (status && status.includes(',')) q = q.in('status', knownSoStatuses(status));
    else if (status) {
      const vals = soStatusesForTab(status);
      q = status === 'OTHER' ? q.or(otherStatusOr) : (vals.length === 1 ? q.eq('status', vals[0]) : q.in('status', vals));
    }
    if (search) {
      const s = escapeForOr(search);
      if (s) q = q.or([
        `doc_no.ilike.%${s}%`, `debtor_name.ilike.%${s}%`, `debtor_code.ilike.%${s}%`,
        `agent.ilike.%${s}%`, `sales_location.ilike.%${s}%`, `ref.ilike.%${s}%`,
        `customer_so_no.ilike.%${s}%`, `branding.ilike.%${s}%`,
        ...phoneSearchOrParts(s, search, normalizePhone),
        ...(codePart ? [codePart] : []),
      ].join(','));
    }
    if (p.from) q = q.gte('so_date', p.from);
    if (p.to) q = q.lte('so_date', p.to);
    if (p.debtorNames && p.debtorNames.length > 0) q = q.in('debtor_name', p.debtorNames);
    if (p.currencies && p.currencies.length > 0) q = q.in('currency', p.currencies);
    return q as unknown as T;
  };

  return { ok: true, header, scoped, countFrom: soFilter.countFrom };
}

async function readApprovalCodePart(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout (see salesScope.ts)
  sb: any,
  c: CompanyScopeCtx,
  q: string | null,
): Promise<{ ok: true; part: string | null } | { ok: false; status: 500; body: { error: string; reason: string } }> {
  const code = String(q ?? '').trim();
  if (!code) return { ok: true, part: null };
  const [byCode, byProject] = await Promise.all([
    scopeToCompany(sb.from('mfg_sales_order_payments')
      .select('so_doc_no').eq('approval_code', code).limit(APPROVAL_CODE_SEARCH_CAP), c),
    readProjectCodeDocNos(sb, c, code),
  ]);
  if (byCode.error) return { ok: false, status: 500, body: { error: 'load_failed', reason: `approval codes: ${byCode.error.message}` } };
  if (!byProject.ok) return byProject;
  const codeDocs = ((byCode.data ?? []) as Array<{ so_doc_no: string }>).map(({ so_doc_no }) => so_doc_no);
  return { ok: true, part: approvalCodeOrPart([...codeDocs, ...byProject.docNos]) };
}

async function readProjectCodeDocNos(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout (see salesScope.ts)
  sb: any,
  c: CompanyScopeCtx,
  term: string,
): Promise<{ ok: true; docNos: string[] } | { ok: false; status: 500; body: { error: string; reason: string } }> {
  const esc = escapeForOr(term.replace(/[\\%_]/g, (m) => `\\${m}`));
  if (!esc) return { ok: true, docNos: [] };
  const projects = await sb.schema('public').from('projects')
    .select('id').or(`code.ilike.%${esc}%,name.ilike.%${esc}%`).limit(APPROVAL_CODE_SEARCH_CAP);
  if (projects.error) return { ok: false, status: 500, body: { error: 'load_failed', reason: `project codes: ${projects.error.message}` } };
  const ids = ((projects.data ?? []) as Array<{ id: number }>).map(({ id }) => id);
  if (ids.length === 0) return { ok: true, docNos: [] };
  const orders = await scopeToCompany(sb.from('mfg_sales_orders')
    .select('doc_no').in('project_id', ids).limit(APPROVAL_CODE_SEARCH_CAP), c);
  if (orders.error) return { ok: false, status: 500, body: { error: 'load_failed', reason: `project orders: ${orders.error.message}` } };
  return { ok: true, docNos: ((orders.data ?? []) as Array<{ doc_no: string }>).map(({ doc_no }) => doc_no) };
}
