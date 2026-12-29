// ----------------------------------------------------------------------------
// accounting-receipts — the Official Receipts surface (GL redesign item 9).
// The receipts themselves are born inside the payment writers and formalised
// by the money-confirmation hooks (acc/receipts.ts); this file is the screen's
// three doors: list them, fetch-or-heal one for a payment (the print button's
// path), and FINANCE'S CONFIRM (Conts, chew 29 Oct 2026; SOP 4.2/4.5): finance
// checked the bank statement, names the bank the money landed in, and the
// receipt goes formal — which is the payment received: it posts, its deposit
// invoice issues and the project limit counts it (acc/receipt-confirm.ts).
// ----------------------------------------------------------------------------

import { canReadBooks, hasHouzsPerm } from '../lib/houzs-perms';
import { requireActiveCompanyId } from '../lib/companyScope';
import { confirmBankRefusal, confirmBanks, ensureReceiptForPayment, formaliseReceipt, loadReceiptParties, withApprovalCodes, withReceiptParty } from '../../acc/receipts';
import { nextInstalmentOffer, soOfPayment } from '../../acc/receipt-confirm';
import { confirmReceiptMoney } from '../../acc/receipt-confirm-money';
import { draftEntryForPayment, receiptsWithoutDraftEntry, type MissingDraft } from '../../acc/receipt-draft-entry';
import { resolveRoles } from '../../acc/rules';
import { linkReceiptInvoiceBestEffort } from '../../acc/receipt-invoice';
import { billNewlyConfirmed } from './renovation-auto-bill';
import { companyCodeById } from '../lib/doc-no';
import { paginateAll } from '../lib/paginate-all';
import { monthRange } from './accounting-receipts-check';
import { fmtSen } from '../shared/format';
import { withInstalments } from '../../acc/receipt-for';

/* Receipts are a sales-side paper: the writer key covers recording payments,
   so it covers seeing and printing the receipt for one. */
const requirePerm = (c: any): boolean =>
  hasHouzsPerm(c, 'scm.payment_voucher.post') || hasHouzsPerm(c, 'scm.sales_order.write');
/* Confirming the money is finance's alone: the salesperson records, finance
   checks the bank (SOP 4.2). */
const requireConfirmPerm = (c: any): boolean => hasHouzsPerm(c, 'scm.payment_voucher.post');

/* ── GET /accounting/receipts?status=&limit=&month=YYYY-MM ─────────────────
   Without a month: the newest `limit` receipts. With one: every receipt whose
   payment day falls in it, oldest first, so the month reads whole beside its
   check (accounting-receipts-check.ts). */
export const receiptsList = async (c: any): Promise<Response> => {
  if (!(canReadBooks(c) || hasHouzsPerm(c, 'scm.sales_order.write'))) return c.json({ error: "You don't have permission to see receipts." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const sb = c.get('supabase');
  const status = String(c.req.query('status') ?? '').trim().toUpperCase();
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') ?? 100) || 100));
  const month = String(c.req.query('month') ?? '').trim();
  const range = month ? monthRange(month) : null;
  if (month && !range) return c.json({ error: 'bad_month', message: 'Which month? YYYY-MM.' }, 400);

  const BASE_COLS = 'id, or_number, status, payment_source, payment_id, doc_no, customer_name, method, amount_sen, paid_at, channel_account_code, issued_at, issued_by, created_at';
  /* The instalment invoice a renovation receipt is for (migration 0358, acc/receipt-invoice). A database without the
     columns yet answers the list without them rather than not at all. */
  const COLS = `${BASE_COLS}, sales_invoice_id, invoice_no`;
  const noInvoiceCols = (e: { message?: string } | null | undefined) => /sales_invoice_id|invoice_no/.test(String(e?.message ?? ''));
  const scoped = (q: any) => (status === 'DRAFT' || status === 'FORMAL' ? q.eq('status', status) : q);
  /* Each row carries its customer's name, phone, address, order and brand for the print (ported from Houzs, 2026-11-09). */
  const withParties = async (rows: Array<Record<string, unknown>>) => {
    const parties = await loadReceiptParties(sb, co.companyId, rows);
    return withInstalments(c.env, sb, co.companyId, await withApprovalCodes(sb, co.companyId, rows.map((r) => withReceiptParty(r, parties))));
  };
  if (range) {
    const read = (cols: string) => paginateAll<Record<string, unknown>>((from, to) => scoped(sb.from('acc_official_receipts').select(cols)
      .eq('company_id', co.companyId).gte('paid_at', range.from).lte('paid_at', range.to))
      .order('paid_at', { ascending: true }).order('or_number', { ascending: true }).range(from, to));
    let all = await read(COLS);
    if (all.error && noInvoiceCols(all.error)) all = await read(BASE_COLS);
    if (all.error) return c.json({ error: 'load_failed', reason: all.error.message }, 500);
    return c.json({ receipts: await withParties(all.data ?? []) });
  }
  const read = (cols: string) => scoped(sb.from('acc_official_receipts').select(cols).eq('company_id', co.companyId))
    .order('created_at', { ascending: false })
    .limit(limit);
  let { data, error } = await read(COLS);
  if (error && noInvoiceCols(error)) ({ data, error } = await read(BASE_COLS));
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ receipts: await withParties((data ?? []) as Array<Record<string, unknown>>) });
};

