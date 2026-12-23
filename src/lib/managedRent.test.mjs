// node --test src/lib/managedRent.test.mjs (npm test). A managed unit let by the month (migration 0527): the bills its
// tenant pays, and the words its owner's statement prints for the rent we collect and for one the owner collects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RENT_BY, isRentBy, tenantBillsOf, tenantBillsText } from './managedRent.ts';
import { GROSS_TERM, INCOME_TERM, contractTerm, incomeKindOf, lineTerm, operatorTerm, operatorTermOf } from './statementTerms.ts';

test('the bills the tenant pays: known ones, in one order, each once', () => {
  assert.deepEqual(tenantBillsOf('water, electricity'), ['electricity', 'water']);
  assert.deepEqual(tenantBillsOf('sewerage,gas,sewerage'), ['sewerage']);
  assert.deepEqual(tenantBillsOf(null), []);
  assert.equal(tenantBillsText(['water', 'electricity']), 'Electricity, Water');
  assert.equal(tenantBillsText([]), '');
});

test('who collects the rent', () => {
  assert.deepEqual(RENT_BY.map(r => r.value), ['company', 'owner']);
  assert.equal(isRentBy('owner'), true);
  assert.equal(isRentBy(null), false);
  assert.equal(isRentBy('agent'), false);
});

const gross = category => ({ line_type: 'gross', category, description: 'x' });
test('what a unit\'s income is, read from its own statement lines', () => {
  assert.equal(incomeKindOf('management', [gross('hospitality')]), 'stays');
  assert.equal(incomeKindOf('management', []), 'stays');
  assert.equal(incomeKindOf('management', [gross('long_term_rent')]), 'rent');
  assert.equal(incomeKindOf('management', [gross('rent_fee')]), 'fee');
  // A long-term let with nothing this month is still let by the month.
  assert.equal(incomeKindOf('long_term', []), 'rent');
  assert.equal(incomeKindOf(null, [{ line_type: 'expense', category: 'rent_fee', description: null }]), 'stays');
});

test('the operator row: a % of the net, a % of the rent, or all of it when the owner collects', () => {
  assert.equal(operatorTerm('stays', 25), '25% To Operator');
  assert.equal(operatorTerm('rent', 5), '5% To Operator (of the rent)');
  assert.equal(operatorTerm('rent', 0), '0% To Operator');
  assert.equal(operatorTerm('fee', 100), 'To Operator');
  assert.equal(operatorTerm('stays', null), 'To Operator');
  assert.equal(operatorTermOf([{ kind: 'stays', pct: 25 }, { kind: 'stays', pct: 25 }]), '25% To Operator');
  assert.equal(operatorTermOf([{ kind: 'stays', pct: 5 }, { kind: 'rent', pct: 5 }]), 'To Operator');
  assert.equal(operatorTermOf([]), 'To Operator');
});

test('the income row and the contract, as the report prints them', () => {
  assert.equal(INCOME_TERM.stays, 'Hospitality Income');
  assert.equal(INCOME_TERM.rent, 'Monthly Rent (long-term tenant)');
  assert.equal(INCOME_TERM.fee, 'Operator Share of the Rent (collected by the owner)');
  assert.equal(GROSS_TERM.stays, 'Gross Income (reservations)');
  assert.equal(lineTerm(gross('rent_fee')), 'Operator Share');
  assert.equal(lineTerm(gross('long_term_rent')), 'Monthly Rent');
  assert.equal(contractTerm({ model: 'management', basis: 'share', incomeKind: 'stays' }), 'Profit share');
  assert.equal(contractTerm({ model: 'management', basis: 'share', incomeKind: 'rent' }), 'Listing management');
  assert.equal(contractTerm({ model: 'management', basis: 'share', incomeKind: 'fee' }), 'Listing management, rent collected by the owner');
  assert.equal(contractTerm({ model: 'long_term', basis: 'share', incomeKind: 'rent' }), 'Long-term let');
  assert.equal(contractTerm({ model: null, basis: 'fixed_rent', incomeKind: 'stays' }), 'Guaranteed rent');
});
