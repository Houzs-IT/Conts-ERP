// Conts only (not part of Houzs's code): the project limit (finance phase 1.5; SOP 3.4, chew 20-25 Oct 2026). A
// payment voucher for a project must stay within its limit:
//   a customer project: limit = what the customer has paid, as finance confirmed it (SOP 4.2/4.5)
//                       × the project's share (its own, else the company's, 70%)
//                       + extra amounts approved;
//   an internal project (the company's own money): limit = its budget + extra budget approved;
//   used     = the project's lines on POSTED vouchers;  reserved = its lines on vouchers submitted, not yet posted;
//   left     = limit − used − reserved.
// A voucher's project amount is its lines naming the project (payment_voucher_lines.project_id), less lines on an
// everyday-expense account (rent, utilities: paid as usual, outside the limit). Reservation follows the voucher's
// state, so a rejected or withdrawn voucher (submitted_at cleared) gives its reservation back by itself.
// Finance can switch the check off (acc_company_settings.project_limit_check; chew 4 Nov 2026): nothing is then
// refused or flagged over its limit, and the limit left still shows, for reference.
import { mapBounded } from '../scm/lib/concurrency';
import { creditCountedTwice } from '../scm/lib/credit-once';
import { paginateAll } from '../scm/lib/paginate-all';
import { receiptCountsForLimit, type ReceiptStatus } from './petty-cash';
import { requestReservation } from './payment-requests';
import { splitBillsOf } from './request-bills';
import { requestPayments } from './request-vouchers';
import { awaitsConfirmation, confirmedPaymentIds } from '../acc/receipts';
import { poProjectShares, type ProjectShare } from '../scm/lib/po-project';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;
type Fail = { ok: false; error: string };

export const DEFAULT_LIMIT_PCT_BP = 7000;

export type ProjectLimit = {
  ok: true; projectId: number; projectName: string; funding: 'customer' | 'internal';
  /** The company checks project limits; off, the figures are for reference only. */
  checked: boolean;
  pctBp: number | null; receivedSen: number | null; limitSen: number; usedSen: number; reservedSen: number; leftSen: number;
};

type PvLine = { pv_id: string; project_id: number | null; amount_sen: number; debit_account_code: string; staff_receipt_id?: string | null };
type Pv = { id: string; status: string; submitted_at: string | null; staff_receipt_id?: string | null };

/** The project's lines on every voucher, with each voucher's state; everyday-expense lines left out. */
async function projectLines(sb: Db, companyId: number, projectIds: number[]): Promise<{ ok: true; lines: Array<PvLine & { pv: Pv }> } | Fail> {
  const read = await paginateAll<PvLine>((f, t) => sb.from('payment_voucher_lines').select('pv_id, project_id, amount_sen, debit_account_code, staff_receipt_id')
    .eq('company_id', companyId).in('project_id', projectIds).order('pv_id').range(f, t));
  if (read.error) return { ok: false, error: String((read.error as { message?: string }).message ?? read.error) };
  const lines = (read.data ?? []) as PvLine[];
  if (lines.length === 0) return { ok: true, lines: [] };
  const [pvs, accts] = await Promise.all([
    sb.from('payment_vouchers').select('id, status, submitted_at, staff_receipt_id').eq('company_id', companyId).in('id', [...new Set(lines.map((l) => l.pv_id))]),
    sb.from('accounts').select('account_code, everyday_expense').eq('company_id', companyId).in('account_code', [...new Set(lines.map((l) => l.debit_account_code))]),
  ]);
  if (pvs.error) return { ok: false, error: pvs.error.message };
  if (accts.error) return { ok: false, error: accts.error.message };
  const pvOf = new Map(((pvs.data ?? []) as Pv[]).map((p) => [p.id, p]));
  const everyday = new Set(((accts.data ?? []) as Array<{ account_code: string; everyday_expense: boolean | null }>).filter((a) => a.everyday_expense === true).map((a) => a.account_code));
  /* A line paying a staff receipt back (its voucher names the receipt, or it does on a voucher for several) counts once
     the voucher has posted; until then the receipt itself counts. */
  const receiptCounts = (l: PvLine, pv: Pv) => !!(pv.staff_receipt_id || l.staff_receipt_id) && pv.status !== 'POSTED';
  return {
    ok: true,
    lines: lines.filter((l) => !everyday.has(l.debit_account_code) && pvOf.has(l.pv_id) && !receiptCounts(l, pvOf.get(l.pv_id)!)).map((l) => ({ ...l, pv: pvOf.get(l.pv_id)! })),
  };
}

