// node --test src/lib/statementTerms.test.mjs (npm test). A statement line's words as the owner portal shows them: the
// term, then the line's own text under it when there is any worth showing.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { lineTerm, lineDetail, isSourceReference } = await import('./statementTerms.ts');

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

test('what the system finds its own rows by is not printed; a bill number is', () => {
  for (const ref of ['Owner workbook', 'stage-lock:abc', 'stage-lock-carried:abc', 'final-unlock:abc', 'carry:2026-11:u-1']) assert.equal(isSourceReference(ref), true, ref);
  for (const ref of ['INV-1024', 'carry forward', 'Owner workbook page 3', '', null, undefined]) assert.equal(isSourceReference(ref), false, String(ref));
});
