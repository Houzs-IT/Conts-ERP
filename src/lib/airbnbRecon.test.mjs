// node --test src/lib/airbnbRecon.test.mjs. Airbnb reconciliation: reading Airbnb's CSV and sorting each booking by
// rule (chew's spec, 10 Nov 2026, section 8: real October 2026 bookings, with chew's answers the same day).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAirbnbRows, usDate, senOf } from '../../functions/_lib/airbnbCsv.ts';
import { classify, reconcileMonth } from '../../functions/_lib/airbnbRecon.ts';

const ctx = { month: '2026-10', today: '2026-11-10' };
let n = 0;
/** One Airbnb line; amounts in RM as in the CSV. */
const tx = (type, code, amount, o = {}) => ({
  id: `t${++n}`, txnDate: o.date ?? '2026-10-10', type, code, startDate: o.start ?? '2026-10-10', endDate: o.end ?? '2026-10-13',
  nights: o.nights ?? 3, guest: 'Guest', listing: 'Listing', details: o.details ?? null, amount: Math.round(amount * 100), paidOut: 0,
});
const res = (code, amount, o) => tx('Reservation', code, amount, o);
const resolution = (code, amount, o) => tx('Resolution Payout', code, amount, { details: 'Resolution payout for resolution CLA-X', ...o });
const aircover = (code, amount, o) => tx('Resolution Payout', code, amount, { details: 'AirCover damage reimbursement for resolution CLSF-1', ...o });
const stay = (code, net, o = {}) => ({
  id: `r-${code}-${o.unit ?? 1}`, code, unitId: `u${o.unit ?? 1}`, unit: `D-49-0${o.unit ?? 1}`, guest: 'Guest',
  checkIn: o.checkIn ?? '2026-10-10', checkOut: o.checkOut ?? '2026-10-13', state: o.state ?? 'checked_out', net: Math.round(net * 100),
});

test('reads Airbnb dates (month/day/year) and amounts into sen', () => {
  assert.equal(usDate('10/04/2026'), '2026-10-04');
  assert.equal(usDate('1/9/2026'), '2026-01-09');
  assert.equal(usDate(''), null);
  assert.equal(usDate('2026-10-04'), undefined);
  assert.equal(senOf('1,477.60'), 147760);
  assert.equal(senOf('-42.09'), -4209);
  assert.equal(senOf(''), null);
  assert.equal(senOf('abc'), undefined);
});

const HEAD = ['Date', 'Arriving by date', 'Type', 'Confirmation code', 'Booking date', 'Start date', 'End date', 'Nights', 'Guest', 'Listing',
  'Details', 'Reference code', 'Currency', 'Amount', 'Paid out', 'Service fee', 'Fast pay fee', 'Cleaning fee', 'Gross earnings', 'Airbnb remitted tax', 'Earnings year'];
const csvRow = cells => Object.fromEntries(HEAD.map((h, i) => [h, cells[i] ?? '']));
const RES = csvRow(['10/29/2026', '', 'Reservation', 'HMQB5SZBM5', '10/03/2026', '10/28/2026', '11/01/2026', '4', 'Mimi Chai', 'Mori Minimal Stay', '', '', 'MYR', '386.66', '', '77.74', '', '99.00', '464.40', '0.00', '2026']);
const PAYOUT = csvRow(['10/30/2026', '11/02/2026', 'Payout', '', '', '', '', '', '', '', 'Transfer to 1234', '', 'MYR', '', '4,512.30']);

test('a CSV line becomes one transaction with a key that finds it again', () => {
  const { txns, errors } = readAirbnbRows([RES, PAYOUT]);
  assert.deepEqual(errors, []);
  assert.equal(txns.length, 2);
  assert.equal(txns[0].code, 'HMQB5SZBM5');
  assert.equal(txns[0].amount, 38666);
  assert.equal(txns[0].startDate, '2026-10-28');
  assert.equal(txns[0].nights, 4);
  assert.equal(txns[1].type, 'Payout');
  assert.equal(txns[1].paidOut, 451230);
  assert.equal(txns[1].arrivingBy, '2026-11-02');
  // The same file again gives the same keys, so nothing is recorded twice (chew: "duplicate 的不要录到两次").
  assert.deepEqual(readAirbnbRows([RES, PAYOUT]).txns.map(t => t.dedupeKey), txns.map(t => t.dedupeKey));
});

