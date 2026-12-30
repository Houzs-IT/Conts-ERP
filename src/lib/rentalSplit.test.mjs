// node --test src/lib/rentalSplit.test.mjs (npm test). The Profit and loss · Rental page's figures by contract type.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { rentalSplitOf, o2Kind, PLACE_OF, RENTAL_COLUMNS } = await import('./rentalSplit.ts');
const { overallFigures } = await import('./ownerOverall.ts');

const row = (unitId, group, contract, figures) => ({
  group, unitId, contract, revenue: 0, cleaning: 0, utilities: 0, additional: 0, misc: 0, electricity: 0, water: 0, internet: 0, sewerage: 0,
  ownerPct: 0, agentPct: 0, ltGrr: 0, o2: 0, nights: 0, days: 30, ...figures,
});
const none = { income: 0, cleaning: 0, utilities: 0, additional: 0, misc: 0, ownerBase: 0, topUp: 0, rentBack: 0, late: 0 };

const rows = [
  // 70/30, agent 10% (inside the operator's share), a guarantee top-up and a late change.
  row('share', 'PS', 'PS', { revenue: 500000, cleaning: 60000, utilities: 30000, additional: 5000, misc: 5000, ownerPct: 70, agentPct: 10, topUp: 2500, late: 700, o2: -9900 }),
  // A minimum above the owner's share.
  row('minimum', 'PS', 'PS', { revenue: 200000, cleaning: 20000, ownerPct: 80, ltGrr: 160000 }),
  row('let', 'LT', 'LT', { revenue: 300000, cleaning: 40000, utilities: 10000, additional: 2000, ltGrr: 220000, o2: 5000 }),
  row('managed', 'MANAGE', 'LT', { revenue: 250000, ltGrr: 237500 }),
  row('leased', 'RTR', 'LT', { revenue: 350000, utilities: 9000, ltGrr: 300000 }),
  row('store', 'OWN', 'LT', { cleaning: 8000, ltGrr: 150000 }),
  row('no-contract', 'NONE', 'PS', { revenue: 40000, cleaning: 4000, ownerPct: 100 }),
];

test("each column is its units' figures on the Unit report, added up", () => {
  const s = rentalSplitOf(rows, [], []);
  assert.deepEqual(s.columns, {
    // Net Income 400,000 and 180,000; owners 280,000 (70%) and the 160,000 minimum.
    ps: { ...none, income: 700000, cleaning: 80000, utilities: 30000, additional: 5000, misc: 5000, ownerBase: 440000, topUp: 2500, late: 700 },
    lt: { ...none, income: 300000, cleaning: 40000, utilities: 10000, additional: 2000, ownerBase: 220000 },
    lm: { ...none, income: 250000, ownerBase: 237500 },
    r2r: { ...none, income: 350000, utilities: 9000, ownerBase: 300000 },
  });
  // Own use and no contract are in no column, and are counted.
  assert.deepEqual(s.leftOut, { own: 1, none: 1 });
});

test("a column's result is the report's Operator share / Rent Income, with the agent's part still in it", () => {
  const s = rentalSplitOf(rows, [], []);
  const inColumns = rows.filter(r => !['own', 'none'].includes(PLACE_OF[r.group]));
  const operator = c => c.income - c.cleaning - c.utilities - c.additional - c.misc - (c.ownerBase + c.topUp - c.rentBack) + c.late;
  assert.equal(RENTAL_COLUMNS.reduce((n, k) => n + operator(s.columns[k]), 0), inColumns.reduce((n, r) => n + overallFigures(r).gainLoss, 0));
});

test('what an owner credit or charge is', () => {
  const kind = a => o2Kind({ description: 'AIRCON SERVICE', ...a });
  assert.equal(kind({}), 'other');
  // From a utility bill: the owner's own part, or the bill the owner paid.
  assert.equal(kind({ fromBill: true }), 'settled');
  // A late change: a share's is in the row's Late changes; a fixed rent's is all the company's and only here.
  assert.equal(kind({ reference: 'stage-lock:lk-1', lockedAs: 'PS' }), 'settled');
  assert.equal(kind({ reference: 'stage-lock:lk-1', lockedAs: 'MANAGE' }), 'settled');
  assert.equal(kind({ reference: 'stage-lock:lk-1', lockedAs: 'LT' }), 'late');
  assert.equal(kind({ reference: 'stage-lock:lk-1', lockedAs: 'RTR' }), 'late');
  assert.equal(kind({ reference: 'stage-lock:lk-1' }), 'settled');
  assert.equal(kind({ reference: 'final-unlock:st-1' }), 'settled');
  assert.equal(kind({ description: 'Balance carried from November 2026', reference: 'carry:2026-11:u-1' }), 'settled');
  // A long-term unit's rent, taken back from another owner.
  assert.equal(kind({ description: 'LONG TERM RENTAL' }), 'rentBack');
  assert.equal(kind({ description: 'O2: Long-term rent, March' }), 'rentBack');
  assert.equal(kind({ description: 'LONG TERM RENTAL', fromBill: true }), 'settled');
  assert.equal(kind({ description: 'RENTAL DEPOSIT, LONG TERM RENTAL' }), 'other');
});

