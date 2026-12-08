// node --test src/lib/stayUnitMove.test.mjs. A guest who moved to another unit part way through a stay (migration 0450h,
// functions/_lib/ownerStatement.ts splitMovedStay): each unit's owner is credited with that unit's nights, the two parts
// add up to the whole, and a part the month cuts is shared out by night as any stay is. The figures are chew's own
// examples (8 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const S = await import('../../functions/_lib/ownerStatement.ts');
const R = await import('../../functions/_lib/unitReport.ts');
const O = await import('./ownerOverall.ts');
const M = await import('../../functions/_lib/unitMoves.ts');
const T = await import('../components/calendar/types.ts');

const unit = (id, number) => ({
  id, owner_id: `o-${id}`, owner_name: 'Owner', unit_number: number, unit_code: null, property_name: 'Trion KL', address: null,
  package: null, term: null, split_kind: null, split_value: null, unit_misc: 0, contract_id: `c-${id}`, model: 'management',
  management_fee_pct: 20, grr_amount: 0, starts_on: '2026-01-01', ends_on: null, minimum_guarantee: 0,
  guarantee_starts_on: null, guarantee_ends_on: null, contract_misc: 0, revenue_model: 'management',
});
const stay = (o) => ({ channel: 'airbnb', external_ref: 'HMTEST', guest_name: 'Guest', collected_revenue: 0, ...o });
const move = (o) => ({ from_property: 'Trion KL', from_number: 'B31-02', to_property: 'Trion KL', to_number: 'C20-08', ...o });
const month = (m, u, stays) => S.computeUnitMonth(m, u, S.termsFor(u, 25), stays, [], [], 10000);

test('chew\'s first example: 12 nights, 4 in B-31-02 and 8 in C-20-08', () => {
  const s = stay({ id: 'r1', unit_id: 'b3102', check_in: '2026-11-06', check_out: '2026-11-18', host_payout: 194304 });
  const parts = S.splitMovedStay(s, move({ reservation_id: 'r1', moved_on: '2026-11-10', from_unit_id: 'b3102', to_unit_id: 'c2008' }));
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map(p => [p.unit_id, p.check_in, p.check_out, p.host_payout]),
    [['b3102', '2026-11-06', '2026-11-10', 64768], ['c2008', '2026-11-10', '2026-11-18', 129536]]);
  // Each owner's November: only their own unit's nights.
  const b = month('2026-11', unit('b3102', 'B31-02'), parts), c = month('2026-11', unit('c2008', 'C20-08'), parts);
  assert.equal(b.gross, 64768); assert.equal(b.nights, 4);
  assert.equal(c.gross, 129536); assert.equal(c.nights, 8);
  assert.equal(b.gross + c.gross, 194304);
  // The drawer's line: where the guest went and this unit's share of the whole.
  const item = R.itemMoved('b3102', b.stayIncome[0].moved);
  assert.deepEqual(item, { side: 'from', otherCode: 'TRION-C2008', movedOn: '2026-11-10', nights: 4, amount: 64768, stayNights: 12, stayAmount: 194304 });
  assert.equal(O.movedText(item, d => d), 'Moved to TRION-C2008 on 2026-11-10');
  assert.equal(O.movedCalc(item, n => (n / 100).toFixed(2)), '1943.04 × 4/12 nights = 647.68');
  assert.equal(R.itemMoved('c2008', c.stayIncome[0].moved).side, 'to');
  // The dialog's preview is the same split.
  assert.deepEqual(O.moveSplit(194304, '2026-11-06', '2026-11-10', '2026-11-18'), [{ nights: 4, amount: 64768 }, { nights: 8, amount: 129536 }]);
});

test('chew\'s second example: across the month end, 1 night in B-64-10 and 6 in C-11-08', () => {
  const s = stay({ id: 'r2', unit_id: 'b6410', check_in: '2026-11-29', check_out: '2026-12-06', host_payout: 152437 });
  const parts = S.splitMovedStay(s, move({ reservation_id: 'r2', moved_on: '2026-11-30', from_unit_id: 'b6410', to_unit_id: 'c1108', from_number: 'B64-10', to_number: 'C11-08' }));
  assert.deepEqual(parts.map(p => [p.unit_id, p.host_payout]), [['b6410', 21777], ['c1108', 130660]]);
  const b = unit('b6410', 'B64-10'), c = unit('c1108', 'C11-08');
  assert.equal(month('2026-11', b, parts).gross, 21777);
  assert.equal(month('2026-12', b, parts).gross, 0);
  // C-11-08's part is shared out by night between November (1 of its 6 nights) and December (5).
  const nov = month('2026-11', c, parts), dec = month('2026-12', c, parts);
  assert.equal(nov.gross, 21777); assert.equal(dec.gross, 108883);
  assert.equal(nov.gross + dec.gross, 130660);
  assert.deepEqual(nov.stayIncome[0].pieces, [{ amount: 130660, nights: 1, of: 6 }]);
});