/** Staff receipts and payment requests on a project (design 2026-10-28 §4.5-4.6). A receipt's money is already spent,
 *  so it is used from the moment it is handed in, until its own pay-back voucher counts instead. A request reserves only
 *  what its vouchers (not cancelled) do not yet carry. Everyday-expense lines are left out, as on vouchers. */
async function claimsOnProject(sb: Db, companyId: number, projectId: number): Promise<{ ok: true; usedSen: number; reservedSen: number } | Fail> {
  const [rl, ql] = await Promise.all([
    paginateAll<{ receipt_id: string; amount_sen: number; account_code: string | null }>((f, t) => sb.from('staff_receipt_lines').select('id, receipt_id, amount_sen, account_code').eq('project_id', projectId).order('id').range(f, t)),
    paginateAll<{ request_id: string; amount_sen: number; account_code: string | null }>((f, t) => sb.from('payment_request_lines').select('id, request_id, amount_sen, account_code').eq('project_id', projectId).order('id').range(f, t)),
  ]);
  if (rl.error) return { ok: false, error: rl.error.message };
  if (ql.error) return { ok: false, error: ql.error.message };
  const rLines = (rl.data ?? []) as Array<{ receipt_id: string; amount_sen: number; account_code: string | null }>;
  const qLines = (ql.data ?? []) as Array<{ request_id: string; amount_sen: number; account_code: string | null }>;
  if (rLines.length === 0 && qLines.length === 0) return { ok: true, usedSen: 0, reservedSen: 0 };
  const codes = [...new Set([...rLines, ...qLines].map((l) => l.account_code).filter((a): a is string => !!a))];
  const { data: accts, error: aErr } = codes.length
    ? await sb.from('accounts').select('account_code, everyday_expense').eq('company_id', companyId).in('account_code', codes)
    : { data: [], error: null };
  if (aErr) return { ok: false, error: aErr.message };
  const everyday = new Set(((accts ?? []) as Array<{ account_code: string; everyday_expense: boolean | null }>).filter((a) => a.everyday_expense === true).map((a) => a.account_code));
  const counted = <T extends { account_code: string | null }>(ls: T[]) => ls.filter((l) => !l.account_code || !everyday.has(l.account_code));

  let usedSen = 0;
  const rCounted = counted(rLines);
  if (rCounted.length) {
    const { data: rs, error } = await sb.from('staff_receipts').select('id, status, float_id').eq('company_id', companyId).in('id', [...new Set(rCounted.map((l) => l.receipt_id))]);
    if (error) return { ok: false, error: error.message };
    const live = new Set(((rs ?? []) as Array<{ id: string; status: ReceiptStatus; float_id: string | null }>)
      .filter((r) => receiptCountsForLimit({ status: r.status, floatId: r.float_id })).map((r) => r.id));
    usedSen = rCounted.filter((l) => live.has(l.receipt_id)).reduce((s, l) => s + Number(l.amount_sen), 0);
  }

  let reservedSen = 0;
  const qCounted = counted(qLines);
  if (qCounted.length) {
    const { data: qs, error } = await sb.from('payment_requests').select('id, status, ap_invoice_id').eq('company_id', companyId).in('id', [...new Set(qCounted.map((l) => l.request_id))]);
    if (error) return { ok: false, error: error.message };
    const openRows = ((qs ?? []) as Array<{ id: string; status: string; ap_invoice_id?: string | null }>).filter((q) => q.status === 'SUBMITTED' || q.status === 'PART_PAID');
    const open = openRows.map((q) => q.id);
    if (open.length) {
      /* Its own vouchers: one for it alone, or one paying several that names it on a line (0330). */
      let pays: Awaited<ReturnType<typeof requestPayments>>;
      try { pays = await requestPayments(sb, open); } catch (e) { return { ok: false, error: (e as Error).message }; }
      /* A request paid through an AP invoice (chew, 15 Nov 2026) is paid by vouchers made on the Payment voucher page,
         which name the bill, not the request: they take over from it as its own vouchers do. */
      const billOf = new Map(openRows.filter((q) => !!q.ap_invoice_id).map((q) => [q.id, [String(q.ap_invoice_id)]]));
      /* Split into two bills (finance, 24 Dec 2026): both. */
      try { for (const [q, parts] of await splitBillsOf(sb, [...billOf.keys()])) billOf.set(q, parts.map((p) => p.id)); } catch (e) { return { ok: false, error: (e as Error).message }; }
      const billIds = [...new Set([...billOf.values()].flat())];
      const { data: allocs, error: aErr } = billIds.length
        ? await sb.from('pv_allocations').select('pv_id, ap_invoice_id').in('ap_invoice_id', billIds)
        : { data: [], error: null };
      if (aErr) return { ok: false, error: aErr.message };
      const billPvIds = [...new Set(((allocs ?? []) as Array<{ pv_id: string }>).map((a) => a.pv_id))];
      const { data: billPvs, error: bpErr } = billPvIds.length
        ? await sb.from('payment_vouchers').select('id, status, submitted_at').eq('company_id', companyId).in('id', billPvIds)
        : { data: [], error: null };
      if (bpErr) return { ok: false, error: bpErr.message };
      /* Only vouchers that reserve or use the limit themselves take over from the request: posted, or submitted. */
      const counts = (p: { status: string; submitted_at: string | null }) => p.status === 'POSTED' || (p.status === 'DRAFT' && !!p.submitted_at);
      const billVouchers = new Set(((billPvs ?? []) as Array<{ id: string; status: string; submitted_at: string | null }>).filter(counts).map((p) => p.id));
      const { data: bls, error: vErr } = billVouchers.size
        ? await sb.from('payment_voucher_lines').select('pv_id, project_id, amount_sen').eq('company_id', companyId).in('pv_id', [...billVouchers])
        : { data: [], error: null };
      if (vErr) return { ok: false, error: vErr.message };
      const billsOfPv = new Map<string, Set<string>>();
      for (const a of (allocs ?? []) as Array<{ pv_id: string; ap_invoice_id: string }>) {
        if (!billVouchers.has(a.pv_id)) continue;
        billsOfPv.set(a.pv_id, (billsOfPv.get(a.pv_id) ?? new Set()).add(String(a.ap_invoice_id)));
      }
      const asPaid = (l: { project_id?: number | null; amount_sen: number }) => ({ projectId: l.project_id == null ? null : Number(l.project_id), amountSen: Number(l.amount_sen) });
      for (const q of open) {
        const own = qCounted.filter((l) => l.request_id === q).map((l) => ({ projectId: projectId, amountSen: Number(l.amount_sen) }));
        const bills = billOf.get(q) ?? [];
        const paid = [
          ...(pays.lines.get(q) ?? []).filter((l) => counts(l.pv)).map(asPaid),
          ...((bls ?? []) as Array<{ pv_id: string; project_id: number | null; amount_sen: number }>).filter((l) => bills.some((b) => billsOfPv.get(l.pv_id)?.has(b))).map(asPaid),
        ];
        reservedSen += requestReservation(own, paid).get(projectId) ?? 0;
      }
    }
  }
  return { ok: true, usedSen, reservedSen };
}

