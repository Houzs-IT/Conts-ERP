// ----------------------------------------------------------------------------
// GET /payment-vouchers/listing?from=&to=&stages= — the Payment listing: the
// vouchers to pay and post, one line each, with what each is for and the bank it
// pays into. Ported from Houzs (payment-vouchers-listing.ts and
// payment-vouchers-describe.ts) and adapted to the Conts voucher:
//
//   · the stages are the four layers (scm/lib/pv-approval): by default Prepared
//     and Checked — not posted yet — dated up to `to` (today) and from `from`
//     when given, oldest first;
//   · the Description: what is paid for, each text once, in order —
//       1. the lines of the AP invoices it pays, and the items of the goods
//          invoices it pays;
//       2. else the voucher's own lines, less the lines the system writes
//          (Settle n invoice(s) / prepay / Internal transfer / Refund on …);
//       3. else the voucher's remark (notes);
//   · the departments and projects its lines are for (Conts: lines carry both);
//   · the bank it pays into (payeeBanksOf): the supplier's own bank, or for a
//     claim paid back, the bank given on the claim, else the person's saved one.
//     A Conts voucher has no bank fields of its own (Houzs' pay_to_*).
//
// Read only, company-scoped, read whole (paged): a listing that looks complete
// but is short is the defect a payment run cannot afford.
// ----------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped throughout the acc layer */
import { payBackBank, savedBanksOf } from '../../conts/petty-cash-routes';
import { withTargetLabels } from '../../conts/claims-lines';
import { requestOfParts, splitBillsOf } from '../../conts/request-bills';
import { staffNames } from '../../conts/petty-cash-store';
import { staffEmailsOf } from '../../conts/staff-emails';
import { scopeToCompany, activeCompanyId, type CompanyScopeCtx } from '../lib/companyScope';
import { paginateAll } from '../lib/paginate-all';
import { todayMyt } from '../lib/my-time';

