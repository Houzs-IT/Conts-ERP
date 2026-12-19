// Conts only: an order's payments booked on the customer account the order now has (owner, 19 Dec 2026).
//
// An ordinary order turned into a renovation contract (scm/lib/renovation-from-order) takes the project's own customer
// account. Its payments were booked on the account it had before, often the customer of the order it was copied from, or
// not at all when it had none. Each one booked elsewhere is reversed on its own day and booked again on the contract's
// customer; one finance has confirmed and the books never took is booked now; one finance has not confirmed still waits.
//
// Only the customer changes. The new entry is checked before the old one is reversed: the same bank, day and amount, or
// the payment is left alone and the reason given. A bank statement line matched to the old entry follows the payment to
// its new one, so the bank reconciliation reads as before; a month closed on that bank is never touched. A customer
// finance has since merged into another had this money moved with its balance: into the contract's customer, the payment
// is where it belongs; into any other, it is finance's to sort out.
//
// Running it again carries on: a payment already on the right customer is left alone, and a bank line still naming one
// of its reversed entries moves to the live one.

import { jeNosOf, loadLiveMonthLock } from './bank';
import { lockMonthOf } from './bank-lock';
import { MERGE_SOURCE } from './debtor-merge';
import { reverseJournal } from './engine';
import { postSoPayment, type SoPaymentRow } from './payments';

/* The PostgREST client, as the payments' own poster types it. */
type Db = Parameters<typeof postSoPayment>[0];

export interface RebookedPayment {
  paymentId: string;
  amountSen: number;
  status: 'kept' | 'moved' | 'booked' | 'waiting' | 'not_booked' | 'failed';
  /** Its entry now. */
  jeNo: string | null;
  /** The entry that named the wrong customer, and the one that reversed it. */
  reversedJeNo: string | null;
  contraJeNo: string | null;
  /** Bank statement lines that followed it to its new entry. */
  bankLines: number;
  reason?: string;
}

export type RebookResult = { ok: true; payments: RebookedPayment[] } | { ok: false; reason: string };

interface Entry { id: string; je_no: string; entry_date: string | null; source_doc_no: string; reversed: boolean | null }
interface Leg { journal_entry_id: string; account_code: string; debit_sen: number | null; party_type: string | null; party_code: string | null }
type Moved = Pick<RebookedPayment, 'status' | 'jeNo' | 'reversedJeNo' | 'contraJeNo' | 'reason'>;

/** The bank statement lines matched to a payment's reversed entries, moved to its live one: the same money, bank and day.
    The line first, its match after: a run stopped between the two finds the match again. */
async function followBankMatch(sb: Db, companyId: number, from: readonly string[], to: string): Promise<{ ok: true; lines: number } | { ok: false; reason: string }> {
  if (from.length === 0) return { ok: true, lines: 0 };
  const { data, error } = await sb.from('acc_bank_statement_matches').select('id, bank_line_id').eq('company_id', companyId).in('je_no', [...from]);
  if (error) return { ok: false, reason: `its bank match could not be read: ${error.message}` };
  const matches = (data ?? []) as Array<{ id: number; bank_line_id: number }>;
  if (matches.length === 0) return { ok: true, lines: 0 };
  const lineIds = [...new Set(matches.map((m) => Number(m.bank_line_id)))];
  const { data: lines, error: lErr } = await sb.from('acc_bank_statement_lines').select('id, posted_je_no').eq('company_id', companyId).in('id', lineIds);
  if (lErr) return { ok: false, reason: `its bank statement line could not be read: ${lErr.message}` };
  for (const l of (lines ?? []) as Array<{ id: number; posted_je_no: string | null }>) {
    const named = jeNosOf(l.posted_je_no);
    if (!named.some((n) => from.includes(n))) continue;
    const { error: uErr } = await sb.from('acc_bank_statement_lines')
      .update({ posted_je_no: named.map((n) => (from.includes(n) ? to : n)).join(', '), updated_at: new Date().toISOString() })
      .eq('company_id', companyId).eq('id', l.id);
    if (uErr) return { ok: false, reason: `its bank statement line could not be moved: ${uErr.message}` };
  }
  const { error: mErr } = await sb.from('acc_bank_statement_matches').update({ je_no: to }).eq('company_id', companyId).in('id', matches.map((m) => m.id));
  return mErr ? { ok: false, reason: `its bank match could not be moved: ${mErr.message}` } : { ok: true, lines: lineIds.length };
}

