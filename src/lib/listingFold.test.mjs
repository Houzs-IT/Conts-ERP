// node --test src/lib/listingFold.test.mjs (npm test). One unit under two listings is one unit on the unit reports (chew,
// 10 Dec 2026): SKYLINE A-47-12 and its second listing A-47-12 (2), November 2026, as the reports showed them before
// (70.00% and 16.67%, owner payout 3,100.00 + 796.14) and as the statement pays them (one RM 3,100 minimum over both:
// 3,406.34); October 2026, when each listing had its own minimum (3,100.00 each).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { foldListings, foldedOwnerBase, foldYearlyRows, foldPnlRows, listingsNote } = await import('./listingFold.ts');
const { overallFigures } = await import('./ownerOverall.ts');
const { figures } = await import('./yearlyReport.ts');
const { pnl } = await import('./unitPnl.ts');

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

test('October 2026: each listing had its own minimum, so the row pays each its own, added up', () => {
  const october = [{ ...main, ltGrr: 310_000 }, { ...second, ltGrr: 310_000 }];
  const apart = october.reduce((n, r) => n + overallFigures(r).payout, 0);
  const out = foldListings(october, parentOf);
  assert.equal(out.length, 1);
  const f = overallFigures(out[0]);
  assert.equal(f.ltGrr, 620_000);
  assert.equal(f.ownerBase, 620_000);
  assert.equal(f.payout, apart);
  assert.equal(listingsNote(out[0]), '2 listings');
});

test('an agent\'s part of a rent adds up over the two listings, and is absent when there is none', () => {
  const rent = (id, agentSen) => row({ unitId: id, code: id, contract: 'LT', group: 'MANAGE', revenue: 400_000, ltGrr: 360_000, ...(agentSen ? { agentSen } : {}) });
  const [both] = foldListings([rent('a', 5_000), rent('b', 3_000)], new Map([['b', 'a']]));
  assert.equal(overallFigures(both).agent, 8_000);
  assert.equal(overallFigures(both).payout, 720_000);
  const [none] = foldListings([rent('a'), rent('b')], new Map([['b', 'a']]));
  assert.equal('agentSen' in none, false);
});

