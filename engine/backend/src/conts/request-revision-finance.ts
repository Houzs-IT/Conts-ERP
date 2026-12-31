// Conts only (not part of Houzs's code): finance's side of a revised quotation or invoice (request-revisions.ts), the
// Revised documents tab of Payment requests.
//   GET  /accounting/request-revisions                       those waiting, then the ones decided, newest first
//   GET  /accounting/request-revisions/:id                   one, with what accepting it would touch
//   GET  /accounting/request-revisions/:id/files/:fileId     one of its papers, or of the document it replaces
//   POST /accounting/request-revisions/:id/read              read both papers
//   POST /accounting/request-revisions/:id/accept            { lines, newTotalSen, projectId?, apInvoiceId?, invoiceNumber? }
//   POST /accounting/request-revisions/:id/reject            { reason } -> RETURNED
// Accepting, all of it together or none: the bill takes the lines and the new total, only the difference is booked, dated
// today (ap-invoice-change.ts), what was paid beyond the new total becomes a supplier credit note, an unpaid deposit
// takes its share of the new total, and the balance asked for takes what is left.
import { apControlOf, bookedTags, resolveRoles, splitByDepartment, isDepartment, DEFAULT_DEPARTMENT, type RoleCodes, type OwnUse, type RuleLine } from '../acc/rules';
import { insertCreditNote, postCreditNote } from '../acc/credit-notes';
import { postJournal } from '../acc/engine';
import { ledgerEditSide } from '../acc/ledger-settings';
import { companyDocPrefix, requireActiveCompanyId } from '../scm/lib/companyScope';
import { duplicateBillRefusal, findDuplicateSupplierBill } from '../scm/lib/duplicate-supplier-bill';
import { fieldChange } from '../scm/lib/entity-audit';
import { hasHouzsPerm } from '../scm/lib/houzs-perms';
import { todayMyt } from '../scm/lib/my-time';
import { deferScmAfterCommit, runScmPgCommand } from '../scm/lib/pg-supabase-transaction';
import { HEADER, LINE, checkAddedLines, loadInvoice, loadSupplier } from '../scm/routes/ap-invoices';
import { fmtSen } from '../scm/shared/format';
import { changeBill, depositOf, depositShare, differences, nextChangeNo, noteWithTotal, type BookedLine, type PaperLine } from './ap-invoice-change';
import { openTrail } from './books-history';
import { billDraftVouchers } from './finance-waiting';
import { formalInvoiceBookedBestEffort } from './formal-invoice';
import { formalInvoiceFilesBestEffort } from './formal-invoice-files';
import { copyPapers, toBill } from './copy-papers';
import { ownUseOf } from './own-use';
import { spreadSen } from './payment-requests';
import { EDIT_KEY } from './petty-cash-routes';
import { allRows, inChunks } from './petty-cash-store';
import { afterBillSavedBestEffort, balanceLine, balanceNote } from './request-ap-invoice';
import { splitBillsOf } from './request-bills';
import { failed, loadRevision, projectNamesOf, readAndShow, returnRevision, revisionDetail, sendRevisionPaper, REVISION_BILL, type RevisionBill, type RevisionLoaded } from './request-revision-review';
import { REVISION_COLS, bodyOf, kindWord, revisionView, type RevisionRow } from './request-revisions';
import { requestPayments } from './request-vouchers';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;
type Db = any;
const now = (): string => new Date().toISOString();

type BillReq = {
  id: string; request_no: string; type: string; status: string; amount_sen: number; note: string | null; parent_request_id: string | null; ap_paid_before_sen: number | null;
  asked_lines: unknown; asked_amount_sen: number | null; created_at: string;
};
export type Affected = {
  /** The deposit nobody has paid yet, and the newest balance asked for. */
  deposit: BillReq | null; balance: BillReq | null; parent: BillReq | null;
  /** Vouchers not posted yet that pay the bill or these requests, for the old amount. */
  drafts: string[];
  /** Paid so far: on the bill, or by the deposit's own voucher not knocked off yet. */
  paidSen: number;
};
const LIVE_BALANCE = new Set(['SUBMITTED', 'PART_PAID', 'PAID']);

