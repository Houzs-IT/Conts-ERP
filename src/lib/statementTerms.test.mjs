// node --test src/lib/statementTerms.test.mjs (npm test). A statement line's words as the owner portal shows them: the
// term, then the line's own text under it when there is any worth showing.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { lineTerm, lineDetail } = await import('./statementTerms.ts');

test("Charge owner's deduction reads Additional Deduction alone, and Late bill when deducted late (0444)", () => {
  const ded = { line_type: 'expense', category: 'maintenance', description: 'Additional Deduction' };
  assert.equal(lineTerm(ded), 'Additional Deduction');
  assert.equal(lineDetail(ded), null);
  assert.equal(lineDetail({ ...ded, description: 'Additional Deduction (late bill)' }), 'Late bill');
  // Any other deduction keeps its own words, late or not.
  assert.equal(lineDetail({ ...ded, description: 'SERVICE A/C 1HP X3 @120 (TC-API-2611-109)' }), 'SERVICE A/C 1HP X3 @120 (TC-API-2611-109)');
  assert.equal(lineDetail({ ...ded, description: 'Aircon gas top-up (late bill)' }), 'Aircon gas top-up (late bill)');
});

test('an O2 charge is listed with its own words', () => {
  const o2 = { line_type: 'adjustment', category: 'owner_charge', description: 'Paid by the company, recovered from the owner: SERVICE CHARGE NOV26 (HPV-2611-082)' };
  assert.equal(lineTerm(o2), 'Paid by the company, recovered from the owner: SERVICE CHARGE NOV26 (HPV-2611-082)');
  assert.equal(lineDetail(o2), null);
});
