// ----------------------------------------------------------------------------
// acc/payments — customer payments into the ledger, through the one gate.
//
// The sales side already records payments well (2,703 rows, RM 9.34M at the
// time this module landed) — what it never did is book them. This module owns
// that booking: Dr cash/bank/acquirer-transit, Cr AR, per the rules table.
//
// Idempotent per payment ROW: source_type 'SOPAY'/'SIPAY', source_doc_no = the
// payment row's uuid. The engine's guard fails closed and the database's
// acc_je_one_active_source index refuses a duplicate ACTIVE posting outright,
// so the insert hook, the backfill endpoint and any retry can all run against
// the same row without double-booking a sen.
//
// What is deliberately NOT posted:
//   • method = 'imported' — migration-era rows; AutoCount's book already
//     carries that money (the same seam as migrated_no_stock documents).
//   • zero/negative amounts — a refund is a different document, not a
//     negative receipt.
//   • a payment finance has not confirmed yet (Conts, chew 29 Oct 2026; SOP
//     4.2/4.5): money counts as received only once finance has checked the
//     bank, i.e. its official receipt is FORMAL. Until then the poster answers
//     'waiting_confirmation' and writes nothing; acc/receipt-confirm posts it
//     the moment the receipt is formalised. Cash and transfer then debit the
//     bank finance chose (the receipt's channel account, else BANK_DEFAULT).
// ----------------------------------------------------------------------------

import { postJournal, reverseJournal, rewriteDraftJournal, validateJournal, type PostJournalInput, type PostJournalResult, type ReverseJournalResult } from './engine';
import { resolveRoles, customerPaymentLines, orderMoneyTransferLines, settlementDepartments, type Department, type RuleLine } from './rules';
import { debtorControl, noCustomerAccountReason, resolveDebtorRoles } from '../conts/parties';
import { CLEANING_DEBTOR, salesDepartment } from '../conts/sub-departments';
import { autocountDebits } from './autocount-journals';
import { accMastersCompanyId } from './masters-company';
import { paymentEntryDrift, type EntryFact, type PaymentDrift, type PaymentFact } from './payment-drift';
import { mytDateOf } from '../scm/lib/my-time';
import { isBeforeLedgerStart, loadLedgerSettings } from './ledger-settings';
import { awaitsConfirmation, confirmedPaymentIds, discardDraftEntry, receiptConfirmation } from './receipts';

/** A customer with no account of its own: refused for finance to set it, unless the payment is dated before the books
    start, which the opening balances already carry and which is skipped as it always was. */
async function noAccountResult(sb: any, companyId: number | null, entryDate: string, reason: string): Promise<PostPaymentResult> {
  const ls = await loadLedgerSettings(sb, companyId);
  if (!ls.ok) return { ok: false, status: 'post_failed', reason: 'The ledger settings could not be read.' };
  if (isBeforeLedgerStart(entryDate, ls.settings)) return { ok: true, status: 'skipped_before_ledger_start' };
  return { ok: false, status: 'customer_no_account', reason };
}

export type SoPaymentRow = {
  id: string;
  so_doc_no: string;
  paid_at: string | null;
  method: string;
  merchant_provider: string | null;
  amount_sen: number;
  company_id: number | null;
  /** A converted row (method `converted`): the cancelled order it moved money from (docs/bugs/0927). */
  converted_from_so_doc_no?: string | null;
  /** When the row was keyed — for a converted row, the day the money was moved, which dates the transfer; the row keeps the ORIGINAL paid_at. */
  created_at?: string | null;
};

/* Money in, drafted first (finance, 21 Dec 2026: "draft the journal entries when record money in first, then when we do
   bank reconciliation, the system auto confirm the payment"). A cash or transfer payment waiting for finance gets the
   entry it WILL post as a DRAFT (posted = false, so no report, ledger or balance reads it), on the default bank, under
   a source of its own: the payment's own SOPAY / SIPAY key stays free for the posting, which the engine allows only one
   of. The draft goes when the receipt turns formal (acc/receipts formaliseReceipt) and the real entry posts on the
   bank the money landed in. Card money is not drafted: merchant reconciliation confirms it. */
export const DRAFT_SOURCE = { SOPAY: 'SOPAY_DRAFT', SIPAY: 'SIPAY_DRAFT' } as const;
const CARD_METHODS = new Set(['merchant', 'installment']);
/** Is a draft entry made for this payment while it waits? */
export const draftsWhileWaiting = (method: string | null | undefined, amountSen: unknown): boolean =>
  awaitsConfirmation(method, amountSen) && !CARD_METHODS.has(String(method ?? ''));

/** Write a payment's entry, its draft first in mind (finance, 21 Dec 2026). `input` carries the payment's own source
    (SOPAY / SIPAY). Drafting: the payment's draft is written again in place if it has one, else a new draft. Posting:
    its draft posts IN PLACE, keeping its number, so the entry finance saw waiting is the one that posts; with no draft
    it posts as it always did. A draft that cannot be reused (another month) is discarded first. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped PostgREST client, as every poster here takes it
async function writePaymentEntry(sb: any, source: 'SOPAY' | 'SIPAY', input: PostJournalInput, draft: boolean): Promise<PostJournalResult> {
  const sourceType = draft ? DRAFT_SOURCE[source] : source;
  const paymentId = String(input.sourceDocNo ?? '');
  let q = sb.from('journal_entries').select('id').eq('source_type', DRAFT_SOURCE[source]).eq('source_doc_no', paymentId).eq('posted', false);
  if (input.companyId != null) q = q.eq('company_id', input.companyId);
  const { data, error } = await q;
  if (error) return { ok: false, status: 'idempotency_read_failed', reason: error.message };
  const held = ((data ?? []) as Array<{ id: string }>)[0] as { id: string } | undefined;
  if (held) {
    const r = await rewriteDraftJournal(sb, held.id, { ...input, sourceType, postNow: !draft });
    if (r && !(r.ok && r.status === 'already_posted')) return r;
    /* Not reusable, or the payment posted elsewhere meanwhile: the draft goes. */
    await discardDraftEntry(sb, source, paymentId);
    if (r) return r;
  }
  return postJournal(sb, { ...input, sourceType, postNow: !draft });
}