type PayRow = { id: string; amount_sen: number; method: string | null; sales_invoice_id?: string };

/** The money of these payment rows that counts as received. A customer payment counts once finance has confirmed it
 *  (its official receipt is FORMAL — SOP 4.2/4.5: 财务核对银行确实收到 → 才算已收，项目额度才增加); a 'converted' row is
 *  money moved in (positive) or out / refunded (negative) and counts as it stands (SOP 4.4: a refund lowers the limit),
 *  as do migration-era 'imported' rows and a customer credit applied (acc/receipts awaitsConfirmation). */
async function receivedOf(sb: Db, companyId: number, source: 'SOPAY' | 'SIPAY', rows: PayRow[]): Promise<{ ok: true; sen: number } | Fail> {
  const needsConfirm = (p: PayRow) => awaitsConfirmation(p.method, p.amount_sen);
  const conf = await confirmedPaymentIds(sb, companyId, source, rows.filter(needsConfirm).map((p) => String(p.id)));
  if (!conf.ok) return { ok: false, error: conf.reason };
  return { ok: true, sen: rows.filter((p) => !needsConfirm(p) || conf.ids.has(String(p.id))).reduce((s, p) => s + Number(p.amount_sen ?? 0), 0) };
}

/** What the customer of a project has paid: the confirmed payments on its sales orders and on their invoices. What they paid
 *  past an invoice, or on one cancelled since, is their credit: once the next invoice takes it, it counts there alone. */
