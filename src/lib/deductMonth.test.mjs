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

// A bill for a month before the unit's contract is deducted from the month the contract starts (chew agreed on
// 28 Dec 2026): that is the owner's first statement, so a share put in a month before it was on none.
import { fromContract, waitsForContract } from './deductMonth.ts';
const from = (startsOn, endsOn = null) => ({ startsOn, endsOn });
test("a bill for a month before the unit's contract goes to the month the contract starts", () => {
  assert.equal(fromContract('2026-11', [from('2026-12-14')]), '2026-12');
  assert.equal(fromContract('2026-09', [from('2026-12-01', '2027-11-30')]), '2026-12');
  assert.equal(fromContract('2025-12', [from('2026-02-10')]), '2026-02');
});
test('a bill for a month the contract has a day in stays in its month', () => {
  assert.equal(fromContract('2026-12', [from('2026-12-31')]), '2026-12');
  assert.equal(fromContract('2026-12', [from('2026-01-01', '2026-12-01')]), '2026-12');
  assert.equal(fromContract('2027-05', [from('2026-12-14')]), '2027-05');
});
test('with several contracts, the first to start after the bill; one that covers the month wins', () => {
  const contracts = [from('2027-03-01'), from('2026-01-01', '2026-06-30'), from('2026-10-15', '2027-02-28')];
  assert.equal(fromContract('2026-08', contracts), '2026-10');
  assert.equal(fromContract('2026-11', contracts), '2026-11');
  assert.equal(fromContract('2025-12', contracts), '2026-01');
});
test('no contract on file, or none that starts later, leaves the bill in its month', () => {
  assert.equal(fromContract('2026-11', []), '2026-11');
  assert.equal(fromContract('2026-11', [from('2026-01-01', '2026-08-31')]), '2026-11');
});
test('the months closed are looked at from the month the contract starts', () => {
  const contracts = [from('2026-12-14')], month = fromContract('2026-11', contracts);
  assert.equal(chargeMonth(month, '2026-12', none, '2026-11'), '2026-12');
  assert.equal(chargeMonth(month, '2027-01', none, '2026-11'), '2026-12'); // scanned later, December still open
  assert.equal(chargeMonth(month, '2027-01', new Set(['2026-12'])), '2027-01');
  assert.equal(firstOpenMonth(month, new Set(['2026-11'])), '2026-12'); // November closed for the owner's other units
  assert.equal(firstOpenMonth(month, new Set(['2026-12'])), '2027-01');
});
test('a bill that only waits for the contract is not a late one', () => {
  const contracts = [from('2026-12-14')];
  assert.equal(waitsForContract('2026-11', '2026-12', contracts), true);
  assert.equal(waitsForContract('2026-11', '2027-01', contracts), false); // December was closed: late
  assert.equal(waitsForContract('2026-12', '2027-01', contracts), false);
  assert.equal(waitsForContract('2026-11', '2026-11', contracts), false); // recorded before this rule
  assert.equal(waitsForContract('2026-11', '2026-12', [from('2026-01-01', '2026-11-30'), from('2026-12-01')]), false);
});