test('two identical lines in one file are both kept, and found again on a second upload', () => {
  const once = readAirbnbRows([RES, RES]).txns.map(t => t.dedupeKey);
  assert.equal(new Set(once).size, 2);
  assert.deepEqual(readAirbnbRows([RES, RES]).txns.map(t => t.dedupeKey), once);
  assert.ok(once.includes(readAirbnbRows([RES]).txns[0].dedupeKey), 'the first is the same key as in a file that has it once');
});

test('a file without Airbnb columns is refused, and a bad line is named', () => {
  const wrong = readAirbnbRows([{ Reference: 'HMQB5SZBM5', 'Guest total (RM)': '464.40' }]);
  assert.equal(wrong.txns.length, 0);
  assert.match(wrong.errors[0].message, /not an Airbnb transaction file/);
  const bad = readAirbnbRows([RES, { ...RES, Amount: 'abc', _row: 3 }]);
  assert.deepEqual(bad.errors, [{ line: 3, message: 'An amount or a date cannot be read.' }]);
  assert.equal(readAirbnbRows([RES, csvRow([])]).txns.length, 1, 'a blank line is skipped');
});

// chew's spec section 8, with the system amounts of the spec's export.
test('R1 equal: HMQB5SZBM5', () => {
  const l = classify('HMQB5SZBM5', [res('HMQB5SZBM5', 386.66)], [stay('HMQB5SZBM5', 386.66)], ctx);
  assert.equal(l.rule, 'R1');
  assert.equal(l.action, 'none');
  assert.equal(l.needsConfirm, false);
  assert.equal(l.difference, 0);
});

test('R2 extra charge inside the booking is split out: HMMKXRNCPY', () => {
  const l = classify('HMMKXRNCPY', [res('HMMKXRNCPY', 715.19), resolution('HMMKXRNCPY', 250.01), aircover('HMMKXRNCPY', 9.99)], [stay('HMMKXRNCPY', 965.20)], ctx);
  assert.equal(l.rule, 'R2');
  assert.equal(l.action, 'set_amount');
  assert.equal(l.newAmount, 71519, 'the booking keeps the room (chew: 拆出来)');
  assert.deepEqual(l.income.map(i => [i.kind, i.amount]).sort(), [['additional_charge', 25001], ['aircover', 999]]);
  assert.equal(l.needsConfirm, true);
});

test('R3 cancelled and fully refunded: HM3NEJ9PW4', () => {
  const rows = () => [res('HM3NEJ9PW4', 1477.60), tx('Adjustment', 'HM3NEJ9PW4', -1477.60)];
  const missing = classify('HM3NEJ9PW4', rows(), [], ctx);
  assert.equal(missing.rule, 'R3');
  assert.equal(missing.action, 'none');
  assert.equal(missing.needsConfirm, false);
  const cancelled = classify('HM3NEJ9PW4', rows(), [stay('HM3NEJ9PW4', 1477.60, { state: 'cancelled' })], ctx);
  assert.equal(cancelled.rule, 'R3');
  assert.equal(cancelled.action, 'none');
  const live = classify('HM3NEJ9PW4', rows(), [stay('HM3NEJ9PW4', 1477.60, { state: 'confirmed' })], ctx);
  assert.equal(live.rule, 'R3');
  assert.equal(live.action, 'cancel');
  assert.equal(live.newAmount, 0);
});

