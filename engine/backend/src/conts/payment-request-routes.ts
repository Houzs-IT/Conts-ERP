// Conts only (not part of Houzs's code): payment requests to finance (SOP 3.2, 3.5; design
// docs/superpowers/specs/2026-10-28-payment-requests-petty-cash-design.md §4.6). Office staff ask finance to pay a
// supplier, optionally against a PO, or to pay a deposit. A person's own spending is never a request: it is a receipt.
// Staff (mounted on the claims router, so limited to the caller):
//   POST /requests                 { type, supplierId?, payeeName?, purchaseOrderId?, wantedOn?, owesFormalInvoice?, note?, amountSen, lines, files }
//   GET  /requests                 my requests
//   GET  /requests/:id/files/:fileId   a file on my request
//   POST /requests/:id/withdraw    while no voucher exists
//   POST /requests/:id/resubmit    a withdrawn or rejected request changed and sent again: same number
//                                  { ...as POST /requests, keepFileIds }
//   POST /requests/:id/balance     the rest of a paid deposit's AP invoice (request-ap-invoice.ts)
// Finance (under /accounting, behind the Ledger guard):
//   GET  /accounting/payment-requests?status=&type=&id=   (id: that one alone, for its own page)
//   POST /accounting/payment-requests/:id/voucher    { bankAccountCode, debitAccountCode? }  (Ledger full)
//   POST /accounting/payment-requests/:id/reject     { reason }    (Ledger edit; while no voucher exists)
//   POST /accounting/payment-requests/:id/close      { reason }    (Ledger full; part paid)
//   PATCH /accounting/payment-requests/:id/supplier  { supplierId } (Ledger edit; while open)
//   GET  /accounting/payment-requests/:id/files/:fileId
//   POST /accounting/payment-requests/:id/ap-invoice  { debitAccountCode?, provisional? }  (raise AP invoices;
//        request-ap-invoice.ts): the request becomes an AP invoice and is paid against it on the Payment voucher page
//   POST /accounting/payment-requests/:id/formal-invoice  { action, note? }  a formal invoice owed, accepted, or the mark
//        taken back (formal-invoice-routes.ts; the person sends it from My claims)
// A request has at most one draft voucher at a time (a unique index); each voucher pays what is still owed, line by
// line, and keeps each line's project and unit. A status change claims the row first, and creating a voucher checks
// afterwards that the request was still open, so a withdraw, reject or close racing a voucher cannot leave money going
// out on a closed request.
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { docMonthTag, insertWithDocNoRetry, mintMonthlyDocNo } from '../scm/lib/doc-no';
import { todayMyt } from '../scm/lib/my-time';
import { apControlOf, resolveRoles } from '../acc/rules';
import { buildLines, defaultLineSubs, linesOnPo, withTargetLabels, type LineRow } from './claims-lines';
import { posNamed } from './po-claims';
import { readRecoveries, recoveriesOf, saveRecoveries } from './owner-recovery';
import { decodeFiles, fileResponse, MAX_FILES, removeFiles, storeFiles, type Decoded } from './claims-files';
import { overLimitBody, projectLimit } from './project-limit';
import { allRows, inChunks, poNumbersOf, staffNames } from './petty-cash-store';
import { claimsDeps, EDIT_KEY, FULL_KEY } from './petty-cash-routes';
import { linesStillOwed } from './payment-requests';
import { needsRenoReview } from './sub-departments';
import type { Staff } from './staff-identity';
import { balanceRequestHandler, billRefusal, liveBillOf, makeRequestApInvoiceHandler } from './request-ap-invoice';
import { splitBillsOf } from './request-bills';
import { revisionRoutes, revisionView, revisionsOf } from './request-revisions';
import { makeCombinedVoucher } from './combined-voucher';
import { requestPayments, type PvRef } from './request-vouchers';
import { billDraftVouchers } from './finance-waiting';
import { billColumns } from './already-booked';
import { OFFICIAL_DOC_COLS, requestFormalInvoice, type OfficialDocRow } from './formal-invoice';
import { topUpsDue } from './petty-cash-topup';
import { syncUtilityCostBestEffort } from './utility-accrual';

export { makeRequestApInvoiceHandler };

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const OPEN = new Set(['SUBMITTED', 'PART_PAID']);
const who = (c: Ctx): string => String(c.get('houzsUser')?.name ?? c.get('houzsUser')?.email ?? 'unknown');
const forbid = (c: Ctx) => c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);
const bodyOf = async (c: Ctx): Promise<Record<string, unknown> | null> => { try { return await c.req.json(); } catch { return null; } };
const now = () => new Date().toISOString();
const isUniqueClash = (e: { code?: string; message?: string } | null | undefined) => !!e && (e.code === '23505' || /duplicate key/i.test(String(e.message ?? '')));
export const REQ_COLS = `id, request_no, type, requester_user_id, supplier_id, payee_name, payee_to_check, purchase_order_id, wanted_on, owes_formal_invoice, note, amount_sen, status, reason, decided_by, decided_at, created_at, source_key, ap_invoice_id, parent_request_id, asked_lines, asked_amount_sen, reno_reviewed_by, reno_reviewed_at, ${OFFICIAL_DOC_COLS}`;

export type ReqRow = OfficialDocRow & {
  id: string; request_no: string; type: string; requester_user_id: string; supplier_id: string | null; payee_name: string; payee_to_check: boolean;
  purchase_order_id: string | null; wanted_on: string | null; owes_formal_invoice: boolean; note: string | null; amount_sen: number; status: string;
  reason: string | null; decided_by: string | null; decided_at: string | null; created_at: string; source_key?: string | null;
  ap_invoice_id?: string | null; parent_request_id?: string | null; asked_lines?: unknown; asked_amount_sen?: number | null;
  reno_reviewed_by?: string | null; reno_reviewed_at?: string | null;
};
type ReqLine = { id: string; request_id: string; department: string; unit_id: string | null; maintenance_issue_id: string | null; project_id: number | null; account_code: string | null; amount_sen: number; description: string | null; sort: number; sub_department_id?: string | null };

