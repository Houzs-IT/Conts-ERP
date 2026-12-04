// node --test src/lib/deductMonth.test.mjs (npm test). Which statement takes a utility bill (spec 2026-10-27 §3.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstOpenMonth } from './deductMonth.ts';

test('a bill for an open month stays in its month', () => assert.equal(firstOpenMonth('2026-09', new Set(['2026-08'])), '2026-09'));
test('a bill for a final month goes to the next month', () => assert.equal(firstOpenMonth('2026-08', new Set(['2026-08'])), '2026-09'));
test('two final months in a row are both passed, across a year end', () =>
  assert.equal(firstOpenMonth('2025-11', new Set(['2025-11', '2025-12'])), '2026-01'));
test('a final month after the bill month does not matter', () => assert.equal(firstOpenMonth('2026-08', new Set(['2026-09'])), '2026-08'));

// A scanned bill stays in its own month while that month is not closed (chew, 4 Dec 2026); a bill whose month is closed
// is a late bill, charged in the month it is recorded, as the owner workbook did (chew, 30 Nov 2026).
import { chargeMonth, mytMonth } from './deductMonth.ts';
const none = new Set();
test('a bill recorded in its own month is charged in its month', () => assert.equal(chargeMonth('2026-11', '2026-11', none), '2026-11'));
test('a bill recorded after its own month stays in its month while that month is not closed', () =>
  assert.equal(chargeMonth('2026-11', '2026-12', none), '2026-11'));
test('a month closed after the bill month does not move it', () => assert.equal(chargeMonth('2026-11', '2026-12', new Set(['2026-12'])), '2026-11'));
test('a bill whose own month is closed is charged in the month it is recorded', () =>
  assert.equal(chargeMonth('2026-11', '2026-12', new Set(['2026-11'])), '2026-12'));
test('a bill whose own month is closed, recorded two months later, skips the open month between', () =>
  assert.equal(chargeMonth('2026-11', '2027-01', new Set(['2026-11'])), '2027-01'));
test("a late bill and that month's own bill go on the same statement", () =>
  assert.deepEqual([chargeMonth('2026-10', '2026-11', new Set(['2026-10'])), chargeMonth('2026-11', '2026-11', none)], ['2026-11', '2026-11']));
test('a bill recorded before its own month waits for its month', () => assert.equal(chargeMonth('2026-12', '2026-11', none), '2026-12'));
test('a late bill recorded in a closed month goes on the next open one', () =>
  assert.equal(chargeMonth('2026-10', '2026-11', new Set(['2026-10', '2026-11'])), '2026-12'));
test('a month before report.lateFrom counts as closed, final or not', () => {
  assert.equal(chargeMonth('2026-10', '2026-12', none, '2026-11'), '2026-12');
  assert.equal(chargeMonth('2026-10', '2026-11', none, '2026-11'), '2026-11');
});
test('report.lateFrom does not close its own month or a later one', () => {
  assert.equal(chargeMonth('2026-11', '2026-12', none, '2026-11'), '2026-11');
  assert.equal(chargeMonth('2026-12', '2027-01', none, '2026-11'), '2026-12');
});
test('the month a bill is recorded is the Malaysian month', () => {
  assert.equal(mytMonth(Date.parse('2026-11-30T15:59:59Z')), '2026-11');
  assert.equal(mytMonth(Date.parse('2026-11-30T16:00:00Z')), '2026-12');
});