export const LISTING_STAGES = ['DRAFT', 'PREPARED', 'CHECKED', 'POSTED', 'CANCELLED'] as const;
export type ListingStage = typeof LISTING_STAGES[number];
const DEFAULT_STAGES: ListingStage[] = ['PREPARED', 'CHECKED'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const LISTING_HEADER =
  'id, pv_number, voucher_date, payee_name, supplier_id, credit_account_code, currency, exchange_rate, purpose, notes, total_sen, status, posted_at, submitted_at, checked_at, approved_at, company_id';
const SUPPLIER_EMBED = 'supplier:suppliers(id, code, name, bank_name, bank_account_no, bank_account_name)';

/** The four layers as one word: Prepared and Checked are DRAFTs wearing marks. */
export const stageOf = (r: Record<string, unknown>): ListingStage => {
  if (r.status === 'POSTED') return 'POSTED';
  if (r.status === 'CANCELLED') return 'CANCELLED';
  if (r.checked_at) return 'CHECKED';
  return r.submitted_at ? 'PREPARED' : 'DRAFT';
};
const STATUS_OF: Record<ListingStage, string> = { DRAFT: 'DRAFT', PREPARED: 'DRAFT', CHECKED: 'DRAFT', POSTED: 'POSTED', CANCELLED: 'CANCELLED' };

/* ── The bank each voucher's money goes to ─────────────────────────────── */

export type PayeeBank = { bankName: string; accountNo: string; accountName: string | null;
  /** The other accounts one voucher's claims go to, so its whole amount is not sent to the first (chew, 16 Dec 2026). */
  others?: PayeeBank[] };
/** The bank each voucher's money goes to (chew, 18 Nov 2026: the voucher list shows the account number): a supplier's
 *  own bank (suppliers.bank_*), or, for a claim paid back, the bank given on the claim, else the person's saved one.
 *  Best effort: a failed read leaves the column empty, never the list. */
export async function payeeBanksOf(sb: any, companyId: number | null, rows: Array<Record<string, unknown> & { id: string }>): Promise<Map<string, PayeeBank>> {
  const out = new Map<string, PayeeBank>();
  for (const r of rows) {
    const s = (Array.isArray(r.supplier) ? r.supplier[0] : r.supplier) as { bank_name?: string | null; bank_account_no?: string | null; bank_account_name?: string | null } | null;
    if (s?.bank_account_no) out.set(r.id, { bankName: s.bank_name ?? '', accountNo: s.bank_account_no, accountName: s.bank_account_name ?? null });
  }
  const rest = rows.filter((r) => !out.has(r.id)).map((r) => r.id);
  if (!rest.length || companyId == null) return out;
  try {
    const { data } = await sb.from('staff_receipts').select('payback_pv_id, submitter_user_id, payee_bank_name, payee_account_no, payee_account_name')
      .eq('company_id', companyId).in('payback_pv_id', rest);
    const claims = (data ?? []) as Array<{ payback_pv_id: string; submitter_user_id: string; payee_bank_name: string | null; payee_account_no: string | null; payee_account_name: string | null }>;
    const saved = await savedBanksOf(sb, companyId, claims.map((x) => String(x.submitter_user_id)));
    for (const x of claims) {
      const b = payBackBank(x, saved.get(String(x.submitter_user_id)) ?? null);
      if (!b) continue;
      const bank: PayeeBank = { bankName: b.bankName, accountNo: b.accountNo, accountName: b.accountName };
      const first = out.get(x.payback_pv_id);
      if (!first) out.set(x.payback_pv_id, bank);
      else if (![first, ...(first.others ?? [])].some((o) => o.accountNo.replace(/\D/g, '') === bank.accountNo.replace(/\D/g, ''))) (first.others ??= []).push(bank);
    }
  } catch (e) {
    console.error('[payment-vouchers] payee banks not read:', e instanceof Error ? e.message : e);
  }
  return out;
}

/* ── What each voucher is for ─────────────────────────────────────────── */

export type Described = {
  description_text: string;
  departments: string[];
  projects: string[];
};

/* The lines the system writes on a voucher (PaymentVoucherNew's AP payment and transfer lines, pv-refund's refund
   line): they say how, not what for. */
const SYSTEM_LINE = /^(settle \d+ invoice\(s\)|prepay [\d.,]+|internal transfer\b|refund on )/i;
export const isSystemLine = (d: string): boolean => SYSTEM_LINE.test(d);

/** Each text once, trimmed and with its spaces closed, in the order first seen. */
const once = (texts: readonly unknown[]): string[] => {
  const out: string[] = [];
  for (const t of texts) {
    const s = String(t ?? '').replace(/\s+/g, ' ').trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
};
type Rows = Array<Record<string, unknown>>;

/** The Description, from what the voucher pays (pure, so a test reads it without a database). */
export function describeOne(v: { billItems: readonly unknown[]; ownLines: readonly unknown[]; notes: unknown }): string {
  const bills = once(v.billItems);
  const own = once(v.ownLines).filter((d) => !isSystemLine(d));
  return [bills, own, once([v.notes])].find((xs) => xs.length > 0)?.join('; ') ?? '';
}

async function inHundreds(ids: string[], read: (batch: string[]) => PromiseLike<{ data: Rows | null; error: { message: string } | null }>): Promise<{ ok: true; rows: Rows } | { ok: false; reason: string }> {
  const rows: Rows = [];
  for (let i = 0; i < ids.length; i += 100) {
    const r = await read(ids.slice(i, i + 100));
    if (r.error) return { ok: false, reason: r.error.message };
    rows.push(...(r.data ?? []));
  }
  return { ok: true, rows };
}

/** Each voucher's description, departments and projects, by id. A failed read fails the request. */
export async function describeVouchers(
  sb: any, c: CompanyScopeCtx, rows: Array<Record<string, unknown> & { id: string }>,
): Promise<{ ok: true; byId: Map<string, Described> } | { ok: false; reason: string }> {
  const byId = new Map<string, Described>();
  if (rows.length === 0) return { ok: true, byId };
  const ids = rows.map((r) => r.id);
  const [lines, allocations] = await Promise.all([
    inHundreds(ids, (batch) => paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('payment_voucher_lines')
      .select('pv_id, line_no, description, department, project_id'), c).in('pv_id', batch).order('pv_id').order('line_no').range(f, t))),
    inHundreds(ids, (batch) => paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('pv_allocations')
      .select('pv_id, ap_invoice_id, pi_id, created_at'), c).in('pv_id', batch).order('created_at').range(f, t))),
  ]);
  if (!lines.ok) return { ok: false, reason: `lines: ${lines.reason}` };
  if (!allocations.ok) return { ok: false, reason: `allocations: ${allocations.reason}` };

  const idsOf = (key: string): string[] => once(allocations.rows.map((a) => a[key]));
  const projectIds = [...new Set(lines.rows.map((l) => Number(l.project_id)).filter((n) => Number.isInteger(n) && n > 0))];
  const [apLines, piItems, projects] = await Promise.all([
    inHundreds(idsOf('ap_invoice_id'), (batch) => paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('ap_invoice_lines')
      .select('invoice_id, line_no, description'), c).in('invoice_id', batch).order('invoice_id').order('line_no').range(f, t))),
    inHundreds(idsOf('pi_id'), (batch) => paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('purchase_invoice_items')
      .select('purchase_invoice_id, description, created_at'), c).in('purchase_invoice_id', batch).order('purchase_invoice_id').order('created_at').range(f, t))),
    projectIds.length === 0
      ? Promise.resolve({ ok: true as const, rows: [] as Rows })
      : inHundreds(projectIds.map(String), (batch) => sb.schema('public').from('projects').select('id, name')
        .eq('company_id', activeCompanyId(c)).in('id', batch.map(Number))),
  ]);
  if (!apLines.ok) return { ok: false, reason: `AP invoice lines: ${apLines.reason}` };
  if (!piItems.ok) return { ok: false, reason: `purchase invoice items: ${piItems.reason}` };
  if (!projects.ok) return { ok: false, reason: `projects: ${projects.reason}` };

  const group = (list: Rows, key: string) => {
    const out = new Map<string, Rows>();
    for (const r of list) out.set(String(r[key]), [...(out.get(String(r[key])) ?? []), r]);
    return out;
  };
  const byLineNo = (a: Record<string, unknown>, b: Record<string, unknown>) => Number(a.line_no ?? 0) - Number(b.line_no ?? 0);
  const linesOf = group([...lines.rows].sort(byLineNo), 'pv_id');
  const allocationsOf = group(allocations.rows, 'pv_id');
  const apLinesOf = group([...apLines.rows].sort(byLineNo), 'invoice_id');
  const piItemsOf = group(piItems.rows, 'purchase_invoice_id');
  const projectName = new Map(projects.rows.map((p) => [Number(p.id), String(p.name ?? p.id)]));

  for (const r of rows) {
    const paid = allocationsOf.get(r.id) ?? [];
    const own = linesOf.get(r.id) ?? [];
    const billItems = [
      ...once(paid.map((a) => a.ap_invoice_id)).flatMap((id) => (apLinesOf.get(id) ?? []).map((l) => l.description)),
      ...once(paid.map((a) => a.pi_id)).flatMap((id) => (piItemsOf.get(id) ?? []).map((l) => l.description)),
    ];
    byId.set(r.id, {
      description_text: describeOne({ billItems, ownLines: own.map((l) => l.description), notes: r.notes }),
      departments: once(own.map((l) => l.department)),
      projects: once(own.map((l) => (l.project_id == null ? null : projectName.get(Number(l.project_id)) ?? String(l.project_id)))),
    });
  }
  return { ok: true, byId };
}