/** The method of a row that moved money from a cancelled order (docs/bugs/0927). */
export const CONVERTED_METHOD = 'converted';
/** The transfer's own source type — one entry per converted row, keyed on the row's id like SOPAY. */
export const CONVERT_SOURCE = 'SOCONV';

export type PostPaymentResult =
  | { ok: true; status: 'posted' | 'already_posted'; jeNo: string; jeId: string }
  /** The DRAFT entry of money still waiting for the bank (draft: true): written, booking nothing. */
  | { ok: true; status: 'drafted'; jeNo: string; jeId: string }
  /** draft: true on money no draft is made for (card money, a credit applied, an amount of nothing). */
  | { ok: true; status: 'skipped_no_draft' }
  /** skipped_before_ledger_start: dated before the books start (Conts) — in the opening balances. */
  | { ok: true; status: 'skipped_imported' | 'skipped_zero' | 'skipped_before_ledger_start' }
  /** Finance has not confirmed the money yet (its receipt is not FORMAL): nothing written, a normal wait. */
  | { ok: true; status: 'waiting_confirmation' }
  /** The dry run's answer: the gate would take it, with these lines (docs/bugs/0652). */
  | { ok: true; status: 'would_post'; entryDate: string; lines: RuleLine[] }
  | { ok: false; status: string; reason?: string };

/** Resolve the acquirer's transit account by the DISPLAY name the sales panel
    stores (brief §2.13: same row for screen and ledger). Unmapped or unreadable
    → null, and the caller books to the generic EDC transit LOUDLY. */
async function transitFor(
  sb: any,
  companyId: number | null,
  merchantProvider: string | null,
): Promise<string | null> {
  if (!merchantProvider) return null;
  const { data, error } = await sb
    .from('acc_acquirers')
    .select('transit_account_code, is_active')
    .eq('company_id', accMastersCompanyId(companyId, 'transitFor'))
    .eq('display_name', merchantProvider.trim())
    .maybeSingle();
  if (error) {
    /* eslint-disable-next-line no-console */
    console.error('[acc/payments] acquirer lookup failed — using generic EDC transit:', merchantProvider, error.message);
    return null;
  }
  if (!data) {
    /* eslint-disable-next-line no-console */
    console.error(`[acc/payments] UNMAPPED ACQUIRER "${merchantProvider}" — booked to generic EDC transit; add it to scm.acc_acquirers`);
    return null;
  }
  return (data as { transit_account_code: string }).transit_account_code;
}

/** The customer's party CODE on an AR line: the debtor code when the business
    keeps one, else the customer's own id (owner 2026-09-08 — one customer, one
    code; 2990 keeps no debtor codes and every order carries a customer_id).
    Blank strings count as absent. One home: the refund voucher and the repair
    script apply the same rule. */
export const customerPartyCode = (debtorCode: string | null | undefined, customerId: string | null | undefined): string | null => {
  const code = String(debtorCode ?? '').trim();
  if (code !== '') return code;
  const id = String(customerId ?? '').trim();
  return id !== '' ? id : null;
};

/** The date the money moved (§2.5: document date drives reports), falling back
    to nothing — a payment with no paid_at is refused rather than dated today. */