/** Requests with their lines, files, vouchers and names, as the screens show them. Every list is read in full. */
export async function views(sb: any, companyId: number, rows: ReqRow[]) {
  const ids = rows.map(r => r.id);
  if (ids.length === 0) return [];
  const billIds = [...new Set(rows.map(r => r.ap_invoice_id).filter((x): x is string => !!x))];
  const parentIds = [...new Set(rows.map(r => r.parent_request_id).filter((x): x is string => !!x))];
  /* A request split into two AP invoices: both, in order (request-bills.ts). */
  const readSplits = splitBillsOf(sb, rows.filter(r => r.ap_invoice_id).map(r => r.id));
  const [splits, lines, files, pvs, names, bills, kids, parents, recovers, pos, billDrafts, revisions] = await Promise.all([
    readSplits,
    inChunks<ReqLine>(ids, (part, f, t) => sb.from('payment_request_lines').select('*').in('request_id', part).order('id').range(f, t)),
    /* A file sent later as the formal invoice is flagged (0499). */
    inChunks<{ id: string; request_id: string; file_name: string; mime: string; official_doc?: boolean | null; revision_id?: string | null }>(ids, (part, f, t) => sb.from('payment_request_files').select('id, request_id, file_name, mime, official_doc, revision_id').in('request_id', part).order('id').range(f, t)),
    /* Its vouchers: one for it alone, or one paying several that names it on a line (0330). */
    requestPayments(sb, ids).then(p => p.vouchers),
    staffNames(sb),
    /* The AP invoice each is paid through, the balance asked on a deposit, a balance's deposit (chew, 15 Nov 2026); the
       request a bill was made from, for a formal invoice owed on its quotation (formal-invoice.ts). */
    inChunks<{ id: string; invoice_number: string; status: string; provisional: boolean; total_sen: number; paid_sen: number | null; payment_request_id: string | null }>(billIds, (part, f, t) => sb.from('ap_invoices').select('id, invoice_number, status, provisional, total_sen, paid_sen, payment_request_id').in('id', part).order('id').range(f, t)),
    inChunks<{ id: string; request_no: string; status: string; parent_request_id: string; owes_formal_invoice: boolean | null }>(ids, (part, f, t) => sb.from('payment_requests').select('id, request_no, status, parent_request_id, owes_formal_invoice').in('parent_request_id', part).order('id').range(f, t)),
    inChunks<{ id: string; request_no: string }>(parentIds, (part, f, t) => sb.from('payment_requests').select('id, request_no').in('id', part).order('id').range(f, t)),
    /* What each unit's owner pays back (0352). */
    recoveriesOf(sb, ids),
    /* The PO's number, for finance to see which PO it pays (chew, 2 Dec 2026). */
    poNumbersOf(sb, rows.map(r => r.purchase_order_id)),
    /* The unposted vouchers paying each bill (Make voucher on a balance request; finance, 10 Dec 2026). */
    readSplits.then(s => billDraftVouchers(sb, [...new Set([...billIds, ...[...s.values()].flat().map(b => b.id)])])),
    /* A supplier's revised quotations and invoices on it (request-revisions.ts). */
    revisionsOf(sb, ids),
  ]);
  const billOf = new Map(bills.filter(b => b.status !== 'CANCELLED').map(b => [b.id, b]));
  const parentNo = new Map(parents.map(p => [p.id, p.request_no]));
  return rows.map(r => ({
    id: r.id, requestNo: r.request_no, type: r.type, requesterUserId: r.requester_user_id, requesterName: names.get(r.requester_user_id) ?? '',
    supplierId: r.supplier_id, payeeName: r.payee_name, payeeToCheck: r.payee_to_check, purchaseOrderId: r.purchase_order_id,
    poNumber: r.purchase_order_id ? pos.get(r.purchase_order_id) ?? null : null,
    wantedOn: r.wanted_on, owesFormalInvoice: r.owes_formal_invoice, note: r.note, amountSen: Number(r.amount_sen), status: r.status,
    reason: r.reason, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at,
    renoReviewedBy: r.reno_reviewed_by ?? null, renoReviewedAt: r.reno_reviewed_at ?? null,
    /* Made from utility bills (utility-bill-routes.ts): fixed and sent again from Utility bills, not My claims. */
    fromBills: String(r.source_key ?? '').startsWith('utility:'),
    apInvoice: (() => {
      const b = r.ap_invoice_id ? billOf.get(r.ap_invoice_id) : undefined;
      return b
        ? { id: b.id, invoiceNumber: b.invoice_number, status: b.status, provisional: b.provisional === true, totalSen: Number(b.total_sen), paidSen: Number(b.paid_sen ?? 0), draftVouchers: billDrafts.get(b.id) ?? [] }
        : null;
    })(),
    /* Both halves of a split request; one alone once the other is cancelled, and another may then be made. */
    splitInvoices: (splits.get(r.id) ?? []).map(b => ({ id: b.id, invoiceNumber: b.invoice_number, status: b.status, provisional: b.provisional === true,
      totalSen: Number(b.total_sen), paidSen: Number(b.paid_sen ?? 0), draftVouchers: billDrafts.get(b.id) ?? [] })),
    /* A formal invoice finance marked as owed, the person sent or finance accepted; or owed on a quotation paid in full
       (chew, 18 Dec 2026; formal-invoice.ts). */
    formalInvoice: requestFormalInvoice(r, r.ap_invoice_id ? billOf.get(r.ap_invoice_id) : null,
      kids.some(k => k.parent_request_id === r.id && k.owes_formal_invoice === false)),
    /* A balance request names its deposit; a deposit names the balance asked on it (the newest). */
    parentRequestNo: r.parent_request_id ? parentNo.get(r.parent_request_id) ?? null : null,
    balanceRequests: kids.filter(k => k.parent_request_id === r.id).map(k => ({ id: k.id, requestNo: k.request_no, status: k.status })),
    /* What was first asked, once the AP invoice changed it (the request follows its bill). */
    askedLines: Array.isArray(r.asked_lines) ? r.asked_lines : null,
    askedAmountSen: r.asked_amount_sen == null ? null : Number(r.asked_amount_sen),
    lines: lines.filter(l => l.request_id === r.id).sort((a, b) => a.sort - b.sort).map(l => ({
      /* Its id: the account finance chooses for it on Make voucher / Make AP invoice is keyed by it. */
      id: l.id, department: l.department, subDepartmentId: l.sub_department_id ?? null, unitId: l.unit_id, maintenanceIssueId: l.maintenance_issue_id, projectId: l.project_id, accountCode: l.account_code,
      amountSen: Number(l.amount_sen), description: l.description })),
    files: files.filter(f => f.request_id === r.id).map(f => ({ id: f.id, fileName: f.file_name, mime: f.mime, officialDoc: f.official_doc === true, revisionId: f.revision_id ?? null })),
    revisions: (revisions.get(r.id) ?? []).map(revisionView),
    vouchers: (pvs.get(r.id) ?? []).map(p => ({ id: p.id, pvNumber: p.pv_number, status: p.status })),
    recoveries: recovers.get(r.id) ?? [],
  }));
}