async function projectReceived(sb: Db, companyId: number, projectId: number): Promise<{ ok: true; sen: number } | Fail> {
  const { data: sos, error } = await sb.from('mfg_sales_orders').select('doc_no, status').eq('company_id', companyId).eq('project_id', projectId);
  if (error) return { ok: false, error: error.message };
  const docNos = ((sos ?? []) as Array<{ doc_no: string; status: string }>).filter((o) => String(o.status).toUpperCase() !== 'CANCELLED').map((o) => o.doc_no);
  if (docNos.length === 0) return { ok: true, sen: 0 };
  const [sop, sis] = await Promise.all([
    sb.from('mfg_sales_order_payments').select('id, amount_sen, method').eq('company_id', companyId).in('so_doc_no', docNos),
    sb.from('sales_invoices').select('id, status, total_sen, debtor_code').eq('company_id', companyId).in('so_doc_no', docNos),
  ]);
  if (sop.error) return { ok: false, error: sop.error.message };
  if (sis.error) return { ok: false, error: sis.error.message };
  const so = await receivedOf(sb, companyId, 'SOPAY', (sop.data ?? []) as PayRow[]);
  if (!so.ok) return so;
  let sen = so.sen;
  const invoices = (sis.data ?? []) as Array<{ id: string; status: string; total_sen: number | null; debtor_code: string | null }>;
  const siIds = invoices.filter((s) => !['DRAFT', 'CANCELLED', 'VOID'].includes(String(s.status).toUpperCase())).map((s) => s.id);
  if (siIds.length > 0) {
    const { data: sip, error: sipErr } = await sb.from('sales_invoice_payments').select('id, sales_invoice_id, amount_sen, method').eq('company_id', companyId).in('sales_invoice_id', siIds);
    if (sipErr) return { ok: false, error: sipErr.message };
    const pays = (sip ?? []) as PayRow[];
    const [si, twice] = await Promise.all([
      receivedOf(sb, companyId, 'SIPAY', pays),
      creditCountedTwice(sb, companyId, { invoices, pays, keyOf: () => String(projectId) }, { confirmedOnly: true }),
    ]);
    if (!si.ok) return si;
    if (twice.error) return { ok: false, error: twice.error.message };
    sen += Math.max(0, twice.data.reduce((s, r) => s + r.amount_sen, si.sen));
  }
  return { ok: true, sen };
}

export type LimitSettings = { ok: true; checked: boolean; pctBp: number };

/** The company's limit settings: is the limit checked, and its share of what a customer paid (default 70%). */
export async function limitSettings(sb: Db, companyId: number): Promise<LimitSettings | Fail> {
  const { data, error } = await sb.from('acc_company_settings').select('project_limit_pct_bp, project_limit_check').eq('company_id', companyId).maybeSingle();
  if (error) return { ok: false, error: error.message };
  const st = data as { project_limit_pct_bp?: number | null; project_limit_check?: boolean | null } | null;
  return { ok: true, checked: st?.project_limit_check !== false, pctBp: st?.project_limit_pct_bp ?? DEFAULT_LIMIT_PCT_BP };
}

/** A project's limit, used, reserved and left. `exceptPvId`: a voucher left out of the reservation (checking itself).
 *  `known`: the company's settings when the caller has just read them; left out, they are read here. */
