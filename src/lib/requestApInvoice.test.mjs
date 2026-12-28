// A request paid through an AP invoice (chew, 15 Nov 2026): the balance of a paid deposit is asked for from the deposit
// request, once at a time, for what the bill still owes; the request shows its bill and what was first asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { canAskBalance, balanceSen, billLabel, onBill, updatedFromBill, quoteTotalOfNote } = await import('./requestApInvoice.ts');

const bill = { invoiceNumber: 'HCAPI-2611-004', provisional: true, totalSen: 10_000, paidSen: 3_000 };

test('the balance is asked on a paid deposit whose bill still owes, once at a time', () => {
  assert.equal(canAskBalance({ type: 'DEPOSIT', status: 'PAID', apInvoice: bill }), true);
  assert.equal(balanceSen({ type: 'DEPOSIT', status: 'PAID', apInvoice: bill }), 7_000);
  /* The 3,000 deposit paid as an advance, not knocked off against the bill yet: still not asked for again. */
  assert.equal(balanceSen({ type: 'DEPOSIT', status: 'PAID', amountSen: 3_000, apInvoice: { ...bill, paidSen: 0 } }), 7_000);
  assert.equal(canAskBalance({ type: 'DEPOSIT', status: 'SUBMITTED', apInvoice: bill }), false);
  assert.equal(canAskBalance({ type: 'DEPOSIT', status: 'PAID', apInvoice: null }), false);
  assert.equal(canAskBalance({ type: 'PAYMENT', status: 'PAID', apInvoice: bill }), false);
  assert.equal(canAskBalance({ type: 'DEPOSIT', status: 'PAID', apInvoice: { ...bill, paidSen: 10_000 } }), false);
  assert.equal(canAskBalance({ type: 'DEPOSIT', status: 'PAID', apInvoice: bill, balanceRequests: [{ status: 'SUBMITTED' }] }), false);
  assert.equal(canAskBalance({ type: 'DEPOSIT', status: 'PAID', apInvoice: bill, balanceRequests: [{ status: 'WITHDRAWN' }] }), true);
});

test('the request shows its bill, and that the bill changed it', () => {
  assert.equal(billLabel({ type: 'DEPOSIT', status: 'PAID', apInvoice: bill }), 'HCAPI-2611-004 (quotation)');
  assert.equal(billLabel({ type: 'PAYMENT', status: 'SUBMITTED', apInvoice: { ...bill, provisional: false } }), 'HCAPI-2611-004');
  assert.equal(billLabel({ type: 'PAYMENT', status: 'SUBMITTED' }), null);
  assert.equal(onBill({ type: 'PAYMENT', status: 'SUBMITTED', apInvoice: bill }), true);
  assert.equal(updatedFromBill({ amountSen: 6_800, askedAmountSen: 10_000, askedLines: [{ amountSen: 10_000 }] }), true);
  assert.equal(updatedFromBill({ amountSen: 10_000, askedLines: null }), false);
  // A voucher keeps the first ask as it is made: the same lines and amount are not a change.
  const same = [{ amountSen: 45_000, description: 'Test plumbing work' }];
  assert.equal(updatedFromBill({ amountSen: 45_000, askedAmountSen: 45_000, askedLines: same, lines: same }), false);
  assert.equal(updatedFromBill({ amountSen: 45_000, askedAmountSen: 45_000, askedLines: same, lines: [{ amountSen: 45_000, description: 'Plumbing, kitchen' }] }), true);
});

/* Finance, 7 Dec 2026: PRQ-2611-258, a 50% deposit paid by voucher with no bill, could not ask for its balance. */
test('a deposit paid with no bill asks for the rest of the total its note names, once', () => {
  assert.equal(quoteTotalOfNote('Deposit 50% of RM 2,040.87 · PLASTER CEILING'), 204_087);
  assert.equal(quoteTotalOfNote('Deposit of RM 1,580.00'), 158_000);
  assert.equal(quoteTotalOfNote('PLASTER CEILING'), null);
  const dep = { type: 'DEPOSIT', status: 'PAID', amountSen: 102_044, note: 'Deposit 50% of RM 2,040.87 · PLASTER CEILING', apInvoice: null };
  assert.equal(balanceSen(dep), 102_043);
  assert.equal(canAskBalance(dep), true);
  assert.equal(canAskBalance({ ...dep, balanceRequests: [{ status: 'SUBMITTED' }] }), false);
  assert.equal(canAskBalance({ ...dep, balanceRequests: [{ status: 'PAID' }] }), false);
  assert.equal(canAskBalance({ ...dep, balanceRequests: [{ status: 'REJECTED' }] }), true);
  assert.equal(canAskBalance({ ...dep, note: 'PLASTER CEILING' }), false);
  assert.equal(canAskBalance({ ...dep, status: 'SUBMITTED' }), false);
});
