// node --test src/lib/claimBank.test.mjs. The bank a Direct Claim to Me is paid to (chew, 12 Nov 2026): the engine's
// rules (engine/backend/src/conts/my-claims-routes.ts claimBank), checked first on the forms and in the job's documents
// route, so a person hears which field is wrong before anything is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { NOT_LISTED, bankProblem, paidBackBy, paidTo } = await import('./claimBank.ts');

const OK = { bankName: 'Maybank', accountNo: '1234567890', accountName: 'AH WAI' };

test('a whole bank is fine; spaces and dashes in the account number are dropped', () => {
  assert.equal(bankProblem(OK), null);
  assert.equal(bankProblem({ ...OK, accountNo: '1234-5678 90' }), null);
  assert.equal(bankProblem({ ...OK, accountNo: '12345' }), null);
  assert.equal(bankProblem({ ...OK, accountNo: '1'.repeat(30) }), null);
});

test('names the first field that is wrong, in the order of the form', () => {
  assert.equal(bankProblem(null), 'bankName');
  assert.equal(bankProblem({}), 'bankName');
  assert.equal(bankProblem({ ...OK, bankName: ' ' }), 'bankName');
  assert.equal(bankProblem({ ...OK, bankName: 'B'.repeat(61) }), 'bankName');
  assert.equal(bankProblem({ ...OK, accountNo: '' }), 'accountNo');
  assert.equal(bankProblem({ ...OK, accountNo: '12AB5678' }), 'accountNo');
  assert.equal(bankProblem({ ...OK, accountNo: '1234' }), 'accountNo');
  assert.equal(bankProblem({ ...OK, accountNo: '1'.repeat(31) }), 'accountNo');
  assert.equal(bankProblem({ ...OK, accountName: '' }), 'accountName');
  assert.equal(bankProblem({ ...OK, accountName: 'A'.repeat(101) }), 'accountName');
  assert.equal(bankProblem({ bankName: '', accountNo: 'x', accountName: '' }), 'bankName');
});

test('a claim for a PO starts on finance, any other on petty cash, until the person picks (chew, 16 Dec 2026)', () => {
  assert.equal(paidBackBy(null, true), 'finance');
  assert.equal(paidBackBy(null, false), 'float');
  assert.equal(paidBackBy('float', true), 'float');
  assert.equal(paidBackBy('finance', false), 'finance');
});

const PAYEES = [{ userId: 'u1', name: 'William', accountName: null }];
const NOTHING = { bankName: '', accountNo: '', accountName: '' };
test('paid back to the person: the account on the form', () => {
  assert.deepEqual(paidTo({ someoneElse: false, payees: PAYEES, payeeId: 'u1', bank: OK }), { ok: true, send: { bank: OK }, name: 'you' });
  assert.deepEqual(paidTo({ someoneElse: false, payees: [], payeeId: '', bank: NOTHING }), { ok: false, wrong: 'bankName' });
});

test('paid to a colleague chosen by name: only who it is is sent, never a number', () => {
  assert.deepEqual(paidTo({ someoneElse: true, payees: PAYEES, payeeId: 'u1', bank: NOTHING }), { ok: true, send: { payeeUserId: 'u1' }, name: 'William' });
  assert.deepEqual(paidTo({ someoneElse: true, payees: PAYEES, payeeId: '', bank: OK }), { ok: false, wrong: 'payee' });
  assert.deepEqual(paidTo({ someoneElse: true, payees: PAYEES, payeeId: 'gone', bank: OK }), { ok: false, wrong: 'payee' });
});

test('paid to someone not on the list, or when the names cannot be read: the account typed', () => {
  assert.deepEqual(paidTo({ someoneElse: true, payees: PAYEES, payeeId: NOT_LISTED, bank: OK }), { ok: true, send: { bank: OK }, name: 'AH WAI' });
  assert.deepEqual(paidTo({ someoneElse: true, payees: [], payeeId: '', bank: OK }), { ok: true, send: { bank: OK }, name: 'AH WAI' });
  assert.deepEqual(paidTo({ someoneElse: true, payees: PAYEES, payeeId: NOT_LISTED, bank: { ...OK, accountNo: 'x' } }), { ok: false, wrong: 'accountNo' });
});