/* ── The units and projects each voucher is for ───────────────────────── */

/** chew, 4 Dec 2026: the voucher list shows each voucher's unit or project, as Payment requests does. Read off the
 *  voucher's own lines and the lines of the AP invoices it pays (a supplier payment's own line only says "Settle 1
 *  invoice(s)"), each named once in line order: "SKYLINE EMBASSY B-43A-08", or a project by its code and name.
 *  And its Wanted by (chew, 4 Dec 2026): the soonest "wanted by" of the payment requests it pays, named on the voucher,
 *  on its lines, or as the request an AP invoice it pays was made from. None is null.
 *  And who asked for it (chew, 7 Dec 2026): the requester of each payment request it pays (as for Wanted by), the staff
 *  member whose claim it pays back (on the voucher or a line), or the keeper of the petty cash float it tops up.
 *  Best effort: a failed read leaves the columns empty rather than the list. */
/*  And each requester's email (finance, 11 Dec 2026), as Finance > Staff emails keeps it (staff-emails.ts), in the same order. */
export type VoucherSources = { targets: string[]; wantedOn: string | null; requesters: string[]; requesterEmails: string[] };
export async function voucherSources(
  sb: any, c: CompanyScopeCtx, rows: ReadonlyArray<{ id: string; payment_request_id?: unknown; staff_receipt_id?: unknown; petty_cash_float_id?: unknown }>,
): Promise<Map<string, VoucherSources>> {
  const out = new Map<string, VoucherSources>();
  const companyId = activeCompanyId(c);
  if (rows.length === 0 || companyId == null) return out;
  try {
    const ids = rows.map((r) => r.id);
    const [lines, allocations] = await Promise.all([
      inHundreds(ids, (batch) => paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('payment_voucher_lines')
        .select('pv_id, line_no, unit_id, project_id, payment_request_id, staff_receipt_id'), c).in('pv_id', batch).order('pv_id').order('line_no').range(f, t))),
      inHundreds(ids, (batch) => paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('pv_allocations')
        .select('pv_id, ap_invoice_id, created_at'), c).in('pv_id', batch).order('created_at').range(f, t))),
    ]);
    if (!lines.ok || !allocations.ok) throw new Error(lines.ok ? (allocations as { reason: string }).reason : lines.reason);
    const apIds = once(allocations.rows.map((a) => a.ap_invoice_id));
    const apLines = await inHundreds(apIds, (batch) => paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('ap_invoice_lines')
      .select('invoice_id, line_no, unit_id, project_id'), c).in('invoice_id', batch).order('invoice_id').order('line_no').range(f, t)));
    if (!apLines.ok) throw new Error(apLines.reason);
    /* The payment requests: named on the voucher or its lines, or the request an AP invoice it pays was made from. */
    const requestIds = once([...rows.map((r) => r.payment_request_id), ...lines.rows.map((l) => l.payment_request_id)]);
    /* A bill that is half of a split request: the request too, whichever half it names itself (request-bills.ts). */
    const partOf = await requestOfParts(sb, apIds);
    const [byId, byBill] = await Promise.all([
      inHundreds(once([...requestIds, ...partOf.values()]), (batch) => scopeToCompany(sb.from('payment_requests').select('id, ap_invoice_id, wanted_on, requester_user_id'), c).in('id', batch)),
      inHundreds(apIds, (batch) => scopeToCompany(sb.from('payment_requests').select('id, ap_invoice_id, wanted_on, requester_user_id'), c).in('ap_invoice_id', batch)),
    ]);
    if (!byId.ok || !byBill.ok) throw new Error(byId.ok ? (byBill as { reason: string }).reason : byId.reason);
    const requests = [...byId.rows, ...byBill.rows];
    const requestsOf = (r: { id: string; payment_request_id?: unknown }) => {
      const mine = new Set(once([r.payment_request_id, ...lines.rows.filter((l) => l.pv_id === r.id).map((l) => l.payment_request_id)]));
      const bills = new Set(once(allocations.rows.filter((a) => a.pv_id === r.id).map((a) => a.ap_invoice_id)));
      for (const bill of bills) if (partOf.has(bill)) mine.add(partOf.get(bill)!);
      return requests.filter((q) => mine.has(String(q.id)) || (q.ap_invoice_id != null && bills.has(String(q.ap_invoice_id))));
    };
    const wantedOf = (r: { id: string; payment_request_id?: unknown }): string | null =>
      requestsOf(r).map((q) => (q.wanted_on ? String(q.wanted_on).slice(0, 10) : '')).filter(Boolean).sort()[0] ?? null;
    /* Who asked: the claims it pays back and the floats it tops up, beside the requests. */
    const claimIds = once([...rows.map((r) => r.staff_receipt_id), ...lines.rows.map((l) => l.staff_receipt_id)]);
    const floatIds = once(rows.map((r) => r.petty_cash_float_id));
    const [claims, floats, names, emails] = await Promise.all([
      inHundreds(claimIds, (batch) => scopeToCompany(sb.from('staff_receipts').select('id, submitter_user_id'), c).in('id', batch)),
      inHundreds(floatIds, (batch) => scopeToCompany(sb.from('petty_cash_floats').select('id, keeper_user_id'), c).in('id', batch)),
      staffNames(sb),
      staffEmailsOf(sb, companyId),
    ]);
    if (!claims.ok || !floats.ok) throw new Error(claims.ok ? (floats as { reason: string }).reason : claims.reason);
    const nameOf = (userId: unknown) => (userId == null ? null : names.get(String(userId)) ?? null);
    /* The requesters' user ids, each once; their names and emails follow. */
    const requesterIdsOf = (r: { id: string; payment_request_id?: unknown; staff_receipt_id?: unknown; petty_cash_float_id?: unknown }): string[] => {
      const mineClaims = new Set(once([r.staff_receipt_id, ...lines.rows.filter((l) => l.pv_id === r.id).map((l) => l.staff_receipt_id)]));
      return once([
        ...requestsOf(r).map((q) => q.requester_user_id),
        ...claims.rows.filter((x) => mineClaims.has(String(x.id))).map((x) => x.submitter_user_id),
        ...floats.rows.filter((x) => String(x.id) === String(r.petty_cash_float_id ?? '')).map((x) => x.keeper_user_id),
      ]).filter((id) => nameOf(id) != null);
    };
    const requestersOf = (r: Parameters<typeof requesterIdsOf>[0]): string[] => once(requesterIdsOf(r).map(nameOf));
    const requesterEmailsOf = (r: Parameters<typeof requesterIdsOf>[0]): string[] => once(requesterIdsOf(r).map((id) => emails.get(id)?.email ?? null));
    const target = (l: Record<string, unknown>) => ({
      unitId: l.unit_id ? String(l.unit_id) : null, maintenanceIssueId: null,
      projectId: l.project_id == null ? null : Number(l.project_id),
    });
    const items = rows.map((r) => ({
      id: r.id,
      lines: [
        ...lines.rows.filter((l) => l.pv_id === r.id).map(target),
        ...once(allocations.rows.filter((a) => a.pv_id === r.id).map((a) => a.ap_invoice_id))
          .flatMap((apId) => apLines.rows.filter((l) => String(l.invoice_id) === apId).map(target)),
      ],
    }));
    const labelled = await withTargetLabels(sb, companyId, items);
    rows.forEach((r, i) => out.set(r.id, { targets: once(labelled[i]!.lines.map((l) => l.targetLabel)), wantedOn: wantedOf(r), requesters: requestersOf(r), requesterEmails: requesterEmailsOf(r) }));
  } catch (e) {
    console.warn('[payment-vouchers] units, projects, wanted-by dates and requesters not read:', e instanceof Error ? e.message : e);
  }
  return out;
}

