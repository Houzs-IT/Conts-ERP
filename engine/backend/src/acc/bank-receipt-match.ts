// ----------------------------------------------------------------------------
// acc/bank-receipt-match — a bank line of customer money, and the receipt waiting for it.
//
// Finance, 21 Dec 2026: "for official receipts, can we draft the journal entries when record money in first, then when
// we do bank reconciliation, the system auto confirm the payment if 100% matched, or to choose if not 100% matched,
// just like Houzs Century ERP". Cash and transfers recorded in The Conts are DRAFT receipts until finance confirms the
// money reached a bank (SOP 4.2), so a customer's transfer on the statement had no entry to match: finance confirmed
// the receipt on Official receipts, then matched the line again here. Now the line is offered the receipts waiting for
// it, and confirming one does both: the receipt turns formal on THIS bank, the payment posts, and the line is matched
// to that entry (acc/receipt-confirm-money).
//
// "100% matched" is the rule payment vouchers already follow (acc/bank-match obviousEntryFor; owner 2026-09-11:
// 只要名字金额一样就自动都对): exactly ONE waiting receipt of the line's amount, to the sen, within a week of the bank's
// day, AND the bank's words name its customer or carry its order, invoice or receipt number. Anything less is offered
// for a person to choose, never confirmed on its own.
// ----------------------------------------------------------------------------

import { ENTRY_MATCH_WINDOW_DAYS, namesAgree } from './bank-match';
import { draftsWhileWaiting } from './payments';
import { confirmReceiptMoney } from './receipt-confirm-money';

type Db = Parameters<typeof confirmReceiptMoney>[0];

/** A DRAFT receipt still waiting for its money to be seen. */
export type WaitingReceipt = {
  id: number;
  orNumber: string;
  /** The order (SO) or invoice the money was recorded on. */
  docNo: string | null;
  customerName: string | null;
  amountSen: number;
  paidAt: string;
  method: string;
};

/** One waiting receipt a bank line could be, ranked. */
export type ReceiptCandidate = WaitingReceipt & {
  daysApart: number;
  /** The bank's words name the customer, or carry the order / invoice / receipt number. */
  named: boolean;
};

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string): number =>
  Math.round(Math.abs(Date.parse(`${a.slice(0, 10)}T00:00:00Z`) - Date.parse(`${b.slice(0, 10)}T00:00:00Z`)) / DAY_MS);

/** Letters and digits only, upper case: "SO-2612-031" and "so2612031" read the same. */
const squash = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Does the bank's text name this receipt — its customer, or its document's number? */
export function bankTextNames(bankText: string, r: Pick<WaitingReceipt, 'customerName' | 'docNo' | 'orNumber'>): boolean {
  if (namesAgree(bankText, r.customerName)) return true;
  const text = squash(bankText);
  return [r.docNo, r.orNumber].some((n) => {
    const s = squash(n ?? '');
    return s.length >= 6 && text.includes(s);
  });
}

/** The waiting receipts a line of money IN could be: the same amount to the sen, within a week of the bank's day,
    not already taken. Named ones first, then the closest day. Money out is never a receipt. */
export function receiptCandidatesFor(
  movement: { bookedOn: string; amountSen: number; text: string },
  receipts: WaitingReceipt[],
  taken: ReadonlySet<number> = new Set(),
): ReceiptCandidate[] {
  if (!(movement.amountSen > 0)) return [];
  return receipts
    .filter((r) => !taken.has(r.id) && r.amountSen === movement.amountSen)
    .map((r) => ({ ...r, daysApart: daysBetween(r.paidAt, movement.bookedOn), named: bankTextNames(movement.text, r) }))
    .filter((r) => r.daysApart <= ENTRY_MATCH_WINDOW_DAYS)
    .sort((a, b) => Number(b.named) - Number(a.named) || a.daysApart - b.daysApart || a.id - b.id);
}

/** The receipt a line OBVIOUSLY is — the only one of its amount in the week, and the bank names it — or null. */
export function obviousReceiptFor(
  movement: { bookedOn: string; amountSen: number; text: string },
  receipts: WaitingReceipt[],
  taken: ReadonlySet<number> = new Set(),
): ReceiptCandidate | null {
  const fits = receiptCandidatesFor(movement, receipts, taken);
  return fits.length === 1 && fits[0]!.named ? fits[0]! : null;
}