async function vouchersOf(sb: any, _companyId: number, requestId: string): Promise<PvRef[]> {
  return (await requestPayments(sb, [requestId])).vouchers.get(requestId) ?? [];
}
const live = (pvs: Array<{ status: string }>) => pvs.filter(p => p.status !== 'CANCELLED');

/** Change a request's status only if it is still `from` (and, with `since`, untouched since then): true when exactly this
 *  call changed it. */
export async function claimRequest(sb: any, id: string, from: string, patch: Record<string, unknown>, since?: string): Promise<boolean> {
  let q = sb.from('payment_requests').update({ ...patch, updated_at: now() }).eq('id', id).eq('status', from);
  if (since !== undefined) q = q.eq('updated_at', since);
  const { data, error } = await q.select('id').maybeSingle();
  return !error && data != null;
}

/** A withdrawn or rejected request taken for sending again, before anything is written: a second send of it at the same
 *  moment (two tabs, two people) finds it taken and stops, leaving nothing of its own behind (review, 13 Nov 2026). The
 *  status goes back last, on the same claim (claimRequest with `since`). Null when someone else has it. */
export async function takeReturned(sb: any, r: { id: string; status: string; updated_at: string }): Promise<string | null> {
  const at = now();
  const { data } = await sb.from('payment_requests').update({ updated_at: at }).eq('id', r.id).eq('status', r.status).eq('updated_at', r.updated_at).select('id').maybeSingle();
  return data ? at : null;
}

/** A draft made a moment ago that lost a race is cancelled at once (never submitted, so nothing else moved). */
async function dropDraft(sb: any, pvId: string): Promise<void> {
  await sb.from('payment_vouchers').update({ status: 'CANCELLED', updated_at: now() }).eq('id', pvId).eq('status', 'DRAFT');
}

/** Would these lines take any project past its limit? Everyday-expense lines are left out, as on vouchers. */
async function overLimit(sb: any, companyId: number, lines: Array<{ project_id: number | null; amount_sen: number; account_code: string | null }>) {
  const codes = [...new Set(lines.map(l => l.account_code).filter((a): a is string => !!a))];
  const { data: accts } = codes.length ? await sb.from('accounts').select('account_code, everyday_expense').eq('company_id', companyId).in('account_code', codes) : { data: [] };
  const everyday = new Set(((accts ?? []) as Array<{ account_code: string; everyday_expense: boolean | null }>).filter(a => a.everyday_expense === true).map(a => a.account_code));
  const byProject = new Map<number, number>();
  for (const l of lines) if (l.project_id != null && !(l.account_code && everyday.has(l.account_code))) byProject.set(l.project_id, (byProject.get(l.project_id) ?? 0) + l.amount_sen);
  const over: Array<{ projectId: number; projectName: string; leftSen: number; overSen: number }> = [];
  for (const [projectId, sen] of byProject) {
    const lim = await projectLimit(sb, companyId, projectId);
    if (!lim.ok) return { error: lim.error };
    if (lim.checked && sen > lim.leftSen) over.push({ projectId, projectName: lim.projectName, leftSen: lim.leftSen, overSen: sen - lim.leftSen });
  }
  return { over };
}

/** A request as the person filled it in, checked as finance will pay it. */
type RequestForm = { type: string; supplierId: string | null; payeeName: string; purchaseOrderId: string | null; wantedOn: string | null; amountSen: number; lines: LineRow[]; recover: Map<string, number> };

/** Who is paid, how much, by when and on which lines, checked alike for a new request and for one changed and sent again
 *  after a withdraw or a rejection; or the refusal to send back. Files are each caller's own. */