/* ── Search by what the list shows beside the voucher's own fields ────── */

/** The most vouchers a search names by id: the ids ride the list query's URL. The newest are kept. */
export const PV_SEARCH_ID_CAP = 300;

/** The vouchers a search term finds through what they pay (finance, 7 Dec 2026: searching CLM-2611-008, a PRQ number, a
 *  requester or a unit found nothing): a payment request's number or requester, a claim's number or submitter, a float's
 *  keeper, and the units and projects on its lines or on the lines of the AP invoices it pays ("ASTRUM R-16-22", as the
 *  Unit / Project column names it). Best effort: a failed read finds nothing more, never fails the list. */
export async function pvIdsMatching(sb: any, c: CompanyScopeCtx, rawTerm: string): Promise<string[]> {
  const term = rawTerm.replace(/\s+/g, ' ').trim();
  const companyId = activeCompanyId(c);
  if (term.length < 2 || companyId == null) return [];
  const like = `%${term}%`;
  const lower = term.toLowerCase();
  const ids = (rows: Rows | null | undefined, key = 'id') => once((rows ?? []).map((r) => r[key]));
  try {
    /* Who: staff whose name holds the term. */
    const names = await staffNames(sb);
    const userIds = [...names].filter(([, n]) => String(n).toLowerCase().includes(lower)).map(([id]) => id);
    /* Where: units ("building code") and projects ("code name") whose label holds the term. */
    const tokens = once(term.split(' ')).map((t) => t.replace(/[,(){}%_*]/g, '')).filter(Boolean);
    const [unitsRes, projectsRes] = tokens.length === 0 ? [{ data: [] }, { data: [] }] : await Promise.all([
      sb.schema('public').from('conts_units').select('id, building, unit_number, unit_code')
        .or(tokens.flatMap((t) => [`building.ilike.%${t}%`, `unit_code.ilike.%${t}%`, `unit_number.ilike.%${t}%`]).join(',')).limit(2000),
      sb.schema('public').from('projects').select('id, code, name').eq('company_id', companyId)
        .or(tokens.flatMap((t) => [`code.ilike.%${t}%`, `name.ilike.%${t}%`]).join(',')).limit(2000),
    ]);
    const unitIds = ((unitsRes.data ?? []) as Rows)
      .filter((u) => `${u.building ?? ''} ${u.unit_code || u.unit_number || ''}`.toLowerCase().includes(lower)
        || `${u.building ?? ''} ${u.unit_number ?? ''}`.toLowerCase().includes(lower)).map((u) => String(u.id));
    const projectIds = ((projectsRes.data ?? []) as Rows)
      .filter((p) => [p.code, p.name].filter(Boolean).join(' ').toLowerCase().includes(lower)).map((p) => String(p.id));

    const scoped = (table: string, cols: string) => scopeToCompany(sb.from(table).select(cols), c);
    const none = Promise.resolve({ data: [] as Rows });
    const [reqByNo, reqByWho, claimsByNo, claimsByWho, floatsByWho, linesByUnit, linesByProject, apByUnit, apByProject] = await Promise.all([
      scoped('payment_requests', 'id, ap_invoice_id').ilike('request_no', like).limit(500),
      userIds.length ? scoped('payment_requests', 'id, ap_invoice_id').in('requester_user_id', userIds.slice(0, 200)).limit(1000) : none,
      scoped('staff_receipts', 'id, payback_pv_id').ilike('receipt_no', like).limit(500),
      userIds.length ? scoped('staff_receipts', 'id, payback_pv_id').in('submitter_user_id', userIds.slice(0, 200)).is('float_id', null).limit(1000) : none,
      userIds.length ? scoped('petty_cash_floats', 'id').in('keeper_user_id', userIds.slice(0, 200)).limit(200) : none,
      unitIds.length ? scoped('payment_voucher_lines', 'pv_id').in('unit_id', unitIds.slice(0, 200)).limit(2000) : none,
      projectIds.length ? scoped('payment_voucher_lines', 'pv_id').in('project_id', projectIds.slice(0, 200)).limit(2000) : none,
      unitIds.length ? scoped('ap_invoice_lines', 'invoice_id').in('unit_id', unitIds.slice(0, 200)).limit(2000) : none,
      projectIds.length ? scoped('ap_invoice_lines', 'invoice_id').in('project_id', projectIds.slice(0, 200)).limit(2000) : none,
    ]);
    const requests = [...(reqByNo.data ?? []), ...(reqByWho.data ?? [])] as Rows;
    const claims = [...(claimsByNo.data ?? []), ...(claimsByWho.data ?? [])] as Rows;
    const requestIds = ids(requests).slice(0, 300);
    const claimIds = ids(claims).slice(0, 300);
    const floatIds = ids(floatsByWho.data);
    const splitIds = [...(await splitBillsOf(sb, requestIds)).values()].flat().map((b) => b.id);
    const apIds = once([...ids(requests, 'ap_invoice_id'), ...splitIds, ...ids(apByUnit.data, 'invoice_id'), ...ids(apByProject.data, 'invoice_id')]).slice(0, 300);
    const [pvByRequest, lineByRequest, pvByClaim, lineByClaim, pvByFloat, allocByAp] = await Promise.all([
      requestIds.length ? scoped('payment_vouchers', 'id').in('payment_request_id', requestIds).limit(1000) : none,
      requestIds.length ? scoped('payment_voucher_lines', 'pv_id').in('payment_request_id', requestIds).limit(2000) : none,
      claimIds.length ? scoped('payment_vouchers', 'id').in('staff_receipt_id', claimIds).limit(1000) : none,
      claimIds.length ? scoped('payment_voucher_lines', 'pv_id').in('staff_receipt_id', claimIds).limit(2000) : none,
      floatIds.length ? scoped('payment_vouchers', 'id').in('petty_cash_float_id', floatIds).limit(1000) : none,
      apIds.length ? scoped('pv_allocations', 'pv_id').in('ap_invoice_id', apIds).limit(2000) : none,
    ]);
    const found = once([
      ...ids(claims, 'payback_pv_id'),
      ...ids(pvByRequest.data), ...ids(lineByRequest.data, 'pv_id'),
      ...ids(pvByClaim.data), ...ids(lineByClaim.data, 'pv_id'),
      ...ids(pvByFloat.data), ...ids(allocByAp.data, 'pv_id'),
      ...ids(linesByUnit.data, 'pv_id'), ...ids(linesByProject.data, 'pv_id'),
    ]);
    if (found.length <= PV_SEARCH_ID_CAP) return found;
    /* Too many to name: the newest, by voucher date. */
    const dated = await inHundreds(found, (batch) => scoped('payment_vouchers', 'id, voucher_date').in('id', batch));
    if (!dated.ok) return found.slice(0, PV_SEARCH_ID_CAP);
    return dated.rows.sort((a, b) => String(b.voucher_date ?? '').localeCompare(String(a.voucher_date ?? ''))).slice(0, PV_SEARCH_ID_CAP).map((r) => String(r.id));
  } catch (e) {
    console.warn('[payment-vouchers] search by requests, claims, people and units not read:', e instanceof Error ? e.message : e);
    return [];
  }
}