export async function projectLimit(sb: Db, companyId: number, projectId: number, exceptPvId: string | null = null, known?: LimitSettings): Promise<ProjectLimit | Fail> {
  /* Read together, not one after another: each is a round trip, and a list asks this of every project on it. */
  const readProject = Promise.resolve(sb.schema('public').from('projects').select('id, name, funding, limit_pct_bp, budget_sen').eq('company_id', companyId).eq('id', projectId).maybeSingle());
  const [project, rec, requests, st, pl, claims] = await Promise.all([
    readProject,
    readProject.then((p) => (p.data && p.data.funding !== 'internal' ? projectReceived(sb, companyId, projectId) : null)),
    sb.from('project_limit_requests').select('kind, amount_sen, status').eq('company_id', companyId).eq('project_id', projectId).eq('status', 'APPROVED'),
    known ?? limitSettings(sb, companyId),
    projectLines(sb, companyId, [projectId]),
    claimsOnProject(sb, companyId, projectId),
  ]);
  if (project.error) return { ok: false, error: project.error.message };
  if (!project.data) return { ok: false, error: `Project ${projectId} not found.` };
  const proj = project.data as { name: string; funding: string | null; limit_pct_bp: number | null; budget_sen: number | null };
  if (requests.error) return { ok: false, error: requests.error.message };
  const approved = (requests.data ?? []) as Array<{ kind: string; amount_sen: number | null }>;
  const funding = proj.funding === 'internal' ? 'internal' : 'customer';
  if (!st.ok) return st;
  if (!pl.ok) return pl;
  if (!claims.ok) return claims;

  let limitSen: number;
  let pctBp: number | null = null;
  let receivedSen: number | null = null;
  if (funding === 'internal') {
    limitSen = Number(proj.budget_sen ?? 0) + approved.filter((r) => r.kind === 'budget').reduce((s, r) => s + Number(r.amount_sen ?? 0), 0);
  } else {
    pctBp = proj.limit_pct_bp ?? st.pctBp;
    if (!rec) return { ok: false, error: `What the customer paid on project ${projectId} was not read.` };
    if (!rec.ok) return rec;
    receivedSen = rec.sen;
    limitSen = Math.floor((rec.sen * pctBp) / 10_000) + approved.filter((r) => r.kind === 'amount').reduce((s, r) => s + Number(r.amount_sen ?? 0), 0);
  }

  let usedSen = 0;
  let reservedSen = 0;
  for (const l of pl.lines) {
    if (l.pv.status === 'POSTED') usedSen += Number(l.amount_sen);
    else if (l.pv.status === 'DRAFT' && l.pv.submitted_at && l.pv_id !== exceptPvId) reservedSen += Number(l.amount_sen);
  }
  usedSen += claims.usedSen;
  reservedSen += claims.reservedSen;
  return { ok: true, projectId, projectName: proj.name, funding, checked: st.checked, pctBp, receivedSen, limitSen, usedSen, reservedSen, leftSen: limitSen - usedSen - reservedSen };
}

/** Which of these projects are past their limit, for a list's flag. None when the company does not check limits: the
 *  figures are then never read. A project that cannot be read is not flagged. */
export async function projectsOverLimit(sb: Db, companyId: number, projectIds: number[]): Promise<Set<number>> {
  const ids = [...new Set(projectIds.map(Number))];
  if (ids.length === 0) return new Set();
  const st = await limitSettings(sb, companyId);
  if (!st.ok || !st.checked) return new Set();
  const limits = await mapBounded(ids, 4, (id) => projectLimit(sb, companyId, id, null, st));
  return new Set(limits.flatMap((lim) => (lim.ok && lim.checked && lim.leftSen < 0 ? [lim.projectId] : [])));
}

export type LimitCheck = { ok: true } | { ok: false; over: Array<{ projectId: number; projectName: string; leftSen: number; overSen: number }> } | Fail;