test('R4 recovered from Airbnb goes to the company: HMY8ZD3RBC', () => {
  const l = classify('HMY8ZD3RBC', [res('HMY8ZD3RBC', 3563.98), tx('Adjustment', 'HMY8ZD3RBC', -2794.50), resolution('HMY8ZD3RBC', 2794.50)], [stay('HMY8ZD3RBC', 1846.27)], ctx);
  assert.equal(l.rule, 'R4');
  assert.equal(l.newAmount, 76948, 'the owner’s booking is 769.48');
  assert.deepEqual(l.income.map(i => [i.kind, i.amount]), [['recovered', 279450]]);
});

test('R5 equal after the adjustment', () => {
  const l = classify('HMM39TAH2S', [res('HMM39TAH2S', 1178.54), tx('Adjustment', 'HMM39TAH2S', -995.01)], [stay('HMM39TAH2S', 183.53)], ctx);
  assert.equal(l.rule, 'R5');
  assert.equal(l.action, 'none');
  assert.equal(l.needsConfirm, true, 'the spec asks for a confirmation only');
});

test('a long stay paid in one go is compared whole (chew: Airbnb mostly pays at once): HMFA323EHS', () => {
  const o = { start: '2026-09-03', end: '2026-10-31', nights: 58 };
  const l = classify('HMFA323EHS', [res('HMFA323EHS', 6580.77, o), resolution('HMFA323EHS', 99.99, o), resolution('HMFA323EHS', 99.99, o)], [stay('HMFA323EHS', 6235.72)], ctx);
  assert.equal(l.rule, 'R8');
  assert.equal(l.newAmount, 658077);
  assert.deepEqual(l.income.map(i => i.amount), [9999, 9999]);
});

test('R6 only for a long stay Airbnb has really paid part of', () => {
  const o = { start: '2026-10-01', end: '2026-12-01', nights: 61 };
  const l = classify('HMLONG0001', [res('HMLONG0001', 3000, o)], [stay('HMLONG0001', 6000)], ctx);
  assert.equal(l.rule, 'R6');
  assert.equal(l.action, 'wait');
  assert.equal(l.needsConfirm, false);
  // Its next payment in a later file makes the whole booking equal.
  const later = classify('HMLONG0001', [res('HMLONG0001', 3000, o), res('HMLONG0001', 3000, { ...o, date: '2026-11-02' })], [stay('HMLONG0001', 6000)], { month: '2026-11', today: '2026-12-10' });
  assert.equal(later.rule, 'R1');
});

test('R7 extend paid in parts, likely: HMQFZYBTXQ', () => {
  const l = classify('HMQFZYBTXQ', [res('HMQFZYBTXQ', 237.71, { date: '2026-10-27' }), res('HMQFZYBTXQ', 59.95, { date: '2026-10-28' })], [stay('HMQFZYBTXQ', 237.71)], ctx);
  assert.equal(l.rule, 'R7');
  assert.equal(l.sure, 'likely');
  assert.equal(l.newAmount, 29766);
  assert.deepEqual(l.payments.map(p => [p.date, p.amount]), [['2026-10-27', 23771], ['2026-10-28', 5995]]);
});

test('R7 extended four times needs a closer look: HMWNQNS99R', () => {
  const rows = [['2026-10-04', 780.64], ['2026-10-06', 158.99], ['2026-10-11', 317.97], ['2026-10-13', 211.98]].map(([date, a]) => res('HMWNQNS99R', a, { date, nights: 13 }));
  const l = classify('HMWNQNS99R', rows, [stay('HMWNQNS99R', 939.63)], ctx);
  assert.equal(l.rule, 'R7');
  assert.equal(l.sure, 'look');
  assert.equal(l.newAmount, 146958);
});

test('R8 extended before check-in: HMCBH9QE4N', () => {
  const l = classify('HMCBH9QE4N', [res('HMCBH9QE4N', 789.72)], [stay('HMCBH9QE4N', 621.87, { state: 'confirmed' })], ctx);
  assert.equal(l.rule, 'R8');
  assert.equal(l.newAmount, 78972);
});

