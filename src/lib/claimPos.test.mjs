// One Claim to me for several POs (chew, 16 Dec 2026): what the form starts with, what it sends, and what it says.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { MAX_CLAIM_POS, amountKey, linesOnPos, paidOn, poGoesTo, poNote, posOfAddress, totalPaidSen } = await import('./claimPos.ts');

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PANELS = { id: uuid(1), poNumber: 'TC-PO-2612-094', supplierName: 'ENOCH', status: 'SUBMITTED', totalSen: 10_000, coveredBy: [],
  projects: [{ projectId: 7, label: 'SHOWROOM', leftSen: 6_000 }, { projectId: 8, label: 'HARMONI', leftSen: 4_000 }] };
const TRIP = { id: uuid(2), poNumber: 'TC-PO-2612-093', supplierName: 'LALAMOVE', status: 'SUBMITTED', totalSen: 4_500, coveredBy: [],
  projects: [{ projectId: null, label: null, leftSen: 4_500 }] };
const CLAIMED = { ...TRIP, id: uuid(3), poNumber: 'TC-PO-2612-100', coveredBy: ['CLM-2612-056'], projects: [{ projectId: null, label: null, leftSen: 0 }] };
const money = sen => `RM ${(sen / 100).toFixed(2)}`;

test('the address names the ticked POs: once each, ids only, fifty at most', () => {
  assert.deepEqual(posOfAddress(`${uuid(1)},${uuid(2)},${uuid(1)},,x,../system/users`), [uuid(1), uuid(2)]);
  assert.deepEqual(posOfAddress(null), []);
  assert.equal(posOfAddress(Array.from({ length: 60 }, (_, i) => uuid(i)).join(',')).length, MAX_CLAIM_POS);
});

test('each PO starts at what is left on it, a line for each project, and the claim is their total', () => {
  assert.equal(totalPaidSen([TRIP, PANELS], {}), 14_500);
  assert.deepEqual(linesOnPos([TRIP, PANELS], {}), { ok: true, lines: [
    { purchaseOrderId: TRIP.id, projectId: null, amountSen: 4_500 },
    { purchaseOrderId: PANELS.id, projectId: 7, amountSen: 6_000 }, { purchaseOrderId: PANELS.id, projectId: 8, amountSen: 4_000 },
  ] });
});

test('an amount typed is the one used; a project cleared is left out', () => {
  const typed = { [amountKey(PANELS.id, 7)]: 5_950, [amountKey(PANELS.id, 8)]: null };
  assert.equal(totalPaidSen([PANELS], typed), 5_950);
  assert.deepEqual(linesOnPos([PANELS], typed), { ok: true, lines: [{ purchaseOrderId: PANELS.id, projectId: 7, amountSen: 5_950 }] });
});

test('a PO already claimed starts blank and stops the claim until it is filled in or removed', () => {
  assert.equal(paidOn(CLAIMED, CLAIMED.projects[0], {}), null);
  assert.deepEqual(linesOnPos([TRIP, CLAIMED], {}), { ok: false, message: 'Enter what you paid on TC-PO-2612-100, or remove it.' });
  assert.equal(linesOnPos([TRIP, CLAIMED], { [amountKey(CLAIMED.id, null)]: 900 }).ok, true);
});

test('a cancelled PO stops the claim until it is removed, and adds nothing to the total', () => {
  const cancelled = { ...TRIP, status: 'CANCELLED' };
  assert.deepEqual(linesOnPos([cancelled], {}), { ok: false, message: 'TC-PO-2612-093 is cancelled. Remove it from this claim.' });
  assert.equal(totalPaidSen([cancelled, PANELS], {}), 10_000);
});

test('what it says under each PO', () => {
  assert.deepEqual(poNote(TRIP, money), { text: 'PO total RM 45.00', isWarning: false });
  assert.match(poNote(CLAIMED, money).text, /^Already on CLM-2612-056, with nothing left to pay\./);
  const part = { ...PANELS, coveredBy: ['PRQ-2612-001'], projects: [{ projectId: 7, label: 'SHOWROOM', leftSen: 2_500 }] };
  assert.equal(poNote(part, money).text, 'Part of it is already on PRQ-2612-001: RM 25.00 of RM 100.00 is left.');
  assert.equal(poNote({ ...TRIP, projects: [{ projectId: null, label: null, leftSen: 0 }] }, money).text, 'Not in ringgit: enter what you paid in RM.');
  assert.equal(poNote({ ...TRIP, status: 'CANCELLED' }, money).isWarning, true);
});

test('where the cost of one PO goes: its project, its projects, or no project at all', () => {
  assert.equal(poGoesTo({ ...PANELS, projects: PANELS.projects.slice(0, 1) }), 'TC-PO-2612-094 is for SHOWROOM: the cost goes to that project.');
  assert.equal(poGoesTo({ ...PANELS, projects: [...PANELS.projects, ...TRIP.projects] }), 'TC-PO-2612-094 is for several projects, and the cost is split between them: SHOWROOM; HARMONI; no project.');
  assert.match(poGoesTo(TRIP), /^TC-PO-2612-093 has no project, so this counts as a department's own cost\./);
});

test('production orders are claimed the same way, but one already on a claim is removed first', () => {
  const trip = { ...TRIP, poNumber: 'TC-PRO-2612-001', supplierName: 'Workshop to site' };
  const taken = { ...trip, id: uuid(4), poNumber: 'TC-PRO-2612-002', coveredBy: ['CLM-2612-140'], projects: [{ projectId: 7, label: 'SHOWROOM', leftSen: 0 }] };
  assert.deepEqual(linesOnPos([trip], {}, 'pro'), { ok: true, lines: [{ productionOrderId: trip.id, projectId: null, amountSen: 4_500 }] });
  const typed = { [amountKey(taken.id, 7)]: 900 };
  assert.deepEqual(linesOnPos([trip, taken], typed, 'pro'), { ok: false, message: 'TC-PRO-2612-002 is already on CLM-2612-140. Remove it from this claim.' });
  assert.equal(totalPaidSen([trip, taken], typed, 'pro'), 4_500);
  assert.deepEqual(poNote(taken, money, 'pro'), { text: 'Already claimed on CLM-2612-140. Remove it.', isWarning: true });
  assert.equal(poNote(trip, money, 'pro').text, 'Production order total RM 45.00');
});