export async function readRequestForm(c: Ctx, sb: any, companyId: number, staff: Staff, b: Record<string, unknown>): Promise<RequestForm | Response> {
  const type = String(b.type ?? '');
  if (type !== 'PAYMENT' && type !== 'DEPOSIT') return c.json({ error: 'validation', message: 'Choose a payment or a deposit.' }, 422);
  /* A field worker may ask finance to pay a supplier they name (chew, 12 Nov 2026: Direct Pay to Supplier on the phone's
     Receipts page): a payment only, by the name on the bill, as they see neither the supplier list nor the POs. */
  if (staff.field) {
    if (type !== 'PAYMENT') return c.json({ error: 'validation', message: 'A deposit is asked for by the office.' }, 422);
    if (b.supplierId) return c.json({ error: 'validation', message: 'Type the supplier\'s name as it is on the bill.' }, 422);
    if (b.purchaseOrderId) return c.json({ error: 'validation', message: 'A purchase order is paid by the office.' }, 422);
    /* Renovation staff name the project the bill is for (chew, 18 Nov 2026, #1019; 20 Nov 2026: refused here until now,
       so the phone's Direct Pay to Supplier could not be sent). Its limit and what is left stay the office's: a refusal
       over the limit tells them without the figures (below). */
  }
  let supplierId = b.supplierId ? String(b.supplierId) : null;
  const purchaseOrderId = b.purchaseOrderId ? String(b.purchaseOrderId) : null;
  const po = purchaseOrderId ? (await posNamed(sb, companyId, [purchaseOrderId])).at(0) : null;
  if (po === undefined) return c.json({ error: 'validation', message: 'That purchase order was not found.' }, 422);
  if (po) supplierId = po.supplierId;
  let payeeName = String(b.payeeName ?? '').trim();
  if (supplierId) {
    const { data: s } = await sb.from('suppliers').select('id, name').eq('company_id', companyId).eq('id', supplierId).maybeSingle();
    if (!s) return c.json({ error: 'validation', message: 'That supplier was not found.' }, 422);
    payeeName = String(s.name);
  }
  if (type === 'DEPOSIT' && !supplierId) return c.json({ error: 'validation', message: 'A deposit is paid to a supplier on the list.' }, 422);
  if (!payeeName) return c.json({ error: 'validation', message: 'Choose who is paid.' }, 422);
  const amountSen = Number(b.amountSen);
  if (!(Number.isInteger(amountSen) && amountSen > 0)) return c.json({ error: 'validation', message: 'Enter the amount.' }, 422);
  const wantedOn = DATE.test(String(b.wantedOn ?? '')) ? String(b.wantedOn) : null;
  const rawLines = po ? linesOnPo(b.lines, po.shares, amountSen) : b.lines;
  const built = await buildLines(sb, staff, rawLines, amountSen, companyId);
  if (!built.ok) return c.json({ error: 'validation', message: built.message }, 422);
  /* SOP 1.1: each line starts on the person's own department's sub-department. */
  await defaultLineSubs(sb, companyId, built.lines, { staffDepartmentId: staff.departmentId, floatId: null });
  /* SOP 3.2: a request over a project's limit cannot be submitted. */
  const lim = await overLimit(sb, companyId, built.lines);
  if ('error' in lim) return c.json({ error: 'limit_unavailable', message: 'The project limit could not be read. Try again.' }, 503);
  if (lim.over.length) {
    return c.json(staff.field
      ? { error: 'over_project_limit', message: 'This project has no limit left for this amount. Ask the office to raise it, then send again.' }
      : overLimitBody(lim.over), 409);
  }
  /* What the unit's owner pays back (0352): only on a line for a unit, no more than the line. */
  const recover = readRecoveries(rawLines, built.lines);
  if (!recover.ok) return c.json({ error: 'validation', message: recover.message }, 422);
  return { type, supplierId, payeeName, purchaseOrderId, wantedOn, amountSen, lines: built.lines, recover: recover.byUnit };
}

/** The header fields a request is saved with, from what the person filled in. */
export const headerOf = (f: RequestForm, b: Record<string, unknown>) => ({
  type: f.type, supplier_id: f.supplierId, payee_name: f.payeeName.slice(0, 200), payee_to_check: !f.supplierId, purchase_order_id: f.purchaseOrderId,
  wanted_on: f.wantedOn, owes_formal_invoice: f.type === 'DEPOSIT' || b.owesFormalInvoice === true, note: b.note ? String(b.note).slice(0, 500) : null, amount_sen: f.amountSen,
  /* What the bill says (its number, date and items), for the already-booked check (already-booked.ts, migration 0498);
     a form that sends none leaves what was kept. */
  ...billColumns(b),
});

export const submitRequestHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const staff: Staff = c.get('staff');
  const sb = c.get('supabase');
  const bucket = c.env?.SLIPS;
  if (!bucket) return c.json({ error: 'not_configured', message: 'File storage is not set up yet.' }, 501);
  const b = await bodyOf(c);
  if (!b) return c.json({ error: 'invalid_json' }, 400);
  /* The caller may name the request's id (a uuid): sent again after a lost reply, the same request comes back instead of
     a second one being made, so a supplier is not paid twice (final review; receipts do the same). Looked up before
     anything is checked: by the time of the retry a job may be resolved, and refusing it would invite a second request. */
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const askedId = typeof b.id === 'string' && UUID.test(b.id) ? b.id.toLowerCase() : null;
  if (askedId) {
    const { data: seen } = await sb.from('payment_requests').select('id, request_no, requester_user_id, status').eq('id', askedId).maybeSingle();
    if (seen) {
      if (seen.requester_user_id !== staff.userId) return c.json({ error: 'conflict', message: 'That request id is taken.' }, 409);
      return c.json({ id: seen.id, requestNo: seen.request_no, renoReview: seen.status === 'RENO_REVIEW' }, 200);
    }
  }
  const form = await readRequestForm(c, sb, co.companyId, staff, b);
  if (form instanceof Response) return form;
  const decoded = decodeFiles(b.files, 'the invoice, receipt or quotation');
  if (!decoded.ok) return c.json({ error: decoded.error, message: decoded.message }, decoded.status);

  const id = askedId ?? crypto.randomUUID();
  let stored: Awaited<ReturnType<typeof storeFiles>> = [];
  try { stored = await storeFiles(bucket, `payment-requests/${co.companyId}/${id}`, decoded.files); } catch {
    return c.json({ error: 'upload_failed', message: 'The files could not be saved. Try again.' }, 502);
  }
  const fail = async (reason: string) => {
    await sb.from('payment_requests').delete().eq('id', id);
    await removeFiles(bucket, stored.map(s => s.r2_key));
    return c.json({ error: 'save_failed', reason }, 500);
  };
  const today = todayMyt();
  const renoReview = await needsRenoReview(sb, co.companyId, form.lines);
  const { data: row, error } = await insertWithDocNoRetry<{ id: string; request_no: string }>(
    () => mintMonthlyDocNo(sb, 'payment_requests', 'request_no', `PRQ-${docMonthTag(today)}`),
    no => sb.from('payment_requests').insert({
      id, company_id: co.companyId, request_no: no, requester_user_id: staff.userId, ...headerOf(form, b), status: renoReview ? 'RENO_REVIEW' : 'SUBMITTED',
    }).select('id, request_no').single(),
  );
  if (error || !row) return fail(error?.message ?? 'insert returned nothing');
  const ins = await sb.from('payment_request_lines').insert(form.lines.map(l => ({ ...l, request_id: id })));
  if (ins.error) return fail(ins.error.message);
  const fr = await sb.from('payment_request_files').insert(stored.map(s => ({ ...s, request_id: id })));
  if (fr.error) return fail(fr.error.message);
  const rv = await saveRecoveries(sb, id, form.recover, staff.userId);
  if (rv) return fail(rv);
  /* A line on a utility accrual is a utility bill: its cost stands from now (utility-accrual.ts). */
  await syncUtilityCostBestEffort(sb, id);
  return c.json({ id, requestNo: row.request_no, renoReview }, 201);
};