test('R9 not in the system, stay started last month: HM325S42HB', () => {
  const l = classify('HM325S42HB', [res('HM325S42HB', 161.45, { date: '2026-10-01', start: '2026-09-30', end: '2026-10-01', nights: 1 })], [], ctx);
  assert.equal(l.rule, 'R9');
  assert.equal(l.action, 'check');
});

test('R10 cancelled but paid is company income, confirmed one by one: HMJMHZBQPQ', () => {
  const rows = () => [res('HMJMHZBQPQ', 235.58, { date: '2026-10-19', start: '2026-10-18', end: '2026-10-20', nights: 2 })];
  const missing = classify('HMJMHZBQPQ', rows(), [], ctx);
  assert.equal(missing.rule, 'R10');
  assert.deepEqual(missing.income.map(i => [i.kind, i.amount]), [['cancelled_paid', 23558]]);
  assert.equal(missing.needsConfirm, true);
  const cancelled = classify('HMJMHZBQPQ', rows(), [stay('HMJMHZBQPQ', 235.58, { state: 'cancelled' })], ctx);
  assert.equal(cancelled.rule, 'R10');
  assert.deepEqual(cancelled.income.map(i => [i.kind, i.amount]), [['cancelled_paid', 23558]]);
});

test('R11 not in the system, stay not over: HM5MEMWNA5', () => {
  const l = classify('HM5MEMWNA5', [res('HM5MEMWNA5', 3994.36, { date: '2026-10-30', start: '2026-10-29', end: '2026-11-17', nights: 19 })], [], ctx);
  assert.equal(l.rule, 'R11');
});

test('R13 money for a stay paid before these files: AirCover is company income, a refund is looked at', () => {
  const o = { start: '2026-09-29', end: '2026-10-12', nights: 13 };
  const air = classify('HM2A82K49A', [aircover('HM2A82K49A', 159.49, o)], [stay('HM2A82K49A', 1200)], ctx);
  assert.equal(air.rule, 'R13');
  assert.deepEqual(air.income.map(i => [i.kind, i.amount]), [['aircover', 15949]]);
  assert.equal(air.needsConfirm, true);
  assert.equal(air.difference, null);
  const refund = classify('HMKNPJT5NK', [tx('Resolution Adjustment', 'HMKNPJT5NK', -289.74), tx('Resolution Adjustment', 'HMKNPJT5NK', -58.26)], [stay('HMKNPJT5NK', 800)], ctx);
  assert.equal(refund.rule, 'R13');
  assert.equal(refund.action, 'check');
  assert.match(refund.suggestion, /RM 348\.00/);
});

test('a refund to the guest after the system amount is named, not a mystery', () => {
  const l = classify('HMZFHHMB2D', [res('HMZFHHMB2D', 300.40), tx('Resolution Adjustment', 'HMZFHHMB2D', -42.09)], [stay('HMZFHHMB2D', 300.40)], ctx);
  assert.equal(l.rule, 'R99');
  assert.match(l.suggestion, /took back RM 42\.09/);
  assert.match(l.suggestion, /RM 258\.31/);
  assert.equal(l.difference, 4209, 'the difference is against what Airbnb kept, so the refund shows');
  assert.equal(l.newAmount, 25831, 'confirming may set the reservation to what Airbnb kept (chew: 每笔自己看)');
  const r5 = classify('HMM39TAH2S', [res('HMM39TAH2S', 1178.54), tx('Adjustment', 'HMM39TAH2S', -995.01)], [stay('HMM39TAH2S', 183.53)], ctx);
  assert.equal(r5.difference, 0, 'equal after the adjustment shows no difference');
});

test('a code over two units adds their nets', () => {
  const l = classify('HMTWO00001', [res('HMTWO00001', 500)], [stay('HMTWO00001', 250, { unit: 1 }), stay('HMTWO00001', 250, { unit: 2 })], ctx);
  assert.equal(l.rule, 'R1');
  assert.equal(l.systemNet, 50000);
});