/** Does this voucher fit every project it pays? Checked when it is submitted and when it is posted at once. */
export async function checkVoucherLimit(sb: Db, companyId: number, pvId: string): Promise<LimitCheck> {
  /* Paying a staff receipt back moves money already spent and already counted: it is flagged, never refused (SOP 6). */
  const { data: head, error: hErr } = await sb.from('payment_vouchers').select('staff_receipt_id').eq('company_id', companyId).eq('id', pvId).maybeSingle();
  if (hErr) return { ok: false, error: hErr.message };
  if ((head as { staff_receipt_id?: string | null } | null)?.staff_receipt_id) return { ok: true };
  const st = await limitSettings(sb, companyId);
  if (!st.ok) return st;
  if (!st.checked) return { ok: true };
  const { data: lines, error } = await sb.from('payment_voucher_lines').select('pv_id, project_id, amount_sen, debit_account_code, staff_receipt_id').eq('company_id', companyId).eq('pv_id', pvId);
  if (error) return { ok: false, error: error.message };
  const mine = ((lines ?? []) as PvLine[]).filter((l) => l.project_id != null && !l.staff_receipt_id);
  if (mine.length === 0) return { ok: true };
  const { data: accts, error: aErr } = await sb.from('accounts').select('account_code, everyday_expense').eq('company_id', companyId).in('account_code', [...new Set(mine.map((l) => l.debit_account_code))]);
  if (aErr) return { ok: false, error: aErr.message };
  const everyday = new Set(((accts ?? []) as Array<{ account_code: string; everyday_expense: boolean | null }>).filter((a) => a.everyday_expense === true).map((a) => a.account_code));
  const byProject = new Map<number, number>();
  for (const l of mine) if (!everyday.has(l.debit_account_code)) byProject.set(Number(l.project_id), (byProject.get(Number(l.project_id)) ?? 0) + Number(l.amount_sen));
  const over: Array<{ projectId: number; projectName: string; leftSen: number; overSen: number }> = [];
  for (const [projectId, sen] of byProject) {
    const lim = await projectLimit(sb, companyId, projectId, pvId);
    if (!lim.ok) return lim;
    if (sen > lim.leftSen) over.push({ projectId, projectName: lim.projectName, leftSen: lim.leftSen, overSen: sen - lim.leftSen });
  }
  return over.length ? { ok: false, over } : { ok: true };
}

/** The projects the bills a voucher pays belong to: a purchase invoice through its PO's lines, an AP invoice through its
    own. `projectId` is the one project when there is exactly one, else null; `projects` lists them all (an AP invoice
    may be split over projects, chew 11 Nov 2026; so may a PO, chew 16 Dec 2026). */
export async function projectOfBills(sb: Db, companyId: number, bills: { piIds: string[]; apInvoiceIds: string[] }): Promise<{ ok: true; projectId: number | null; projects: number[] } | { ok: false; error: string }> {
  const projects = new Set<number>();
  if (bills.piIds.length > 0) {
    const { data: pis, error } = await sb.from('purchase_invoices').select('id, purchase_order_id').eq('company_id', companyId).in('id', bills.piIds);
    if (error) return { ok: false, error: error.message };
    const poIds = [...new Set(((pis ?? []) as Array<{ purchase_order_id: string | null }>).map((p) => p.purchase_order_id).filter(Boolean) as string[])];
    if (poIds.length > 0) {
      const read = await poProjectShares(sb, companyId, poIds);
      if (read.error) return { ok: false, error: read.error };
      for (const part of [...read.shares.values()].flat()) if (part.projectId != null) projects.add(part.projectId);
    }
  }
  if (bills.apInvoiceIds.length > 0) {
    const { data: lines, error } = await sb.from('ap_invoice_lines').select('project_id').in('invoice_id', bills.apInvoiceIds);
    if (error) return { ok: false, error: error.message };
    for (const l of (lines ?? []) as Array<{ project_id: number | null }>) if (l.project_id != null) projects.add(Number(l.project_id));
  }
  return { ok: true, projectId: projects.size === 1 ? [...projects][0]! : null, projects: [...projects] };
}

export type BillShare = { sen: number; lines: ProjectShare[] };

/** What each allocation of a voucher pays, with the projects of the bill it settles: an AP invoice's lines (amounts by
    project), a purchase invoice its PO's projects (what the PO buys for each). In allocation order. */
