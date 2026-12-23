// node --test src/lib/ownerLedger.test.mjs (npm test). What a month's statements owe owners, as Property OS sends it to
// the books (functions/_lib/ownerLedger.ts ownersMonthOf; chew, 21 and 22 Dec 2026), and what the Unit report says about
// how it stands there (ownersInBooks.ts). The reads and the calls are in scripts/api-checks/owner-ledger.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { mayChangeOwnerBills, ownersMonthOf } = await import('../../functions/_lib/ownerLedger.ts');
const { booksNotes, standingText, toRecord } = await import('./ownersInBooks.ts');

const unit = (statementId, unitId, payout, more = {}) => ({ statementId, state: 'finalised', unitId, model: 'management', payout, ...more });
const o2 = (statementId, unitId, amountSen, more = {}) => ({ statementId, unitId, id: `o2-${unitId}-${amountSen}`, amountSen, text: 'A repair', bill: null, late: false, ...more });
const month = (units, o2s = [], f = {}) => ownersMonthOf('2026-11', units, o2s, { mainOf: new Map(), managed: new Set(), leases: new Map(), ...f });

test('a line for each unit of a final statement: a share, or a rent, with its O2', () => {
  const m = month([unit('s1', 'u1', 71100), unit('s2', 'u2', 82200, { model: 'long_term' }), unit('s3', 'u3', 9300, { model: null })], [o2('s1', 'u1', -4400), o2('s1', 'u1', 0)]);
  assert.deepEqual(m.lines.map(l => [l.kind, l.statementId, l.unitId, l.payoutSen, l.o2.map(x => [x.id, x.amountSen])]), [
    ['PS', 's1', 'u1', 71100, [['o2-u1--4400', -4400]]], ['LT', 's2', 'u2', 82200, []], ['PS', 's3', 'u3', 9300, []],
  ]);
  assert.deepEqual([m.waitingStatements, m.waitingUnits, m.leftOff], [[], [], []]);
});

test('a draft waits: its units are named, not owed', () => {
  const m = month([unit('s1', 'u1', 71100), unit('s2', 'u2', 82200, { state: 'provisional' })]);
  assert.deepEqual(m.lines.map(l => l.unitId), ['u1']);
  assert.deepEqual([m.waitingStatements, m.waitingUnits], [['s2'], ['u2']]);
});

test("a second listing counts under its main one on the same statement, with its O2; under another contract kind it stays", () => {
  const mainOf = new Map([['u1b', 'u1']]);
  const one = month([unit('s1', 'u1', 71100), unit('s1', 'u1b', 5500)], [o2('s1', 'u1b', 1300)], { mainOf });
  assert.deepEqual(one.lines.map(l => [l.unitId, l.payoutSen, l.o2.length]), [['u1', 76600, 1]]);
  const two = month([unit('s1', 'u1', 71100, { model: 'long_term' }), unit('s1', 'u1b', 5500)], [], { mainOf });
  assert.deepEqual(two.lines.map(l => [l.kind, l.unitId, l.payoutSen]), [['LT', 'u1', 71100], ['PS', 'u1b', 5500]]);
  assert.deepEqual(month([unit('s1', 'u1b', 5500)], [], { mainOf }).lines.map(l => l.unitId), ['u1b']);
});

test("a unit rented to let on: its rent, on no statement of its own, goes with the month's first final one", () => {
  const leases = new Map([['r1', 271300], ['r2', 0]]);
  assert.deepEqual(month([unit('s1', 'u1', 71100)], [], { leases }).lines.map(l => [l.kind, l.statementId, l.unitId, l.payoutSen]),
    [['PS', 's1', 'u1', 71100], ['LT', null, 'r1', 271300]]);
  const waiting = month([unit('s1', 'u1', 71100, { state: 'provisional' })], [], { leases });
  assert.deepEqual([waiting.lines, waiting.waitingUnits], [[], ['u1', 'r1']]);
});