test('payment pieces are split by the nights each covers in each unit', () => {
  // Two monthly instalments (the owner workbook's payout lines) and a payment typed in by hand over the whole stay.
  const s = stay({ id: 'r3', unit_id: 'a', check_in: '2026-10-20', check_out: '2026-12-20', host_payout: 0, collected_revenue: 999,
    parts: [{ check_in: '2026-10-20', check_out: '2026-11-20', amount: 310000 }, { check_in: '2026-11-20', check_out: '2026-12-20', amount: 300000 }, { check_in: '2026-10-20', check_out: '2026-12-20', amount: 6100 }] });
  const [a, b] = S.splitMovedStay(s, move({ reservation_id: 'r3', moved_on: '2026-11-10', from_unit_id: 'a', to_unit_id: 'b' }));
  // The first instalment: 21 of its 31 nights before the move; the second all after it; the typed payment 21 of 61.
  assert.deepEqual(a.parts, [{ check_in: '2026-10-20', check_out: '2026-11-10', amount: 210000 }, { check_in: '2026-10-20', check_out: '2026-11-10', amount: 2100 }]);
  assert.deepEqual(b.parts, [{ check_in: '2026-11-10', check_out: '2026-11-20', amount: 100000 }, { check_in: '2026-11-20', check_out: '2026-12-20', amount: 300000 }, { check_in: '2026-11-10', check_out: '2026-12-20', amount: 4000 }]);
  const total = ps => ps.reduce((n, p) => n + p.amount, 0);
  assert.equal(total(a.parts) + total(b.parts), 616100);
  assert.equal(a.collected_revenue + b.collected_revenue, 999);
  assert.equal(a.moved.amount + b.moved.amount, 616100);
});

test('a move day outside the stay leaves the stay as it is', () => {
  const s = stay({ id: 'r4', unit_id: 'a', check_in: '2026-11-06', check_out: '2026-11-08', host_payout: 10000 });
  for (const day of ['2026-11-06', '2026-11-08', '2026-11-20']) {
    assert.deepEqual(S.splitMovedStay(s, move({ reservation_id: 'r4', moved_on: day, from_unit_id: 'a', to_unit_id: 'b' })), [s]);
  }
});

test('odd sen: the unit moved to takes what the rounding leaves, so nothing is lost', () => {
  for (const amount of [1, 2, 99999, 100001, 152437]) {
    const s = stay({ id: 'r5', unit_id: 'a', check_in: '2026-11-01', check_out: '2026-11-04', host_payout: amount });
    const parts = S.splitMovedStay(s, move({ reservation_id: 'r5', moved_on: '2026-11-02', from_unit_id: 'a', to_unit_id: 'b' }));
    assert.equal(parts[0].host_payout + parts[1].host_payout, amount);
    assert.deepEqual(O.moveSplit(amount, '2026-11-01', '2026-11-02', '2026-11-04').map(p => p.amount), parts.map(p => p.host_payout));
  }
});

test("the calendar bar: each unit gets its nights' share of the host payout, the same as on the Unit report", () => {
  // HMQEMNCEE5, 6 to 18 Nov, RM 1,943.04 with no site fee recorded: B-31-02 4 nights, C-20-08 8 nights.
  const part = side => M.partMoney(194304, 0, { side, movedOn: '2026-11-10', stayIn: '2026-11-06', stayOut: '2026-11-18' });
  assert.deepEqual([part('from'), part('to')], [{ gross: 64768, fee: 0 }, { gross: 129536, fee: 0 }]);
  // With a site fee (value RM 2,000.00, fee RM 300.00, payout RM 1,700.00), 1 night of 7 before the move: each part's
  // payout is its share, and value and fee each add up.
  const withFee = side => M.partMoney(200000, 30000, { side, movedOn: '2026-11-30', stayIn: '2026-11-29', stayOut: '2026-12-06' });
  const [a, b] = [withFee('from'), withFee('to')];
  assert.deepEqual([a.gross - a.fee, b.gross - b.fee], O.moveSplit(170000, '2026-11-29', '2026-11-30', '2026-12-06').map(p => p.amount));
  assert.equal(a.gross + b.gross, 200000);
  assert.equal(a.fee + b.fee, 30000);
});

test('the split by nights adds up whatever the sen', () => {
  for (const amount of [0, 1, 7, 99999, 152437]) {
    const parts = M.byNights(amount, [1, 6]);
    assert.equal(parts[0] + parts[1], amount);
  }
  assert.deepEqual(M.byNights(500, [0, 0]), [0, 0]);
  assert.deepEqual(M.byNights(500, [3, 0]), [500, 0]);
});

test('reservation parts: one row per reservation without the moves table, two for a moved one with it', () => {
  const plain = M.reservationParts(['id', 'state'], false);
  assert.doesNotMatch(plain, /reservation_unit_moves|UNION/);
  assert.match(plain, /^\(SELECT r\.id, r\.state, r\.unit_id, r\.check_in, r\.check_out, r\.check_in AS stay_in/);
  const split = M.reservationParts(['id', 'state'], true, 'demo_reservations');
  assert.equal(split.match(/UNION ALL/g)?.length, 2);
  assert.match(split, /mv\.from_unit_id, r\.check_in, mv\.moved_on, r\.check_in, r\.check_out, mv\.moved_on, 'from', mv\.to_unit_id/);
  assert.match(split, /mv\.to_unit_id, mv\.moved_on, r\.check_out, r\.check_in, r\.check_out, mv\.moved_on, 'to', mv\.from_unit_id/);
  assert.equal(split.match(/FROM demo_reservations r/g)?.length, 3);
});

test('the calendar and the reservation say which unit the guest moved to', () => {
  const m = { side: 'from', on: '2026-11-10', building: 'Trion KL', unit: 'C-20-08', stay: { checkIn: '2026-11-06', checkOut: '2026-11-18', grossBookingValue: 194304, channelFee: 0 } };
  assert.equal(T.movedLine(m, 'Trion KL C-20-08', () => '10/11'), 'Moved to Trion KL C-20-08 on 10/11');
  assert.equal(T.movedLine({ ...m, side: 'to' }, 'Trion KL B-31-02', () => '10/11'), 'Moved from Trion KL B-31-02 on 10/11');
});