/** Every DRAFT receipt of cash or transfer money the company is waiting to see, recorded between `from` and `to`
    (a week either side of the lines asked about is the caller's to add). Card money is merchant reconciliation's. */
export async function loadWaitingReceipts(
  sb: Db, companyId: number, from: string, to: string,
): Promise<{ ok: true; receipts: WaitingReceipt[] } | { ok: false; reason: string }> {
  const out: WaitingReceipt[] = [];
  for (let lo = 0; ; lo += 1000) {
    const { data, error } = await sb.from('acc_official_receipts')
      .select('id, or_number, doc_no, customer_name, amount_sen, paid_at, method')
      .eq('company_id', companyId).eq('status', 'DRAFT')
      .gte('paid_at', from).lte('paid_at', to)
      .order('id').range(lo, lo + 999);
    if (error) return { ok: false, reason: error.message };
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    for (const r of rows) {
      const method = String(r.method ?? '');
      const amountSen = Number(r.amount_sen ?? 0);
      const paidAt = String(r.paid_at ?? '').slice(0, 10);
      if (!paidAt || !draftsWhileWaiting(method, amountSen)) continue;
      out.push({
        id: Number(r.id), orNumber: String(r.or_number ?? ''), docNo: r.doc_no == null ? null : String(r.doc_no),
        customerName: r.customer_name == null ? null : String(r.customer_name), amountSen, paidAt, method,
      });
    }
    if (rows.length < 1000) break;
  }
  return { ok: true, receipts: out };
}

