// ----------------------------------------------------------------------------
// acc/bank-receipt-blocked — why a receipt's money cannot reach the books, said on the bank line it belongs to.
//
// Finance, 31 Dec 2026 (TC-HOR-2611-055, RM 1,920.00): the receipt was confirmed from the bank line, its order was still
// a draft with no customer account, so nothing posted; the line moved to "No entry found" and the reason, shown once by
// the confirm, went with it. Two answers, both worked out on every read and never stored:
//   • an open line with a CONFIRMED receipt that is not in the books names that receipt and says why;
//   • a WAITING receipt whose posting would be refused says so before anybody confirms it.
//
// The verdict on an order's payment is the poster's own dry run (acc/payments postSoPayment), never a second opinion.
// An invoice payment has no dry run, so only its customer's account is checked. Nothing here writes, and nothing here
// may fail the page: a read that does not answer leaves the line as it always was, logged.
// ----------------------------------------------------------------------------

import { receiptCandidatesFor, type ReceiptCandidate, type WaitingReceipt } from './bank-receipt-match';
import { isBeforeLedgerStart, loadLedgerSettings } from './ledger-settings';
import { customerPartyCode, draftsWhileWaiting, postSoPayment, type SoPaymentRow } from './payments';
import { resolveDebtorRoles } from '../conts/parties';
import { chunkIn } from '../scm/lib/paginate-all';

type Db = Parameters<typeof postSoPayment>[0];
type Row = Record<string, unknown>;

/** What stops a receipt's money, and what puts it right. */
export type ReceiptBlock = {
  /** A whole sentence: "Its order, TC-SO-2612-017, has no customer account because it is still a draft." */
  why: string;
  /** What to do, as a whole sentence. */
  fix: string;
  /** The order to open; null when the order is not what is wrong. */
  orderNo: string | null;
  /** Finance puts it right on Self-check. */
  selfCheck: boolean;
};

export type BlockedReceipt = ReceiptCandidate & { blocked: ReceiptBlock };

type PaymentRef = { source: 'SOPAY' | 'SIPAY'; paymentId: string };
type StoredReceipt = WaitingReceipt & PaymentRef;

const log = (...args: unknown[]): void => {
  // eslint-disable-next-line no-console
  console.error('[acc/bank-receipt-blocked]', ...args);
};
const text = (v: unknown): string => String(v ?? '').trim();
const sentence = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);

/** The order as the words need it. Pure, so the wording is tested on its own. */
export function noAccountWords(o: { docNo: string; status: string; soKind: string | null; projectId: unknown; debtorCode: string | null }): ReceiptBlock {
  const at = { orderNo: o.docNo, selfCheck: false };
  if (text(o.debtorCode)) return { ...at, why: `Its customer, ${text(o.debtorCode)}, has no account to post to.`, fix: 'Set the account on the customer in Debtors, then book the payment on Self-check.', selfCheck: true };
  const status = o.status.toUpperCase();
  if (status === 'CANCELLED') return { ...at, why: `Its order, ${o.docNo}, is cancelled and has no customer account.`, fix: 'Check with the salesperson where this money belongs.' };
  if (status === 'DRAFT') {
    return {
      ...at, why: `Its order, ${o.docNo}, has no customer account because it is still a draft.`,
      fix: o.projectId == null ? 'Link the order to its project and confirm it.' : 'Confirm the order.',
    };
  }
  if (o.soKind !== 'RENOVATION') return { ...at, why: `Its order, ${o.docNo}, has no customer account because it is not a contract yet.`, fix: 'Turn the order into a contract.' };
  return { ...at, why: `Its order, ${o.docNo}, names no customer account.`, fix: 'Choose the customer on the order.' };
}

/** Why this payment cannot post, or null when nothing stops it. `confirmed`: its receipt is formal and it is still not in
    the books, so even one that could post now has something to say. */