/** Where a customer's balance went when finance merged it into another (acc/debtor-merge); null when it was not. */
async function mergedInto(sb: Db, companyId: number, code: string): Promise<{ ok: true; into: string | null } | { ok: false; reason: string }> {
  const { data, error } = await sb.from('journal_entries').select('source_doc_no, reversed').eq('company_id', companyId).eq('source_type', MERGE_SOURCE).like('source_doc_no', `${code}>%`);
  if (error) return { ok: false, reason: `the merges of ${code} could not be read: ${error.message}` };
  const live = ((data ?? []) as Array<{ source_doc_no: string; reversed: boolean | null }>).find((m) => !m.reversed);
  return { ok: true, into: live ? live.source_doc_no.slice(code.length + 1) : null };
}

/** A payment booked on another customer: reversed on its own day and booked again on the order's customer, when nothing
    but the customer changes. */
async function moveToCustomer(sb: Db, companyId: number, pay: SoPaymentRow, entry: Entry, money: Leg | undefined): Promise<Moved> {
  const stays = (reason: string): Moved => ({ status: 'failed', jeNo: entry.je_no, reversedJeNo: null, contraJeNo: null, reason });
  const day = String(entry.entry_date ?? '').slice(0, 10);
  const bank = money?.account_code ?? '';
  const month = lockMonthOf(day);
  const lock = await loadLiveMonthLock(sb, companyId, bank, month);
  if (!lock.ok) return stays(`the closed months of ${bank} could not be read: ${lock.reason}`);
  if (lock.lock) return stays(`the ${month} bank reconciliation for ${bank} is closed. Reopen that month first.`);

  /* Asked first, so the old entry is never reversed for a booking that would be refused, or land elsewhere. */
  const would = await postSoPayment(sb, pay, { dryRun: true, wasPosted: true });
  if (!would.ok) return stays(would.reason ?? would.status);
  if (would.status !== 'would_post') return stays(would.status);
  const lands = would.lines.find((l) => l.debitSen > 0);
  if (would.entryDate !== day || lands?.accountCode !== bank || lands.debitSen !== Number(money?.debit_sen ?? 0)) {
    return stays(`its entry ${entry.je_no} no longer reads as the payment does (bank, day or amount): leave this one to finance.`);
  }

  const undone = await reverseJournal(sb, {
    sourceType: 'SOPAY', jeId: entry.id, companyId, entryDate: day,
    narration: (orig) => `Reversal of ${orig.je_no}: the payment on ${pay.so_doc_no} belongs to the contract's own customer`,
  });
  if (!undone.ok) return stays(undone.reason ?? undone.status);
  if (undone.status !== 'reversed') return stays(undone.status);
  const reversed = { reversedJeNo: undone.originalJeNo, contraJeNo: undone.jeNo };
  const booked = await postSoPayment(sb, pay, { wasPosted: true });
  if (booked.ok && (booked.status === 'posted' || booked.status === 'already_posted')) return { status: 'moved', jeNo: booked.jeNo, ...reversed };
  return { status: 'failed', jeNo: null, ...reversed, reason: booked.ok ? booked.status : booked.reason ?? booked.status };
}

