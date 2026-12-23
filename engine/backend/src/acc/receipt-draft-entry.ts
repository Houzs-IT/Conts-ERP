// ----------------------------------------------------------------------------
// acc/receipt-draft-entry — the draft journal entry of money waiting for the bank.
//
// Finance, 21 Dec 2026: "for official receipts, can we draft the journal entries when record money in first, then when
// we do bank reconciliation, the system auto confirm the payment if 100% matched, or to choose if not 100% matched,
// just like Houzs Century ERP". A cash or transfer payment recorded is a DRAFT receipt until finance confirms the money
// (acc/receipt-confirm). Now it also carries the entry it will post, as a DRAFT on the default bank (acc/payments
// DRAFT_SOURCE): seen in Journal entries, booked nowhere. Bank reconciliation confirms the receipt
// (acc/bank-receipt-match), the draft goes (acc/receipts discardDraftEntry) and the real entry posts on the bank the
// money landed in. Card money is never drafted: merchant reconciliation confirms it.
//
// Best-effort throughout: recording money never fails over its draft; the receipts backfill makes any that are missing.
// ----------------------------------------------------------------------------

import { DRAFT_SOURCE, draftsWhileWaiting, postSiPayment, postSoPayment, type PostPaymentResult, type SiPaymentRow, type SoPaymentRow } from './payments';
import { discardDraftEntry } from './receipts';

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in acc/ */
type Db = any;

const log = (...args: unknown[]): void => {
  // eslint-disable-next-line no-console
  console.error('[acc/receipt-draft-entry]', ...args);
};

/** Write the draft entry of one payment whose receipt is still a DRAFT. Idempotent: a payment that already has its
    draft echoes it; a confirmed one, card money and money that is not received get none. */
export async function draftEntryForPayment(sb: Db, source: 'SOPAY' | 'SIPAY', paymentId: string, companyId: number): Promise<PostPaymentResult> {
  const { data: rec, error: recErr } = await sb.from('acc_official_receipts').select('status')
    .eq('payment_source', source).eq('payment_id', paymentId).eq('company_id', companyId).maybeSingle();
  if (recErr) return { ok: false, status: 'receipt_read_failed', reason: recErr.message };
  if (!rec || (rec as { status: string }).status !== 'DRAFT') return { ok: true, status: 'skipped_no_draft' };
  if (source === 'SIPAY') {
    const { data, error } = await sb.from('sales_invoice_payments')
      .select('id, sales_invoice_id, paid_at, method, merchant_provider, amount_sen, company_id')
      .eq('id', paymentId).eq('company_id', companyId).maybeSingle();
    if (error) return { ok: false, status: 'payment_read_failed', reason: error.message };
    if (!data) return { ok: true, status: 'skipped_no_draft' };
    return postSiPayment(sb, data as SiPaymentRow, { draft: true });
  }
  const { data, error } = await sb.from('mfg_sales_order_payments')
    .select('id, so_doc_no, paid_at, method, merchant_provider, amount_sen, company_id, converted_from_so_doc_no, created_at')
    .eq('id', paymentId).eq('company_id', companyId).maybeSingle();
  if (error) return { ok: false, status: 'payment_read_failed', reason: error.message };
  if (!data) return { ok: true, status: 'skipped_no_draft' };
  return postSoPayment(sb, data as SoPaymentRow, { draft: true });
}

/** The draft entry for a payment just recorded, or (`again`) just edited, so it says what the payment now says.
    Never throws and never fails the write that called it. */
export async function draftEntryBestEffort(
  sb: Db, source: 'SOPAY' | 'SIPAY', paymentId: string, companyId: number | null, opts: { again?: boolean } = {},
): Promise<void> {
  if (!paymentId || companyId == null) return;
  try {
    /* An edit rewrites the draft in place (acc/engine rewriteDraftJournal); one that leaves nothing to draft — card
       money now, or a receipt already confirmed — drops it. */
    const r = await draftEntryForPayment(sb, source, paymentId, companyId);
    if (opts.again && r.ok && r.status !== 'drafted') await discardDraftEntry(sb, source, paymentId);
    if (!r.ok) log(`${source} ${paymentId}: draft entry not made:`, r.status, r.reason);
  } catch (e) {
    log(`${source} ${paymentId}: draft entry threw:`, e);
  }
}

/** A receipt waiting for the bank with no draft entry yet, as a person reads it (finance, 22 Dec 2026: the card named
    only the payment's record id). */
export type MissingDraft = {
  source: 'SOPAY' | 'SIPAY'; paymentId: string;
  orNumber: string | null; docNo: string | null; customerName: string | null; amountSen: number; paidAt: string | null;
};

/** The cash and transfer receipts still waiting for the bank that carry no draft entry yet: the ones recorded before
    drafts existed, and any whose draft a hiccup missed. Oldest first. */
export async function receiptsWithoutDraftEntry(
  sb: Db, companyId: number,
): Promise<{ ok: true; missing: MissingDraft[] } | { ok: false; reason: string }> {
  const waiting: MissingDraft[] = [];
  for (let lo = 0; ; lo += 1000) {
    const { data, error } = await sb.from('acc_official_receipts').select('payment_source, payment_id, method, amount_sen, or_number, doc_no, customer_name, paid_at')
      .eq('company_id', companyId).eq('status', 'DRAFT').order('id').range(lo, lo + 999);
    if (error) return { ok: false, reason: error.message };
    const rows = (data ?? []) as Array<{
      payment_source: string; payment_id: string; method: string; amount_sen: number;
      or_number: string | null; doc_no: string | null; customer_name: string | null; paid_at: string | null;
    }>;
    for (const r of rows) {
      if (!draftsWhileWaiting(r.method, r.amount_sen) || !r.payment_id) continue;
      waiting.push({
        source: r.payment_source === 'SIPAY' ? 'SIPAY' : 'SOPAY', paymentId: String(r.payment_id),
        orNumber: r.or_number, docNo: r.doc_no, customerName: r.customer_name, amountSen: Number(r.amount_sen), paidAt: r.paid_at,
      });
    }
    if (rows.length < 1000) break;
  }
  const drafted = new Set<string>();
  for (let lo = 0; ; lo += 1000) {
    const { data, error } = await sb.from('journal_entries').select('source_type, source_doc_no')
      .eq('company_id', companyId).eq('posted', false).in('source_type', [DRAFT_SOURCE.SOPAY, DRAFT_SOURCE.SIPAY]).order('id').range(lo, lo + 999);
    if (error) return { ok: false, reason: error.message };
    const rows = (data ?? []) as Array<{ source_type: string; source_doc_no: string | null }>;
    for (const r of rows) drafted.add(`${r.source_type}:${r.source_doc_no ?? ''}`);
    if (rows.length < 1000) break;
  }
  return { ok: true, missing: waiting.filter((w) => !drafted.has(`${DRAFT_SOURCE[w.source]}:${w.paymentId}`)) };
}