test('the month: every code with a line in it, check-ins not paid yet, and the bank transfers', () => {
  const txns = [
    res('HMQB5SZBM5', 386.66, { date: '2026-10-29' }),
    aircover('HMOLD00001', 10, { date: '2026-10-25', start: '2026-09-01', end: '2026-09-04' }),
    res('HMOLD00001', 900, { date: '2026-09-02', start: '2026-09-01', end: '2026-09-04' }),
    aircover('HMOLD00002', 5, { date: '2026-10-26', start: '2026-08-01', end: '2026-08-04' }),
    { ...tx('Payout', null, 0, { date: '2026-10-30' }), paidOut: 40166 },
    res('HMPAIDSEP1', 100, { date: '2026-09-29' }),
  ];
  const stays = [
    stay('HMQB5SZBM5', 386.66, { checkIn: '2026-10-28' }),
    stay('HMOLD00001', 900, { checkIn: '2026-09-01' }),
    stay('HMOLD00002', 700, { checkIn: '2026-08-01' }),
    stay('HMNOTPAID1', 420, { checkIn: '2026-10-31', state: 'confirmed' }),
    stay('HMPAIDSEP1', 100, { checkIn: '2026-10-02' }),
    stay('HMCANCEL01', 300, { checkIn: '2026-10-05', state: 'cancelled' }),
  ];
  const m = reconcileMonth('2026-10', txns, stays, '2026-11-10');
  // HMOLD00001's September payment was uploaded too, so the booking is compared whole: equal, with October's AirCover
  // as company income. HMOLD00002 has no booking payment in any file.
  assert.deepEqual(m.lines.map(l => [l.code, l.rule]), [['HMOLD00001', 'R1'], ['HMQB5SZBM5', 'R1'], ['HMNOTPAID1', 'R12'], ['HMOLD00002', 'R13']]);
  const old = m.lines.find(l => l.code === 'HMOLD00001');
  assert.equal(old.payments[0].inMonth, false);
  assert.equal(old.needsConfirm, true, 'its AirCover money is to be recorded');
  assert.match(old.suggestion, /^Equal\. Nothing to do\. Also record RM 10\.00 as company income \(AirCover\)\.$/);
  assert.equal(m.totals.bank, 40166);
  assert.equal(m.totals.money, 40166, 'the transfers are made of the month’s coded lines');
  assert.equal(m.totals.income.aircover, 1500);
  assert.equal(m.totals.needsConfirm, 2);
  assert.equal(m.payouts.length, 1);
  assert.deepEqual(m.summary.map(s => [s.rule, s.count]), [['R1', 2], ['R12', 1], ['R13', 1]]);
});

// chew, 27 Nov 2026 ("认 booking number"): D-49-03A's 58-night stay HMFA323EHS was paid in two instalments, RM 6,329.03
// (September, held in the system from the owner workbook) and RM 6,580.77 (the October file). Only October was uploaded.
test('R14 an earlier instalment already in the system counts: HMFA323EHS', () => {
  const o = { start: '2026-09-03', end: '2026-10-31', nights: 58, date: '2026-10-04' };
  const rows = [res('HMFA323EHS', 6580.77, o), resolution('HMFA323EHS', 99.99, { ...o, date: '2026-10-05' })];
  const stays = [stay('HMFA323EHS', 6235.72, { checkIn: '2026-09-03', checkOut: '2026-10-31' })];
  const sep = [{ id: 'wb-pay-HMFA323EHS', code: 'HMFA323EHS', amount: 632903, date: '2026-10-10' }];
  const l = classify('HMFA323EHS', rows, stays, ctx, sep);
  assert.equal(l.rule, 'R14');
  assert.equal(l.action, 'set_amount');
  assert.equal(l.newAmount, 1290980);
  assert.equal(l.reservation, 1290980);
  assert.deepEqual(l.payments.map(p => [p.amount, !!p.recorded, p.inMonth]), [[632903, true, false], [658077, false, true]]);
  assert.match(l.suggestion, /RM 6,329\.03 already in the system .* RM 6,580\.77 in these files, RM 12,909\.80 in all/);
  assert.equal(l.income.length, 1, 'the resolution payout is still company income');
  // Once the reservation holds the whole stay, it is equal.
  const fixed = classify('HMFA323EHS', rows, [stay('HMFA323EHS', 12909.79, { checkIn: '2026-09-03', checkOut: '2026-10-31' })], ctx, sep);
  assert.equal(fixed.rule, 'R1');
  // Without the recorded instalment, as before: one payment more than the system.
  assert.equal(classify('HMFA323EHS', rows, stays, ctx).rule, 'R8');
});