export async function billProjectLines(
  sb: Db, companyId: number, allocations: ReadonlyArray<{ pi_id: string | null; ap_invoice_id: string | null; amount_sen: number }>,
): Promise<{ ok: true; bills: BillShare[] } | Fail> {
  const apIds = [...new Set(allocations.map((a) => a.ap_invoice_id).filter((x): x is string => !!x))];
  const piIds = [...new Set(allocations.map((a) => a.pi_id).filter((x): x is string => !!x))];
  const apLines = new Map<string, Array<{ projectId: number | null; sen: number }>>();
  if (apIds.length > 0) {
    const { data, error } = await sb.from('ap_invoice_lines').select('invoice_id, project_id, amount_sen').in('invoice_id', apIds);
    if (error) return { ok: false, error: error.message };
    for (const l of (data ?? []) as Array<{ invoice_id: string; project_id: number | null; amount_sen: number }>) {
      const at = apLines.get(String(l.invoice_id)) ?? [];
      at.push({ projectId: l.project_id == null ? null : Number(l.project_id), sen: Number(l.amount_sen ?? 0) });
      apLines.set(String(l.invoice_id), at);
    }
  }
  const piProjects = new Map<string, ProjectShare[]>();
  if (piIds.length > 0) {
    const { data: pis, error } = await sb.from('purchase_invoices').select('id, purchase_order_id').eq('company_id', companyId).in('id', piIds);
    if (error) return { ok: false, error: error.message };
    const poOf = new Map(((pis ?? []) as Array<{ id: string; purchase_order_id: string | null }>).map((p) => [String(p.id), p.purchase_order_id]));
    const poIds = [...new Set([...poOf.values()].filter((x): x is string => !!x))];
    const read = await poProjectShares(sb, companyId, poIds);
    if (read.error) return { ok: false, error: read.error };
    for (const id of piIds) piProjects.set(id, read.shares.get(poOf.get(id) ?? '') ?? []);
  }
  return {
    ok: true,
    bills: allocations.map((a) => ({
      sen: Number(a.amount_sen ?? 0),
      lines: (a.ap_invoice_id ? apLines.get(String(a.ap_invoice_id)) : piProjects.get(String(a.pi_id))) ?? [],
    })),
  };
}

/** A payment over bills of two or more projects (chew 11 Nov 2026), split by project: each bill's amount spread over its
    lines in proportion, to the sen (largest remainder, as settlementDepartments does for departments); what is paid
    beyond the bills (an advance) names no project. Pure. Projects in the order they first appear; no project last. */
export function settlementProjects(totalSen: number, bills: ReadonlyArray<BillShare>): Array<{ projectId: number | null; sen: number }> {
  const by = new Map<number | null, number>();
  const add = (p: number | null, sen: number) => by.set(p, (by.get(p) ?? 0) + sen);
  let settled = 0;
  for (const bill of bills) {
    settled += bill.sen;
    const lineTotal = bill.lines.reduce((s, l) => s + l.sen, 0);
    if (lineTotal <= 0) { add(null, bill.sen); continue; }
    const exact = bill.lines.map((l) => (bill.sen * l.sen) / lineTotal);
    const shares = exact.map(Math.floor);
    let left = bill.sen - shares.reduce((s, n) => s + n, 0);
    const byFraction = exact.map((x, i) => ({ i, f: x - Math.floor(x) })).sort((a, b) => b.f - a.f || a.i - b.i);
    for (const { i } of byFraction) { if (left <= 0) break; shares[i]! += 1; left -= 1; }
    bill.lines.forEach((l, i) => add(l.projectId, shares[i]!));
  }
  if (totalSen - settled !== 0) add(null, totalSen - settled);
  const parts = [...by.entries()].map(([projectId, sen]) => ({ projectId, sen })).filter((p) => p.sen !== 0);
  return [...parts.filter((p) => p.projectId != null), ...parts.filter((p) => p.projectId == null)];
}

/** What one purchase invoice was bought for, by project: its PO's, which can buy for several (chew, 16 Dec 2026), else its
    GRN's. Empty when neither names one, or a read fails (the posting goes ahead without it; booked cost by project is
    management information). */
export async function projectsOfPurchaseInvoice(sb: Db, companyId: number, pi: { purchase_order_id?: string | null; grn_id?: string | null }): Promise<ProjectShare[]> {
  if (pi.purchase_order_id) {
    const { shares } = await poProjectShares(sb, companyId, [pi.purchase_order_id]);
    const bought = shares.get(pi.purchase_order_id) ?? [];
    if (bought.some((part) => part.projectId != null)) return bought;
  }
  if (!pi.grn_id) return [];
  const { data } = await sb.from('grns').select('project_id').eq('company_id', companyId).eq('id', pi.grn_id).maybeSingle();
  const received = (data as { project_id?: number | null } | null)?.project_id;
  return received == null ? [] : [{ projectId: Number(received), sen: 1 }];
}

/** The department of a voucher line that names a project (chew 2 Nov 2026; plan 2026-11-02-voucher-line-purpose): a
    customer's project is Renovation (supply); the company's own project counts to the side it was made for
    (internal_department: rental for a unit to rent out, supply for the showroom), Renovation when that is not set. */
export function lineDepartmentOfProject(p: { funding: string | null; internal_department: string | null }): 'rental' | 'supply' {
  return p.funding === 'internal' && p.internal_department === 'rental' ? 'rental' : 'supply';
}