async function blockOf(sb: Db, companyId: number, r: PaymentRef, confirmed: boolean): Promise<ReceiptBlock | null> {
  const ready: ReceiptBlock | null = confirmed
    ? { why: 'Nothing stops it now, but its entry was never posted.', fix: 'Book the payment on Self-check.', orderNo: null, selfCheck: true }
    : null;

  if (r.source === 'SIPAY') {
    const { data: pay, error } = await sb.from('sales_invoice_payments').select('sales_invoice_id').eq('id', r.paymentId).eq('company_id', companyId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!pay) return null;
    const { data: siRaw, error: siErr } = await sb.from('sales_invoices').select('invoice_number, debtor_code, so_doc_no').eq('id', (pay as Row).sales_invoice_id).maybeSingle();
    if (siErr) throw new Error(siErr.message);
    const si = siRaw as { invoice_number: string | null; debtor_code: string | null; so_doc_no: string | null } | null;
    if (!si) return null;
    let code = customerPartyCode(si.debtor_code, null);
    if (!code && si.so_doc_no) {
      const { data: so, error: soErr } = await sb.from('mfg_sales_orders').select('debtor_code, customer_id').eq('doc_no', si.so_doc_no).maybeSingle();
      if (soErr) throw new Error(soErr.message);
      code = customerPartyCode((so as Row | null)?.debtor_code as string | null, (so as Row | null)?.customer_id as string | null);
    }
    const dr = await resolveDebtorRoles(sb, companyId, code);
    if (dr.ok) return ready && { ...ready, why: 'Its entry was never posted.', fix: 'Check the payment on Self-check.' };
    if (!dr.noAccount) throw new Error(dr.error);
    return { why: `The customer on its invoice, ${text(si.invoice_number) || 'unnamed'}, has no account to post to.`, fix: 'Set the account on the customer in Debtors, then check the payment on Self-check.', orderNo: null, selfCheck: true };
  }

  const { data, error } = await sb.from('mfg_sales_order_payments')
    .select('id, so_doc_no, paid_at, method, merchant_provider, amount_sen, company_id, converted_from_so_doc_no, created_at')
    .eq('id', r.paymentId).eq('company_id', companyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const pay = data as SoPaymentRow;
  const would = await postSoPayment(sb, pay, { dryRun: true, draft: !confirmed });
  if (would.ok) return would.status === 'would_post' ? ready : null;
  if (would.status !== 'customer_no_account') {
    /* A read that failed is not a refusal: say nothing rather than guess. */
    if (/_failed$/.test(would.status)) throw new Error(would.reason ?? would.status);
    return { why: `The books would refuse it: ${sentence(would.reason ?? would.status)}`, fix: 'Put that right, then book the payment on Self-check.', orderNo: null, selfCheck: true };
  }
  const { data: so, error: soErr } = await sb.from('mfg_sales_orders').select('status, so_kind, project_id, debtor_code').eq('doc_no', pay.so_doc_no).maybeSingle();
  if (soErr) throw new Error(soErr.message);
  const o = (so ?? {}) as Row;
  return noAccountWords({
    docNo: pay.so_doc_no, status: text(o.status), soKind: text(o.so_kind) || null, projectId: o.project_id, debtorCode: text(o.debtor_code) || null,
  });
}

/** The confirmed cash and transfer receipts of these days on this bank that no live entry carries. */
async function confirmedNotInBooks(sb: Db, companyId: number, accountCode: string, from: string, to: string): Promise<StoredReceipt[]> {
  const ls = await loadLedgerSettings(sb, companyId);
  if (!ls.ok) throw new Error('the ledger settings could not be read');
  const formal: StoredReceipt[] = [];
  for (let lo = 0; ; lo += 1000) {
    const { data, error } = await sb.from('acc_official_receipts')
      .select('id, or_number, doc_no, customer_name, amount_sen, paid_at, method, payment_source, payment_id')
      .eq('company_id', companyId).eq('status', 'FORMAL').eq('channel_account_code', accountCode)
      .gte('paid_at', from).lte('paid_at', to).order('id').range(lo, lo + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Row[];
    for (const r of rows) {
      const paidAt = text(r.paid_at).slice(0, 10);
      /* Dated before the books start: the opening balances carry it. */
      if (!paidAt || !draftsWhileWaiting(text(r.method), r.amount_sen) || isBeforeLedgerStart(paidAt, ls.settings)) continue;
      formal.push({
        id: Number(r.id), orNumber: text(r.or_number), docNo: text(r.doc_no) || null, customerName: text(r.customer_name) || null,
        amountSen: Number(r.amount_sen), paidAt, method: text(r.method),
        source: r.payment_source === 'SIPAY' ? 'SIPAY' : 'SOPAY', paymentId: text(r.payment_id),
      });
    }
    if (rows.length < 1000) break;
  }
  if (formal.length === 0) return [];
  const { data: jes, error: jErr } = await chunkIn(formal.map((f) => f.paymentId), (batch, lo, hi) =>
    sb.from('journal_entries').select('id, source_doc_no, reversed').eq('company_id', companyId).in('source_type', ['SOPAY', 'SIPAY']).in('source_doc_no', batch).order('id').range(lo, hi));
  if (jErr) throw new Error(jErr.message);
  const booked = new Set(((jes ?? []) as Row[]).filter((j) => j.reversed !== true).map((j) => text(j.source_doc_no)));
  return formal.filter((f) => !booked.has(f.paymentId));
}

/**
 * For the open lines of money in: the confirmed receipts each could be that are not in the books, and, on the waiting
 * receipts already offered, what would stop them. Best-effort: on any failure the lines read as they did before.
 */
export async function explainReceipts(
  sb: Db,
  p: {
    companyId: number; accountCode: string; from: string; to: string;
    lines: Array<{ id: number; bookedOn: string; amountSen: number; text: string }>;
    offered: ReadonlyMap<number, ReceiptCandidate[]>;
  },
): Promise<{ confirmedOf: Map<number, BlockedReceipt[]>; waitingBlockOf: Map<number, ReceiptBlock> }> {
  const confirmedOf = new Map<number, BlockedReceipt[]>();
  const waitingBlockOf = new Map<number, ReceiptBlock>();
  try {
    const stuck = await confirmedNotInBooks(sb, p.companyId, p.accountCode, p.from, p.to);
    const blocks = new Map<number, ReceiptBlock | null>();
    for (const l of p.lines) {
      const out: BlockedReceipt[] = [];
      for (const fit of receiptCandidatesFor(l, stuck)) {
        const r = stuck.find((s) => s.id === fit.id)!;
        if (!blocks.has(r.id)) blocks.set(r.id, await blockOf(sb, p.companyId, r, true));
        const blocked = blocks.get(r.id);
        if (!blocked) continue;
        out.push({
          id: fit.id, orNumber: fit.orNumber, docNo: fit.docNo, customerName: fit.customerName, amountSen: fit.amountSen,
          paidAt: fit.paidAt, method: fit.method, daysApart: fit.daysApart, named: fit.named, blocked,
        });
      }
      if (out.length > 0) confirmedOf.set(l.id, out);
    }
  } catch (e) {
    log('confirmed receipts not explained:', e instanceof Error ? e.message : e);
  }
  try {
    const ids = [...new Set([...p.offered.values()].flat().map((r) => r.id))];
    if (ids.length > 0) {
      const { data, error } = await chunkIn<Row, number>(ids, (batch, lo, hi) =>
        sb.from('acc_official_receipts').select('id, payment_source, payment_id').eq('company_id', p.companyId).in('id', batch).order('id').range(lo, hi));
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as Row[]) {
        const block = await blockOf(sb, p.companyId, { source: r.payment_source === 'SIPAY' ? 'SIPAY' : 'SOPAY', paymentId: text(r.payment_id) }, false);
        if (block) waitingBlockOf.set(Number(r.id), block);
      }
    }
  } catch (e) {
    log('waiting receipts not checked:', e instanceof Error ? e.message : e);
  }
  return { confirmedOf, waitingBlockOf };
}
