// node --experimental-strip-types --test src/lib/airbnbPayouts.test.mjs. What each Airbnb payout is made of (finance,
// 15 Dec 2026): the lines under a Payout in Airbnb's CSV, sorted for the books, checked against November 2026's real
// shapes (a USD rebate inside a MYR payout, a host cancellation fee, AirCover).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAirbnbRows, payoutKeysOf } from '../../functions/_lib/airbnbCsv.ts';
import { reconcileMonth } from '../../functions/_lib/airbnbRecon.ts';
import { breakdownPayouts } from '../../functions/_lib/airbnbPayouts.ts';

const HEAD = ['Date', 'Arriving by date', 'Type', 'Confirmation code', 'Start date', 'End date', 'Nights', 'Guest', 'Listing', 'Details', 'Reference code', 'Currency', 'Amount', 'Paid out'];
/** One CSV row as the browser hands it over, keyed by the header. */
const row = (date, type, code, amount, o = {}) => Object.fromEntries(HEAD.map(h => [h, {
  Date: date, 'Arriving by date': o.arriving ?? '', Type: type, 'Confirmation code': code ?? '', 'Start date': code ? '11/06/2026' : '', 'End date': code ? '11/09/2026' : '',
  Nights: code ? '3' : '', Guest: code ? 'Guest' : '', Listing: code ? 'Listing' : '', Details: o.details ?? '', 'Reference code': o.ref ?? '', Currency: o.currency ?? 'MYR',
  Amount: type === 'Payout' ? '' : amount, 'Paid out': type === 'Payout' ? amount : '',
}[h]]));

/** A file's lines as the upload keeps them: ids, and each line's payout. */
function upload(rows) {
  const { txns, errors } = readAirbnbRows(rows);
  assert.deepEqual(errors, []);
  const keys = payoutKeysOf(txns);
  return txns.map((t, i) => ({ ...t, id: `t${i}`, payoutKey: keys[i] }));
}
const stay = (code, unit, net, state = 'checked_out') => ({ id: `r-${code}`, code, unitId: `u-${unit}`, unit, guest: 'Guest', checkIn: '2026-11-06', checkOut: '2026-11-09', state, net, gross: net, fee: 0 });

const FILE = [
  row('11/08/2026', 'Payout', null, '5,111.52', { arriving: '11/13/2026', ref: 'P1' }),
  row('11/08/2026', 'Cancellation Fee', 'HMFEE', '-241.20'),
  row('11/08/2026', 'Misc Credit', null, '1,317.00', { currency: 'USD', details: 'Quarterly rebate payout for host nights stayed incentive' }),
  row('11/07/2026', 'Payout', null, '1,500.00', { arriving: '11/13/2026', ref: 'P2' }),
  row('11/07/2026', 'Reservation', 'HMSTAY', '1,200.00'),
  row('11/07/2026', 'Resolution Payout', 'HMSTAY', '100.00', { details: 'AirCover damage reimbursement for resolution CLSF-1' }),
  row('11/07/2026', 'Reservation', 'HMCANC', '200.00'),
];

test('each line belongs to the payout above it', () => {
  const t = upload(FILE);
  assert.deepEqual(t.map(x => x.payoutKey === null ? null : t.find(p => p.dedupeKey === x.payoutKey).referenceCode),
    [null, 'P1', 'P1', null, 'P2', 'P2', 'P2']);
});