test('a recorded payout that an uploaded file also carries counts once', () => {
  const o = { start: '2026-09-14', end: '2026-10-15', nights: 31 };
  const rows = [res('HMSAME0001', 5635.17, { ...o, date: '2026-09-20' }), res('HMSAME0001', 182.62, { ...o, date: '2026-10-15' })];
  const rec = [{ id: 'wb-1', code: 'HMSAME0001', amount: 563517, date: '2026-10-10' }];
  const l = classify('HMSAME0001', rows, [stay('HMSAME0001', 5817.79, { checkIn: '2026-09-14', checkOut: '2026-10-15' })], ctx, rec);
  assert.equal(l.rule, 'R1');
  assert.equal(l.payments.filter(p => p.recorded).length, 0);
});

test('a long stay with its earlier instalment recorded still waits for the rest', () => {
  const o = { start: '2026-10-01', end: '2026-12-01', nights: 61, date: '2026-10-02' };
  const rec = [{ id: 'wb-2', code: 'HMWAIT0001', amount: 300000, date: '2026-10-01' }];
  const l = classify('HMWAIT0001', [res('HMWAIT0001', 3000, o)], [stay('HMWAIT0001', 9000, { checkIn: '2026-10-01', checkOut: '2026-12-01' })], ctx, rec);
  assert.equal(l.rule, 'R6');
  assert.equal(l.reservation, 300000, 'the recorded RM 3,000 is the same money as the uploaded one');
  const l2 = classify('HMWAIT0001', [res('HMWAIT0001', 3100, o)], [stay('HMWAIT0001', 9000, { checkIn: '2026-10-01', checkOut: '2026-12-01' })], ctx, rec);
  assert.equal(l2.rule, 'R6');
  assert.equal(l2.reservation, 610000, 'a different instalment adds up');
});

test('a booking whose payment the system holds is not "not paid yet"', () => {
  const m = reconcileMonth('2026-10', [], [stay('HMHELD0001', 500, { checkIn: '2026-10-05' })], '2026-11-10', [{ id: 'wb-3', code: 'HMHELD0001', amount: 50000, date: '2026-10-08' }]);
  assert.deepEqual(m.lines.map(l => l.rule), []);
});

test('a reservation paid before these files, with only AirCover here, stays R13 though its payout is recorded: HMRJ9KPAA8', () => {
  const o = { start: '2026-08-02', end: '2026-08-24', nights: 22, date: '2026-10-22' };
  const l = classify('HMRJ9KPAA8', [aircover('HMRJ9KPAA8', 100, o)], [stay('HMRJ9KPAA8', 3824.43, { checkIn: '2026-08-02', checkOut: '2026-08-24' })], ctx,
    [{ id: 'wb-4', code: 'HMRJ9KPAA8', amount: 388225, date: '2026-10-10' }]);
  assert.equal(l.rule, 'R13');
  assert.equal(l.action, 'none');
});

// chew, 2 Dec 2026 ("公司付"): a host cancellation fee is the company's, never the owner's. Airbnb's lines as in the
// November 2026 files: B-61-06 (B), B-56-05 and B-32-02 paid one each, C-13-13A's was refunded.
const nov = { month: '2026-11', today: '2026-12-02' };
const fee = (code, amount, o) => tx('Cancellation Fee', code, amount, o);
const feeBack = (code, amount, o) => tx('Cancellation Fee Refund', code, amount, o);

