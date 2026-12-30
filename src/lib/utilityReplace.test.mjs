/* A bill finance sent back, uploaded again on Scan bills (src/lib/utilityReplace.ts; owner, 30 Dec 2026). Pinned: a page
   is ticked by itself only when it changes the amount and finance did not call the bill paid; a page for other days is
   another bill; what the row says; a row changed to another unit, kind or month replaces nothing. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mayBePaid, otherPeriod, replacedBy, replaceNotes, replaceProblem, tickReplace } from './utilityReplace.ts';

const OLD = { id: 'E1', unitId: 'U1', kind: 'electricity', billMonth: '2027-02', requestNo: 'PRQ-2702-001', status: 'REJECTED', reason: 'New update',
  amountSen: 41250, typedPartSen: 0, chargeTo: 'owner', periodFrom: '2027-01-20', periodTo: '2027-02-19', problem: null };
const PAGE = { amountSen: 48900, periodFrom: '2027-01-20', periodTo: '2027-02-19' };
const rm = sen => `RM ${(sen / 100).toFixed(2)}`;

test('a new amount on a bill finance rejected is ticked by itself', () => {
  assert.equal(tickReplace(OLD, PAGE), true);
  assert.equal(tickReplace({ ...OLD, status: 'WITHDRAWN', reason: null }, PAGE), true);
});
test('never ticked by itself: the same amount, no amount read, finance says it is paid, or it cannot be replaced', () => {
  assert.equal(tickReplace(OLD, { ...PAGE, amountSen: 41250 }), false);
  assert.equal(tickReplace(OLD, { ...PAGE, amountSen: null }), false);
  assert.equal(tickReplace({ ...OLD, reason: 'PAYMENT DONE' }, PAGE), false);
  assert.equal(tickReplace({ ...OLD, problem: 'Its owner statement is final, so it is not replaced.' }, PAGE), false);
  assert.equal(tickReplace(OLD, { ...PAGE, periodFrom: '2027-02-20', periodTo: '2027-03-19' }), false);
});
test('what finance writes when a bill was paid already, or sent twice', () => {
  for (const x of ['paid', 'PAID', 'already paid', 'Payment done', 'PAYMENT DONE BUT WRONG AMOUNT', 'payment was made', 'duplicate', 'Duplicated bill', '\u5df2\u4ed8', '\u91cd\u590d']) assert.equal(mayBePaid(x), true, x);
  for (const x of [null, '', 'New update', 'wrong amount', 'wrong attachment', 'unpaid', 'one unit per payment']) assert.equal(mayBePaid(x), false, String(x));
});
test('a page for other days is another bill; the day a meter is read may be in both', () => {
  assert.equal(otherPeriod(OLD, PAGE), false);
  assert.equal(otherPeriod(OLD, { periodFrom: '2027-01-20', periodTo: '2027-02-22' }), false);
  assert.equal(otherPeriod(OLD, { periodFrom: '2027-02-19', periodTo: '2027-03-19' }), true);
  assert.equal(otherPeriod(OLD, { periodFrom: '2026-12-20', periodTo: '2027-01-20' }), true);
  assert.equal(otherPeriod({ ...OLD, periodFrom: null, periodTo: null }, PAGE), false);
  assert.equal(otherPeriod(OLD, { periodFrom: null, periodTo: null }), false);
  assert.equal(otherPeriod({ periodFrom: '2027-02-01', periodTo: '2027-02-01' }, { periodFrom: '2027-02-01', periodTo: '2027-02-01' }), false);
});
test('the row says which bill, why it came back, and that the same request goes out again', () => {
  assert.deepEqual(replaceNotes(OLD, PAGE, rm), ['Replaces the RM 412.50 bill on PRQ-2702-001 (rejected by finance: New update). The same request goes to finance again.']);
  assert.match(replaceNotes({ ...OLD, status: 'WITHDRAWN', reason: null }, PAGE, rm)[0], /\(withdrawn\)/);
});
test('the row says what to check before ticking it', () => {
  assert.match(replaceNotes({ ...OLD, reason: 'PAYMENT DONE' }, PAGE, rm)[1], /may have paid it already/);
  assert.match(replaceNotes(OLD, { ...PAGE, amountSen: 41250 }, rm)[1], /same as before/);
  assert.match(replaceNotes({ ...OLD, typedPartSen: 5000 }, PAGE, rm)[1], /RM 50\.00 as the owner's own part/);
  assert.match(replaceNotes({ ...OLD, chargeTo: 'the_conts' }, PAGE, rm)[1], /not deducted from the owner/);
});
test('the owner paid it: the request is not sent again', () => {
  const notes = replaceNotes({ ...OLD, reason: 'PAYMENT DONE' }, { ...PAGE, ownerPaid: true }, rm);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /not sent again/);
});
test('one that cannot be replaced says why, and stays recorded', () => {
  const notes = replaceNotes(OLD, { ...PAGE, periodFrom: '2027-02-20', periodTo: '2027-03-19' }, rm);
  assert.match(notes[0], /^Already recorded: the RM 412\.50 bill on PRQ-2702-001/);
  assert.equal(notes[1], replaceProblem(OLD, { ...PAGE, periodFrom: '2027-02-20', periodTo: '2027-03-19' }));
});
test('a row changed to another unit, kind or month no longer replaces it', () => {
  const row = { unitId: 'U1', kind: 'electricity', billMonth: '2027-02' };
  assert.equal(replacedBy(OLD, row), OLD);
  for (const x of [{ unitId: 'U2' }, { kind: 'water' }, { billMonth: '2027-03' }]) assert.equal(replacedBy(OLD, { ...row, ...x }), null);
  assert.equal(replacedBy(null, row), null);
});
