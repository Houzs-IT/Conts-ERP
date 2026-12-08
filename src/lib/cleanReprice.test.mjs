// node --test src/lib/cleanReprice.test.mjs. A unit's cleaning price from a day that has begun (chew, 8 Dec 2026: an
// "Effective from" that may be in the past): which charged cleans change, which stay, and what the preview says.
// VINCE set D-15-05's Basic clean to RM 100.00 on 8 Dec 2026, but its November charges stayed at RM 110.00.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const R = await import('./cleanReprice.ts');

const clean = (day, deductMonth, amount, price, more = {}) => ({
  expenseId: `e-${day}`, taskId: `t-${day}`, day, deductMonth, amount, taskAmount: amount, price, ...more,
});
// D-15-05 from 1 Nov 2026: seven November cleans and one in December at RM 110.00, now RM 100.00.
const d1505 = [
  ...['2026-11-02', '2026-11-05', '2026-11-16', '2026-11-20', '2026-11-23', '2026-11-27', '2026-11-30'].map(d => clean(d, '2026-11', 11000, 10000)),
  clean('2026-12-06', '2026-12', 11000, 10000),
];

test('every charged clean from the day takes the new price, by its own month', () => {
  const plan = R.planReprice(d1505, new Set(), new Set());
  assert.equal(plan.change.length, 8);
  assert.deepEqual(plan.change.map(l => [l.was, l.now]), Array(8).fill([11000, 10000]));
  assert.deepEqual(plan.final, []);
  assert.deepEqual(plan.locked, []);
  const said = R.repriceSummary({ ...plan, effectiveFrom: '2026-11-01', replaces: [] });
  assert.equal(said.blocked, null);
  assert.equal(said.difference, -8000);
  assert.equal(said.lines[0], '8 charged cleaning jobs from 02/11/2026 change RM 110.00 to RM 100.00 each: RM 80.00 less for the owner in all.');
  assert.equal(said.lines[1], 'By month: November 2026 7 and December 2026 1.');
  assert.equal(said.lines.at(-1), "The cleaner's pay of finished cleaning jobs stays as it was.");
});

test('a charge on a final month stays as it is and is listed', () => {
  const plan = R.planReprice([clean('2026-10-30', '2026-10', 11000, 10000), ...d1505], new Set(['2026-10']), new Set());
  assert.equal(plan.change.length, 8);
  assert.deepEqual(plan.final.map(l => l.expenseId), ['e-2026-10-30']);
  const said = R.repriceSummary({ ...plan, effectiveFrom: '2026-10-01', replaces: [] });
  assert.ok(said.lines.includes('1 charge in October 2026 stays as it is: that owner statement is final.'), said.lines.join(' | '));
});

test('a locked Cleaning month that would change stops the whole change; one with nothing to change does not', () => {
  const plan = R.planReprice(d1505, new Set(), new Set(['2026-11']));
  assert.deepEqual(plan.locked, ['2026-11']);
  assert.equal(R.repriceSummary({ ...plan, effectiveFrom: '2026-11-01', replaces: [] }).blocked,
    'November 2026 has Cleaning locked for this unit on the Unit report. Unlock it first, then save again.');
  // Already at the new price: nothing in November changes, so its lock is no obstacle.
  const same = R.planReprice([clean('2026-11-02', '2026-11', 10000, 10000), clean('2026-12-06', '2026-12', 11000, 10000)], new Set(), new Set(['2026-11']));
  assert.deepEqual(same.locked, []);
  assert.equal(same.change.length, 1);
  // A final month is never written, locked or not.
  assert.deepEqual(R.planReprice([clean('2026-10-30', '2026-10', 11000, 10000)], new Set(['2026-10']), new Set(['2026-10'])).locked, []);
});

test('a clean with no owner price keeps its charge; a job whose charge is already right is set to it', () => {
  const plan = R.planReprice([
    clean('2026-11-02', '2026-11', 11000, null),
    clean('2026-11-05', '2026-11', 10000, 10000, { taskAmount: 11000 }),
    clean('2026-11-06', '2026-10', 10000, 10000, { taskAmount: 11000 }),
  ], new Set(['2026-10']), new Set());
  assert.equal(plan.noPrice, 1);
  assert.deepEqual(plan.change, []);
  assert.deepEqual(plan.jobsOnly, [{ taskId: 't-2026-11-05', now: 10000 }]);
  const said = R.repriceSummary({ ...plan, effectiveFrom: '2026-11-01', replaces: ['2026-11-20'] });
  assert.equal(said.lines[0], 'No cleaning job already charged from that day changes.');
  assert.ok(said.lines.includes('1 cleaning job has no owner price on the list, so it keeps its charge.'));
  assert.ok(said.lines.includes("It replaces the unit's own price from 20/11/2026."));
});

test('mixed amounts are summed, and a rise reads as more for the owner', () => {
  const plan = R.planReprice([clean('2026-11-02', '2026-11', 10000, 12000), clean('2026-11-03', '2026-11', 9000, 12000)], new Set(), new Set());
  const said = R.repriceSummary({ ...plan, effectiveFrom: '2026-11-01', replaces: [] });
  assert.equal(said.difference, 5000);
  assert.equal(said.lines[0], '2 charged cleaning jobs from 02/11/2026 change to RM 120.00 each: RM 50.00 more for the owner in all.');
});