/* ── Sorting by what the list works out ───────────────────────────────── */

/** The columns the list works out per voucher (not stored on it): sorted over the whole list, not the page shown
 *  (finance, 7 Dec 2026: sorting Wanted by sorted only the 50 rows on screen). Empty always sorts last. */
export const PV_COMPUTED_SORT_COLS = new Set(['requesters', 'targets', 'wanted_on', 'payee_bank']);
const sortTextOf = (r: Record<string, unknown>, key: string): string => {
  if (key === 'requesters' || key === 'targets') return ((r[key] as string[] | undefined) ?? []).join(', ');
  if (key === 'payee_bank') return String((r.payee_bank as { accountNo?: string } | null)?.accountNo ?? '');
  return String(r[key] ?? '');
};
export function sortByComputed<T extends Record<string, unknown>>(rows: T[], key: string, ascending: boolean): T[] {
  return [...rows].sort((a, b) => {
    const x = sortTextOf(a, key), y = sortTextOf(b, key);
    if (!x !== !y) return x ? -1 : 1;
    const by = x.localeCompare(y, 'en', { sensitivity: 'base', numeric: true });
    return (ascending ? by : -by) || String(b.voucher_date ?? '').localeCompare(String(a.voucher_date ?? ''));
  });
}

/* ── The door ─────────────────────────────────────────────────────────── */

