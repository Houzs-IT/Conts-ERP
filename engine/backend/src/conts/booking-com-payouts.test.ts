/* A Booking.com payout on the bank statement books itself (finance, 22 Dec 2026). Pinned:
     · the bank's words say Booking.com, one stay fits (its payout to a sen or two, left 1 to 30 days before): posted,
       Dr the bank, Cr 550-0020 naming the stay's unit, dated the bank's day, and the line matched to it;
     · two stays that fit, or two lines that can only be one stay: left for a person; of two lines of the same money,
       the one only one stay fits settles the other;
     · not before 1 November 2026, not a cancelled stay, not a stay already in the books (its own entry, or
       AutoCount's receipt naming its unit). */
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import {
  applyBookingComPayouts, planBookingComPayouts, saysBookingCom, stayBooked, stayFits, stayPayoutSen,
  type BookedCredit, type BookingComStay, type PayoutLine,
} from './booking-com-payouts';
/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the code it tests */

const TEXT = 'GIRO CREDIT 0000000000 XX.TESTPAYOUT/ booking.com bv';
const stay = (id: string, over: Partial<BookingComStay> = {}): BookingComStay => ({
  id, unitId: `unit-test-${id}`, code: `BKTEST-${id}`, checkIn: '2026-11-01', checkOut: '2026-11-02', state: 'checked_out', payoutSen: 15_000, ...over,
});
const line = (id: number, over: Partial<PayoutLine> = {}): PayoutLine => ({ id, bookedOn: '2026-11-06', amountSen: 15_000, text: TEXT, ...over });
const pairs = (out: Array<{ lineId: number; stay: BookingComStay }>) => out.map((p) => [p.lineId, p.stay.id]);

describe('which stay a Booking.com payout pays', () => {
  test('the bank names Booking.com, the stay pays what Booking.com reported, else price less commission and processing', () => {
    expect(saysBookingCom(TEXT)).toBe(true);
    expect(saysBookingCom('Cr Adv-Interbank GIRO BOOKING.COM B.V.')).toBe(true);
    expect(saysBookingCom('IBG CREDIT FROM A CUSTOMER')).toBe(false);
    expect(stayPayoutSen({ payout_amount: 12_345, gross_booking_value: 20_000, channel_fee: 3_000 })).toBe(12_345);
    expect(stayPayoutSen({ payout_amount: null, gross_booking_value: 20_000, channel_fee: 3_000, payment_processing_fee: 100 })).toBe(16_900);
  });

  test('a stay fits: its money to two sen, paid 1 to 30 days after it left, not cancelled', () => {
    expect(stayFits(line(1, { amountSen: 14_999 }), stay('a'))).toBe(true);
    expect(stayFits(line(1, { amountSen: 14_997 }), stay('a'))).toBe(false);
    expect(stayFits(line(1, { bookedOn: '2026-11-02' }), stay('a'))).toBe(false);
    expect(stayFits(line(1, { bookedOn: '2026-12-02' }), stay('a'))).toBe(true);
    expect(stayFits(line(1, { bookedOn: '2026-12-03' }), stay('a'))).toBe(false);
    expect(stayFits(line(1), stay('a', { state: 'cancelled' }))).toBe(false);
  });

  test('one line, one stay: that stay', () => {
    expect(pairs(planBookingComPayouts([line(1)], [stay('a')], []))).toEqual([[1, 'a']]);
  });

  test('two stays of the same money both fit: left for a person', () => {
    expect(planBookingComPayouts([line(1)], [stay('a'), stay('b', { checkIn: '2026-11-02', checkOut: '2026-11-03' })], [])).toEqual([]);
  });

  test('two lines that can only be the same stay: neither', () => {
    expect(planBookingComPayouts([line(1), line(2, { bookedOn: '2026-11-07' })], [stay('a')], [])).toEqual([]);
  });

  test('of two lines of the same money, the one only one stay fits settles the other', () => {
    const early = stay('a');
    const late = stay('b', { checkIn: '2026-11-20', checkOut: '2026-11-21' });
    const out = planBookingComPayouts([line(2, { bookedOn: '2026-11-24' }), line(1)], [late, early], []);
    expect(pairs(out)).toEqual([[1, 'a'], [2, 'b']]);
  });

  test('not before 1 November 2026, nor a line that does not name Booking.com, nor money out', () => {
    const october = stay('a', { checkIn: '2026-10-20', checkOut: '2026-10-21' });
    expect(planBookingComPayouts([line(1, { bookedOn: '2026-10-25' })], [october], [])).toEqual([]);
    expect(planBookingComPayouts([line(1, { text: 'IBG CREDIT' })], [stay('a')], [])).toEqual([]);
    expect(planBookingComPayouts([line(1, { amountSen: -15_000 })], [stay('a')], [])).toEqual([]);
  });

  test('a stay already in the books is not offered: its own entry, or a receipt naming its unit for its money', () => {
    const a = stay('a');
    const own: BookedCredit = { unitId: null, creditSen: 15_000, entryDate: '2026-11-06', docNo: 'BKG-BKTEST-a' };
    const autoCount: BookedCredit = { unitId: 'unit-test-a', creditSen: 15_001, entryDate: '2026-10-31', docNo: null };
    const otherUnit: BookedCredit = { ...autoCount, unitId: 'unit-test-z' };
    expect(stayBooked(a, [own])).toBe(true);
    expect(stayBooked(a, [autoCount])).toBe(true);
    expect(stayBooked(a, [otherUnit])).toBe(false);
    expect(planBookingComPayouts([line(1)], [a], [autoCount])).toEqual([]);
  });
});