/* ── POST /accounting/receipts/ensure — {source, paymentId} ──────────────── */
export const receiptEnsure = async (c: any): Promise<Response> => {
  if (!requirePerm(c)) return c.json({ error: "You don't have permission to issue receipts." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const source = String(body.source ?? '').trim().toUpperCase();
  const paymentId = String(body.paymentId ?? '').trim();
  if ((source !== 'SOPAY' && source !== 'SIPAY') || !paymentId) {
    return c.json({ error: 'bad_key', message: 'The request did not say which payment this is, or whether it is for a sales order or a sales invoice. Refresh the page and try again.' }, 400);
  }
  const sb = c.get('supabase');
  // company-scope: ensureReceiptForPayment reads the receipt and the payment with co.companyId
  const r = await ensureReceiptForPayment(sb, source as 'SOPAY' | 'SIPAY', paymentId, co.companyId);
  if (!r.ok) return c.json({ error: 'ensure_failed', reason: r.reason }, r.reason.endsWith('not found') ? 404 : 500);
  /* A draft renovation receipt names its invoice as things stand now (a formal one keeps its own). */
  if (r.status === 'DRAFT' && source === 'SOPAY') await linkReceiptInvoiceBestEffort(sb, r.id);
  /* The caller is about to PRINT: hand back the whole row (customer, method,
     amounts, issued-by), not just the number — one round trip, server truth. */
  const { data: row, error: rowErr } = await sb.from('acc_official_receipts').select('*').eq('id', r.id).maybeSingle();
  if (rowErr || !row) return c.json({ error: 'ensure_failed', reason: rowErr?.message ?? 'receipt vanished after ensure' }, 500);
  /* RECEIVED FROM on the print: the order's phone and address, its name where the receipt has none, its brand. */
  const withParty = withReceiptParty(row as Record<string, unknown>, await loadReceiptParties(sb, co.companyId, [row as Record<string, unknown>]));
  return c.json({ receipt: (await withInstalments(c.env, sb, co.companyId, await withApprovalCodes(sb, co.companyId, [withParty])))[0] });
};

/* ── GET /accounting/receipts/banks ─────────────────────────────────────────
   The banks the confirm may name (active money accounts, never CASH or a
   petty cash float) and the default one — the confirm dialog's choice. */
export const receiptConfirmBanks = async (c: any): Promise<Response> => {
  if (!requireConfirmPerm(c)) return c.json({ error: "You don't have permission to confirm receipts." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const r = await confirmBanks(c.get('supabase'), co.companyId);
  if (!r.ok) return c.json({ error: 'load_failed', reason: r.reason }, 500);
  return c.json({ defaultCode: r.defaultCode, banks: r.banks });
};

/* ── POST /accounting/receipts/:id/formalise — {accountCode?} ─────────────
   Finance checked the bank: the money is real. accountCode names the bank it
   landed in; left out, the company's default bank answers (BANK_DEFAULT). The
   payment then posts at once, best-effort — the answer says what posted, or
   why not; the receipt is formal either way. */
export const receiptFormalise = async (c: any): Promise<Response> => {
  if (!requireConfirmPerm(c)) return c.json({ error: "Only finance can confirm customer payments." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id)) return c.json({ error: 'bad_id' }, 400);
  let body: any = {};
  try { body = await c.req.json(); } catch { /* empty body = default bank */ }
  const sb = c.get('supabase');

  /* The checks, the formal number and the posting are the one door bank reconciliation confirms through too
     (acc/receipt-confirm-money; finance, 21 Dec 2026). */
  const actor = (c.get('houzsUser') as { name?: string } | undefined)?.name ?? null;
  const r = await confirmReceiptMoney(sb, { companyId: co.companyId, receiptId: id, accountCode: String(body?.accountCode ?? '').trim() || null, actor });
  if (!r.ok) {
    const shaped = r.error === 'load_failed' ? { error: r.error, reason: r.message } : { error: r.error, message: r.message };
    return c.json(shaped, r.http);
  }
  const posting = r.posting;
  /* The instalments this money completes are invoiced here, where the company lets the system do it (routes/
     renovation-auto-bill), so the answer names them. */
  const billed = r.already === true ? null : await billNewlyConfirmed(c);
  /* Where it does not, a renovation payment ahead of its invoice (spec 7.6): more confirmed than invoiced offers the next
     instalment, which the screen bills through the renovation bill route at this amount, or leaves for later. Only on the
     confirm that made the receipt formal, and only to someone who may also bill (the bill route's own permission). */
  let billNext = null;
  if (r.already !== true && !billed?.on && hasHouzsPerm(c, 'scm.renovation.bill')) {
    try {
      const soDocNo = await soOfPayment(sb, r.source, r.paymentId, co.companyId);
      if (soDocNo) billNext = await nextInstalmentOffer(sb, co.companyId, soDocNo);
    } catch { billNext = null; }
  }
  return c.json({
    ok: true, orNumber: r.orNumber, already: r.already === true, posting,
    ...(billed && billed.issued.length > 0 ? { invoices: billed.issued } : {}), ...(billed?.follows ? { invoicesFollow: true } : {}), ...(billNext ? { billNext } : {}),
  });
};

/* ── GET / POST /accounting/receipts/draft-entries ───────────────────────────
   Finance, 21 Dec 2026: money in is drafted as a journal entry when it is recorded (acc/receipt-draft-entry). The
   receipts already waiting before that have none: GET counts them, POST drafts them, a batch at a time. Body
   { skip }: how many the earlier batches could not draft (a customer with no account yet, a payment dated before the
   books start), stepped past so the run moves on; call again while `remaining` is above nought. Idempotent: a
   receipt that has its draft is never touched. */
const DRAFT_BATCH = 60;

/** A receipt the run could not draft, as finance reads it: the receipt, the document, the customer, the amount, and
    why in plain words with what to do (finance, 22 Dec 2026: the card named only record ids). */
export type NotDrafted = {
  paymentId: string; source: 'SOPAY' | 'SIPAY'; orNumber: string | null; docNo: string | null; customerName: string | null;
  amountSen: number; paidAt: string | null; kind: 'no_account' | 'nothing_to_draft' | 'other'; reason: string;
};
export function notDraftedRow(m: MissingDraft, raw: string): NotDrafted {
  const base = { paymentId: m.paymentId, source: m.source, orNumber: m.orNumber, docNo: m.docNo, customerName: m.customerName, amountSen: m.amountSen, paidAt: m.paidAt };
  if (/has no account/i.test(raw)) {
    return { ...base, kind: 'no_account', reason: `The customer has no debtor account. Give the ${m.source === 'SIPAY' ? 'invoice' : 'order'} a customer under 301-0000, 302-0000 or 303-0000, then press again.` };
  }
  if (raw === 'skipped_no_draft') {
    return { ...base, kind: 'nothing_to_draft', reason: 'Its payment does not wait for the bank (card money, already confirmed, or removed), so there is nothing to draft. Nothing to do.' };
  }
  return { ...base, kind: 'other', reason: raw };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Hono context, as every handler in this file takes it
export const receiptDraftEntriesPlan = async (c: any): Promise<Response> => {
  if (!requireConfirmPerm(c)) return c.json({ error: "You don't have permission to confirm receipts." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const r = await receiptsWithoutDraftEntry(c.get('supabase'), co.companyId);
  if (!r.ok) return c.json({ error: 'load_failed', reason: r.reason }, 500);
  return c.json({ missing: r.missing.length });
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Hono context, as every handler in this file takes it
export const receiptDraftEntriesRun = async (c: any): Promise<Response> => {
  if (!requireConfirmPerm(c)) return c.json({ error: "Only finance can do this." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: { skip?: unknown } = {};
  try { body = (await c.req.json()) as { skip?: unknown }; } catch { /* no body: start at the first */ }
  const skip = Math.max(0, Math.floor(Number(body.skip ?? 0)) || 0);
  const sb = c.get('supabase');
  const r = await receiptsWithoutDraftEntry(sb, co.companyId);
  if (!r.ok) return c.json({ error: 'load_failed', reason: r.reason }, 500);
  let drafted = 0;
  const notDrafted: Array<NotDrafted> = [];
  const batch = r.missing.slice(skip, skip + DRAFT_BATCH);
  for (const m of batch) {
    const d = await draftEntryForPayment(sb, m.source, m.paymentId, co.companyId);
    if (d.ok && d.status === 'drafted') drafted += 1;
    else notDrafted.push(notDraftedRow(m, d.ok ? d.status : (d.reason ?? d.status)));
  }
  return c.json({ drafted, notDrafted, remaining: Math.max(0, r.missing.length - skip - batch.length) });
};
