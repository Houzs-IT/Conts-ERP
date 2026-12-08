// The bank's bulk payment file from the Monthly unit report (chew, 8 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { splitFiles, fileTotal, duitNowCode, monthTag, unitText, fitUnit, recipientRef, bulkLine, bulkRow, bulkFileName } = await import('./bulkPayment.ts');

test('our bank codes and names become DuitNow codes', () => {
  assert.equal(duitNowCode('MBBE'), 'MBBB');
  assert.equal(duitNowCode('CIBB'), 'CIMB');
  assert.equal(duitNowCode('UOVB'), 'UOBB');
  assert.equal(duitNowCode('PBBB'), 'PBBB');
  assert.equal(duitNowCode('HLBB'), 'HLBB');
  assert.equal(duitNowCode('HSBC'), 'HSBC');
  assert.equal(duitNowCode('Maybank Berhad'), 'MBBB');
  assert.equal(duitNowCode('Public Bank'), 'PBBB');
  assert.equal(duitNowCode('XYZB'), null);
  assert.equal(duitNowCode(''), null);
});

test('month tags, and the month after wraps the year', () => {
  assert.equal(monthTag('2026-11'), 'NOV26');
  assert.equal(monthTag('2026-11', 1), 'DEC26');
  assert.equal(monthTag('2026-12', 1), 'JAN27');
});

test('unit text drops the dash and special characters', () => {
  assert.equal(unitText('ASTRUM-S2005'), 'ASTRUM S2005');
  assert.equal(unitText('SV2 TOWER C&D-D33A11'), 'SV2 TOWER CD D33A11');
  assert.equal(unitText('CONTINEW-B1605(A)'), 'CONTINEW B1605A');
});

test('a long unit keeps its unit number and shortens the building', () => {
  assert.equal(fitUnit('SV2 TOWER C&D-D33A11', 11).endsWith('D33A11'), true);
  assert.equal(fitUnit('SV2 TOWER C&D-D33A11', 11).length <= 11, true);
  assert.equal(fitUnit('THE ATRIUM-1103(A)', 11), 'ATRIU 1103A');
});

test('references: PS this month, others next month, within the limit', () => {
  assert.equal(recipientRef('ASTRUM-S2005', 'LT', '2026-11', 'DUITNW'), 'ASTRUM S2005 LT DEC26');
  assert.equal(recipientRef('ASTRUM-S2005', 'PS', '2026-11', 'DUITNW'), 'ASTRUM S2005 PS NOV26');
  assert.equal(recipientRef('ASTRUM-S2005', 'MANAGE', '2026-11', 'DUITNW'), 'ASTRUM S2005 LT DEC26');
  assert.equal(recipientRef('ASTRUM-S2005', 'OWN', '2026-12', 'DUITNW'), 'ASTRUM S2005 LT JAN27');
  const ft = recipientRef('SV2 TOWER C&D-D33A11', 'PS', '2026-11', 'FT');
  assert.equal(ft.length <= 20, true);
  assert.match(ft, /D33A11 PS NOV26$/);
  assert.match(ft, /^[A-Z0-9 ]+$/);
});

test('a DuitNow line matches the bank sample', () => {
  const l = bulkLine({ unitId: 'u1', code: 'ASTRUM-S2005', group: 'LT', payoutSen: 120000, bank: 'CIBB', accountNumber: '7026735600', holder: 'DEVAANI KRISHNAN' }, '2026-11');
  assert.deepEqual(l.problems, []);
  assert.deepEqual(bulkRow(l), ['P', 'DUITNW', 'CIMB', 'D7026735600', 'DEVAANI KRISHNAN', 'MYR', 1200, 'ASTRUM S2005 LT DEC26', '', 'N', '', '', '', '', '', 't.conts725@gmail.com']);
});

test('Hong Leong pays by FT with no D', () => {
  const l = bulkLine({ unitId: 'u1', code: 'MAPLE-B1108', group: 'PS', payoutSen: 290050, bank: 'HLBB', accountNumber: '123-4567-8901', holder: 'LIM' }, '2026-11');
  assert.equal(l.mode, 'FT');
  assert.equal(l.account, '12345678901');
  assert.equal(l.amount, 2900.5);
  assert.deepEqual(l.problems, []);
});

test('problems: no bank, unknown bank, no payout, no contract', () => {
  const base = { unitId: 'u', code: 'A-1', group: 'LT', payoutSen: 100, bank: 'PBBB', accountNumber: '1234', holder: 'X' };
  assert.equal(bulkLine({ ...base, bank: null }, '2026-11').problems.length > 0, true);
  assert.match(bulkLine({ ...base, bank: 'XYZB' }, '2026-11').problems[0], /DuitNow/);
  assert.match(bulkLine({ ...base, payoutSen: 0 }, '2026-11').problems[0], /above zero/);
  assert.match(bulkLine({ ...base, group: 'NONE' }, '2026-11').problems[0], /No contract/);
  assert.match(bulkLine({ ...base, payoutSen: 5_000_001 }, '2026-11').problems[0], /50,000/);
  assert.deepEqual(bulkLine({ ...base, payoutSen: 5_000_000 }, '2026-11').problems, []);
});

test('file name', () => {
  assert.equal(bulkFileName('2026-11'), 'BULK PAYMENT NOV26.xls');
  assert.equal(bulkFileName('2026-11', 2, 3), 'BULK PAYMENT NOV26 (2 of 3).xls');
});

test('over RM 50,000 the lines are split into files of RM 50,000 at most', () => {
  const l = (id, rm) => ({ unitId: id, amount: rm, problems: [] });
  const files = splitFiles([l('a', 30000), l('b', 25000), l('c', 20000), l('d', 5000), l('e', 50000)]);
  assert.deepEqual(files.map(f => f.map(x => x.unitId)), [['a', 'c'], ['b', 'd'], ['e']]);
  for (const f of files) assert.ok(fileTotal(f) <= 5_000_000);
  assert.deepEqual(splitFiles([l('a', 100), l('b', 200)]).length, 1);
  assert.deepEqual(splitFiles([l('x', 50000.01)]), []);
  assert.deepEqual(splitFiles([]), []);
});