/** A request its asker may change and send again (resubmitRequestHandler; utility-bill-routes for a utility one). */
export const RETURNED = new Set(['WITHDRAWN', 'REJECTED']);
/** A request still waiting for finance: its asker may withdraw it, or change it in one step (resubmitRequestHandler). */
export const WAITING = new Set(['SUBMITTED', 'RENO_REVIEW']);

/** A waiting request taken back for changing, as Withdraw does: refused once finance has a voucher for it. The row as it
 *  is now (WITHDRAWN), or null. */
async function pullBackWaiting(sb: any, companyId: number, id: string, from: string): Promise<{ id: string; status: string; updated_at: string } | null> {
  if (!(await claimRequest(sb, id, from, { status: 'WITHDRAWN' }))) return null;
  if (live(await vouchersOf(sb, companyId, id)).length > 0) { await claimRequest(sb, id, 'WITHDRAWN', { status: from }); return null; }
  const { data } = await sb.from('payment_requests').select('id, status, updated_at').eq('id', id).maybeSingle();
  return data ?? null;
}

/** POST /requests/:id/resubmit — the person changes their own withdrawn or rejected request and sends it to finance again
 *  (chew, 13 Nov 2026: "就修改再提交不就行了？"), instead of filling in a new one. The same request and number, checked
 *  as a new one is (payee, lines, a project's limit). `keepFileIds` names the files that stay and `files` adds new ones;
 *  one at least. A rejection's reason and who decided stay on the request, so finance sees why it came back. Lines and
 *  files are saved while it is still withdrawn or rejected, where finance does not pay it; the status goes back last. A
 *  utility bill request is fixed and sent again from Utility bills, where its bills are. */
export const resubmitRequestHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const staff: Staff = c.get('staff');
  const sb = c.get('supabase');
  const bucket = c.env?.SLIPS;
  if (!bucket) return c.json({ error: 'not_configured', message: 'File storage is not set up yet.' }, 501);
  const { data: r } = await sb.from('payment_requests').select('id, request_no, status, source_key, updated_at').eq('company_id', co.companyId).eq('id', c.req.param('id')).eq('requester_user_id', staff.userId).maybeSingle();
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (String(r.source_key ?? '').startsWith('utility:')) return c.json({ error: 'utility_request', message: 'Fix the bills on Utility bills and send them again from there.' }, 409);
  /* Still waiting for finance (staff, 24 Dec 2026: "add an edit before finance approves"): changed in the same step,
     withdrawn on the server just before the lines are rewritten, so finance never pays it half-changed. */
  const waiting = WAITING.has(String(r.status));
  if (!RETURNED.has(String(r.status)) && !waiting) return c.json({ error: 'not_returned', message: 'Only a request finance has not started paying can be changed.' }, 409);
  const liveBill = await liveBillOf(sb, r.id);
  if (liveBill) return billRefusal(c, liveBill);
  const b = await bodyOf(c);
  if (!b) return c.json({ error: 'invalid_json' }, 400);
  const form = await readRequestForm(c, sb, co.companyId, staff, b);
  if (form instanceof Response) return form;

  const { data: had } = await sb.from('payment_request_files').select('id, r2_key').eq('request_id', r.id);
  const keep = new Set(Array.isArray(b.keepFileIds) ? (b.keepFileIds as unknown[]).map(String) : []);
  const files = (had ?? []) as Array<{ id: string; r2_key: string }>;
  const kept = files.filter(f => keep.has(f.id)), dropped = files.filter(f => !keep.has(f.id));
  let added: Decoded[] = [];
  if ((Array.isArray(b.files) && b.files.length > 0) || kept.length === 0) {
    const decoded = decodeFiles(b.files, 'the invoice, receipt or quotation');
    if (!decoded.ok) return c.json({ error: decoded.error, message: decoded.message }, decoded.status);
    added = decoded.files;
  }
  if (kept.length + added.length > MAX_FILES) return c.json({ error: 'validation', message: `A request holds up to ${MAX_FILES} files.` }, 422);
  const wasStatus = String(r.status);
  let current: { id: string; status: string; updated_at: string } = r;
  if (waiting) {
    const pulled = await pullBackWaiting(sb, co.companyId, r.id, wasStatus);
    if (!pulled) return c.json({ error: 'cannot_change', message: 'Finance has started paying this request, so it can no longer be changed.' }, 409);
    current = pulled;
  }
  /* Any stop from here leaves a request that was waiting as it was: back with finance, unchanged. */
  const putBack = async () => { if (waiting) await claimRequest(sb, r.id, 'WITHDRAWN', { status: wasStatus }); };
  const claim = await takeReturned(sb, current);
  if (!claim) { await putBack(); return c.json({ error: 'not_returned', message: 'This request was changed somewhere else. Open it again.' }, 409); }

  let stored: Awaited<ReturnType<typeof storeFiles>> = [];
  try { stored = await storeFiles(bucket, `payment-requests/${co.companyId}/${r.id}`, added); } catch {
    await putBack();
    return c.json({ error: 'upload_failed', message: 'The files could not be saved. Try again.' }, 502);
  }
  const fail = async (reason: string) => {
    await removeFiles(bucket, stored.map(s => s.r2_key));
    return c.json({ error: 'save_failed', reason }, 500);
  };
  const gone = await sb.from('payment_request_lines').delete().eq('request_id', r.id);
  if (gone.error) return fail(gone.error.message);
  const ins = await sb.from('payment_request_lines').insert(form.lines.map(l => ({ ...l, request_id: r.id })));
  if (ins.error) return fail(ins.error.message);
  const rv = await saveRecoveries(sb, r.id, form.recover, staff.userId);
  if (rv) return fail(rv);
  if (stored.length) {
    const fr = await sb.from('payment_request_files').insert(stored.map(s => ({ ...s, request_id: r.id })));
    if (fr.error) return fail(fr.error.message);
  }
  const renoReview = await needsRenoReview(sb, co.companyId, form.lines);
  /* `current`: a waiting request was pulled back to WITHDRAWN above, so that is the status it holds now. */
  if (!(await claimRequest(sb, r.id, current.status, { ...headerOf(form, b), status: renoReview ? 'RENO_REVIEW' : 'SUBMITTED' }, claim))) {
    return c.json({ error: 'not_returned', message: 'This request was changed somewhere else. Open it again.' }, 409);
  }
  if (dropped.length) {
    await sb.from('payment_request_files').delete().in('id', dropped.map(f => f.id));
    await removeFiles(bucket, dropped.map(f => f.r2_key));
  }
  await syncUtilityCostBestEffort(sb, r.id);
  return c.json({ id: r.id, requestNo: r.request_no, renoReview }, 200);
};