export const paymentListingHandler = async (c: any): Promise<Response> => {
  const sb = c.get('supabase');
  const toQ = String(c.req.query('to') ?? '').trim();
  const fromQ = String(c.req.query('from') ?? '').trim();
  const to = DATE.test(toQ) ? toQ : todayMyt();
  const from = DATE.test(fromQ) ? fromQ : null;
  if (from && from > to) return c.json({ error: 'bad_range', message: 'The first day must be on or before the last.' }, 400);
  const asked = String(c.req.query('stages') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const unknown = asked.filter((s) => !(LISTING_STAGES as readonly string[]).includes(s));
  if (unknown.length > 0) return c.json({ error: 'bad_stage', message: `No such stage: ${unknown.join(', ')}.` }, 400);
  const stages = (asked.length > 0 ? LISTING_STAGES.filter((s) => asked.includes(s)) : DEFAULT_STAGES) as ListingStage[];
  const statuses = [...new Set(stages.map((s) => STATUS_OF[s]))];

  const { data, error } = await paginateAll<Record<string, unknown> & { id: string }>((f, t) => {
    let q = sb.from('payment_vouchers').select(`${LISTING_HEADER}, ${SUPPLIER_EMBED}`)
      .in('status', statuses).lte('voucher_date', to);
    if (from) q = q.gte('voucher_date', from);
    return scopeToCompany(q, c).order('voucher_date').order('pv_number').range(f, t);
  });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const rows = (data ?? [])
    .filter((r) => stages.includes(stageOf(r)))
    .sort((a, b) => String(a.voucher_date ?? '').localeCompare(String(b.voucher_date ?? '')) || String(a.pv_number).localeCompare(String(b.pv_number)));
  const described = await describeVouchers(sb, c, rows);
  if (!described.ok) return c.json({ error: 'load_failed', reason: described.reason }, 500);
  const banks = await payeeBanksOf(sb, activeCompanyId(c) ?? null, rows);
  return c.json({
    from, to, stages,
    vouchers: rows.map((r) => {
      const b = banks.get(r.id);
      return {
        ...r, stage: stageOf(r), ...described.byId.get(r.id),
        pay_bank: b?.bankName || null, pay_account_no: b?.accountNo ?? null, pay_account_name: b?.accountName ?? null,
      };
    }),
  });
};

/* ── Utility vouchers, and what falls due on a day (finance, 11 Dec 2026) ── */

/** The utility accruals (conts/utility-bill-routes.ts UTILITY_ACCRUAL): electricity, water, internet, Indah Water. */
export const UTILITY_ACCRUAL_CODES = ['420-0010', '420-0020', '420-0030', '420-0040'] as const;

/** The vouchers that pay utility bills, as the Payment requests page's Utility bills tab names them: a line debits a
 *  utility accrual, or the voucher (or a line) pays a request made from utility bills. */
export async function utilityPvIds(sb: any, c: CompanyScopeCtx): Promise<{ ids: Set<string>; error: string | null }> {
  const [byAccount, requests] = await Promise.all([
    paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('payment_voucher_lines').select('pv_id'), c)
      .in('debit_account_code', [...UTILITY_ACCRUAL_CODES]).order('pv_id').range(f, t)),
    paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('payment_requests').select('id'), c)
      .like('source_key', 'utility:%').order('id').range(f, t)),
  ]);
  if (byAccount.error || requests.error) return { ids: new Set(), error: (byAccount.error ?? requests.error)!.message };
  const uniq = (xs: unknown[]): string[] => [...new Set(xs.filter((x) => x != null && x !== '').map(String))];
  const requestIds = uniq((requests.data ?? []).map((r) => r.id));
  const [headers, lines] = await Promise.all([
    inHundreds(requestIds, (batch) => scopeToCompany(sb.from('payment_vouchers').select('id'), c).in('payment_request_id', batch)),
    inHundreds(requestIds, (batch) => scopeToCompany(sb.from('payment_voucher_lines').select('pv_id'), c).in('payment_request_id', batch)),
  ]);
  if (!headers.ok || !lines.ok) return { ids: new Set(), error: headers.ok ? (lines as { reason: string }).reason : headers.reason };
  return {
    ids: new Set(uniq([...(byAccount.data ?? []).map((l) => l.pv_id), ...headers.rows.map((r) => r.id), ...lines.rows.map((l) => l.pv_id)])),
    error: null,
  };
}

