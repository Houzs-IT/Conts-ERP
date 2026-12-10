// node --test src/lib/listingFold.test.mjs (npm test). One unit under two listings is one Unit report row (chew, 10 Dec
// 2026): SKYLINE A-47-12 and its second listing A-47-12 (2), November 2026, as the report showed them before (70.00% and
// 16.67%, owner payout 3,100.00 + 796.14) and as the statement pays them (one RM 3,100 minimum over both: 3,406.34).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { foldListings } = await import('./listingFold.ts');
const { overallFigures } = await import('./ownerOverall.ts');

const STEPS = ['income', 'cleaning', 'utilities', 'additional', 'misc', 'o2'];
const lock = (by, at) => ({ by, at });
const item = (label, amount, more = {}) => ({ label, amount, ...more });
const items = (o = {}) => ({ income: [], cleaning: [], electricity: [], water: [], internet: [], sewerage: [], additional: [], misc: [], o2: [], ...o });
const row = (o = {}) => ({
  unitId: 'u', ownerId: 'owner-a4712', code: 'X', group: 'PS', contract: 'PS', building: 'SKYLINE KL', ownerName: 'Owner', contractCode: 'PS GRR',
  revenue: 0, cleaning: 0, utilities: 0, electricity: 0, water: 0, internet: 0, sewerage: 0, additional: 0, misc: 0,
  ownerPct: 80, operatorRounds: false, agentPct: 0, ltGrr: 0, topUp: 0, grrTracker: null, o2: 0, late: 0, lateItems: [],
  nights: 0, days: 30, steps: STEPS, locks: {}, toConfirm: 0, hints: {}, items: items(), ...o,
});
// November 2026 as the Unit report had them (A-47-12 carries the pair's RM 3,100 minimum, grr_units 0464).
const main = row({
  unitId: 'hp-unit-69e602e5d1f1ac31ef841ded', code: 'SKYLINE-A4712', revenue: 432_393, cleaning: 60_000,
  utilities: 36_118, electricity: 20_645, water: 4_979, internet: 10_494, additional: 10_000, ltGrr: 310_000, nights: 21,
  locks: { income: lock('YUAN MIN', '2026-12-08T11:15:00Z'), utilities: lock('YUAN MIN', '2026-12-08T07:09:00Z') },
  hints: { income: '6 reservations, 21 nights.' },
  items: items({ income: [item('Guest A', 100_000)], cleaning: [item('Basic clean', 60_000, { note: '6 cleaning jobs' })] }),
});
const second = row({
  unitId: 'hp-unit-6a9e6a2bbc31a704516e8906', code: 'SKYLINE-A4712(2)', revenue: 109_517, cleaning: 10_000, nights: 5,
  steps: ['income', 'cleaning', 'additional', 'misc', 'o2'],
  locks: { income: lock('YUAN MIN', '2026-12-08T06:55:00Z'), cleaning: lock('YUAN MIN', '2026-12-08T06:55:00Z') },
  hints: { income: '1 reservation, 5 nights.' },
  items: items({ income: [item('Guest B', 109_517)] }),
});
const parentOf = new Map([[second.unitId, main.unitId]]);