export const myRequestsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const userId = (c.get('staff') as Staff).userId;
  const rows = (await allRows<ReqRow>((f, t) => sb.from('payment_requests').select(REQ_COLS).eq('company_id', co.companyId).eq('requester_user_id', userId).order('id').range(f, t)))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return c.json({ requests: await withTargetLabels(sb, co.companyId, await views(sb, co.companyId, rows)) });
};

export const withdrawRequestHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const { data: r } = await sb.from('payment_requests').select('id, status').eq('company_id', co.companyId).eq('id', c.req.param('id')).eq('requester_user_id', (c.get('staff') as Staff).userId).maybeSingle();
  if (!r) return c.json({ error: 'not_found' }, 404);
  const bill = await liveBillOf(sb, r.id);
  if (bill) return billRefusal(c, bill);
  const refused = () => c.json({ error: 'cannot_withdraw', message: 'Finance has started paying this request.' }, 409);
  const from = r.status === 'RENO_REVIEW' ? 'RENO_REVIEW' : 'SUBMITTED';
  if (!(await claimRequest(sb, r.id, from, { status: 'WITHDRAWN' }))) return refused();
  /* Claimed; a voucher made in the meantime wins, and the request goes back. */
  if (live(await vouchersOf(sb, co.companyId, r.id)).length > 0) { await claimRequest(sb, r.id, 'WITHDRAWN', { status: from }); return refused(); }
  await syncUtilityCostBestEffort(sb, r.id);
  return c.json({ ok: true });
};

export const myRequestFileHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const { data: request } = await sb.from('payment_requests').select('id').eq('company_id', co.companyId).eq('id', c.req.param('id')).eq('requester_user_id', (c.get('staff') as Staff).userId).maybeSingle();
  if (!request) return c.json({ error: 'not_found' }, 404);
  const { data: file } = await sb.from('payment_request_files').select('r2_key, file_name, mime').eq('request_id', request.id).eq('id', c.req.param('fileId')).maybeSingle();
  const stored = file ? await c.env?.SLIPS?.get(file.r2_key) : null;
  if (!file || !stored) return c.json({ error: 'not_found' }, 404);
  return fileResponse(stored, file.file_name, file.mime);
};

/** The files finance attached to this request's payment vouchers (the bank slip, the receipt), for its asker to open
 *  from My claims once paid (staff, 24 Dec 2026: "after payment, how do we get the receipt?"). A voucher's files are
 *  scm.acc_pv_files (routes/pv-files.ts, bytes in SLIPS). The papers copied onto the voucher when it was made are left
 *  out: the asker's own (under Papers already) and, on a voucher that pays several requests or claims, everyone else's
 *  too, which are not this asker's to see (found in QC of walk W5-7, 26 Dec 2026). Only a posted voucher's files are proof of payment: a draft's
 *  are finance's working papers (walk W5-7, 26 Dec 2026: a draft voucher's file read "Payment proof from finance"
 *  while the request still waited for payment). */
type PaidFile = { id: string; pv_id: string; file_name: string; mime: string; file_key: string; created_at: string; pvNumber: string };
type PaidRef = { payment_request_id: string | null; staff_receipt_id: string | null };
type Paper = { file_name: string; mime: string };
export const proofVouchers = <T extends { status: string }>(pvs: readonly T[]): T[] => pvs.filter((p) => p.status === 'POSTED');
async function paidFilesOf(c: Ctx, companyId: number): Promise<PaidFile[] | Response> {
  const sb = c.get('supabase');
  const { data: request } = await sb.from('payment_requests').select('id').eq('company_id', companyId).eq('id', c.req.param('id')).eq('requester_user_id', (c.get('staff') as Staff).userId).maybeSingle();
  if (!request) return c.json({ error: 'not_found' }, 404);
  const pvs = proofVouchers(await vouchersOf(sb, companyId, request.id));
  if (pvs.length === 0) return [];
  const { data: files, error } = await sb.from('acc_pv_files').select('id, pv_id, file_name, mime, file_key, created_at').eq('company_id', companyId).in('pv_id', pvs.map((p) => p.id)).order('sort_no');
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  /* Every request and claim these vouchers pay, by the voucher head and by its lines: copyPapers put each one's papers
     on the voucher, and a copy keeps the paper's name and type. */
  const pvIds = pvs.map((p) => p.id);
  const [{ data: heads }, { data: lineRefs }] = await Promise.all([
    sb.from('payment_vouchers').select('payment_request_id, staff_receipt_id').eq('company_id', companyId).in('id', pvIds),
    sb.from('payment_voucher_lines').select('payment_request_id, staff_receipt_id').in('pv_id', pvIds),
  ]);
  const refs = [...((heads ?? []) as PaidRef[]), ...((lineRefs ?? []) as PaidRef[])];
  const requestIds = [...new Set([request.id, ...refs.map((r) => r.payment_request_id)].filter((id): id is string => !!id))];
  const receiptIds = [...new Set(refs.map((r) => r.staff_receipt_id).filter((id): id is string => !!id))];
  const [{ data: requestPapers }, receiptPapers] = await Promise.all([
    sb.from('payment_request_files').select('file_name, mime').in('request_id', requestIds),
    receiptIds.length ? sb.from('staff_receipt_files').select('file_name, mime').in('receipt_id', receiptIds) : Promise.resolve({ data: [] }),
  ]);
  const papers = [...((requestPapers ?? []) as Paper[]), ...(((receiptPapers as { data: Paper[] | null }).data ?? []) as Paper[])];
  const asked = new Set(papers.map((f) => `${f.file_name}|${f.mime}`));
  const numberOf = new Map(pvs.map((p) => [p.id, p.pv_number]));
  return ((files ?? []) as Array<Omit<PaidFile, 'pvNumber'>>)
    .filter((f) => !asked.has(`${f.file_name}|${f.mime}`))
    .map((f) => ({ ...f, pvNumber: numberOf.get(f.pv_id) ?? '' }));
}

