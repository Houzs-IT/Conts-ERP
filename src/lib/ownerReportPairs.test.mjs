// node --test src/lib/ownerReportPairs.test.mjs (npm test). The Owner Income Report prints a pair of units as one
// (functions/_lib/ownerReport.ts mergePairs). Rooms let apart, (A) and (B), add their days. One apartment under two
// listings, SKYLINE A-47-12 and A-47-12 (2), has the month's days once (chew, 10 Dec 2026). Its November 2026 report
// printed 43.33%, 26 nights of 60, where the apartment had 26 nights of 30 (86.67%).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { mergePairs } = await import('../../functions/_lib/ownerReport.ts');

const A4712 = 'hp-unit-69e602e5d1f1ac31ef841ded', A4712_2 = 'hp-unit-6a9e6a2bbc31a704516e8906';
const apartment = new Map([[`same:${A4712}`, [A4712, A4712_2]]]);
const names = new Map([[A4712, { code: 'SKYLINE-A4712', unitNumber: 'A-47-12' }], [A4712_2, { code: 'SKYLINE-A4712', unitNumber: 'A-47-12' }]]);

/** One unit as the statement has it for the month (statement_units), with only what the merge reads. */
const unit = (unitId, code, nights, days, more = {}) => ({
  unitId, code, refNo: `2611-${code}`, address: null, propertyName: 'Skyline KL', unitNumber: code,
  basis: 'share', model: 'management_guarantee', incomeKind: 'stays', nights, days, occupancy: days ? nights / days : 0,
  gross: 0, deductions: [], deductionsTotal: 0, net: 0, operatorPct: 20, operatorShare: 0,
  guarantee: 0, topUp: 0, fixedRent: 0, payoutBeforeAdjustments: 0, adjustments: [], netPayout: 0,
  year: [], yearTotal: { gross: 0, deductions: 0, operator: 0, net: 0 }, ...more,
});
const printed = u => (u.occupancy * 100).toFixed(2);

test('November 2026: A-47-12 and its second listing are one apartment, 26 nights of 30', () => {
  const out = mergePairs([
    unit(A4712, 'SKYLINE-A4712', 21, 30, { operatorShare: 65255, payoutBeforeAdjustments: 261020 }),
    unit(A4712_2, 'SKYLINE-A4712(2)', 5, 30, { operatorShare: 19903, payoutBeforeAdjustments: 79614 }),
  ], apartment, names);
  assert.equal(out.length, 1);
  assert.equal(out[0].code, 'SKYLINE-A4712');
  assert.deepEqual(out[0].unitIds, [A4712, A4712_2]);
  assert.equal(out[0].nights, 26);
  assert.equal(out[0].days, 30);
  assert.equal(printed(out[0]), '86.67');
  // The money is the two listings added up, as before.
  assert.equal(out[0].operatorShare, 85158);
  assert.equal(out[0].payoutBeforeAdjustments, 340634);
});

test('October 2026: 15 + 5 nights of 31', () => {
  const out = mergePairs([unit(A4712, 'SKYLINE-A4712', 15, 31), unit(A4712_2, 'SKYLINE-A4712(2)', 5, 31)], apartment, names);
  assert.equal(out[0].days, 31);
  assert.equal(printed(out[0]), '64.52');
});

test('only the second listing on the statement: its own nights of the month', () => {
  const out = mergePairs([unit(A4712_2, 'SKYLINE-A4712(2)', 11, 31)], apartment, names);
  assert.equal(out.length, 1);
  assert.equal(out[0].days, 31);
  assert.equal(printed(out[0]), '35.48');
});

test('two halves let by the month to tenants, a long-term let or a managed unit, keep a report each', () => {
  const pairs = new Map([['name:p1:C-12-10', ['room-a', 'room-b']]]);
  const let_ = kind => mergePairs([unit('room-a', 'SKYLINE-C1210(A)', 0, 30, { model: 'management', incomeKind: kind }), unit('room-b', 'SKYLINE-C1210(B)', 12, 30)], pairs);
  assert.deepEqual(let_('rent').map(u => u.code), ['SKYLINE-C1210(A)', 'SKYLINE-C1210(B)']);
  assert.equal(let_('fee').length, 2);
  assert.equal(let_('stays').length, 1);
});

test('rooms let apart, (A) and (B), still add their days', () => {
  const pairs = new Map([['name:p1:C-12-10', ['room-a', 'room-b']]]);
  const out = mergePairs([unit('room-a', 'SKYLINE-C1210(A)', 10, 30), unit('room-b', 'SKYLINE-C1210(B)', 12, 30)], pairs);
  assert.equal(out.length, 1);
  assert.equal(out[0].code, 'SKYLINE-C1210(A+B)');
  assert.equal(out[0].nights, 22);
  assert.equal(out[0].days, 60);
  assert.equal(printed(out[0]), '36.67');
});