test('a payout splits into reservations, company income, host fees and Airbnb’s own lines, and adds up', () => {
  const t = upload(FILE);
  const recon = reconcileMonth('2026-11', t, [stay('HMSTAY', 'A-1', 120000), stay('HMCANC', 'B-2', 0, 'cancelled'), stay('HMFEE', 'C-3', 0, 'cancelled')], '2026-12-15');
  const b = breakdownPayouts(t, recon.lines);

  const p2 = b.get(t.find(x => x.referenceCode === 'P2').id);
  assert.equal(p2.linked, true);
  assert.equal(p2.difference, 0);
  assert.deepEqual(p2.totals, { stay: 120000, company: 30000, host_fee: 0, other: 0 });
  assert.deepEqual(p2.parts.map(x => [x.code, x.kind, x.incomeKind, x.units.join()]), [
    ['HMSTAY', 'stay', null, 'A-1'],
    ['HMSTAY', 'company', 'aircover', 'A-1'],
    // Cancelled in the system, Airbnb still paid: the company's (R10).
    ['HMCANC', 'company', 'cancelled_paid', 'B-2'],
  ]);

  // The USD rebate is what the MYR payout leaves after its MYR lines: 5,111.52 + 241.20.
  const p1 = b.get(t.find(x => x.referenceCode === 'P1').id);
  assert.equal(p1.difference, 0);
  assert.deepEqual(p1.totals, { stay: 0, company: 0, host_fee: -24120, other: 535272 });
  assert.deepEqual(p1.converted, [{ currency: 'USD', amount: 131700, value: 535272, rate: 4.0643 }]);
});

test('a payout whose lines were uploaded before they named it says so; a missing line shows as a difference', () => {
  const t = upload(FILE);
  const old = t.map(x => ({ ...x, payoutKey: null }));
  const b = breakdownPayouts(old, reconcileMonth('2026-11', old, [], '2026-12-15').lines);
  for (const v of b.values()) assert.deepEqual([v.linked, v.parts.length, v.difference], [false, 0, 0]);

  const short = t.filter(x => x.type !== 'Resolution Payout');
  const s = breakdownPayouts(short, reconcileMonth('2026-11', short, [], '2026-12-15').lines);
  assert.equal(s.get(t.find(x => x.referenceCode === 'P2').id).difference, 10000);
});

test('a payout is settled only when finance has settled every line in it (finance, 15 Dec 2026)', () => {
  const t = upload(FILE);
  const stays = [stay('HMSTAY', 'A-1', 120000), stay('HMCANC', 'B-2', 0, 'cancelled'), stay('HMFEE', 'C-3', 0, 'cancelled')];
  const recon = reconcileMonth('2026-11', t, stays, '2026-12-15');
  const p2 = t.find(x => x.referenceCode === 'P2').id;

  // Nothing decided: AirCover and the cancelled-but-paid stay wait for finance.
  let b = breakdownPayouts(t, recon.lines).get(p2);
  assert.deepEqual([b.settled, b.unsettled], [false, ['HMCANC', 'HMSTAY']]);

  // HMSTAY confirmed with its AirCover recorded as AirCover; HMCANC still open.
  const air = t.find(x => x.type === 'Resolution Payout').id;
  b = breakdownPayouts(t, recon.lines, { decided: new Set(['HMSTAY']), income: new Map([[air, { typeId: 'ait-aircover', subTypeId: null }]]) }).get(p2);
  assert.deepEqual([b.settled, b.unsettled], [false, ['HMCANC']]);
  assert.equal(b.parts.find(x => x.id === air).typeId, 'ait-aircover');

  // HMCANC kept as it is: nothing recorded, so its money stays with the reservation. Every line settled.
  b = breakdownPayouts(t, recon.lines, { decided: new Set(['HMSTAY', 'HMCANC']), income: new Map([[air, { typeId: 'ait-aircover', subTypeId: null }]]) }).get(p2);
  assert.deepEqual([b.settled, b.unsettled], [true, []]);
  assert.deepEqual(b.totals, { stay: 140000, company: 10000, host_fee: 0, other: 0 });

  // A line with no confirmation code has nothing to confirm; a payout whose lines do not add up is never settled.
  const p1 = breakdownPayouts(t, recon.lines, { decided: new Set(['HMFEE']), income: new Map() }).get(t.find(x => x.referenceCode === 'P1').id);
  assert.equal(p1.settled, true);
  const short = t.filter(x => x.type !== 'Resolution Payout');
  const s = breakdownPayouts(short, reconcileMonth('2026-11', short, stays, '2026-12-15').lines, { decided: new Set(['HMSTAY', 'HMCANC']), income: new Map() });
  assert.equal(s.get(p2).settled, false);
});