/** The project a voucher pays (SOP 3.4): the one named on it, else the one its bills belong to; a name that differs
    from the bills' is refused. Bills of two or more projects (an AP invoice split over projects, chew 11 Nov 2026) are
    paid by one voucher split over their projects (`split`): no one project, and a name that is one of theirs is left
    aside (the edit page used to send the first line's), one that is none of theirs refused. */
export async function resolveVoucherProject(
  sb: Db, companyId: number, named: unknown, bills: { piIds: string[]; apInvoiceIds: string[] },
): Promise<{ ok: true; projectId: number | null; split: boolean } | { ok: false; status: 400 | 409 | 500; body: Record<string, unknown> }> {
  const fromBills = await projectOfBills(sb, companyId, bills);
  if (!fromBills.ok) return { ok: false, status: 500, body: { error: 'load_failed', reason: fromBills.error } };
  if (fromBills.projects.length > 1) {
    if (named == null || named === '' || fromBills.projects.includes(Number(named))) return { ok: true, projectId: null, split: true };
    return { ok: false, status: 409, body: { error: 'project_mismatch', message: 'The bills this voucher pays belong to other projects. Leave Project empty: the payment is split over the bills’ projects.' } };
  }
  if (named == null || named === '') return { ok: true, projectId: fromBills.projectId, split: false };
  const id = Number(named);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, status: 400, body: { error: 'project_invalid' } };
  const { data, error } = await sb.schema('public').from('projects').select('id').eq('company_id', companyId).eq('id', id).maybeSingle();
  if (error) return { ok: false, status: 500, body: { error: 'load_failed', reason: error.message } };
  if (!data) return { ok: false, status: 400, body: { error: 'project_invalid', message: `Project ${id} is not this company's.` } };
  if (fromBills.projectId != null && fromBills.projectId !== id) {
    return { ok: false, status: 409, body: { error: 'project_mismatch', message: "The bills this voucher pays belong to another project." } };
  }
  return { ok: true, projectId: id, split: false };
}

/** The refusal of a voucher over a project's limit, in the SOP's words: what is left and by how much it is over. */
export function overLimitBody(over: Array<{ projectId: number; projectName: string; leftSen: number; overSen: number }>): Record<string, unknown> {
  const o = over[0]!;
  const rm = (sen: number) => (sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return {
    error: 'over_project_limit', projectId: o.projectId, leftSen: o.leftSen, overSen: o.overSen, over,
    message: `${o.projectName} has RM ${rm(Math.max(0, o.leftSen))} left of its limit: this voucher is RM ${rm(o.overSen)} over. Ask for extra limit, or lower the amount.`,
  };
}

/** A new project's funding, as the form sends it (SOP 3.4): a customer project (the default), or an internal one —
    the company's own money — with the department it counts to (rental: a unit to rent out; supply: the showroom) and
    its budget. An internal Renovation project also names its brand (SOP 1.1; chew 4 Nov 2026): Dream Crafter
    (RENOVATION) or The Conts (INHOUSE_RENOVATION), stored as its finance_kind; an internal Rental one has none. */
export function fundingFrom(body: Record<string, unknown>): { ok: true; funding: 'customer' | 'internal'; department: 'rental' | 'supply' | null; budgetSen: number | null; financeKind: 'RENOVATION' | 'INHOUSE_RENOVATION' | null } | { ok: false; error: string } {
  if (body.funding == null || body.funding === 'customer') return { ok: true, funding: 'customer', department: null, budgetSen: null, financeKind: null };
  if (body.funding !== 'internal') return { ok: false, error: 'funding_invalid' };
  const department = body.internalDepartment;
  if (department !== 'rental' && department !== 'supply') return { ok: false, error: 'department_required' };
  const budget = Number(body.budgetSen);
  if (!Number.isInteger(budget) || budget <= 0) return { ok: false, error: 'budget_required' };
  if (department === 'rental') return { ok: true, funding: 'internal', department, budgetSen: budget, financeKind: null };
  const kind = body.financeKind;
  if (kind !== 'RENOVATION' && kind !== 'INHOUSE_RENOVATION') return { ok: false, error: 'brand_required' };
  return { ok: true, funding: 'internal', department, budgetSen: budget, financeKind: kind };
}
