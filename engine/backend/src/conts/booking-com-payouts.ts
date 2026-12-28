// ----------------------------------------------------------------------------
// conts/booking-com-payouts — a Booking.com payout on the bank statement books itself.
//
// Conts only (not part of Houzs's code). Finance, 22 Dec 2026: Booking.com's money goes in as Airbnb's does — once it
// is in the bank and its stay is reconciled the system makes the entry, Dr the bank, Cr 550-0020 BOOKING.COM, a line
// per stay naming its unit, without waiting for Make final. Before 1 November 2026 the payouts are in AutoCount's
// books (its receipts "BANK · BOOKING.COM", Cr 550-0020 with the unit), so the rule starts there.
//
// Booking.com pays each stay on its own, a few days after the guest leaves: the bank's words say "booking.com", and
// the money is the stay's payout — what the site reported, else its price less the commission and any processing fee
// (Property OS functions/_lib/bookingMoney.ts) — to the sen or a sen or two off (the site rounds each part on its own).
// "100% matched", as a waiting receipt is (acc/bank-receipt-match): a line of money in whose words say Booking.com,
// and exactly ONE stay fits it — not cancelled, left 1 to 30 days before the bank's day, not yet in the books. Then the
// payout posts (source BKG, one entry per stay, dated the bank's day, for what the bank received) and the line is
// matched to it (reason "booking.com"). A line two stays fit, or two lines that can only be the same stay, wait for a
// person. A stay is in the books once a live 550-0020 credit names its unit for its money, from the day before it
// came to 30 days after it left: this rule's own entry, or AutoCount's receipt for it.
//
// Runs on upload and on a statement's "Match the obvious ones now", after the entries already in the books have had
// their turn (scm/routes/accounting-bank.ts); a closed month is the caller's to refuse. Reads fail closed. The stays
// are Property OS's (public.conts_booking_com_stays, migration 0519): the books' one company.
// ----------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the acc layer it sits beside */
import { postJournal } from '../acc/engine';
import { STAY_SOURCE } from './stay-months';

export const BOOKING_COM_SOURCE = 'BKG';
export const BOOKING_COM_ACCOUNT = '550-0020';
export const FIRST_BANK_DAY = '2026-11-01';
const TOLERANCE_SEN = 2;
const MIN_DAYS = 1;
const MAX_DAYS = 30;
const COUNTED = new Set(['confirmed', 'checked_in', 'checked_out']);

/** A Booking.com stay as the rule needs it. `payoutSen`: what Booking.com pays for it. */
export type BookingComStay = { id: string; unitId: string | null; code: string; checkIn: string; checkOut: string; state: string; payoutSen: number };
/** An OPEN line of the statement. `text`: the bank's description and reference. */
export type PayoutLine = { id: number; bookedOn: string; amountSen: number; text: string };
/** A live 550-0020 credit already in the books. */
export type BookedCredit = { unitId: string | null; creditSen: number; entryDate: string; docNo: string | null };

const day = (s: unknown): string => String(s ?? '').slice(0, 10);
const daysFrom = (a: string, b: string): number =>
  Math.round((Date.parse(`${day(b)}T00:00:00Z`) - Date.parse(`${day(a)}T00:00:00Z`)) / 86_400_000);