/** A week before the first day and after the last: the window loadWaitingReceipts is asked for. */
export function receiptWindow(days: string[]): { from: string; to: string } | null {
  const sorted = days.filter(Boolean).map((d) => d.slice(0, 10)).sort();
  if (sorted.length === 0) return null;
  const shift = (d: string, by: number) => new Date(Date.parse(`${d}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);
  return { from: shift(sorted[0]!, -ENTRY_MATCH_WINDOW_DAYS), to: shift(sorted.at(-1)!, ENTRY_MATCH_WINDOW_DAYS) };
}

export type LineConfirmOk = { ok: true; orNumber: string; jeNo: string | null; matched: boolean; note: string | null };
export type LineConfirmRefused = { ok: false; http: 400 | 404 | 409 | 500; error: string; message: string };

/**
 * Confirm a waiting receipt against an OPEN bank line of money in, on the line's own bank: the receipt turns formal,
 * the payment posts, and the line is matched to the entry it posted (match_reason `receipt`, or `receipt+name` when
 * done on its own). A posting the books refuse (a customer with no account yet) leaves the receipt formal and the
 * line open, and says why: the line is then matched to the entry once finance has posted it.
 */
export async function confirmReceiptForLine(
  sb: Db,
  input: { companyId: number; lineId: number; receiptId: number; accountCode: string; actor: string | null; reason: 'receipt' | 'receipt+name' },
): Promise<LineConfirmOk | LineConfirmRefused> {
  const { companyId, lineId, receiptId, accountCode, actor } = input;
  const { data: lineRaw, error: lErr } = await sb.from('acc_bank_statement_lines')
    .select('id, amount_sen, state').eq('id', lineId).eq('company_id', companyId).maybeSingle();
  if (lErr) return { ok: false, http: 500, error: 'load_failed', message: lErr.message };
  if (!lineRaw) return { ok: false, http: 404, error: 'not_found', message: 'That bank line is not there any more.' };
  const line = lineRaw as { amount_sen: number; state: string };
  if (String(line.state) !== 'OPEN') return { ok: false, http: 409, error: 'line_not_open', message: 'This bank line is already dealt with. Refresh the page.' };
  const { data: recRaw, error: rErr } = await sb.from('acc_official_receipts')
    .select('id, status, amount_sen, or_number').eq('id', receiptId).eq('company_id', companyId).maybeSingle();
  if (rErr) return { ok: false, http: 500, error: 'load_failed', message: rErr.message };
  if (!recRaw) return { ok: false, http: 404, error: 'not_found', message: `Receipt ${receiptId} not found.` };
  const rec = recRaw as { status: string; amount_sen: number; or_number: string };
  if (rec.status !== 'DRAFT') return { ok: false, http: 409, error: 'already_confirmed', message: `${rec.or_number} is already confirmed. Refresh the page.` };
  if (Number(rec.amount_sen) !== Number(line.amount_sen)) {
    return { ok: false, http: 409, error: 'amounts_differ', message: 'The receipt and the bank line are not the same amount, so one cannot confirm the other.' };
  }

  const done = await confirmReceiptMoney(sb, { companyId, receiptId, accountCode, actor });
  if (!done.ok) return done;
  const jeNo = done.posting.jeNo ?? null;
  if (!jeNo) {
    return {
      ok: true, orNumber: done.orNumber, jeNo: null, matched: false,
      note: `${done.orNumber} is confirmed, but its entry did not post (${done.posting.reason ?? done.posting.status}), so the bank line stays open. Post the payment, then match the line to its entry.`,
    };
  }
  const { error: insErr } = await sb.from('acc_bank_statement_matches').insert({
    bank_line_id: lineId, company_id: companyId, je_no: jeNo, amount_sen: Number(line.amount_sen), match_reason: input.reason,
  });
  if (insErr) {
    return { ok: true, orNumber: done.orNumber, jeNo, matched: false, note: `${done.orNumber} is confirmed and ${jeNo} posted, but the line was not matched (${insErr.message}). Match it to ${jeNo}.` };
  }
  const { error: upErr } = await sb.from('acc_bank_statement_lines')
    .update({ state: 'POSTED', posted_je_no: jeNo, updated_at: new Date().toISOString() })
    .eq('id', lineId).eq('company_id', companyId).eq('state', 'OPEN');
  if (upErr) return { ok: true, orNumber: done.orNumber, jeNo, matched: false, note: `${done.orNumber} is confirmed and ${jeNo} posted, but the line was not marked matched (${upErr.message}).` };
  return { ok: true, orNumber: done.orNumber, jeNo, matched: true, note: null };
}

/**
 * The obvious ones, confirmed on their own (finance, 21 Dec 2026): every OPEN line of money in on these statements
 * whose waiting receipt is obvious. Runs on upload and on a statement's auto-match, after the entries already in the
 * books have had their turn. A closed month is the caller's to refuse. What a confirm refuses is left for a person,
 * named in `left`.
 */
export async function applyObviousReceiptConfirms(
  sb: Db, companyId: number, statement: { id: number; account_code: string }, actor: string | null,
): Promise<{ ok: true; confirmed: number; jeNos: string[]; left: string[] } | { ok: false; reason: string }> {
  const { data: linesRaw, error } = await sb.from('acc_bank_statement_lines')
    .select('id, booked_on, description, reference, amount_sen, state, kind')
    .eq('statement_id', statement.id).eq('company_id', companyId).eq('state', 'OPEN');
  if (error) return { ok: false, reason: error.message };
  const lines = ((linesRaw ?? []) as Array<{ id: number; booked_on: string; description: string | null; reference: string | null; amount_sen: number; kind: string }>)
    .filter((l) => String(l.kind) === 'OTHER' && Number(l.amount_sen) > 0);
  const window = receiptWindow(lines.map((l) => String(l.booked_on)));
  if (!window) return { ok: true, confirmed: 0, jeNos: [], left: [] };
  const waiting = await loadWaitingReceipts(sb, companyId, window.from, window.to);
  if (!waiting.ok) return waiting;
  if (waiting.receipts.length === 0) return { ok: true, confirmed: 0, jeNos: [], left: [] };

  const taken = new Set<number>();
  const jeNos: string[] = [];
  const left: string[] = [];
  for (const l of lines) {
    const hit = obviousReceiptFor({ bookedOn: String(l.booked_on).slice(0, 10), amountSen: Number(l.amount_sen), text: `${l.description ?? ''} ${l.reference ?? ''}` }, waiting.receipts, taken);
    if (!hit) continue;
    taken.add(hit.id);
    const r = await confirmReceiptForLine(sb, { companyId, lineId: Number(l.id), receiptId: hit.id, accountCode: statement.account_code, actor, reason: 'receipt+name' });
    if (!r.ok) { left.push(`${hit.orNumber}: ${r.message}`); continue; }
    if (r.jeNo && r.matched) jeNos.push(r.jeNo);
    if (r.note) left.push(r.note);
  }
  return { ok: true, confirmed: jeNos.length, jeNos, left };
}
