// A supplier's revised quotation or invoice on My claims (finance, 31 Dec 2026): when the button shows, the figures as
// the new total is typed, and what the reviewer is told about the purchase order.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { canRevise, figures, missing, poSentence, revisionState } = await import('./revisedDocument.ts');
const { openablePath } = await import('./scmEngine.ts');

const rm = sen => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2 })}`;
const bill = { id: 'b', invoiceNumber: 'API-2611-010', provisional: true, totalSen: 1_000_000, paidSen: 500_000, status: 'PARTIALLY_PAID' };
const q = { type: 'DEPOSIT', status: 'PAID', amountSen: 500_000, note: 'Deposit 50% of RM 10,000.00', apInvoice: bill, revisions: [] };
const rev = over => ({ id: 'r', no: 1, status: 'REVIEW', kind: 'QUOTATION', ...over });

test('only on a request finance booked, one at a time', () => {
  assert.equal(canRevise(q), true);
  assert.equal(canRevise({ ...q, apInvoice: null }), false);
  assert.equal(canRevise({ ...q, revisions: [rev()] }), false);
  assert.equal(canRevise({ ...q, revisions: [rev({ status: 'RETURNED' })] }), true);
  assert.equal(canRevise({ ...q, parentRequestNo: 'PRQ-1' }), false);
  assert.equal(canRevise({ ...q, status: 'REJECTED' }), false);
});

test('10,000 to 12,000 with 5,000 paid leaves 7,000', () => {
  assert.deepEqual(figures(q, bill, 1_200_000), { paid: 500_000, differenceSen: 200_000, deposit: null, leftSen: 700_000, owedToUsSen: 0 });
  assert.equal(figures(q, bill, 400_000).owedToUsSen, 100_000);
});

test('a deposit nobody paid keeps its percentage', () => {
  const f = figures({ ...q, status: 'SUBMITTED', apInvoice: { ...bill, paidSen: 0 } }, bill, 1_200_000);
  assert.deepEqual(f.deposit, { oldSen: 500_000, newSen: 600_000, percent: 50 });
  assert.equal(f.leftSen, 600_000);
});

test('what is missing is said in words', () => {
  const d = { kind: 'QUOTATION', totalSen: 1_200_000, note: 'More', files: 1 };
  assert.equal(missing(d, bill, rm), null);
  assert.match(missing({ ...d, files: 0 }, bill, rm), /Attach/);
  assert.match(missing({ ...d, totalSen: 1_000_000 }, bill, rm), /nothing to change/);
  assert.match(missing({ ...d, kind: 'INVOICE', totalSen: 1_000_000 }, bill, rm), /Invoice owed/);
  assert.match(missing({ ...d, note: ' ' }, bill, rm), /Say what changed/);
});

test('the last accepted one is in use, the one before is kept', () => {
  const all = [rev({ status: 'ACCEPTED' }), rev({ no: 2, status: 'ACCEPTED' })];
  assert.deepEqual(all.map(r => revisionState(r, all).label), ['Replaced, kept', 'In use now']);
});

test('the reviewer is told what the PO still needs', () => {
  const po = over => ({ poNumber: 'PO-1', received: false, totalSen: 1_000_000, ...over });
  const say = (linked, gate, suggested = []) => poSentence({ kind: 'QUOTATION', newTotalSen: 1_200_000, pos: { linked, suggested, gate } }, rm);
  const off = { state: 'OFF', totalSen: 1_000_000, gapSen: 200_000 };
  assert.equal(say([po()], { ...off, state: 'AGREES', gapSen: 0 }), null);
  assert.match(say([po()], off), /2,000\.00 missing/);
  assert.match(say([po({ received: true })], off), /Issue a new PO for the extra RM 2,000\.00/);
  assert.match(say([], off), /no PO for this job yet/);
  assert.match(say([po({ received: true })], { ...off, state: 'LOCKED' }), /finance handles the reduction/);
});

test('the purchase order page may go back to its review, and nowhere else', () => {
  const at = '/supply/my-claims?review=11111111-1111-4111-8111-111111111111';
  assert.equal(openablePath(at), at);
  assert.equal(openablePath(`${at}&x=1`), null);
});