test('the owner base of one unit under two listings, as the statement pays it', () => {
  // One minimum (from November 2026): set against the shares together, topped up only when they fall short.
  assert.equal(foldedOwnerBase('PS', [{ o1: 261_020, ltGrr: 310_000 }, { o1: 79_614, ltGrr: 0 }]), 340_634);
  assert.equal(foldedOwnerBase('PS', [{ o1: 200_000, ltGrr: 310_000 }, { o1: 50_000, ltGrr: 0 }]), 310_000);
  // A minimum on each (October 2026 and before): each listing is paid its own, the higher of its share and its minimum.
  assert.equal(foldedOwnerBase('PS', [{ o1: 200_000, ltGrr: 310_000 }, { o1: 50_000, ltGrr: 310_000 }]), 620_000);
  assert.equal(foldedOwnerBase('PS', [{ o1: 400_000, ltGrr: 310_000 }, { o1: 100_000, ltGrr: 310_000 }]), 710_000);
  // No minimum: the shares; a fixed rent: the rents.
  assert.equal(foldedOwnerBase('PS', [{ o1: 1_000, ltGrr: 0 }, { o1: 2_000, ltGrr: 0 }]), 3_000);
  // A share the statement pays below zero (from November 2026) keeps the two together below it; a minimum still tops up.
  assert.equal(foldedOwnerBase('PS', [{ o1: -6_000, ltGrr: 0, ownerBaseSen: -6_000 }, { o1: 2_000, ltGrr: 0 }]), -4_000);
  assert.equal(foldedOwnerBase('PS', [{ o1: -6_000, ltGrr: 0 }, { o1: 2_000, ltGrr: 0 }]), 0);
  assert.equal(foldedOwnerBase('PS', [{ o1: -6_000, ltGrr: 310_000 }, { o1: 2_000, ltGrr: 0 }]), 310_000);
  assert.equal(foldedOwnerBase('LT', [{ o1: 0, ltGrr: 250_000 }, { o1: 0, ltGrr: 50_000 }]), 300_000);
  assert.equal(foldedOwnerBase('MANAGE', [{ o1: 0, ltGrr: 250_000 }, { o1: 0, ltGrr: -9_000 }]), 241_000);
  assert.equal(listingsNote({}), '');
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

// The Yearly view's rows (functions/api/finance/yearly-report.ts): one row per unit and month.
const yearly = (o = {}) => ({
  unitId: main.unitId, month: '2026-11', group: 'PS', contractCode: 'PS GRR', contract: 'PS', revenue: 0, cleaning: 0, electricity: 0,
  water: 0, internet: 0, sewerage: 0, additional: 0, misc: 0, ownerPct: 80, ltGrr: 0, o2: 0, nights: 0, days: 30, cleanerCost: 0, ...o,
});
const yearlyRows = [
  yearly({ month: '2026-10', revenue: 300_000, ltGrr: 310_000, nights: 15 }),
  yearly({ unitId: second.unitId, month: '2026-10', revenue: 150_000, ltGrr: 310_000, nights: 8 }),
  yearly({ revenue: 432_393, cleaning: 60_000, electricity: 20_645, water: 4_979, internet: 10_494, additional: 10_000, ltGrr: 310_000, nights: 21, cleanerCost: 30_000 }),
  yearly({ unitId: second.unitId, revenue: 109_517, cleaning: 10_000, nights: 5, cleanerCost: 5_000 }),
  // December: only the second listing has a reservation.
  yearly({ unitId: second.unitId, month: '2026-12', revenue: 40_000, nights: 2 }),
  yearly({ unitId: 'other', revenue: 50_000, nights: 3 }),
];

test('Yearly: A-47-12 is one unit, November paid as the statement pays it, October as two minimums', () => {
  const before = yearlyRows.filter(r => r.month === '2026-11' && r.unitId !== 'other').reduce((n, r) => n + figures(r).payout, 0);
  assert.equal(before, 389_614);
  const out = foldYearlyRows(yearlyRows, parentOf);
  assert.deepEqual(out.map(r => `${r.unitId === main.unitId ? 'A4712' : r.unitId}|${r.month}`), ['A4712|2026-10', 'A4712|2026-11', 'A4712|2026-12', 'other|2026-11']);
  const [oct, nov, dec] = out;
  assert.equal(figures(nov).payout, 340_634);
  assert.equal(figures(nov).company, 541_910 - 116_118 - 340_634);
  assert.equal(nov.nights, 26);
  assert.equal(nov.cleanerCost, 35_000);
  assert.equal(figures(oct).payout, 620_000);
  assert.equal(oct.nights, 23);
  assert.equal(figures(dec).payout, 32_000);
  assert.equal(out[3], yearlyRows[5]);
});

test('Yearly: a month whose two rows are on different kinds of contract is left as it is', () => {
  const rows = [yearly({ revenue: 10_000 }), yearly({ unitId: second.unitId, contract: 'LT', group: 'LT', ltGrr: 100_000 })];
  assert.deepEqual(foldYearlyRows(rows, parentOf).map(r => r.unitId), [main.unitId, second.unitId]);
});

test('Unit P&L: November is one unit, the owner portion the statement pays and the occupancy of the unit', () => {
  const row = (o = {}) => ({ unitId: main.unitId, month: '2026-11', contract: 'PS', guestPaid: 0, guestPaidMissing: false, gross: 0,
    cleaning: 0, electricity: 0, water: 0, internet: 0, sewerage: 0, other: 0, misc: 0, ownerPct: 80, ltGrr: 0, nights: 0, days: 30, ...o });
  const rows = [
    row({ guestPaid: 500_000, gross: 432_393, cleaning: 60_000, electricity: 20_645, water: 4_979, internet: 10_494, other: 10_000, ltGrr: 310_000, nights: 21 }),
    row({ unitId: second.unitId, guestPaid: 130_000, guestPaidMissing: true, gross: 109_517, cleaning: 10_000, nights: 5 }),
  ];
  assert.equal(pnl(rows[0]).owner + pnl(rows[1]).owner, 389_614);
  const out = foldPnlRows(rows, parentOf);
  assert.equal(out.length, 1);
  assert.equal(out[0].unitId, main.unitId);
  assert.equal(pnl(out[0]).owner, 340_634);
  assert.equal(pnl(out[0]).guestPaid, 630_000);
  assert.equal(out[0].guestPaidMissing, true);
  assert.equal(out[0].nights, 26);
  assert.equal(out[0].days, 30);
});
