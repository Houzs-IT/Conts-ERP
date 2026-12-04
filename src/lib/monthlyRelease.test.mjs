import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthlyParts, monthlyCount, MAX_MONTHLY_PARTS } from './monthlyRelease.ts';

test('Skyline C-10-13: RM 7,000 at RM 1,000 a month is seven months, November 2026 to May 2027', () => {
  const parts = monthlyParts(700000, 100000, '2026-11');
  assert.deepEqual(parts?.map(p => p.month), ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05']);
  assert.ok(parts.every(p => p.amount === 100000));
});

test('Skyline C-12-10 (A): RM 12,000 at RM 2,000 a month is six months, November 2026 to April 2027', () => {
  const parts = monthlyParts(1200000, 200000, '2026-11');
  assert.equal(parts?.length, 6);
  assert.equal(parts.at(-1).month, '2027-04');
  assert.equal(parts.reduce((n, p) => n + p.amount, 0), 1200000);
});

test('an amount that does not divide evenly: the last month takes what is left', () => {
  assert.deepEqual(monthlyParts(250050, 100000, '2026-12'), [
    { month: '2026-12', amount: 100000 }, { month: '2027-01', amount: 100000 }, { month: '2027-02', amount: 50050 },
  ]);
});

test('not a split: nothing, one month or too many months', () => {
  assert.equal(monthlyParts(700000, 0, '2026-11'), null);
  assert.equal(monthlyParts(700000, 700000, '2026-11'), null);
  assert.equal(monthlyParts(700000, 800000, '2026-11'), null);
  assert.equal(monthlyParts(700000, 100.5, '2026-11'), null);
  assert.equal(monthlyParts(700000, 100000, '2026-13'), null);
  assert.equal(monthlyCount(700000, 1000), 700);
  assert.equal(monthlyParts(700000, 1000, '2026-11'), null);
  assert.equal(monthlyParts(MAX_MONTHLY_PARTS * 100, 100, '2026-11')?.length, MAX_MONTHLY_PARTS);
});