test("a long-term rent taken back lowers LT's rent, whichever unit it is on; a credit puts it back", () => {
  const taken = { id: 'a1', unitId: 'share', amount: -180000, description: 'LONG TERM RENTAL' };
  assert.equal(rentalSplitOf(rows, [taken], []).columns.lt.rentBack, 180000);
  const s = rentalSplitOf(rows, [taken, { ...taken, id: 'a2', unitId: 'store', amount: 30000 }], []);
  assert.equal(s.columns.lt.rentBack, 150000);
  assert.equal(s.columns.ps.rentBack, 0);
  assert.deepEqual(s.o2, []);
});

test("a fixed rent's late change is the company's, in the unit's column this month", () => {
  const late = (id, unitId, amount, lockedAs) => ({ id, unitId, amount, description: 'Late change to income', reference: `stage-lock:${id}`, lockedAs });
  const s = rentalSplitOf(rows, [
    // More rent to the owner for a locked month is less for the company, and the reverse.
    late('l1', 'let', 90000, 'LT'), late('l2', 'leased', -20000, 'RTR'),
    // A share's is in the row's Late changes already.
    late('l3', 'share', 40000, 'PS'),
    // The unit's contract has changed since: in the column it is in now. In no column: left out with its unit.
    late('l4', 'minimum', 1000, 'LT'), late('l5', 'store', 5000, 'LT'),
  ], []);
  assert.deepEqual(RENTAL_COLUMNS.map(k => s.columns[k].late), [700 - 1000, -90000, 0, 20000]);
  assert.deepEqual(s.o2, []);
});

test('the charges and credits that may be for a payment are listed with their words, on any unit, bills left out', () => {
  const s = rentalSplitOf(rows, [
    { id: 'c1', unitId: 'share', amount: -42000, description: 'AIRCON SERVICE', reference: 'PRQ-1' },
    { id: 'c2', unitId: 'store', amount: -8000, description: 'DOOR LOCK' },
    { id: 'c3', unitId: 'let', amount: 6000, description: 'REFUND' },
    { id: 'c4', unitId: 'let', amount: -7000, description: 'ELECTRICITY', fromBill: true },
  ], []);
  assert.deepEqual(s.o2, [
    { id: 'c1', unitId: 'share', amount: -42000, text: 'AIRCON SERVICE' }, { id: 'c2', unitId: 'store', amount: -8000, text: 'DOOR LOCK' }, { id: 'c3', unitId: 'let', amount: 6000, text: 'REFUND' },
  ]);
  assert.deepEqual(s.columns, rentalSplitOf(rows, [], []).columns);
});

test("the columns' additional deductions, charge by charge; a row of two listings stands for both", () => {
  const pair = row('main', 'PS', 'PS', { unitIds: ['main', 'second'], additional: 3000, ownerPct: 100 });
  const s = rentalSplitOf([...rows, pair], [{ id: 'l1', unitId: 'second', amount: 500, description: 'Late change', reference: 'stage-lock:l1', lockedAs: 'LT' }], [
    { id: 'e1', unitId: 'share', amount: 5000 }, { id: 'e2', unitId: 'let', amount: 2000 }, { id: 'e3', unitId: 'main', amount: 1000 }, { id: 'e4', unitId: 'second', amount: 2000 },
    // On a unit in no column, or on none of the report's rows.
    { id: 'e5', unitId: 'store', amount: 900 }, { id: 'e6', unitId: 'gone', amount: 800 },
  ]);
  assert.deepEqual(s.additional, { e1: 5000, e2: 2000, e3: 1000, e4: 2000 });
  assert.equal(Object.values(s.additional).reduce((n, v) => n + v, 0), RENTAL_COLUMNS.reduce((n, k) => n + s.columns[k].additional, 0));
  assert.equal(s.columns.ps.late, 700 - 500);
});