/** The vouchers still to pay (DRAFT, any of prepared / checked) whose Wanted by is `on`: the list's own Wanted by, the
 *  soonest "wanted by" of the payment requests each pays. */
export async function pvIdsDueOn(sb: any, c: CompanyScopeCtx, on: string): Promise<{ ids: string[]; error: string | null }> {
  const due = await paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('payment_requests').select('id, ap_invoice_id'), c)
    .eq('wanted_on', on).order('id').range(f, t));
  if (due.error) return { ids: [], error: due.error.message };
  const requestIds = once((due.data ?? []).map((r) => r.id));
  if (requestIds.length === 0) return { ids: [], error: null };
  let splitIds: string[];
  try { splitIds = [...(await splitBillsOf(sb, requestIds)).values()].flat().map((b) => b.id); } catch (e) { return { ids: [], error: (e as Error).message }; }
  const apIds = once([...(due.data ?? []).map((r) => r.ap_invoice_id), ...splitIds]);
  const [headers, lines, allocations] = await Promise.all([
    inHundreds(requestIds, (batch) => scopeToCompany(sb.from('payment_vouchers').select('id'), c).in('payment_request_id', batch)),
    inHundreds(requestIds, (batch) => scopeToCompany(sb.from('payment_voucher_lines').select('pv_id'), c).in('payment_request_id', batch)),
    inHundreds(apIds, (batch) => scopeToCompany(sb.from('pv_allocations').select('pv_id'), c).in('ap_invoice_id', batch)),
  ]);
  if (!headers.ok || !lines.ok || !allocations.ok) {
    return { ids: [], error: [headers, lines, allocations].map((r) => (r.ok ? null : r.reason)).find(Boolean) ?? 'read failed' };
  }
  const candidates = once([...headers.rows.map((r) => r.id), ...lines.rows.map((l) => l.pv_id), ...allocations.rows.map((a) => a.pv_id)]);
  const open = await inHundreds(candidates, (batch) => scopeToCompany(sb.from('payment_vouchers')
    .select('id, status, payment_request_id, staff_receipt_id, petty_cash_float_id'), c).in('id', batch).eq('status', 'DRAFT'));
  if (!open.ok) return { ids: [], error: open.reason };
  const rows = open.rows.map((r) => ({ ...r, id: String(r.id) }));
  const sources = await voucherSources(sb, c, rows);
  return { ids: rows.filter((r) => sources.get(r.id)?.wantedOn === on).map((r) => r.id), error: null };
}