test('with O2 it is on a statement, without the rent: both make its line, and a draft of it waits', () => {
  const leases = new Map([['r1', 271300]]), onStatement = state => unit('s9', 'r1', -12500, { model: 'master_lease', state });
  assert.deepEqual(month([onStatement('sent')], [o2('s9', 'r1', -12500)], { leases }).lines.map(l => [l.kind, l.statementId, l.payoutSen, l.o2.length]), [['LT', 's9', 258800, 1]]);
  const waiting = month([unit('s1', 'u1', 71100), onStatement('provisional')], [], { leases });
  assert.deepEqual([waiting.lines.map(l => l.unitId), waiting.waitingUnits], [['u1'], ['r1']]);
});

test('below zero is not a bill, nor is a unit we only manage; one at zero is on it only with O2', () => {
  const m = month([unit('s1', 'u1', -2700), unit('s2', 'u2', -900, { model: 'long_term' }), unit('s3', 'u3', 0), unit('s4', 'u4', 0)], [o2('s4', 'u4', -600)], { managed: new Set(['u2']) });
  assert.deepEqual(m.leftOff, [{ unitId: 'u1', why: 'below_zero', payoutSen: -2700 }, { unitId: 'u2', why: 'managed', payoutSen: -900 }]);
  assert.deepEqual(m.lines.map(l => [l.unitId, l.payoutSen]), [['u4', 0]]);
});

test('the writes that may change a bill an owner paid for us', () => {
  assert.deepEqual(['/api/expenses/utilities', '/api/approvals/a1', '/api/owners/o1/adjustments/x'].map(mayChangeOwnerBills), [true, true, true]);
  assert.deepEqual(['/api/owner/statements', '/api/statements/finalise', '/api/owner-close/lock'].map(mayChangeOwnerBills), [false, false, false]);
});

const standing = (kind, state, more = {}) => ({ kind, ref: `${kind} NOV26`, state, invoice: { id: 'i1', no: 'AP-1', totalSen: 71100, paidSen: 0, units: 1 }, units: 1, totalSen: 71100, message: null, ...more });
const books = more => ({ month: '2026-11', kinds: [], billsLeft: 0, waiting: 0, leftOff: [], ...more });

test('how a kind stands, in words', () => {
  const text = (state, more) => { const t = standingText(standing('PS', state, more)); return t && [t.ok, t.how]; };
  assert.equal(standingText(standing('PS', 'recorded')).what, 'Profit sharing PS NOV26: RM 711.00 for 1 unit');
  assert.deepEqual(text('recorded'), [true, 'not paid yet']);
  assert.deepEqual(text('recorded', { invoice: { id: 'i1', no: 'AP-1', totalSen: 71100, paidSen: 23700, units: 1 } }), [true, 'RM 237.00 paid']);
  assert.deepEqual(text('missing', { invoice: null }), [false, 'not in the books yet']);
  assert.deepEqual(text('changed', { totalSen: 83700 }), [false, 'the books have RM 711.00']);
  assert.deepEqual(text('changed'), [false, 'changed since it was recorded']);
  assert.deepEqual(text('refused', { message: 'RM 711.00 of it is paid.' }), [false, 'RM 711.00 of it is paid.']);
  assert.equal(standingText(standing('LT', 'none')), null);
});

test('what is still to record, and what else to know', () => {
  assert.equal(toRecord(books({ kinds: [standing('PS', 'recorded'), standing('LT', 'none')] })), false);
  assert.equal(toRecord(books({ kinds: [standing('PS', 'changed')] })), true);
  assert.equal(toRecord(books({ billsLeft: 1 })), true);
  assert.deepEqual(booksNotes(books({}), String), []);
  assert.deepEqual(booksNotes(books({ billsLeft: 2, waiting: 1, leftOff: [{ unitId: 'u1', why: 'below_zero', payoutSen: -1 }, { unitId: 'u2', why: 'managed', payoutSen: -1 }] }), id => id.toUpperCase()), [
    '2 bills owners paid for us are not in the books yet.', '1 statement is still a draft, and goes in once final.',
    "Nothing is owed on U1: the owner's payout is below zero.", 'Not recorded here yet: the rent and fee of 1 unit we only manage (U2).',
  ]);
});