export const myRequestPaidFilesHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const got = await paidFilesOf(c, co.companyId);
  if (got instanceof Response) return got;
  return c.json({ files: got.map((f) => ({ id: f.id, name: f.file_name, mime: f.mime, pvNumber: f.pvNumber, at: f.created_at })) });
};

export const myRequestPaidFileHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const got = await paidFilesOf(c, co.companyId);
  if (got instanceof Response) return got;
  const file = got.find((f) => f.id === c.req.param('fileId'));
  const stored = file ? await c.env?.SLIPS?.get(file.file_key) : null;
  if (!file || !stored) return c.json({ error: 'not_found' }, 404);
  return fileResponse(stored, file.file_name, file.mime);
};

/** Adds the staff request routes to the claims router. */
export function myRequestRoutes(r: { get: (p: string, h: (c: Ctx) => Promise<Response>) => unknown; post: (p: string, h: (c: Ctx) => Promise<Response>) => unknown }) {
  r.post('/requests', submitRequestHandler);
  r.get('/requests', myRequestsHandler);
  r.get('/requests/:id/files/:fileId', myRequestFileHandler);
  r.get('/requests/:id/paid-files', myRequestPaidFilesHandler);
  r.get('/requests/:id/paid-files/:fileId', myRequestPaidFileHandler);
  r.post('/requests/:id/withdraw', withdrawRequestHandler);
  r.post('/requests/:id/resubmit', resubmitRequestHandler);
  r.post('/requests/:id/balance', balanceRequestHandler);
  revisionRoutes(r);
}

async function loadRequest(c: Ctx, companyId: number): Promise<ReqRow | null> {
  const { data } = await c.get('supabase').from('payment_requests').select(REQ_COLS).eq('company_id', companyId).eq('id', c.req.param('id')).maybeSingle();
  return (data as ReqRow | null) ?? null;
}

export const listRequestsHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const status = String(c.req.query('status') ?? '');
  const type = String(c.req.query('type') ?? '');
  const id = String(c.req.query('id') ?? '');
  const all = await allRows<ReqRow>((f, t) => {
    let q = sb.from('payment_requests').select(REQ_COLS).eq('company_id', co.companyId);
    if (status) q = q.eq('status', status);
    if (type) q = q.eq('type', type);
    if (id) q = q.eq('id', id);
    return q.order('id').range(f, t);
  });
  /* Waiting first, oldest first; the rest newest first. */
  const waiting = (s: string) => (OPEN.has(s) ? 0 : 1);
  const rows = all.sort((a, b) => waiting(a.status) - waiting(b.status) || (waiting(a.status) === 0 ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at)));
  /* Each line names its unit, job or project, as on My claims (chew, 20 Nov 2026: finance sees which unit a bill is for). */
  const [shown, due] = await Promise.all([views(sb, co.companyId, rows).then(v => withTargetLabels(sb, co.companyId, v)), topUpsDue(sb, co.companyId, rows)]);
  /* A petty cash top-up carries what the float needs now (petty-cash-topup.ts). */
  return c.json({ requests: shown.map(r => ({ ...r, topUp: due.get(r.id) ?? null })) });
};

/** POST /accounting/payment-requests/:id/voucher { bankAccountCode, accounts?, debitAccountCode? } — Make voucher on one
 *  request: an ordinary voucher, each line on the account finance chose (chew, 16 Nov 2026: the first of the two ways; the
 *  other is an AP invoice, paid on the Payment voucher page). The same as ticking one request (combined-voucher.ts). */