/** The vouchers still to pay (DRAFT) whose Wanted by is before `day`: overdue (finance, 11 Dec 2026). Read from the
 *  open vouchers, which are few, rather than from every request ever due. */
export async function pvIdsOverdue(sb: any, c: CompanyScopeCtx, day: string): Promise<{ ids: string[]; error: string | null }> {
  return openPvIdsWanted(sb, c, (w) => w < day);
}

/** How many days ahead "Due soon" looks (finance, 11 Dec 2026: "can set the due in 3 days"). */
export const PV_DUE_SOON_DAYS = 3;

/** The vouchers still to pay whose Wanted by is after `day` and within PV_DUE_SOON_DAYS of it: due soon. */
export async function pvIdsDueSoon(sb: any, c: CompanyScopeCtx, day: string): Promise<{ ids: string[]; error: string | null }> {
  const last = new Date(Date.parse(`${day}T00:00:00Z`) + PV_DUE_SOON_DAYS * 86_400_000).toISOString().slice(0, 10);
  return openPvIdsWanted(sb, c, (w) => w > day && w <= last);
}

/** The open (DRAFT) vouchers whose Wanted by passes `keep`. */
async function openPvIdsWanted(sb: any, c: CompanyScopeCtx, keep: (wantedOn: string) => boolean): Promise<{ ids: string[]; error: string | null }> {
  const open = await paginateAll<Record<string, unknown>>((f, t) => scopeToCompany(sb.from('payment_vouchers')
    .select('id, payment_request_id, staff_receipt_id, petty_cash_float_id'), c).eq('status', 'DRAFT').order('id').range(f, t));
  if (open.error) return { ids: [], error: open.error.message };
  const rows = (open.data ?? []).map((r) => ({ ...r, id: String(r.id) }));
  const sources = await voucherSources(sb, c, rows);
  return { ids: rows.filter((r) => { const w = sources.get(r.id)?.wantedOn; return w != null && keep(w); }).map((r) => r.id), error: null };
}