test('A-47-12 and A-47-12 (2), November 2026: one row, 86.67% occupancy, owner payout 3,406.34 as the statement pays', () => {
  // Before: two rows, 70.00% and 16.67%, and the minimum topped up on A-47-12 alone.
  const apart = [main, second].map(overallFigures);
  assert.deepEqual(apart.map(f => Math.round(f.occupancy * 100) / 100), [70, 16.67]);
  assert.equal(apart.reduce((n, f) => n + f.payout, 0), 389_614);

  const out = foldListings([main, second], parentOf);
  assert.equal(out.length, 1);
  const [r] = out;
  assert.equal(r.unitId, main.unitId);
  assert.equal(r.code, 'SKYLINE-A4712');
  assert.deepEqual(r.unitIds, [main.unitId, second.unitId]);
  assert.deepEqual(r.listings, ['SKYLINE-A4712', 'SKYLINE-A4712(2)']);
  const f = overallFigures(r);
  assert.equal(f.nights, 26);
  assert.equal(f.days, 30);
  assert.equal(Math.round(f.occupancy * 100) / 100, 86.67);
  // The statement's November figures for the owner: income 5,419.10, deductions 1,161.18, payout 3,406.34.
  assert.equal(f.revenue, 541_910);
  assert.equal(f.deductions, 116_118);
  assert.equal(f.o1, 261_020 + 79_614);
  assert.equal(f.ltGrr, 310_000);
  assert.equal(f.ownerBase, 340_634);
  assert.equal(f.payout, 340_634);
});

test('a step reads locked only when every listing on it is locked, as the latest lock', () => {
  const [r] = foldListings([main, second], parentOf);
  assert.deepEqual(r.steps, STEPS);
  assert.deepEqual(r.locks.income, lock('YUAN MIN', '2026-12-08T11:15:00Z'));
  // Cleaning is locked on A-47-12 (2) only: the row's cleaning is open, and a click locks both.
  assert.equal(r.locks.cleaning, undefined);
  // Utilities lists A-47-12 alone, which is locked.
  assert.deepEqual(r.locks.utilities, lock('YUAN MIN', '2026-12-08T07:09:00Z'));
  assert.equal(r.locks.o2, undefined);
});

test('hints and drawer lines say which listing they are from', () => {
  const [r] = foldListings([main, second], parentOf);
  assert.equal(r.hints.income, 'SKYLINE-A4712: 6 reservations, 21 nights. SKYLINE-A4712(2): 1 reservation, 5 nights.');
  assert.deepEqual(r.items.income.map(x => [x.label, x.note, x.amount]), [['Guest A', 'SKYLINE-A4712', 100_000], ['Guest B', 'SKYLINE-A4712(2)', 109_517]]);
  assert.deepEqual(r.items.cleaning.map(x => x.note), ['SKYLINE-A4712 · 6 cleaning jobs']);
  assert.equal(r.toConfirm, 0);
});

test('the owner share is each listing rounded on its own and added up, as the statement rounds it', () => {
  // GP 2 sen each at 80%: 1.6 rounds to 2 on each, 4 in all; 3.2 on the two together would round to 3.
  const a = row({ unitId: 'a', code: 'A', revenue: 2 }), b = row({ unitId: 'b', code: 'B', revenue: 2 });
  const [r] = foldListings([a, b], new Map([['b', 'a']]));
  assert.equal(overallFigures(r).o1, 4);
  assert.equal(overallFigures(r).payout, 4);
});

test('two listings each with their own minimum stay two rows (October 2026, paid as two units)', () => {
  const out = foldListings([{ ...main, ltGrr: 310_000 }, { ...second, ltGrr: 310_000 }], parentOf);
  assert.deepEqual(out.map(r => r.unitId), [main.unitId, second.unitId]);
  assert.equal(out[0].unitIds, undefined);
});

test('left apart: another owner, another kind of contract, or no main listing on the report', () => {
  assert.equal(foldListings([main, { ...second, ownerId: 'someone-else' }], parentOf).length, 2);
  assert.equal(foldListings([main, { ...second, contract: 'LT', group: 'LT' }], parentOf).length, 2);
  const alone = foldListings([second], parentOf);
  assert.equal(alone.length, 1);
  assert.equal(alone[0].unitId, second.unitId);
});

test('other rows keep their place and figures', () => {
  const other = row({ unitId: 'z', code: 'SKYLINE-B0101', revenue: 50_000, nights: 3 });
  const out = foldListings([other, main, second], parentOf);
  assert.deepEqual(out.map(r => r.code), ['SKYLINE-B0101', 'SKYLINE-A4712']);
  assert.equal(out[0], other);
});
