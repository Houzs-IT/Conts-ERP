/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the acc layer it sits beside */
import { postJournal } from '../acc/engine';

export const BOOKING_COM_SOURCE = 'BKG';
export const BOOKING_COM_ACCOUNT = '550-0020';
export const FIRST_BANK_DAY = '2026-11-01';
const TOLERANCE_SEN = 2;
const MIN_DAYS = 1;
const MAX_DAYS = 30;
const COUNTED = new Set(['confirmed', 'checked_in', 'checked_out']);

export type BookingComStay = { id: string; unitId: string | null; code: string; checkIn: string; checkOut: string; state: string; payoutSen: number };
export type PayoutLine = { id: number; bookedOn: string; amountSen: number; text: string };
export type BookedCredit = { unitId: string | null; creditSen: number; entryDate: string; docNo: string | null };

const day = (s: unknown): string => String(s ?? '').slice(0, 10);
const daysFrom = (a: string, b: string): number =>
  Math.round((Date.parse(`${day(b)}T00:00:00Z`) - Date.parse(`${day(a)}T00:00:00Z`)) / 86_400_000);
const addDays = (s: string, n: number): string => new Date(Date.parse(`${day(s)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const saysBookingCom = (text: string): boolean => /booking\s*\.?\s*com/i.test(text);

export function stayPayoutSen(r: { payout_amount?: number | null; gross_booking_value?: number | null; channel_fee?: number | null; payment_processing_fee?: number | null }): number {
  if (r.payout_amount != null) return Number(r.payout_amount);
  return Number(r.gross_booking_value ?? 0) - Number(r.channel_fee ?? 0) - Number(r.payment_processing_fee ?? 0);
}

export function stayFits(line: PayoutLine, stay: BookingComStay): boolean {
  if (!COUNTED.has(stay.state) || stay.payoutSen <= 0) return false;
  const after = daysFrom(stay.checkOut, line.bookedOn);
  return Math.abs(line.amountSen - stay.payoutSen) <= TOLERANCE_SEN && after >= MIN_DAYS && after <= MAX_DAYS;
}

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

export function payoutEntryLines(bankAccount: string, line: PayoutLine, stay: BookingComStay) {
  return [
    { accountCode: bankAccount, debitSen: line.amountSen, creditSen: 0, notes: `Booking.com payout ${day(line.bookedOn)}`, department: 'rental' as const },
    {
      accountCode: BOOKING_COM_ACCOUNT, debitSen: 0, creditSen: line.amountSen, notes: `Booking.com: ${stay.code}`, department: 'rental' as const,
      ...(stay.unitId ? { unitId: stay.unitId } : {}),
    },
  ];
}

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
    .select('je_no, entry_date, source_doc_no, credit_sen, unit_id, reversed, reversed_by_je')
    .eq('company_id', companyId).eq('account_code', BOOKING_COM_ACCOUNT)
    .gte('entry_date', addDays(stays.map((s) => s.checkIn).sort()[0]!, -1))
    .lte('entry_date', addDays(stays.map((s) => s.checkOut).sort().at(-1)!, MAX_DAYS));
  if (cErr) return { ok: false, reason: `The ${BOOKING_COM_ACCOUNT} entries could not be read: ${cErr.message}` };
  const booked: BookedCredit[] = ((creditsRaw ?? []) as Array<Record<string, any>>)
    .filter((r) => Number(r.credit_sen) > 0 && r.reversed !== true && r.reversed_by_je == null)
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
