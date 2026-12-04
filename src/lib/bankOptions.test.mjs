// node --test src/lib/bankOptions.test.mjs. The bank pickers offer the list kept on Owners > Banks (chew, 2 Dec 2026),
// keep an owner's own bank when it is hidden or an imported code, and print the names staff gave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { bankOptions } = await import('./bankOptions.ts');
const { bankName, rememberBanks } = await import('./vocabulary.ts');
const { BUILT_IN_BANKS, bankCodeOf, bankCodeProblem } = await import('../../functions/_lib/bankList.ts');

test('the picker offers the shown banks in the list order, as name and code', () => {
  const options = bankOptions(BUILT_IN_BANKS, '');
  assert.equal(options.length, 9);
  assert.deepEqual(options[0], { value: 'MBBE', label: 'Maybank (MBBE)' });
  assert.deepEqual(options.at(-1), { value: 'OCBC', label: 'OCBC (OCBC)' });
});

test('a hidden bank is not offered, except to the owner who has it, first', () => {
  const list = BUILT_IN_BANKS.map(b => (b.code === 'HLBB' ? { ...b, isActive: false } : b));
  assert.equal(bankOptions(list, '').some(o => o.value === 'HLBB'), false);
  const mine = bankOptions(list, 'HLBB');
  assert.deepEqual(mine[0], { value: 'HLBB', label: 'Hong Leong Bank (HLBB)' });
  assert.equal(mine.length, 9);
});

test('an imported code not on the list stays first, named when the code is known', () => {
  assert.deepEqual(bankOptions(BUILT_IN_BANKS, 'MBBB')[0], { value: 'MBBB', label: 'Maybank (MBBB)' });
  assert.deepEqual(bankOptions(BUILT_IN_BANKS, 'PABB')[0], { value: 'PABB', label: 'PABB' });
  assert.equal(bankOptions(BUILT_IN_BANKS, 'MBBE').filter(o => o.value === 'MBBE').length, 1);
});

test('the names staff gave are what bankName prints, ahead of the built-in names', () => {
  assert.equal(bankName('BKCH'), 'BKCH');
  rememberBanks([{ code: 'BKCH', name: 'Bank of China' }, { code: 'CIBB', name: 'CIMB Bank' }]);
  assert.equal(bankName('bkch '), 'Bank of China');
  assert.equal(bankName('CIBB'), 'CIMB Bank');
  assert.equal(bankName('PBBB'), 'Public Bank');
});

test('a code is kept in capitals and digits, 2 to 11 of them', () => {
  assert.equal(bankCodeOf(' mb-be '), 'MBBE');
  assert.equal(bankCodeProblem('MBBE'), null);
  assert.equal(bankCodeProblem('MBBEMYKLXXX'), null);
  assert.notEqual(bankCodeProblem('M'), null);
  assert.notEqual(bankCodeProblem('MBBEMYKLXXXX'), null);
});