test('R15 a host cancellation fee on a cancelled reservation: the company pays it, nothing to change (HMTTEMA3BH)', () => {
  const o = { start: '2026-11-04', end: '2026-11-05', nights: 1, date: '2026-11-05' };
  const l = classify('HMTTEMA3BH', [fee('HMTTEMA3BH', -203.84, o)], [stay('HMTTEMA3BH', 120.73, { state: 'cancelled', checkIn: '2026-11-04', checkOut: '2026-11-05' })], nov);
  assert.equal(l.rule, 'R15');
  assert.equal(l.action, 'none');
  assert.equal(l.needsConfirm, false);
  assert.equal(l.cancellationFee, -20384);
  assert.equal(l.reservation + l.adjustment, 0, 'the fee is not money for the reservation');
  assert.equal(l.difference, null);
  assert.deepEqual(l.income, []);
  assert.equal(l.suggestion, 'Cancelled in the system. Airbnb charged a host cancellation fee of RM 203.84; the company pays it, not the owner. Nothing to change.');
  assert.equal(l.startDate, '2026-11-04', 'the stay’s dates come from the fee line');
});

test('R15 paid, refunded in full, and a fee (HM8PWM9NNT)', () => {
  const o = { start: '2026-11-11', end: '2026-11-12', nights: 1 };
  const rows = [res('HM8PWM9NNT', 200.74, { ...o, date: '2026-11-12' }), tx('Adjustment', 'HM8PWM9NNT', -200.74, { ...o, date: '2026-11-13' }), fee('HM8PWM9NNT', -202.76, { ...o, date: '2026-11-13' })];
  const l = classify('HM8PWM9NNT', rows, [stay('HM8PWM9NNT', 200.74, { state: 'cancelled', checkIn: '2026-11-11', checkOut: '2026-11-12' })], nov);
  assert.equal(l.rule, 'R15');
  assert.equal(l.action, 'none');
  assert.equal(l.cancellationFee, -20276);
  assert.equal(l.adjustment, -20074);
  assert.equal(l.suggestion, 'Cancelled in the system and fully refunded. Airbnb charged a host cancellation fee of RM 202.76; the company pays it, not the owner. Nothing to change.');
});

test('R15 a fee Airbnb refunded comes to nothing (HMM88YEHNP)', () => {
  const o = { start: '2026-11-07', end: '2026-11-09', nights: 2, date: '2026-11-08' };
  const l = classify('HMM88YEHNP', [fee('HMM88YEHNP', -241.2, o), feeBack('HMM88YEHNP', 241.2, o)],
    [stay('HMM88YEHNP', 401.65, { state: 'cancelled', checkIn: '2026-11-07', checkOut: '2026-11-09' })], nov);
  assert.equal(l.rule, 'R15');
  assert.equal(l.cancellationFee, 0);
  assert.equal(l.suggestion, 'Cancelled in the system. Airbnb charged a host cancellation fee of RM 241.20 and refunded it. Nothing to change.');
});

test('R15 a reservation the system still counts, with a fee and no payment, is to be marked cancelled', () => {
  const o = { start: '2026-11-20', end: '2026-11-22', nights: 2, date: '2026-11-15' };
  const l = classify('HMFEE00001', [fee('HMFEE00001', -150, o)], [stay('HMFEE00001', 300, { checkIn: '2026-11-20', checkOut: '2026-11-22' })], nov);
  assert.equal(l.rule, 'R15');
  assert.equal(l.action, 'cancel');
  assert.equal(l.newAmount, 0);
  assert.equal(l.needsConfirm, true);
  assert.equal(l.suggestion, 'Airbnb charged a host cancellation fee of RM 150.00; the company pays it, not the owner. Airbnb paid nothing for the reservation in these files: the host cancelled it. Mark it cancelled (RM 0.00).');
  const gone = classify('HMFEE00001', [fee('HMFEE00001', -150, o)], [], nov);
  assert.equal(gone.rule, 'R15');
  assert.equal(gone.action, 'none');
  assert.equal(gone.suggestion, 'Not in the system. Airbnb charged a host cancellation fee of RM 150.00; the company pays it, not the owner. Nothing to change.');
});