export const requestVoucherHandler = async (c: Ctx): Promise<Response> => {
  const b = (await bodyOf(c)) ?? {};
  const accounts = b.accounts && typeof b.accounts === 'object' ? Object.fromEntries(Object.entries(b.accounts as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')])) : {};
  return makeCombinedVoucher(c, {
    requestIds: [String(c.req.param('id'))], receiptIds: [], bankAccountCode: String(b.bankAccountCode ?? ''), accounts,
    fallbackAccount: b.debitAccountCode ? String(b.debitAccountCode) : undefined,
  });
};

/** PUT /accounting/payment-requests/:id/recoveries { unitId, amountSen | null } — finance sets or clears what a unit's
 *  owner pays back on a request (chew, 20 Nov 2026), until it is paid: once PAID the owner is charged (0352), and a
 *  charge made is changed on the owner's statement instead. The unit is one of the request's lines'. */
export const setRecoveryHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const b = await bodyOf(c);
  const unitId = typeof b?.unitId === 'string' ? b.unitId : '';
  const amount = b?.amountSen == null ? null : Number(b.amountSen);
  if (!unitId) return c.json({ error: 'validation', message: 'Pick the unit.' }, 422);
  if (amount != null && !(Number.isInteger(amount) && amount > 0)) return c.json({ error: 'validation', message: 'Enter what the owner pays back, more than RM 0.00.' }, 422);
  const { data: r } = await sb.from('payment_requests').select('id, request_no, status').eq('company_id', co.companyId).eq('id', c.req.param('id')).maybeSingle();
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (!['SUBMITTED', 'PART_PAID', 'WITHDRAWN', 'REJECTED'].includes(String(r.status))) {
    return c.json({ error: 'not_open', message: `${r.request_no} is ${String(r.status).toLowerCase()}: what the owner pays back is changed on the owner's statement now.` }, 409);
  }
  /* A maintenance job's line is the job's Who pays' (chew, 21 Nov 2026): only the unit's other lines count. */
  const { data: ls } = await sb.from('payment_request_lines').select('unit_id, amount_sen, maintenance_issue_id').eq('request_id', r.id);
  const onUnit = ((ls ?? []) as Array<{ unit_id: string | null; amount_sen: number; maintenance_issue_id: string | null }>)
    .filter(l => l.unit_id === unitId && !l.maintenance_issue_id).reduce((n, l) => n + Number(l.amount_sen), 0);
  if (!onUnit) return c.json({ error: 'validation', message: 'That unit is not on this request, or only for a maintenance job (its Who pays decides).' }, 422);
  if (amount != null && amount > onUnit) return c.json({ error: 'validation', message: 'The owner pays back no more than the request pays for the unit.' }, 422);
  const { data: had } = await sb.from('payment_request_recoveries').select('adjustment_id').eq('request_id', r.id).eq('unit_id', unitId).maybeSingle();
  if ((had as { adjustment_id?: string | null } | null)?.adjustment_id) return c.json({ error: 'charged', message: 'The owner is already charged for this. Change it on the owner\'s statement.' }, 409);
  const res = amount == null
    ? await sb.from('payment_request_recoveries').delete().eq('request_id', r.id).eq('unit_id', unitId)
    : await sb.from('payment_request_recoveries').upsert({ request_id: r.id, unit_id: unitId, amount_sen: amount, set_by: (c.get('staff') as Staff | undefined)?.userId ?? null, set_at: new Date().toISOString() }, { onConflict: 'request_id,unit_id' });
  if (res.error) return c.json({ error: 'save_failed', reason: res.error.message }, 500);
  return c.json({ ok: true, unitId, amountSen: amount });
};

export const rejectRequestHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const reason = String((await bodyOf(c))?.reason ?? '').trim();
  if (!reason) return c.json({ error: 'reason_required', message: 'Say why the request is rejected.' }, 422);
  const sb = c.get('supabase');
  const r = await loadRequest(c, co.companyId);
  if (!r) return c.json({ error: 'not_found' }, 404);
  const bill = await liveBillOf(sb, r.id);
  if (bill) return billRefusal(c, bill);
  const refused = () => c.json({ error: 'not_open', message: 'Only a request with no voucher can be rejected.' }, 409);
  if (!(await claimRequest(sb, r.id, 'SUBMITTED', { status: 'REJECTED', reason: reason.slice(0, 500), decided_by: who(c), decided_at: now() }))) return refused();
  if (live(await vouchersOf(sb, co.companyId, r.id)).length > 0) {
    await claimRequest(sb, r.id, 'REJECTED', { status: 'SUBMITTED', reason: null, decided_by: null, decided_at: null });
    return refused();
  }
  /* Turned back: a utility bill's cost goes, from the month it was in (utility-accrual.ts). */
  await syncUtilityCostBestEffort(sb, r.id);
  return c.json({ ok: true });
};

export const closeRequestHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, FULL_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const reason = String((await bodyOf(c))?.reason ?? '').trim();
  if (!reason) return c.json({ error: 'reason_required', message: 'Say why the request is closed short.' }, 422);
  const sb = c.get('supabase');
  const r = await loadRequest(c, co.companyId);
  if (!r) return c.json({ error: 'not_found' }, 404);
  /* A voucher already submitted for approval is cancelled on the voucher screen first, with its own trail. */
  const mine = await vouchersOf(sb, co.companyId, r.id);
  const inApproval = mine.find(p => p.status === 'DRAFT' && !!p.submitted_at);
  if (inApproval) return c.json({ error: 'voucher_in_approval', message: `Voucher ${inApproval.pv_number} is in approval. Cancel it first.` }, 409);
  /* A draft paying other requests or claims too is theirs as well: cancelled on the voucher screen, not from here. */
  const shared = mine.find(p => p.status === 'DRAFT' && p.payment_request_id !== r.id);
  if (shared) return c.json({ error: 'voucher_shared', message: `Voucher ${shared.pv_number} also pays other requests. Cancel it on the voucher screen first.` }, 409);
  if (!(await claimRequest(sb, r.id, 'PART_PAID', { status: 'CLOSED', reason: reason.slice(0, 500), decided_by: who(c), decided_at: now() }))) {
    return c.json({ error: 'not_part_paid', message: 'Only a part-paid request can be closed.' }, 409);
  }
  /* What was being prepared for it goes too: a closed request pays nothing more. */
  for (const p of await vouchersOf(sb, co.companyId, r.id)) if (p.status === 'DRAFT') await dropDraft(sb, p.id);
  return c.json({ ok: true });
};

export const linkSupplierHandler = async (c: Ctx): Promise<Response> => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return forbid(c);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const supplierId = String((await bodyOf(c))?.supplierId ?? '').trim();
  const sb = c.get('supabase');
  const r = await loadRequest(c, co.companyId);
  if (!r) return c.json({ error: 'not_found' }, 404);
  if (!OPEN.has(r.status)) return c.json({ error: 'not_open', message: 'This request is no longer waiting for payment.' }, 409);
  const bill = await liveBillOf(sb, r.id);
  if (bill) return billRefusal(c, bill);
  if (live(await vouchersOf(sb, co.companyId, r.id)).length > 0) return c.json({ error: 'voucher_exists', message: 'A voucher already pays this request; cancel it before changing the supplier.' }, 409);
  const { data: s } = supplierId ? await sb.from('suppliers').select('id, name').eq('company_id', co.companyId).eq('id', supplierId).maybeSingle() : { data: null };
  if (!s) return c.json({ error: 'validation', message: 'Choose a supplier on the list.' }, 422);
  const { error } = await sb.from('payment_requests').update({ supplier_id: s.id, payee_name: s.name, payee_to_check: false, updated_at: now() }).eq('id', r.id);
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  return c.json({ ok: true });
};

export const requestFileHandler = async (c: Ctx): Promise<Response> => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const r = await loadRequest(c, co.companyId);
  if (!r) return c.json({ error: 'not_found' }, 404);
  const { data: f } = await c.get('supabase').from('payment_request_files').select('r2_key, file_name, mime').eq('request_id', r.id).eq('id', c.req.param('fileId')).maybeSingle();
  const obj = f ? await c.env?.SLIPS?.get(f.r2_key) : null;
  if (!f || !obj) return c.json({ error: 'not_found' }, 404);
  return fileResponse(obj, f.file_name, f.mime);
};
