// node --test src/lib/cleanPayer.test.mjs. Who pays for a clean (src/lib/cleanPayer.ts; tasks.charge_to, migration 0455):
// the owner as before, or The Conts, whose clean bills nothing on the job's profit (chew, 8 Dec 2026: "我要有记录，只是不算owner").
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { cleanBilled, isCleanPayer, payerOf, payerEffect, payerLock, CLEAN_PAYERS, CLEAN_PAYER_LABEL } = await import('./cleanPayer.ts');

const job = (o = {}) => ({ ownerCharge: null, companyCharge: false, jobPayer: null, jobAmount: null, listPrice: null, onUnit: true, ...o });

test('a job with no payer stored is the owner\'s, and only owner or the_conts are accepted', () => {
  assert.equal(payerOf(null), 'owner');
  assert.equal(payerOf(undefined), 'owner');
  assert.equal(payerOf('owner'), 'owner');
  assert.equal(payerOf('the_conts'), 'the_conts');
  assert.deepEqual([...CLEAN_PAYERS], ['owner', 'the_conts']);
  assert.ok(isCleanPayer('the_conts') && isCleanPayer('owner'));
  for (const v of ['guest_deposit', 'tenant', 'warranty', '', null, undefined, 1]) assert.equal(isCleanPayer(v), false, String(v));
  assert.deepEqual(CLEAN_PAYER_LABEL, { owner: 'Owner (sharing)', the_conts: 'Company' });
});

test('a clean charged to the owner bills its charge, as before', () => {
  assert.deepEqual(cleanBilled(job({ ownerCharge: 11000, jobAmount: 11000 })), { billed: 11000, billedSource: 'statement' });
});

test('a clean The Conts pays bills nothing: its charge is the_conts, or the job says so before it is charged', () => {
  // Was: no owner charge, so the job's amount (RM 100.00) showed as billed.
  assert.deepEqual(cleanBilled(job({ companyCharge: true, jobAmount: 10000 })), { billed: 0, billedSource: 'none' });
  assert.deepEqual(cleanBilled(job({ jobPayer: 'the_conts', jobAmount: 10000, listPrice: 10000 })), { billed: 0, billedSource: 'none' });
});

test('a clean not charged yet bills its own amount, else the list price', () => {
  assert.deepEqual(cleanBilled(job({ jobAmount: 9000, listPrice: 10000 })), { billed: 9000, billedSource: 'quote' });
  assert.deepEqual(cleanBilled(job({ jobPayer: 'owner', listPrice: 10000 })), { billed: 10000, billedSource: 'price' });
  assert.deepEqual(cleanBilled(job()), { billed: 0, billedSource: 'none' });
});

test('an external job bills its client\'s price whatever is stored as payer', () => {
  assert.deepEqual(cleanBilled(job({ onUnit: false, jobAmount: 25000, jobPayer: 'the_conts' })), { billed: 25000, billedSource: 'charged' });
});

test('what choosing who pays does, before and after the clean is charged, as the panel and History say it', () => {
  assert.equal(payerEffect('the_conts', true), "The charge stays on the unit's costs as a record, off the owner statement.");
  assert.equal(payerEffect('the_conts', false), "When complete, it is recorded on the unit's costs, off the owner statement.");
  assert.equal(payerEffect('owner', true), 'The owner statement deducts the charge before the share.');
  assert.equal(payerEffect('owner', false), 'When complete, it is charged to the unit for the owner statement.');
  // A finished clean not charged yet is charged later, from the unit's costs.
  assert.equal(payerEffect('the_conts', false, true), "Once charged, it is recorded on the unit's costs, off the owner statement.");
  assert.equal(payerEffect('owner', false, true), 'Once charged, the owner statement deducts the charge before the share.');
  assert.equal(payerEffect('the_conts', true, true), "The charge stays on the unit's costs as a record, off the owner statement.");
});

test('who pays is locked by a final month or a charge with another payer, and once charged without Full Operations', () => {
  assert.equal(payerLock({ fixed: null, mayChange: true }), null);
  assert.equal(payerLock({ fixed: null, mayChange: false }), 'Only people with Full Operations access can change who pays once the clean is charged.');
  const final = 'The owner statement for November 2026 is final, so who pays cannot change.';
  assert.equal(payerLock({ fixed: final, mayChange: true }), final);
  assert.equal(payerLock({ fixed: final, mayChange: false }), final);
});