/** The requests paid through a bill that follow its new total, and what already pays them. */
export async function affectedBy(sb: Db, bill: RevisionBill, requestId: string): Promise<Affected> {
  const { data, error } = await sb.from('payment_requests')
    .select('id, request_no, type, status, amount_sen, note, parent_request_id, ap_paid_before_sen, asked_lines, asked_amount_sen, created_at').eq('ap_invoice_id', bill.id);
  if (error) throw new Error(error.message);
  const reqs = (data ?? []) as BillReq[];
  const parent = reqs.find((q) => q.id === requestId) ?? null;
  const balance = reqs.filter((q) => q.parent_request_id && LIVE_BALANCE.has(q.status)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  const [pays, onBill] = await Promise.all([requestPayments(sb, reqs.map((q) => q.id)), billDraftVouchers(sb, [bill.id])]);
  const drafts = new Set((onBill.get(bill.id) ?? []).map((v) => v.pvNumber));
  for (const q of reqs) for (const v of pays.vouchers.get(q.id) ?? []) if (v.status === 'DRAFT') drafts.add(v.pv_number);
  const deposits = reqs.filter((q) => q.type === 'DEPOSIT')
    .reduce((n, q) => n + (pays.lines.get(q.id) ?? []).filter((l) => l.pv.status === 'POSTED').reduce((s, l) => s + Number(l.amount_sen), 0), 0);
  return {
    parent, balance, drafts: [...drafts].sort(), deposit: parent?.type === 'DEPOSIT' && parent.status === 'SUBMITTED' ? parent : null,
    paidSen: Math.max(Number(bill.paid_sen ?? 0), deposits),
  };
}

/** Why the drafted vouchers stop this change, or null. More to pay on a balance leaves a draft for less, which is only paid
 *  short; less to pay, or a deposit that changes, would be paid wrongly. */
export const draftProblem = (a: Pick<Affected, 'drafts' | 'deposit'>, up: boolean): string | null =>
  a.drafts.length === 0 || (up && !a.deposit) ? null
    : `${a.drafts.join(', ')} is drafted for the old amount. Cancel it first, so the wrong amount is not paid.`;

const guard = (c: Ctx): { sb: Db; companyId: number } | Response => {
  if (!hasHouzsPerm(c, EDIT_KEY)) return c.json({ error: 'forbidden', message: "You don't have permission to do this." }, 403);
  const co = requireActiveCompanyId(c);
  return co.ok ? { sb: c.get('supabase'), companyId: co.companyId } : c.json(co.refusal, 409);
};

export const listRevisionsHandler = async (c: Ctx): Promise<Response> => {
  const g = guard(c);
  if (g instanceof Response) return g;
  try {
    const read = (status: string[], most?: number): Promise<RevisionRow[]> => {
      const q = (f: number, t: number) => g.sb.from('payment_request_revisions').select(REVISION_COLS).eq('company_id', g.companyId).in('status', status).order('sent_at', { ascending: false }).order('id').range(f, t);
      return most ? q(0, most - 1).then((r: { data: unknown; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return (r.data ?? []) as RevisionRow[]; }) : allRows<RevisionRow>(q);
    };
    const [waiting, done] = await Promise.all([read(['REVIEW', 'FINANCE']), read(['ACCEPTED', 'RETURNED'], 200)]);
    const rank = (r: RevisionRow) => (r.status === 'FINANCE' ? 0 : r.status === 'REVIEW' ? 1 : 2);
    const rows = [...waiting.sort((a, b) => a.sent_at.localeCompare(b.sent_at)), ...done].sort((a, b) => rank(a) - rank(b));
    const [reqs, bills, projects] = await Promise.all([
      inChunks<{ id: string; request_no: string; payee_name: string; amount_sen: number; type: string; status: string; note: string | null }>([...new Set(rows.map((r) => r.request_id))], (part, f, t) =>
        g.sb.from('payment_requests').select('id, request_no, payee_name, amount_sen, type, status, note').in('id', part).order('id').range(f, t)),
      inChunks<RevisionBill>([...new Set(rows.map((r) => r.ap_invoice_id))], (part, f, t) => g.sb.from('ap_invoices').select(REVISION_BILL).in('id', part).order('id').range(f, t)),
      projectNamesOf(g.sb, g.companyId, [...new Set(rows.map((r) => r.request_id))]),
    ]);
    return c.json({
      revisions: rows.map((r) => {
        const q = reqs.find((x) => x.id === r.request_id), b = bills.find((x) => x.id === r.ap_invoice_id);
        const open = r.status === 'REVIEW' || r.status === 'FINANCE';
        return {
          ...revisionView(r), requestNo: q?.request_no ?? '', supplierName: q?.payee_name ?? '', project: projects.get(r.request_id) ?? '',
          invoiceNumber: b?.invoice_number ?? '', paidSen: Number(b?.paid_sen ?? 0),
          oldTotalSen: open && b ? Number(b.total_sen) : Number(r.old_total_sen),
          /* The deposit nobody has paid: what it is now, and what it becomes. */
          deposit: open && q?.type === 'DEPOSIT' && q.status === 'SUBMITTED' && b
            ? { amountSen: Number(q.amount_sen), newSen: depositOf({ note: q.note, amountSen: Number(q.amount_sen) }, Number(b.total_sen), Number(r.new_total_sen)) } : null,
          result: r.accepted_result,
        };
      }),
    });
  } catch (e) { return failed(c, e); }
};

const step = (run: (c: Ctx, x: RevisionLoaded & { sb: Db; companyId: number }) => Promise<Response>, waiting: boolean) => async (c: Ctx): Promise<Response> => {
  const g = guard(c);
  if (g instanceof Response) return g;
  try {
    const x = await loadRevision(g.sb, g.companyId, String(c.req.param('id')));
    if (!x) return c.json({ error: 'not_found', message: 'That revised document was not found.' }, 404);
    if (waiting && x.rev.status !== 'FINANCE') return c.json({ error: 'not_waiting', message: x.rev.status === 'REVIEW' ? 'It is still with the reviewer.' : 'This revised document was already dealt with. Open the list again.' }, 409);
    return await run(c, { ...x, ...g });
  } catch (e) { return failed(c, e); }
};

export const revisionDetailHandler = step(async (c, x) => {
  const a = await affectedBy(x.sb, x.bill, x.rev.request_id);
  const parts = (await splitBillsOf(x.sb, [x.rev.request_id])).get(x.rev.request_id) ?? [];
  const old = Number(x.bill.total_sen);
  return c.json({
    revision: await revisionDetail(x.sb, x.companyId, x),
    affects: {
      paidSen: a.paidSen, drafts: a.drafts,
      deposit: a.deposit && { requestNo: a.deposit.request_no, amountSen: Number(a.deposit.amount_sen), share: depositShare({ note: a.deposit.note, amountSen: Number(a.deposit.amount_sen) }, old) },
      balance: a.balance && { requestNo: a.balance.request_no, amountSen: Number(a.balance.amount_sen), status: a.balance.status, beforeSen: Number(a.balance.ap_paid_before_sen ?? 0) },
    },
    bills: parts.map((p) => ({ id: p.id, invoiceNumber: p.invoice_number, totalSen: Number(p.total_sen) })),
    result: x.rev.accepted_result,
  });
}, false);
export const revisionFileHandler = step((c, x) => sendRevisionPaper(c, x.sb, x), false);
export const readRevisionHandler = step((c, x) => readAndShow(c, x.sb, x.companyId, x), true);
export const rejectRevisionHandler = step((c, x) => returnRevision(c, x.sb, x, 'FINANCE', byOf(c)), true);
const byOf = (c: Ctx): string => String(c.get('houzsUser')?.name ?? c.get('houzsUser')?.email ?? 'finance').slice(0, 200);

/** The ledger entry of a change: each line's own account by what it moved, the supplier's by what is owed more or less. */
export function changeEntry(roles: RoleCodes, docNo: string, supplier: { code: string | null; name: string | null }, moved: readonly BookedLine[], own: OwnUse): RuleLine[] {
  const costs = moved.map((l) => ({
    sen: Number(l.amount_sen), accountCode: l.debit_account_code, notes: l.description ?? `Change on AP invoice ${docNo}`, projectId: l.project_id,
    ...bookedTags({ department: isDepartment(l.department) ? l.department : DEFAULT_DEPARTMENT, unitId: l.unit_id, subDepartmentId: l.sub_department_id }, own),
  }));
  return [
    ...costs.map(({ sen, ...l }) => ({ ...l, debitSen: Math.max(0, sen), creditSen: Math.max(0, -sen), partyType: null, partyCode: null, partyName: null })),
    ...splitByDepartment(costs).filter((p) => p.sen !== 0).map((p) => ({
      accountCode: apControlOf(roles, supplier), debitSen: Math.max(0, -p.sen), creditSen: Math.max(0, p.sen),
      partyType: 'SUPPLIER', partyCode: supplier.code, partyName: supplier.name, notes: `Change on AP invoice ${docNo}`, department: p.department,
    })),
  ];
}

/** The lines finance checked, or what is wrong with them. */
function paperLines(raw: unknown, oldTotal: number, newTotal: number): PaperLine[] | string {
  const arr = Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
  if (arr.length === 0 || arr.length > 200) return 'Add the lines that changed.';
  const lines = arr.map((l) => ({ description: String(l.description ?? '').trim().slice(0, 200), oldSen: Number(l.oldSen), newSen: Number(l.newSen), accountCode: String(l.accountCode ?? '').trim() }));
  if (lines.some((l) => !Number.isSafeInteger(l.oldSen) || !Number.isSafeInteger(l.newSen))) return 'An amount on a line is not a number.';
  const changed = lines.filter((l) => l.oldSen !== l.newSen);
  if (lines.reduce((n, l) => n + l.oldSen, 0) !== oldTotal) return 'The old lines do not add up to the old total. Correct them.';
  if (lines.reduce((n, l) => n + l.newSen, 0) !== newTotal) return 'The new lines do not add up to the new total. Correct them.';
  if (changed.length === 0) return 'Nothing has changed.';
  if (changed.some((l) => !l.description)) return 'Give every changed line a description.';
  if (changed.some((l) => !l.accountCode)) return 'Choose the account for every changed line.';
  return changed;
}

/** One request's amount and lines moved to what the new total asks; what was first asked is kept the first time. */
async function askNow(tx: Db, q: BillReq, amountSen: number, note: string | null, lines: Array<Record<string, any>>): Promise<string | null> {
  const asWas = { status: q.status, amountSen: Number(q.amount_sen) };
  const { data: had, error } = await tx.from('payment_request_lines').select('*').eq('request_id', q.id);
  if (error) return error.message;
  const old = ((had ?? []) as Array<Record<string, any>>).sort((a, b) => a.sort - b.sort);
  const patch: Record<string, unknown> = { amount_sen: amountSen, note, updated_at: now() };
  if (q.asked_lines == null) {
    patch.asked_lines = old.map((h) => ({ department: h.department, subDepartmentId: h.sub_department_id ?? null, unitId: h.unit_id, maintenanceIssueId: h.maintenance_issue_id,
      projectId: h.project_id, amountSen: Number(h.amount_sen), description: h.description }));
    patch.asked_amount_sen = Number(q.amount_sen);
  }
  const base = lines.length ? lines : old.map((h) => ({ ...h, amountSen: Number(h.amount_sen) }));
  const gone = await tx.from('payment_request_lines').delete().eq('request_id', q.id);
  if (gone.error) return gone.error.message;
  const ins = await tx.from('payment_request_lines').insert(spreadSen(base as Array<{ amountSen: number } & Record<string, any>>, amountSen).map((l, i) => ({
    id: crypto.randomUUID(), request_id: q.id, department: l.department ?? 'supply', sub_department_id: l.sub_department_id ?? null, unit_id: l.unit_id ?? null,
    maintenance_issue_id: l.maintenance_issue_id ?? null, project_id: l.project_id ?? null, account_code: l.account_code ?? null, amount_sen: l.amountSen, description: l.description ?? null, sort: i,
  })));
  if (ins.error) return ins.error.message;
  /* Only as it was read: one paid or changed since then makes this refuse. */
  const { data: mine, error: uErr } = await tx.from('payment_requests').update(patch).eq('id', q.id).eq('status', asWas.status).eq('amount_sen', asWas.amountSen).select('id');
  return uErr ? uErr.message : ((mine ?? []) as unknown[]).length === 0 ? 'the request changed just now' : null;
}

export const acceptRevisionHandler = step(async (c, x) => {
  const { sb, companyId, rev } = x;
  const b = (await bodyOf(c)) ?? {};
  const invalid = (message: string) => c.json({ error: 'validation', message }, 422);
  /* A request split into two bills: finance says which one the document is for. */
  const parts = (await splitBillsOf(sb, [rev.request_id])).get(rev.request_id) ?? [];
  const billId = parts.some((p) => p.id === b.apInvoiceId) ? String(b.apInvoiceId) : rev.ap_invoice_id;
  const found = await loadInvoice(c, billId);
  if ('resp' in found) return found.resp;
  const bill = found.inv, billNo = String(bill.invoice_number);
  if (bill.status === 'CANCELLED') return c.json({ error: 'bill_cancelled', message: `${billNo} is cancelled. Send this back to the requester.` }, 409);
  if (bill.owner_month != null) return c.json({ error: 'follows_unit_report', message: `${billNo} follows the Unit report and is not changed here.` }, 409);
  const oldTotal = Number(bill.total_sen), paid = Number(bill.paid_sen ?? 0), newTotal = Number(b.newTotalSen);
  if (!Number.isSafeInteger(newTotal) || newTotal <= 0) return invalid('Enter the new total.');
  const isInvoice = rev.kind === 'INVOICE', wasQuotation = bill.provisional === true;
  if (newTotal === oldTotal) return invalid(`The total is still ${fmtSen(oldTotal)}, so there is nothing to change.`);
  const changed = paperLines(b.lines, oldTotal, newTotal);
  if (typeof changed === 'string') return invalid(changed);

  const { data: lineRows, error: lErr } = await sb.from('ap_invoice_lines').select(LINE).eq('company_id', companyId).eq('invoice_id', billId).order('line_no');
  if (lErr) throw new Error(lErr.message);
  const had = (lineRows ?? []) as BookedLine[];
  const projects = [...new Set(had.map((l) => l.project_id))];
  const project = b.projectId === undefined ? (projects.length === 1 ? projects[0]! : null) : b.projectId === null ? null : Number(b.projectId);
  if (project !== null && !Number.isSafeInteger(project)) return invalid('Choose the project from the list.');
  const next = changeBill({ lines: had, paidSen: paid }, differences(changed, project), newTotal);
  if (!next.ok) return invalid(next.message);
  /* What is new on the bill is checked as a bill's line is: its account, project, team, and the unit's contract. */
  const refused = await checkAddedLines(c, companyId, String(bill.invoice_date), next.entry.filter((l) => l.amount_sen > 0));
  if (refused) return refused;

  const a = await affectedBy(sb, bill as RevisionBill, rev.request_id);
  const stop = draftProblem(a, newTotal > oldTotal);
  if (stop) return c.json({ error: 'voucher_drafted', message: stop }, 409);
  /* An earlier one below what was paid left a credit note beside this bill: the difference from here would count it twice. */
  const { data: earlier, error: eErr } = await sb.from('payment_request_revisions').select('accepted_result').eq('ap_invoice_id', billId).eq('status', 'ACCEPTED');
  if (eErr) throw new Error(eErr.message);
  const noteNos = ((earlier ?? []) as Array<{ accepted_result: { creditNoteNo?: string | null } | null }>).flatMap((r) => r.accepted_result?.creditNoteNo ?? []);
  if (noteNos.length > 0) {
    const { data: notes, error: nErr } = await sb.from('acc_credit_notes').select('note_number, status').eq('company_id', companyId).in('note_number', noteNos);
    if (nErr) throw new Error(nErr.message);
    const live = ((notes ?? []) as Array<{ note_number: string; status: string }>).filter((n) => n.status !== 'CANCELLED').map((n) => n.note_number);
    if (live.length > 0) return c.json({ error: 'credit_note', message: `${live.join(', ')} was made when an earlier revised document came below what was paid on ${billNo}. Cancel that credit note first, so it is not counted twice.` }, 409);
  }
  const sup = await loadSupplier(c, String(bill.supplier_id));
  if ('resp' in sup) return sup.resp;
  const ref = isInvoice ? String(b.invoiceNumber ?? '').trim().toUpperCase().slice(0, 80) || null : null;
  if (isInvoice && ref) {
    const dup = await findDuplicateSupplierBill(sb, 'ap_invoices', { companyId, supplierId: String(bill.supplier_id), ref, excludeId: billId, quotation: false });
    if (!dup.ok) throw new Error(dup.reason);
    if (dup.duplicate) return c.json(duplicateBillRefusal(ref, dup.duplicate), 409);
  }
  const today = todayMyt(), by = byOf(c), posted = bill.status !== 'DRAFT';
  if (posted) {
    /* Its own entry must be in the ledger for a difference to stand beside it (or before the books start). */
    const side = await ledgerEditSide(sb, companyId, String(bill.invoice_date).slice(0, 10), String(bill.invoice_date).slice(0, 10));
    if (!side.ok) throw new Error(side.error);
    const { data: je, error: jErr } = await sb.from('journal_entries').select('id, reversed').eq('company_id', companyId).eq('source_type', 'API').eq('source_doc_no', billNo).eq('posted', true);
    if (jErr) throw new Error(jErr.message);
    if (side.side === 'after' && !((je ?? []) as Array<{ reversed: boolean | null }>).some((j) => !j.reversed)) return c.json({ error: 'not_in_ledger', message: `${billNo} has no entry in the ledger yet. Open it and post it first.` }, 409);
  }
  const trail = await openTrail(c, 'AP_INVOICE', 'UPDATE', companyId, billId);
  if ('resp' in trail) return trail.resp;

  const word = `Revised ${kindWord(rev.kind)}`;
  const saved = await runScmPgCommand(c, async (tx: Db) => {
    const fail = (what: string, reason: unknown) => c.json({ error: 'save_failed', message: `${what} Nothing was changed. Try again.`, reason: String(reason ?? '') }, 500);
    const lines = await tx.from('ap_invoice_lines').delete().eq('company_id', companyId).eq('invoice_id', billId);
    if (lines.error) return fail('The lines were not saved.', lines.error.message);
    const put = await tx.from('ap_invoice_lines').insert(next.lines.map((l, i) => ({
      company_id: companyId, invoice_id: billId, line_no: i + 1, description: l.description, debit_account_code: l.debit_account_code, amount_sen: l.amount_sen,
      department: l.department ?? DEFAULT_DEPARTMENT, project_id: l.project_id, unit_id: l.unit_id, source_request_line_id: l.source_request_line_id,
      ...(l.sub_department_id ? { sub_department_id: l.sub_department_id } : {}), ...(l.item_group ? { item_group: l.item_group } : {}),
    })));
    if (put.error) return fail('The lines were not saved.', put.error.message);
    /* Only as it was read: a voucher that paid it, or an edit, since then makes this refuse. */
    const { data: after, error } = await tx.from('ap_invoices').update({
      total_sen: next.totalSen, updated_at: now(), ...(posted ? { status: next.totalSen <= paid ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'POSTED' } : {}),
      ...(isInvoice ? { provisional: false, ...(ref ? { supplier_invoice_ref: ref } : {}) } : {}),
    }).eq('company_id', companyId).eq('id', billId).eq('paid_sen', paid).eq('total_sen', oldTotal).neq('status', 'CANCELLED').select(HEADER).maybeSingle();
    if (error) return fail('The AP invoice was not saved.', error.message);
    if (!after) return c.json({ error: 'changed', message: `${billNo} was paid, changed or cancelled just now. Open this again.` }, 409);

    let changeNo: string | null = null, jeNo: string | null = null, noteNo: string | null = null;
    if (posted && next.entry.length > 0) {
      const { data: docs, error: dErr } = await tx.from('journal_entries').select('source_doc_no').eq('company_id', companyId).eq('source_type', 'API').like('source_doc_no', `${billNo}-C%`);
      if (dErr) return fail('The ledger could not be read.', dErr.message);
      changeNo = nextChangeNo(billNo, ((docs ?? []) as Array<{ source_doc_no: string }>).map((d) => d.source_doc_no));
      const [roles, own] = await Promise.all([resolveRoles(tx, companyId), ownUseOf(tx, companyId, next.entry.map((l) => l.unit_id))]);
      const je = await postJournal(tx, {
        companyId, entryDate: today, sourceType: 'API', sourceDocNo: changeNo,
        narration: `${word} on AP invoice ${billNo} — ${sup.supplier.name ?? sup.supplier.code ?? 'supplier'}: ${rev.note}`.slice(0, 500),
        lines: changeEntry(roles, billNo, sup.supplier, next.entry, own),
      });
      if (!je.ok) return c.json({ error: 'post_failed', message: `The ledger did not take it: ${(je as { reason?: string }).reason ?? je.status}`, status: je.status }, 409);
      jeNo = je.jeNo;
    }
    if (posted && next.creditSen > 0) {
      const raised = await insertCreditNote(tx, {
        companyId, docPrefix: companyDocPrefix(c), kind: 'SCN', party: { code: sup.supplier.code, name: sup.supplier.name }, supplierId: String(bill.supplier_id), apInvoiceId: billId,
        noteDate: today, reason: `${word}: paid more than the new total of ${billNo}`, notes: rev.note, createdBy: by,
        lines: next.credit.map((l) => ({ description: l.words || word, code: l.accountCode, amountSen: l.sen })),
      });
      if (!raised.ok) return fail('The supplier credit note was not made.', raised.reason);
      const note = await postCreditNote(tx, { companyId, note: raised.note, actor: by });
      if (!note.ok) return c.json({ error: 'post_failed', message: `The supplier credit note was not posted: ${note.reason}`, status: note.status }, 409);
      noteNo = String(raised.note.note_number);
    }

    /* The deposit nobody has paid takes its share of the new total. */
    let deposit: { requestNo: string; wasSen: number; nowSen: number } | null = null;
    if (a.deposit) {
      const wasSen = Number(a.deposit.amount_sen), nowSen = depositOf({ note: a.deposit.note, amountSen: wasSen }, oldTotal, next.totalSen);
      const bad = await askNow(tx, a.deposit, nowSen, noteWithTotal(a.deposit.note, next.totalSen), []);
      if (bad) return fail('The deposit was not changed.', bad);
      deposit = { requestNo: a.deposit.request_no, wasSen, nowSen };
    }
    /* The balance asked for takes what is left. One already paid opens again only for more. */
    let balance: { requestNo: string; wasSen: number; nowSen: number } | null = null;
    if (a.balance && (a.balance.status !== 'PAID' || newTotal > oldTotal)) {
      const wasSen = Number(a.balance.amount_sen), before = Number(a.balance.ap_paid_before_sen ?? 0), nowSen = Math.max(0, next.totalSen - before);
      if (nowSen === 0) {
        const shut = await tx.from('payment_requests').update({ status: 'CLOSED', reason: `Nothing is left to pay after the revised ${kindWord(rev.kind)}.`, decided_by: by, decided_at: now(), updated_at: now() }).eq('id', a.balance.id);
        if (shut.error) return fail('The balance was not closed.', shut.error.message);
      } else {
        const typed = a.balance.note?.replace(/^Balance payment for \S+ — RM\s?[\d,.]+ of RM\s?[\d,.]+, deposit RM\s?[\d,.]+ paid\s*(?:·\s*)?/, '') ?? null;
        const spread = next.lines.map((l) => ({ ...l, amountSen: Number(l.amount_sen), account_code: l.debit_account_code, description: balanceLine(l.description) }));
        const bad = await askNow(tx, a.balance, nowSen, balanceNote(a.parent?.request_no ?? x.request.request_no, null, nowSen, next.totalSen, before, typed), spread);
        if (bad) return fail('The balance was not changed.', bad);
      }
      balance = { requestNo: a.balance.request_no, wasSen, nowSen };
    }

    const result = { invoiceNumber: billNo, wasTotalSen: oldTotal, billTotalSen: next.totalSen, changeNo, jeNo, creditNoteNo: noteNo, creditSen: posted ? next.creditSen : 0, deposit, balance };
    const { data: mine, error: rErr } = await tx.from('payment_request_revisions').update({
      status: 'ACCEPTED', ap_invoice_id: billId, old_total_sen: oldTotal, new_total_sen: newTotal, decided_by: by, decided_at: now(), updated_at: now(), accepted_result: result,
    }).eq('id', rev.id).eq('status', 'FINANCE').select('id').maybeSingle();
    if (rErr) return fail('It was not marked as accepted.', rErr.message);
    if (!mine) return c.json({ error: 'not_waiting', message: 'This revised document was already dealt with. Open the list again.' }, 409);
    /* After the commit, so each reads the saved bill: the request the bill was made from follows it, and every request paid
       through it settles again. */
    deferScmAfterCommit(c, () => afterBillSavedBestEffort(sb, billId));
    return c.json({ ok: true, requestNo: x.request.request_no, result });
  });
  if (!saved.ok) return saved;
  const { result } = (await saved.clone().json()) as { result: { jeNo: string | null } };
  await trail.keep('UPDATE', { note: `${word} accepted on ${x.request.request_no}: ${rev.note}`.slice(0, 500), changes: [fieldChange('jeNo', null, result.jeNo)] });
  /* Its paper joins the bill's; an invoice is the formal invoice, so nobody sends it again. */
  const { data: papers } = await sb.from('payment_request_files').select('id').eq('request_id', rev.request_id).eq('revision_id', rev.id);
  const ids = ((papers ?? []) as Array<{ id: string }>).map((p) => p.id);
  if (isInvoice && ids.length) await sb.from('payment_request_files').update({ official_doc: true }).in('id', ids);
  if (isInvoice && wasQuotation) {
    await formalInvoiceBookedBestEffort(sb, billId, by);
    await formalInvoiceFilesBestEffort(c, sb, companyId, billId);
  } else if (ids.length) await copyPapers(c, sb, companyId, { requestIds: [rev.request_id], fileIds: ids }, toBill(billId));
  return saved;
}, true);