describe('booking it', () => {
  const CO = 1;
  const acct = (code: string, type: string) => ({ account_code: code, account_name: code, account_type: type, parent_code: null, is_active: true, company_id: CO });
  const bankLine = (id: number, amountSen: number, bookedOn: string, reference: string) => ({
    id, statement_id: 7, company_id: CO, line_no: id, booked_on: bookedOn, description: 'GIRO CREDIT', reference, amount_sen: amountSen, kind: 'OTHER', state: 'OPEN',
  });
  const view = (id: string, unitId: string, checkIn: string, checkOut: string, gross: number, fee: number) => ({
    id, unit_id: unitId, code: `BKTEST-${id}`, check_in: checkIn, check_out: checkOut, state: 'checked_out',
    gross_booking_value: gross, channel_fee: fee, payment_processing_fee: null, payout_amount: null,
  });
  const world = () => publicTablesOnly(fakeSb({
    accounts: [acct('310-0010', 'ASSET'), acct('550-0020', 'INCOME')],
    journal_entries: [], journal_entry_lines: [], acc_account_roles: [],
    acc_company_settings: [{ company_id: CO, ledger_start_date: null, fiscal_year_end_month: 8 }],
    acc_bank_statement_lines: [
      bankLine(1, 14_582, '2026-11-06', 'XX.TESTONE/ booking.com bv'),
      bankLine(2, 30_000, '2026-11-20', 'XX.TESTTWO/ booking.com bv'),
      bankLine(3, 14_583, '2026-11-06', 'IBG CREDIT FROM A CUSTOMER'),
    ],
    acc_bank_statement_matches: [], v_gl_entries: [],
    conts_booking_com_stays: [
      view('a', 'unit-test-a', '2026-11-01', '2026-11-02', 17_665, 3_082),
      view('b', 'unit-test-b', '2026-11-12', '2026-11-15', 36_000, 6_000),
      view('c', 'unit-test-c', '2026-11-13', '2026-11-16', 36_000, 6_000),
    ],
  }), ['conts_booking_com_stays']);

  test('the obvious one posts and its line is matched; the line two stays fit, and the one that is not Booking.com, stay open', async () => {
    const sb: any = world();
    const r = await applyBookingComPayouts(sb, CO, { id: 7, account_code: '310-0010' });
    expect(r).toMatchObject({ ok: true, posted: 1, left: [] });
    expect(sb.tables.journal_entries).toHaveLength(1);
    expect(sb.tables.journal_entries[0]).toMatchObject({ source_type: 'BKG', source_doc_no: 'BKG-BKTEST-a', entry_date: '2026-11-06', posted: true });
    expect(sb.tables.journal_entry_lines.map((l: any) => [l.account_code, l.debit_sen, l.credit_sen, l.unit_id ?? null, l.department]))
      .toEqual([['310-0010', 14_582, 0, null, 'rental'], ['550-0020', 0, 14_582, 'unit-test-a', 'rental']]);
    expect(sb.tables.acc_bank_statement_matches).toEqual([expect.objectContaining({ bank_line_id: 1, match_reason: 'booking.com', amount_sen: 14_582 })]);
    expect(sb.tables.acc_bank_statement_lines.map((l: any) => [l.id, l.state])).toEqual([[1, 'POSTED'], [2, 'OPEN'], [3, 'OPEN']]);

    const again = await applyBookingComPayouts(sb, CO, { id: 7, account_code: '310-0010' });
    expect(again).toMatchObject({ ok: true, posted: 0 });
    expect(sb.tables.journal_entries).toHaveLength(1);
  });
});