const paymentDate = (paidAt: string | null): string | null => {
  const d = (paidAt ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
};

/** The bank a confirmed payment landed in (null: none named, BANK_DEFAULT
    answers), or the wait, or the failed read. Card money ignores the bank and
    keeps its clearing account; a row that is not money arriving (a customer
    credit applied) has nothing to confirm and keeps today's posting.
    `legacy`: posted before confirmation existed and not confirmed since — it
    keeps the accounts it was first posted to (cash CASH, transfer
    BANK_DEFAULT). `wasPosted`: the caller just reversed this payment's live
    entry to re-post an edit, so its old posting still speaks for it. */
async function confirmedMoney(
  sb: any,
  source: 'SOPAY' | 'SIPAY',
  p: { id: string; method: string; amount_sen: number },
  companyId: number | null,
  wasPosted: boolean,
): Promise<{ ok: true; bank: string | null; legacy: boolean } | { ok: true; waiting: true } | { ok: false; status: string; reason: string }> {
  if (!awaitsConfirmation(p.method, p.amount_sen)) return { ok: true, bank: null, legacy: false };
  const conf = await receiptConfirmation(sb, companyId, source, p.id);
  if (!conf.ok) return { ok: false, status: 'receipt_read_failed', reason: conf.reason };
  if (!conf.confirmed && !wasPosted) return { ok: true, waiting: true };
  return { ok: true, bank: conf.channelAccountCode, legacy: conf.legacy || !conf.confirmed };
}

/** The debit account a confirmed cash / transfer payment books: the bank
    finance chose, BANK_DEFAULT when none was named; a legacy posting keeps the
    old rule (no bank passed). */
const moneyAccountOf = (money: { bank: string | null; legacy: boolean }, bankDefault: string): string | null =>
  money.legacy ? null : (money.bank || bankDefault);

export async function postSoPayment(sb: any, p: SoPaymentRow, opts: { dryRun?: boolean; wasPosted?: boolean; draft?: boolean } = {}): Promise<PostPaymentResult> {
  if (opts.draft && !draftsWhileWaiting(p.method, p.amount_sen)) return { ok: true, status: 'skipped_no_draft' };
  if (p.method === 'imported') return { ok: true, status: 'skipped_imported' };
  /* Money moved from a cancelled order is not money received: it books the
     transfer between the two customers' AR, never a bank (docs/bugs/0927). */
  if (p.method === CONVERTED_METHOD) return postConvertedPayment(sb, p, opts);
  const amountSen = Number(p.amount_sen);
  if (!Number.isInteger(amountSen) || amountSen <= 0) return { ok: true, status: 'skipped_zero' };
  const entryDate = paymentDate(p.paid_at);
  if (!entryDate) return { ok: false, status: 'bad_paid_at', reason: `payment ${p.id} has no usable paid_at` };
  const money = opts.draft
    ? { ok: true as const, bank: null, legacy: false }
    : await confirmedMoney(sb, 'SOPAY', p, p.company_id ?? null, opts.wasPosted === true);
  if (!money.ok) return { ok: false, status: money.status, reason: money.reason };
  if ('waiting' in money) return { ok: true, status: 'waiting_confirmation' };

  // The SO carries the company and the customer identity for the AR leg.
  // The order table names its customer debtor_name (and the phone, phone) —
  // docs/bugs/0655: this read asked for customer_name, a column it never had,
  // and every customer payment since the hook landed died here.
  // The party CODE (owner 2026-09-08: 一个 customer 一个 account code → 做):
  // the debtor code when the business keeps one (HOUZS), else the order's own
  // customer_id — every 2990 order has one and no two customers share it —
  // so the sub-ledger keys on the customer, never on a name that two people
  // can share or one person can misspell. The name still rides beside it.
  const { data: so, error: soErr } = await sb
    .from('mfg_sales_orders')
    .select('company_id, debtor_name, phone, customer_id, debtor_code')
    .eq('doc_no', p.so_doc_no)
    .maybeSingle();
  if (soErr) return { ok: false, status: 'so_read_failed', reason: soErr.message };
  const order = so as { company_id?: number | null; debtor_name?: string | null; customer_id?: string | null; debtor_code?: string | null } | null;
  const companyId = order?.company_id ?? p.company_id ?? null;
  const customerName = order?.debtor_name ?? null;
  const customerCode = customerPartyCode(order?.debtor_code, order?.customer_id);

  /* Conts: the customer's own control (scm.debtors); a customer with none waits for finance, never the AR rule. */
  const dr = await resolveDebtorRoles(sb, companyId, customerCode);
  if (!dr.ok) return dr.noAccount ? noAccountResult(sb, companyId, entryDate, dr.error) : { ok: false, status: 'post_failed', reason: dr.error };
  const roles = dr.roles;
  const transit = p.method === 'merchant' || p.method === 'installment'
    ? await transitFor(sb, companyId, p.merchant_provider)
    : null;

  const input = {
    companyId,
    entryDate,
    sourceType: 'SOPAY',
    sourceDocNo: p.id,
    narration: `${opts.draft ? 'Waiting for the bank — ' : ''}Payment ${p.method} on ${p.so_doc_no}${customerName ? ` — ${customerName}` : ''}`,
    lines: customerPaymentLines(roles, {
      method: p.method,
      docNo: p.so_doc_no,
      transitAccountCode: transit,
      moneyAccountCode: moneyAccountOf(money, roles.BANK_DEFAULT),
      customerCode,
      customerName,
    }, amountSen),
  };
  /* DRY RUN (docs/bugs/0652): "would this post, and if not, why?" — answered
     by the gate's own checks with nothing written. The hook itself only ever
     logged its refusals to the console, so this is the diagnosis it never had. */
  if (opts.dryRun) {
    const v = await validateJournal(sb, input);
    if (!v.ok) return { ok: false, status: v.status, reason: v.reason };
    return { ok: true, status: 'would_post', entryDate, lines: input.lines };
  }
  const r = await writePaymentEntry(sb, 'SOPAY', input, opts.draft === true);
  if (r.ok) {
    if (opts.draft) return { ok: true, status: 'drafted', jeNo: r.jeNo, jeId: r.jeId };
    if (r.status === 'already_posted') return { ok: true, status: 'already_posted', jeNo: r.jeNo, jeId: r.jeId };
    return { ok: true, status: 'posted', jeNo: r.jeNo, jeId: r.jeId };
  }
  if (r.status === 'before_ledger_start') return { ok: true, status: 'skipped_before_ledger_start' };
  return { ok: false, status: r.status, reason: r.reason };
}

/** The order's customer, the way every AR leg names them (docs/bugs/0655): the
    company, the name, and the party code by the one rule. */
async function orderCustomer(sb: any, docNo: string): Promise<{ ok: true; companyId: number | null; code: string | null; name: string | null } | { ok: false; reason: string }> {
  const { data, error } = await sb
    .from('mfg_sales_orders')
    .select('company_id, debtor_name, customer_id, debtor_code')
    .eq('doc_no', docNo)
    .maybeSingle();
  if (error) return { ok: false, reason: error.message };
  const o = data as { company_id?: number | null; debtor_name?: string | null; customer_id?: string | null; debtor_code?: string | null } | null;
  if (!o) return { ok: false, reason: `${docNo} not found` };
  return { ok: true, companyId: o.company_id ?? null, code: customerPartyCode(o.debtor_code, o.customer_id), name: o.debtor_name ?? null };
}

/**
 * A converted row's entry: Dr AR of the cancelled order's customer / Cr AR of
 * the new order's customer, dated the day the money was moved (docs/bugs/0927).
 * Keyed (SOCONV, the converted row's id), so a retry echoes. The row names
 * the cancelled order; that order names the customer released.
 */
async function postConvertedPayment(sb: any, p: SoPaymentRow, opts: { dryRun?: boolean }): Promise<PostPaymentResult> {
  const amountSen = Number(p.amount_sen);
  if (!Number.isInteger(amountSen) || amountSen <= 0) return { ok: true, status: 'skipped_zero' };
  const fromDocNo = String(p.converted_from_so_doc_no ?? '').trim();
  if (!fromDocNo) return { ok: false, status: 'no_source_order', reason: `converted payment ${p.id} names no order it moved money from` };
  const [from, to] = await Promise.all([orderCustomer(sb, fromDocNo), orderCustomer(sb, p.so_doc_no)]);
  if (!from.ok) return { ok: false, status: 'so_read_failed', reason: from.reason };
  if (!to.ok) return { ok: false, status: 'so_read_failed', reason: to.reason };
  const companyId = to.companyId ?? p.company_id ?? null;
  /* The transfer is dated the day it was made; a converted row keeps the
     original paid_at for the screen, so the entry date rides beside it. */
  const entryDate = (p.created_at ? mytDateOf(p.created_at) : null) ?? paymentDate(p.paid_at);
  if (!entryDate) return { ok: false, status: 'bad_paid_at', reason: `converted payment ${p.id} has no usable date` };
  const roles = await resolveRoles(sb, companyId);
  /* Conts: each customer's own control — the money leaves one and lands on the other. */
  const [fromCtl, toCtl] = await Promise.all([debtorControl(sb, companyId, from.code), debtorControl(sb, companyId, to.code)]);
  if (!fromCtl.ok) return { ok: false, status: 'post_failed', reason: fromCtl.error };
  if (!toCtl.ok) return { ok: false, status: 'post_failed', reason: toCtl.error };
  /* Never guessed onto the AR rule: a customer with no account waits for finance (chew, 29 Oct 2026). */
  if (!fromCtl.control) return noAccountResult(sb, companyId, entryDate, noCustomerAccountReason(from.code));
  if (!toCtl.control) return noAccountResult(sb, companyId, entryDate, noCustomerAccountReason(to.code));
  const input = {
    companyId,
    entryDate,
    sourceType: CONVERT_SOURCE,
    sourceDocNo: p.id,
    narration: `Money on ${fromDocNo} moved to ${p.so_doc_no}${to.name ? ` — ${to.name}` : ''}`,
    lines: orderMoneyTransferLines(roles, { fromDocNo, toDocNo: p.so_doc_no, from: { code: from.code, name: from.name, control: fromCtl.control }, to: { code: to.code, name: to.name, control: toCtl.control } }, amountSen),
  };
  if (opts.dryRun) {
    const v = await validateJournal(sb, input);
    if (!v.ok) return { ok: false, status: v.status, reason: v.reason };
    return { ok: true, status: 'would_post', entryDate, lines: input.lines };
  }
  const r = await postJournal(sb, input);
  if (r.ok) {
    if (r.status === 'already_posted') return { ok: true, status: 'already_posted', jeNo: r.jeNo, jeId: r.jeId };
    return { ok: true, status: 'posted', jeNo: r.jeNo, jeId: r.jeId };
  }
  if (r.status === 'before_ledger_start') return { ok: true, status: 'skipped_before_ledger_start' };
  return { ok: false, status: r.status, reason: r.reason };
}

/** Void the ledger entry for a DELETED payment row — the payment's own
    (SOPAY), or the transfer a converted row booked (SOCONV; docs/bugs/0927).
    Idempotent; nothing to reverse (an imported/never-posted row) is a success. */
export async function reverseSoPayment(
  sb: any,
  paymentId: string,
  soDocNo: string,
): Promise<ReverseJournalResult> {
  const own = await reverseJournal(sb, {
    sourceType: 'SOPAY',
    sourceDocNo: paymentId,
    narration: (orig) => `Reversal of ${orig.je_no} — payment on ${soDocNo} deleted`,
  });
  if (!own.ok || own.status !== 'nothing_to_reverse') return own;
  return reverseJournal(sb, {
    sourceType: CONVERT_SOURCE,
    sourceDocNo: paymentId,
    narration: (orig) => `Reversal of ${orig.je_no} — money moved to ${soDocNo} moved back`,
  });
}

export type SiPaymentRow = {
  id: string;
  sales_invoice_id: string;
  paid_at: string | null;
  method: string;
  merchant_provider: string | null;
  amount_sen: number;
  company_id: number | null;
};

export async function postSiPayment(sb: any, p: SiPaymentRow, opts: { draft?: boolean } = {}): Promise<PostPaymentResult> {
  if (opts.draft && !draftsWhileWaiting(p.method, p.amount_sen)) return { ok: true, status: 'skipped_no_draft' };
  if (p.method === 'imported') return { ok: true, status: 'skipped_imported' };
  const amountSen = Number(p.amount_sen);
  if (!Number.isInteger(amountSen) || amountSen <= 0) return { ok: true, status: 'skipped_zero' };
  const entryDate = paymentDate(p.paid_at);
  if (!entryDate) return { ok: false, status: 'bad_paid_at', reason: `payment ${p.id} has no usable paid_at` };

  const { data: si, error: siErr } = await sb
    .from('sales_invoices')
    .select('invoice_number, company_id, debtor_code, debtor_name, migrated_no_stock, opening_balance, so_doc_no')
    .eq('id', p.sales_invoice_id)
    .maybeSingle();
  if (siErr) return { ok: false, status: 'si_read_failed', reason: siErr.message };
  const inv = si as { invoice_number?: string; company_id?: number | null; debtor_code?: string | null; debtor_name?: string | null; migrated_no_stock?: boolean | null; opening_balance?: boolean | null; so_doc_no?: string | null } | null;
  if (!inv) return { ok: false, status: 'si_not_found', reason: p.sales_invoice_id };
  /* A migrated invoice booked NO receivable here (AutoCount carries it), so
     its payment must not relieve an AR this ledger never recorded. */
  if (inv.migrated_no_stock === true) return { ok: true, status: 'skipped_imported' };
  const money = opts.draft
    ? { ok: true as const, bank: null, legacy: false }
    : await confirmedMoney(sb, 'SIPAY', p, inv.company_id ?? p.company_id ?? null, false);
  if (!money.ok) return { ok: false, status: money.status, reason: money.reason };
  if ('waiting' in money) return { ok: true, status: 'waiting_confirmation' };

  const companyId = inv.company_id ?? p.company_id ?? null;
  /* The customer the invoice named on its AR (post-si-revenue): the debtor code, else the order's customer — so the
     invoice and its payment net on one party. */
  let customerCode: string | null = customerPartyCode(inv.debtor_code, null);
  if (!customerCode && inv.so_doc_no) {
    const o = await orderCustomer(sb, inv.so_doc_no);
    if (!o.ok) return { ok: false, status: 'so_read_failed', reason: o.reason };
    customerCode = o.code;
  }
  const dr = await resolveDebtorRoles(sb, companyId, customerCode);
  if (!dr.ok) return dr.noAccount ? noAccountResult(sb, companyId, entryDate, dr.error) : { ok: false, status: 'post_failed', reason: dr.error };
  const roles = dr.roles;
  const transit = p.method === 'merchant' || p.method === 'installment'
    ? await transitFor(sb, companyId, p.merchant_provider)
    : null;
  /* Conts: it comes off the departments the invoice was debited in (acc/rules siLines), so the aging and the trial
     balance of one department net out as it is paid: cleaning billed to an outside client is Rental's. */
  const { data: items, error: itemsErr } = await sb.from('sales_invoice_items').select('item_group, line_total_sen').eq('sales_invoice_id', p.sales_invoice_id);
  if (itemsErr) return { ok: false, status: 'si_read_failed', reason: `lines: ${itemsErr.message}` };
  let billed: Array<{ department: Department | null; sen: number }> = ((items ?? []) as Array<{ item_group: string | null; line_total_sen: number | null }>)
    .map((i) => ({ department: salesDepartment(i.item_group), sen: Number(i.line_total_sen ?? 0) }));
  /* An invoice brought in from AutoCount has no lines here (acc/opening), so its payment read as Supply chain's. An
     outside cleaning client's is Rental's, as AutoCount's own receipts from them are; any other comes off the departments
     AutoCount's entry debited, or off Supply chain, where the opening balance is, when these books do not have the entry. */
  if (billed.length === 0 && inv.opening_balance === true && companyId != null) {
    if (customerCode === CLEANING_DEBTOR) billed = [{ department: 'rental', sen: amountSen }];
    else {
      const debits = await autocountDebits(sb, companyId, String(inv.invoice_number ?? ''));
      if (!debits.ok) return { ok: false, status: 'si_read_failed', reason: `AutoCount entry: ${debits.error}` };
      billed = debits.lines;
    }
  }
  const departments = settlementDepartments(amountSen, [{ sen: amountSen, lines: billed }]);

  const r = await writePaymentEntry(sb, 'SIPAY', {
    companyId,
    entryDate,
    sourceType: 'SIPAY',
    sourceDocNo: p.id,
    narration: `${opts.draft ? 'Waiting for the bank — ' : ''}Payment ${p.method} on ${inv.invoice_number ?? p.sales_invoice_id}${inv.debtor_name ? ` — ${inv.debtor_name}` : ''}`,
    lines: customerPaymentLines(roles, {
      method: p.method,
      docNo: inv.invoice_number ?? p.sales_invoice_id,
      transitAccountCode: transit,
      moneyAccountCode: moneyAccountOf(money, roles.BANK_DEFAULT),
      customerCode,
      customerName: inv.debtor_name ?? null,
      departments,
    }, amountSen),
  }, opts.draft === true);
  if (r.ok) {
    if (opts.draft) return { ok: true, status: 'drafted', jeNo: r.jeNo, jeId: r.jeId };
    if (r.status === 'already_posted') return { ok: true, status: 'already_posted', jeNo: r.jeNo, jeId: r.jeId };
    return { ok: true, status: 'posted', jeNo: r.jeNo, jeId: r.jeId };
  }
  if (r.status === 'before_ledger_start') return { ok: true, status: 'skipped_before_ledger_start' };
  return { ok: false, status: r.status, reason: r.reason };
}

/* ── Backfill — walk every SO payment row that has no ACTIVE ledger entry and
   post it. Batched and idempotent: safe to call repeatedly until `remaining`
   is zero; a row that fails is reported, not retried in-loop, and does not
   stop the batch (§2.14: the failure list IS the output). */
/** One candidate's verdict in a backfill run — real or dry (docs/bugs/0652). */
export type BackfillRow = { id: string; docNo: string; paidOn: string; method: string; amountSen: number; status: string; reason?: string };

export async function backfillSoPayments(
  sb: any,
  batchLimit = 200,
  /** dryRun: put each candidate through the gate's checks and report; write nothing. */
  opts: { dryRun?: boolean } = {},
): Promise<{
  ok: boolean; dryRun: boolean; scanned: number; posted: number; wouldPost: number; skipped: number;
  failed: Array<{ id: string; status: string; reason?: string }>; rows: BackfillRow[]; remaining: number; reason?: string;
}> {
  // Every payment id that already carries an ACTIVE entry.
  const postedIds = new Set<string>();
  {
    let from = 0;
    const page = 1000;
    for (;;) {
      const { data, error } = await sb
        .from('journal_entries')
        .select('source_doc_no, reversed')
        .eq('source_type', 'SOPAY')
        .order('id')
        .range(from, from + page - 1);
      if (error) return { ok: false, dryRun: opts.dryRun === true, scanned: 0, posted: 0, wouldPost: 0, skipped: 0, failed: [], rows: [], remaining: -1, reason: `journal scan: ${error.message}` };
      const rows = (data ?? []) as Array<{ source_doc_no: string | null; reversed: boolean | null }>;
      for (const r of rows) if (r.source_doc_no && !r.reversed) postedIds.add(r.source_doc_no);
      if (rows.length < page) break;
      from += page;
    }
  }

  // Candidate payment rows, oldest first — a deterministic, resumable order.
  const candidates: SoPaymentRow[] = [];
  {
    let from = 0;
    const page = 1000;
    for (;;) {
      const { data, error } = await sb
        .from('mfg_sales_order_payments')
        .select('id, so_doc_no, paid_at, method, merchant_provider, amount_sen, company_id, converted_from_so_doc_no, created_at')
        .neq('method', 'imported')
        .order('paid_at')
        .order('id')
        .range(from, from + page - 1);
      if (error) return { ok: false, dryRun: opts.dryRun === true, scanned: 0, posted: 0, wouldPost: 0, skipped: 0, failed: [], rows: [], remaining: -1, reason: `payments scan: ${error.message}` };
      const rows = (data ?? []) as SoPaymentRow[];
      for (const r of rows) if (!postedIds.has(r.id)) candidates.push(r);
      if (rows.length < page) break;
      from += page;
    }
  }

  const batch = candidates.slice(0, batchLimit);
  let posted = 0;
  let skipped = 0;
  let wouldPost = 0;
  const failed: Array<{ id: string; status: string; reason?: string }> = [];
  const rows: BackfillRow[] = [];
  for (const p of batch) {
    const r = await postSoPayment(sb, p, opts);
    if (r.ok && (r.status === 'posted' || r.status === 'already_posted')) posted += 1;
    else if (r.ok && r.status === 'would_post') wouldPost += 1;
    else if (r.ok) skipped += 1;
    else failed.push({ id: p.id, status: r.status, reason: r.reason });
    rows.push({
      id: p.id, docNo: p.so_doc_no, paidOn: String(p.paid_at ?? '').slice(0, 10), method: p.method,
      amountSen: Number(p.amount_sen), status: r.status, ...(r.ok ? {} : { reason: r.reason }),
    });
  }

  return {
    ok: true,
    dryRun: opts.dryRun === true,
    scanned: candidates.length,
    posted,
    wouldPost,
    skipped,
    failed,
    rows,
    remaining: Math.max(0, candidates.length - batch.length) + failed.length,
  };
}

/** Void the ledger entry for a DELETED SI payment row. Idempotent. */
export async function reverseSiPayment(
  sb: any,
  paymentId: string,
  invoiceNo: string | null,
): Promise<{ ok: boolean; status: string; reason?: string }> {
  return reverseJournal(sb, {
    sourceType: 'SIPAY',
    sourceDocNo: paymentId,
    narration: (orig) => `Reversal of ${orig.je_no} — payment on ${invoiceNo ?? 'invoice'} deleted`,
  });
}

/** Book every not-yet-booked payment of ONE invoice. The quick-pay route's
    insert does not return the new row, so its hook (and the normal route's)
    posts by convergence instead: the engine's idempotency makes already-booked
    rows no-op, so this is also a per-invoice self-heal. */
export async function postUnpostedSiPayments(
  sb: any,
  salesInvoiceId: string,
): Promise<{ ok: boolean; posted: number; failed: number; reason?: string }> {
  const { data, error } = await sb
    .from('sales_invoice_payments')
    .select('id, sales_invoice_id, paid_at, method, merchant_provider, amount_sen, company_id')
    .eq('sales_invoice_id', salesInvoiceId);
  if (error) return { ok: false, posted: 0, failed: 0, reason: error.message };
  let posted = 0;
  let failed = 0;
  for (const row of (data ?? []) as SiPaymentRow[]) {
    const r = await postSiPayment(sb, row);
    if (r.ok) {
      if (r.status === 'posted') posted += 1;
    } else {
      failed += 1;
      /* eslint-disable-next-line no-console */
      console.error('[acc/payments] SI payment not booked:', row.id, r.status, r.reason);
    }
  }
  return { ok: true, posted, failed };
}

/* ── Payments that never reached the ledger ────────────────────────────────
   A booking failure does NOT fail the operator's save: sales must be able to
   record money whatever the accounting module is doing (so-payment-row.ts logs
   and carries on). The cost of that choice is that a failure is INVISIBLE —
   the money is on the order and not in the books, and only a server log knows.

   Owner, asked whether the accounting page should say so: 要.

   THE CUTOFF IS THE WHOLE PROBLEM. About 2,700 historical payments are
   deliberately unbooked — the owner's decision during the trial period, no
   backfill until he names an official start date — so a list of "everything
   unbooked" would open on 2,700 rows and be read as noise on day one. A panel
   nobody reads is worse than no panel: it is a silenced alarm.

   So the cutoff is DERIVED: the earliest date this company ever booked a
   payment. Before that date the module was not running here, and unbooked is
   the expected state; on or after it, unbooked means something failed. The
   date is returned so the screen can show it — a derived boundary that nobody
   can see is its own kind of lie. When the owner sets an official start date,
   that replaces this derivation and the rest of this function is unchanged. */

export type UnbookedPayment = {
  source: 'SOPAY' | 'SIPAY';
  id: string;
  docNo: string;
  paidOn: string;
  amountSen: number;
  method: string;
};

/** What the payment tables hold when NOTHING has ever booked — the same
    three skips as the poster (imported, zero, undated), so the figure is the
    money the hook should have moved and did not. */
export type NeverBooked = { count: number; totalSen: number; firstPaidOn: string | null; lastPaidOn: string | null };

async function neverBookedSummary(sb: any, companyId: number): Promise<{ ok: true; summary: NeverBooked } | { ok: false; reason: string }> {
  const summary: NeverBooked = { count: 0, totalSen: 0, firstPaidOn: null, lastPaidOn: null };
  /* Only money finance has confirmed was due to book (acc/receipts). */
  const confirmed = new Set<string>();
  {
    let from = 0;
    const page = 1000;
    for (;;) {
      const { data, error } = await sb.from('acc_official_receipts')
        .select('payment_source, payment_id')
        .eq('company_id', companyId).eq('status', 'FORMAL')
        .order('id')
        .range(from, from + page - 1);
      if (error) return { ok: false, reason: `receipts: ${error.message}` };
      const rows = (data ?? []) as Array<{ payment_source: string; payment_id: string }>;
      for (const r of rows) confirmed.add(`${r.payment_source}:${r.payment_id}`);
      if (rows.length < page) break;
      from += page;
    }
  }
  const fold = (source: 'SOPAY' | 'SIPAY', raw: Array<Record<string, any>>) => {
    for (const r of raw) {
      if (String(r.method ?? '') === 'imported') continue;
      if (awaitsConfirmation(String(r.method ?? ''), r.amount_sen) && !confirmed.has(`${source}:${String(r.id ?? '')}`)) continue;
      const amountSen = Number(r.amount_sen ?? 0);
      if (!Number.isInteger(amountSen) || amountSen <= 0) continue;
      const paidOn = String(r.paid_at ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) continue;
      summary.count += 1;
      summary.totalSen += amountSen;
      if (summary.firstPaidOn == null || paidOn < summary.firstPaidOn) summary.firstPaidOn = paidOn;
      if (summary.lastPaidOn == null || paidOn > summary.lastPaidOn) summary.lastPaidOn = paidOn;
    }
  };
  for (const [table, source] of [['mfg_sales_order_payments', 'SOPAY'], ['sales_invoice_payments', 'SIPAY']] as const) {
    let from = 0;
    const page = 1000;
    for (;;) {
      const { data, error } = await sb.from(table)
        .select('id, paid_at, amount_sen, method')
        .eq('company_id', companyId)
        .neq('method', 'imported')
        .order('id')
        .range(from, from + page - 1);
      if (error) return { ok: false, reason: `${table}: ${error.message}` };
      const rows = (data ?? []) as Array<Record<string, any>>;
      fold(source, rows);
      if (rows.length < page) break;
      from += page;
    }
  }
  return { ok: true, summary };
}

export async function unbookedPayments(
  sb: any,
  companyId: number,
): Promise<
  | { ok: true; since: string | null; rows: UnbookedPayment[]; totalSen: number; neverBooked?: NeverBooked }
  | { ok: false; reason: string }
> {
  /* Every payment id that already carries an ACTIVE entry, and the earliest
     date any of them was booked on. One read serves both. */
  const booked = new Set<string>();
  let since: string | null = null;
  {
    let from = 0;
    const page = 1000;
    for (;;) {
      const { data, error } = await sb.from('journal_entries')
        .select('source_doc_no, entry_date, reversed, source_type')
        .eq('company_id', companyId)
        /* A converted row's entry is the transfer (docs/bugs/0927) — booked, by its own name. */
        .in('source_type', ['SOPAY', 'SIPAY', CONVERT_SOURCE])
        .range(from, from + page - 1);
      if (error) return { ok: false, reason: `journal scan: ${error.message}` };
      const rows = (data ?? []) as Array<{ source_doc_no: string | null; entry_date: string | null; reversed: boolean | null }>;
      for (const r of rows) {
        if (r.reversed || !r.source_doc_no) continue;
        booked.add(r.source_doc_no);
        const day = String(r.entry_date ?? '').slice(0, 10);
        if (day && (since == null || day < since)) since = day;
      }
      if (rows.length < page) break;
      from += page;
    }
  }

  /* No payment has EVER been booked here, so there is no boundary to draw and
     every payment would be listed. Report the STATE instead of the list — with
     how much money that state is holding (docs/bugs/0652: a company whose hook
     had refused every payment read as "all of them" on the card, because
     nothing had ever booked and so there was "no period to check"). */
  if (since == null) {
    const nb = await neverBookedSummary(sb, companyId);
    if (!nb.ok) return { ok: false, reason: nb.reason };
    return { ok: true, since: null, rows: [], totalSen: 0, neverBooked: nb.summary };
  }

  const rows: UnbookedPayment[] = [];
  const take = (
    source: 'SOPAY' | 'SIPAY',
    raw: Array<Record<string, any>>,
    docOf: (r: Record<string, any>) => string,
    confirmed: Set<string>,
  ) => {
    for (const r of raw) {
      const id = String(r.id ?? '');
      if (!id || booked.has(id)) continue;
      /* The same skips as the poster itself, or the panel would report as
         failures the rows it was told to leave alone — a payment finance has
         not confirmed yet is waiting, not failed. */
      const method = String(r.method ?? '');
      if (method === 'imported') continue;
      if (awaitsConfirmation(method, r.amount_sen) && !confirmed.has(id)) continue;
      const amountSen = Number(r.amount_sen ?? 0);
      if (!Number.isInteger(amountSen) || amountSen <= 0) continue;
      const paidOn = String(r.paid_at ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn < since!) continue;
      rows.push({ source, id, docNo: docOf(r), paidOn, amountSen, method });
    }
  };

  const { data: soRaw, error: soErr } = await sb.from('mfg_sales_order_payments')
    .select('id, so_doc_no, paid_at, amount_sen, method')
    .eq('company_id', companyId).gte('paid_at', since);
  if (soErr) return { ok: false, reason: `SO payments: ${soErr.message}` };
  const soRows = (soRaw ?? []) as Array<Record<string, any>>;
  const soConfirmed = await confirmedPaymentIds(sb, companyId, 'SOPAY', soRows.filter((r) => !booked.has(String(r.id ?? ''))).map((r) => String(r.id ?? '')));
  if (!soConfirmed.ok) return { ok: false, reason: `receipts: ${soConfirmed.reason}` };
  take('SOPAY', soRows, (r) => String(r.so_doc_no ?? ''), soConfirmed.ids);

  const { data: siRaw, error: siErr } = await sb.from('sales_invoice_payments')
    .select('id, sales_invoice_id, paid_at, amount_sen, method')
    .eq('company_id', companyId).gte('paid_at', since);
  if (siErr) return { ok: false, reason: `SI payments: ${siErr.message}` };
  const siRows = (siRaw ?? []) as Array<Record<string, any>>;
  const siConfirmed = await confirmedPaymentIds(sb, companyId, 'SIPAY', siRows.filter((r) => !booked.has(String(r.id ?? ''))).map((r) => String(r.id ?? '')));
  if (!siConfirmed.ok) return { ok: false, reason: `receipts: ${siConfirmed.reason}` };
  take('SIPAY', siRows, (r) => String(r.sales_invoice_id ?? ''), siConfirmed.ids);

  /* Oldest first: the one that has been wrong longest is the one to chase. */
  rows.sort((a, b) => a.paidOn.localeCompare(b.paidOn));
  return { ok: true, since, rows, totalSen: rows.reduce((s, r) => s + r.amountSen, 0) };
}

/* ── A payment that no longer says what its entry says ──────────────────────
   The reads behind acc/payment-drift's decision. Both payment tables are
   PAGED in full rather than bounded by a date: the date is one of the things
   that can have been edited, so a window would hide exactly the row it was
   looking for. Only ACTIVE (posted, not reversed) SOPAY/SIPAY entries count —
   a reversed one has already been superseded and says nothing about today. */
export async function paymentEntryDisagreements(
  sb: any,
  companyId: number,
): Promise<{ ok: true; rows: PaymentDrift[]; scanned: number } | { ok: false; reason: string }> {
  const entries: EntryFact[] = [];
  {
    let from = 0;
    const page = 1000;
    for (;;) {
      const { data, error } = await sb.from('journal_entries')
        .select('je_no, source_type, source_doc_no, entry_date, total_debit_sen, narration')
        .eq('company_id', companyId)
        .in('source_type', ['SOPAY', 'SIPAY'])
        .eq('posted', true).eq('reversed', false)
        .order('je_no')
        .range(from, from + page - 1);
      if (error) return { ok: false, reason: `journal scan: ${error.message}` };
      const raw = (data ?? []) as Array<Record<string, any>>;
      for (const r of raw) {
        const docNo = String(r.source_doc_no ?? '');
        if (!docNo) continue;
        entries.push({
          source: String(r.source_type) === 'SIPAY' ? 'SIPAY' : 'SOPAY',
          sourceDocNo: docNo,
          jeNo: String(r.je_no ?? ''),
          entryDate: String(r.entry_date ?? '').slice(0, 10),
          totalDebitSen: Number(r.total_debit_sen ?? 0),
          narration: String(r.narration ?? ''),
        });
      }
      if (raw.length < page) break;
      from += page;
    }
  }
  /* Nothing has been booked here, so nothing can disagree. Skipping the two
     table scans in that case keeps a fresh company cheap. */
  if (entries.length === 0) return { ok: true, rows: [], scanned: 0 };

  const payments: PaymentFact[] = [];
  const readAll = async (
    table: 'mfg_sales_order_payments' | 'sales_invoice_payments',
    source: 'SOPAY' | 'SIPAY',
    docColumn: 'so_doc_no' | 'sales_invoice_id',
  ): Promise<string | null> => {
    let from = 0;
    const page = 1000;
    for (;;) {
      const { data, error } = await sb.from(table)
        .select(`id, ${docColumn}, paid_at, amount_sen, method`)
        .eq('company_id', companyId)
        .neq('method', 'imported')
        .order('id')
        .range(from, from + page - 1);
      if (error) return `${table}: ${error.message}`;
      const raw = (data ?? []) as Array<Record<string, any>>;
      for (const r of raw) {
        const id = String(r.id ?? '');
        if (!id) continue;
        const paidOn = String(r.paid_at ?? '').slice(0, 10);
        payments.push({
          source,
          id,
          docNo: String(r[docColumn] ?? ''),
          paidOn: /^\d{4}-\d{2}-\d{2}$/.test(paidOn) ? paidOn : '',
          amountSen: Number(r.amount_sen ?? 0),
          method: String(r.method ?? ''),
        });
      }
      if (raw.length < page) break;
      from += page;
    }
    return null;
  };

  const soErr = await readAll('mfg_sales_order_payments', 'SOPAY', 'so_doc_no');
  if (soErr) return { ok: false, reason: soErr };
  const siErr = await readAll('sales_invoice_payments', 'SIPAY', 'sales_invoice_id');
  if (siErr) return { ok: false, reason: siErr };

  return { ok: true, rows: paymentEntryDrift(payments, entries), scanned: entries.length };
}