const addDays = (s: string, n: number): string => new Date(Date.parse(`${day(s)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The bank's words name Booking.com. */
export const saysBookingCom = (text: string): boolean => /booking\s*\.?\s*com/i.test(text);

/** What Booking.com pays for a stay: the payout it reported, else price − commission − processing (bookingMoney.ts). */
export function stayPayoutSen(r: { payout_amount?: number | null; gross_booking_value?: number | null; channel_fee?: number | null; payment_processing_fee?: number | null }): number {
  if (r.payout_amount != null) return Number(r.payout_amount);
  return Number(r.gross_booking_value ?? 0) - Number(r.channel_fee ?? 0) - Number(r.payment_processing_fee ?? 0);
}

/** The bank line could be this stay's payout. */
export function stayFits(line: PayoutLine, stay: BookingComStay): boolean {
  if (!COUNTED.has(stay.state) || stay.payoutSen <= 0) return false;
  const after = daysFrom(stay.checkOut, line.bookedOn);
  return Math.abs(line.amountSen - stay.payoutSen) <= TOLERANCE_SEN && after >= MIN_DAYS && after <= MAX_DAYS;
}

/** The stay is in the books already: this rule's entry for it, or a 550-0020 credit naming its unit for its money. */
export function stayBooked(stay: BookingComStay, credits: readonly BookedCredit[]): boolean {
  const from = addDays(stay.checkIn, -1), to = addDays(stay.checkOut, MAX_DAYS);
  return credits.some((c) => c.docNo === `${BOOKING_COM_SOURCE}-${stay.code}` || (
    c.unitId != null && c.unitId === stay.unitId && Math.abs(c.creditSen - stay.payoutSen) <= TOLERANCE_SEN
    && day(c.entryDate) >= from && day(c.entryDate) <= to));
}

/**
 * Which stay each line pays, where only one can be: a Booking.com line of money in from 1 November 2026 that exactly
 * one stay not yet taken fits, that no other line has as its only stay. Taken stays leave the field and the lines
 * are asked again, so of two lines of the same money the one only one stay fits settles it for the other. Oldest
 * first.
 */
export function planBookingComPayouts(lines: readonly PayoutLine[], stays: readonly BookingComStay[], booked: readonly BookedCredit[]): Array<{ lineId: number; stay: BookingComStay }> {
  const open = lines
    .filter((l) => l.amountSen > 0 && day(l.bookedOn) >= FIRST_BANK_DAY && saysBookingCom(l.text))
    .sort((a, b) => day(a.bookedOn).localeCompare(day(b.bookedOn)) || a.id - b.id);
  const free = stays.filter((s) => !stayBooked(s, booked));
  const fits = new Map(open.map((l) => [l.id, free.filter((s) => stayFits(l, s))]));
  const taken = new Set<string>();
  const done = new Set<number>();
  const out: Array<{ lineId: number; stay: BookingComStay }> = [];
  for (let changed = true; changed;) {
    changed = false;
    const only = new Map<number, BookingComStay>();
    for (const l of open) {
      if (done.has(l.id)) continue;
      const left = (fits.get(l.id) ?? []).filter((s) => !taken.has(s.id));
      if (left.length === 1) only.set(l.id, left[0]!);
    }
    const claims = new Map<string, number>();
    for (const s of only.values()) claims.set(s.id, (claims.get(s.id) ?? 0) + 1);
    for (const l of open) {
      const s = only.get(l.id);
      if (!s || claims.get(s.id) !== 1) continue;
      out.push({ lineId: l.id, stay: s });
      taken.add(s.id);
      done.add(l.id);
      changed = true;
    }
  }
  return out;
}

/** The entry for one stay's payout: Dr the bank, Cr 550-0020 naming the stay's unit, both for what the bank received. */
export function payoutEntryLines(bankAccount: string, line: PayoutLine, stay: BookingComStay) {
  return [
    { accountCode: bankAccount, debitSen: line.amountSen, creditSen: 0, notes: `Booking.com payout ${day(line.bookedOn)}`, department: 'rental' as const },
    {
      accountCode: BOOKING_COM_ACCOUNT, debitSen: 0, creditSen: line.amountSen, notes: `Booking.com: ${stay.code}`, department: 'rental' as const,
      ...(stay.unitId ? { unitId: stay.unitId } : {}),
    },
  ];
}

/**
 * Every OPEN Booking.com line of this statement whose stay is obvious: its payout posted and the line matched to it.
 * What the books refuse is left for a person, named in `left`.
 */
export async function applyBookingComPayouts(
  sb: any, companyId: number, statement: { id: number; account_code: string },
): Promise<{ ok: true; posted: number; jeNos: string[]; left: string[] } | { ok: false; reason: string }> {
  const { data: linesRaw, error } = await sb.from('acc_bank_statement_lines')
    .select('id, booked_on, description, reference, amount_sen, state, kind')
    .eq('statement_id', statement.id).eq('company_id', companyId).eq('state', 'OPEN');
  if (error) return { ok: false, reason: error.message };
  const lines: PayoutLine[] = ((linesRaw ?? []) as Array<{ id: number; booked_on: string; description: string | null; reference: string | null; amount_sen: number; kind: string }>)
    .filter((l) => String(l.kind) === 'OTHER' && Number(l.amount_sen) > 0)
    .map((l) => ({ id: Number(l.id), bookedOn: day(l.booked_on), amountSen: Number(l.amount_sen), text: `${l.description ?? ''} ${l.reference ?? ''}` }))
    .filter((l) => l.bookedOn >= FIRST_BANK_DAY && saysBookingCom(l.text));
  if (lines.length === 0) return { ok: true, posted: 0, jeNos: [], left: [] };

  const days = lines.map((l) => l.bookedOn).sort();
  const { data: staysRaw, error: sErr } = await sb.schema('public').from('conts_booking_com_stays')
    .select('id, unit_id, code, check_in, check_out, state, gross_booking_value, channel_fee, payment_processing_fee, payout_amount')
    .gte('check_out', addDays(days[0]!, -MAX_DAYS)).lte('check_out', addDays(days.at(-1)!, -MIN_DAYS));
  if (sErr) return { ok: false, reason: `The Booking.com stays could not be read: ${sErr.message}` };
  const stays: BookingComStay[] = ((staysRaw ?? []) as Array<Record<string, any>>).map((r) => ({
    id: String(r.id), unitId: r.unit_id ? String(r.unit_id) : null, code: String(r.code ?? '').trim(),
    checkIn: day(r.check_in), checkOut: day(r.check_out), state: String(r.state ?? ''), payoutSen: stayPayoutSen(r),
  })).filter((s) => s.code !== '');
  if (stays.length === 0) return { ok: true, posted: 0, jeNos: [], left: [] };

  const { data: creditsRaw, error: cErr } = await sb.from('v_gl_entries')
    .select('je_no, entry_date, source_type, source_doc_no, credit_sen, unit_id, reversed, reversed_by_je')
    .eq('company_id', companyId).eq('account_code', BOOKING_COM_ACCOUNT)
    .gte('entry_date', addDays(stays.map((s) => s.checkIn).sort()[0]!, -1))
    .lte('entry_date', addDays(stays.map((s) => s.checkOut).sort().at(-1)!, MAX_DAYS));
  if (cErr) return { ok: false, reason: `The ${BOOKING_COM_ACCOUNT} entries could not be read: ${cErr.message}` };
  /* What a stay was given of its own money in another month (stay-months.ts) is no payout. */
  const booked: BookedCredit[] = ((creditsRaw ?? []) as Array<Record<string, any>>)
    .filter((r) => Number(r.credit_sen) > 0 && r.source_type !== STAY_SOURCE && r.reversed !== true && r.reversed_by_je == null)
    .map((r) => ({ unitId: r.unit_id ? String(r.unit_id) : null, creditSen: Number(r.credit_sen), entryDate: day(r.entry_date), docNo: r.source_doc_no ? String(r.source_doc_no) : null }));

  const jeNos: string[] = [];
  const left: string[] = [];
  const byId = new Map(lines.map((l) => [l.id, l]));
  for (const { lineId, stay } of planBookingComPayouts(lines, stays, booked)) {
    const line = byId.get(lineId)!;
    const out = await postJournal(sb, {
      companyId, entryDate: line.bookedOn, sourceType: BOOKING_COM_SOURCE, sourceDocNo: `${BOOKING_COM_SOURCE}-${stay.code}`,
      narration: `Booking.com payout ${line.bookedOn}`, lines: payoutEntryLines(statement.account_code, line, stay),
    });
    if (!out.ok) { left.push(`Booking.com ${stay.code}: ${out.reason ?? out.status}`); continue; }
    /* Its entry was there already, though no live 550-0020 credit says so (reversed since): a person decides. */
    if (out.status !== 'posted') { left.push(`Booking.com ${stay.code}: ${out.jeNo} was made for it before; match the line by hand.`); continue; }
    const { error: insErr } = await sb.from('acc_bank_statement_matches').insert({
      bank_line_id: lineId, company_id: companyId, je_no: out.jeNo, amount_sen: line.amountSen, match_reason: 'booking.com',
    });
    if (insErr) { left.push(`Booking.com ${stay.code}: ${out.jeNo} posted, but the line was not matched (${insErr.message}). Match it to ${out.jeNo}.`); continue; }
    const { error: upErr } = await sb.from('acc_bank_statement_lines')
      .update({ state: 'POSTED', posted_je_no: out.jeNo, updated_at: new Date().toISOString() })
      .eq('id', lineId).eq('company_id', companyId).eq('state', 'OPEN');
    if (upErr) { left.push(`Booking.com ${stay.code}: ${out.jeNo} posted, but the line was not marked matched (${upErr.message}).`); continue; }
    jeNos.push(out.jeNo);
  }
  return { ok: true, posted: jeNos.length, jeNos, left };
}