test('a fee beside money Airbnb kept is named on that reservation’s rule; a partly refunded fee says what is left', () => {
  const o = { start: '2026-11-03', end: '2026-11-05', nights: 2, date: '2026-11-06' };
  const rows = [res('HMFEE00002', 300, o), fee('HMFEE00002', -241.2, o), feeBack('HMFEE00002', 100, o)];
  const l = classify('HMFEE00002', rows, [stay('HMFEE00002', 300, { checkIn: '2026-11-03', checkOut: '2026-11-05' })], nov);
  assert.equal(l.rule, 'R1');
  assert.equal(l.cancellationFee, -14120);
  assert.equal(l.suggestion, 'Equal. Nothing to do. Airbnb charged a host cancellation fee of RM 241.20 and refunded RM 100.00; the company pays the RM 141.20 left, not the owner.');
});

test('a line type the page does not know is still looked at by hand', () => {
  const l = classify('HMODD00001', [res('HMODD00001', 300), tx('Host Remittance', 'HMODD00001', -10)], [stay('HMODD00001', 300)], ctx);
  assert.equal(l.rule, 'R99');
  assert.equal(l.action, 'check');
  assert.match(l.suggestion, /Host Remittance/);
});

test('November 2026: the four fee lines are R15, their fees added up, and part of the money the transfers are made of', () => {
  const rows = [
    res('HM8PWM9NNT', 200.74, { start: '2026-11-11', end: '2026-11-12', nights: 1, date: '2026-11-12' }),
    tx('Adjustment', 'HM8PWM9NNT', -200.74, { start: '2026-11-11', end: '2026-11-12', nights: 1, date: '2026-11-13' }),
    fee('HM8PWM9NNT', -202.76, { start: '2026-11-11', end: '2026-11-12', nights: 1, date: '2026-11-13' }),
    fee('HM9BAHNYTQ', -202.76, { start: '2026-11-11', end: '2026-11-13', nights: 2, date: '2026-11-12' }),
    fee('HMM88YEHNP', -241.2, { start: '2026-11-07', end: '2026-11-09', nights: 2, date: '2026-11-08' }),
    feeBack('HMM88YEHNP', 241.2, { start: '2026-11-07', end: '2026-11-09', nights: 2, date: '2026-11-08' }),
    fee('HMTTEMA3BH', -203.84, { start: '2026-11-04', end: '2026-11-05', nights: 1, date: '2026-11-05' }),
  ];
  const stays = [
    stay('HM8PWM9NNT', 200.74, { state: 'cancelled', unit: 1, checkIn: '2026-11-11', checkOut: '2026-11-12' }),
    stay('HM9BAHNYTQ', 334.87, { state: 'cancelled', unit: 2, checkIn: '2026-11-11', checkOut: '2026-11-13' }),
    stay('HMM88YEHNP', 401.65, { state: 'cancelled', unit: 3, checkIn: '2026-11-07', checkOut: '2026-11-09' }),
    stay('HMTTEMA3BH', 120.73, { state: 'cancelled', unit: 4, checkIn: '2026-11-04', checkOut: '2026-11-05' }),
  ];
  const m = reconcileMonth('2026-11', rows, stays, '2026-12-02');
  assert.deepEqual(m.lines.map(l => [l.code, l.rule, l.action]), [
    ['HM8PWM9NNT', 'R15', 'none'], ['HM9BAHNYTQ', 'R15', 'none'], ['HMM88YEHNP', 'R15', 'none'], ['HMTTEMA3BH', 'R15', 'none'],
  ]);
  assert.equal(m.totals.cancellationFees, -60936, 'RM 609.36: the three fees Airbnb kept');
  assert.equal(m.totals.money, -60936);
  assert.equal(m.totals.needsConfirm, 0);
  assert.deepEqual(m.summary.map(s => [s.rule, s.count, s.airbnb]), [['R15', 4, 0]]);
});