export async function bookPaymentsOnCustomer(sb: Db, p: { companyId: number; soDocNo: string }): Promise<RebookResult> {
  const { companyId, soDocNo } = p;
  const { data: order, error: oErr } = await sb.from('mfg_sales_orders').select('debtor_code').eq('company_id', companyId).eq('doc_no', soDocNo).maybeSingle();
  if (oErr) return { ok: false, reason: `${soDocNo} could not be read: ${oErr.message}` };
  const customerCode = String((order as { debtor_code?: string | null } | null)?.debtor_code ?? '').trim();
  if (!customerCode) return { ok: false, reason: `${soDocNo} has no customer account.` };

  const { data: rows, error } = await sb.from('mfg_sales_order_payments')
    .select('id, so_doc_no, paid_at, method, merchant_provider, amount_sen, company_id, converted_from_so_doc_no, created_at')
    .eq('so_doc_no', soDocNo).order('paid_at').order('id');
  if (error) return { ok: false, reason: `The payments of ${soDocNo} could not be read: ${error.message}` };
  const payments = (rows ?? []) as SoPaymentRow[];
  if (payments.length === 0) return { ok: true, payments: [] };

  const { data: entries, error: eErr } = await sb.from('journal_entries').select('id, je_no, entry_date, source_doc_no, reversed')
    .eq('company_id', companyId).eq('source_type', 'SOPAY').in('source_doc_no', payments.map((x) => x.id));
  if (eErr) return { ok: false, reason: `The payments' journals could not be read: ${eErr.message}` };
  const entriesOf = (id: string) => ((entries ?? []) as Entry[]).filter((e) => String(e.source_doc_no) === id);
  const liveIds = ((entries ?? []) as Entry[]).filter((e) => !e.reversed).map((e) => e.id);
  let legs: Leg[] = [];
  if (liveIds.length > 0) {
    const { data: lines, error: lErr } = await sb.from('journal_entry_lines').select('journal_entry_id, account_code, debit_sen, party_type, party_code').in('journal_entry_id', liveIds);
    if (lErr) return { ok: false, reason: `The payments' journal lines could not be read: ${lErr.message}` };
    legs = (lines ?? []) as Leg[];
  }

  const out: RebookedPayment[] = [];
  for (const pay of payments) {
    const mine = entriesOf(String(pay.id));
    const entry = mine.find((e) => !e.reversed) ?? null;
    const lines = entry ? legs.filter((l) => String(l.journal_entry_id) === String(entry.id)) : [];
    const party = lines.find((l) => l.party_type === 'CUSTOMER')?.party_code ?? null;
    const merged = entry && party && party !== customerCode ? await mergedInto(sb, companyId, party) : { ok: true as const, into: null };
    let now: Moved;
    if (entry && (party === customerCode || (merged.ok && merged.into === customerCode))) {
      now = { status: 'kept', jeNo: entry.je_no, reversedJeNo: null, contraJeNo: null };
    } else if (entry && (!merged.ok || merged.into)) {
      now = { status: 'failed', jeNo: entry.je_no, reversedJeNo: null, contraJeNo: null,
        reason: merged.ok ? `its customer ${party} was merged into ${merged.into}: leave this one to finance.` : merged.reason };
    } else if (entry) {
      now = await moveToCustomer(sb, companyId, pay, entry, lines.find((l) => Number(l.debit_sen ?? 0) > 0));
    } else {
      /* Never booked, or a move that stopped halfway: one that was booked once keeps being booked. */
      const booked = await postSoPayment(sb, pay, { wasPosted: mine.length > 0 });
      now = { status: 'failed', jeNo: null, reversedJeNo: null, contraJeNo: null };
      if (!booked.ok) now.reason = booked.reason ?? booked.status;
      else if (booked.status === 'posted' || booked.status === 'already_posted') now = { ...now, status: 'booked', jeNo: booked.jeNo };
      else now = { ...now, status: booked.status === 'waiting_confirmation' ? 'waiting' : 'not_booked', reason: booked.status };
    }
    /* A bank line still naming an entry of this payment that no longer counts moves to the one that does. */
    const old = [...mine.filter((e) => e.reversed).map((e) => e.je_no), ...(now.reversedJeNo ? [now.reversedJeNo] : [])];
    const followed = now.jeNo !== null && now.status !== 'failed' ? await followBankMatch(sb, companyId, old, now.jeNo) : { ok: true as const, lines: 0 };
    const row: RebookedPayment = { paymentId: String(pay.id), amountSen: Number(pay.amount_sen), bankLines: followed.ok ? followed.lines : 0, ...now };
    out.push(followed.ok ? row : { ...row, status: 'failed', reason: followed.reason });
  }
  return { ok: true, payments: out };
}
