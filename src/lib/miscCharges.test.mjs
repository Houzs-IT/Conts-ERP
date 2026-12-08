// node --test src/lib/miscCharges.test.mjs. Whether a unit is charged the monthly miscellaneous charge
// (functions/_lib/ownerStatement.ts termsFor): as the contract tab shows it. A unit with a contract follows the contract's
// "Deduct miscellaneous charges" box; the unit's own setting (from the HostPlatform import) counts only for a unit with
// no contract. A-35-03A was charged RM 96.67 for November 2026 with its contract's box clear (chew, 8 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const S = await import('../../functions/_lib/ownerStatement.ts');

const unit = (o) => ({
  id: 'a3503a', owner_id: 'o-1', owner_name: 'Owner', unit_number: 'A-35-03A', unit_code: null, property_name: 'Trion KL', address: null,
  package: null, term: null, split_kind: null, split_value: null, unit_misc: 0, contract_id: 'c-1', model: 'management',
  management_fee_pct: 15, grr_amount: 0, starts_on: '2025-12-01', ends_on: '2027-12-01', minimum_guarantee: 0,
  guarantee_starts_on: null, guarantee_ends_on: null, contract_misc: 0, revenue_model: 'management', ...o,
});
// November 2026, 29 of 30 nights booked, as A-35-03A was.
const stays = [{ id: 'r1', unit_id: 'a3503a', check_in: '2026-11-01', check_out: '2026-11-30', host_payout: 466131, collected_revenue: 0,
  channel: 'airbnb', external_ref: 'HMTEST', guest_name: 'Guest' }];
const miscOf = (u) => S.computeUnitMonth('2026-11', u, S.termsFor(u, 25), stays, [], [], 10000).miscCharge.amount;

test('a contract with its box clear is not charged, though the unit was imported with misc', () => {
  const u = unit({ contract_misc: 0, unit_misc: 1 });
  assert.equal(S.termsFor(u, 25).miscCharges, false);
  assert.equal(miscOf(u), 0);
});

test('a contract with its box ticked is charged RM 100 x occupancy, whatever the unit says', () => {
  assert.equal(miscOf(unit({ contract_misc: 1, unit_misc: 0 })), 9667);
  assert.equal(miscOf(unit({ contract_misc: 1, unit_misc: 1 })), 9667);
});

test('a unit with no contract keeps its own setting', () => {
  const none = { contract_id: null, model: null, revenue_model: null, management_fee_pct: null, starts_on: null, ends_on: null, split_kind: 'Profit share', split_value: 85 };
  assert.equal(S.termsFor(unit({ ...none, unit_misc: 1 }), 25).miscCharges, true);
  assert.equal(S.termsFor(unit({ ...none, unit_misc: 0 }), 25).miscCharges, false);
});

test('a month under an earlier contract follows that contract\'s box', () => {
  const u = unit({ contract_misc: 1, unit_misc: 0, starts_on: '2026-12-01', ends_on: null,
    history: [{ id: 'c-old', revenue_model: 'management', model: 'management', management_fee_pct: 15, grr_amount: 0, starts_on: '2025-12-01', ends_on: '2026-11-30',
      minimum_guarantee: 0, guarantee_starts_on: null, guarantee_ends_on: null, misc_charges: 0, tenant_name: null, agent_fee_pct: null }] });
  assert.equal(S.termsFor(S.unitForMonth(u, '2026-11'), 25).miscCharges, false);
  assert.equal(S.termsFor(S.unitForMonth(u, '2026-12'), 25).miscCharges, true);
});

// The owner's own nights (channel owner_stay): the owner workbook's months counted them in the occupancy (chew, 1 Dec
// 2026), so October 2026 keeps them; from November 2026 they are left out (chew, 8 Dec 2026). AGILE-C3713A had no guest
// in November 2026 and 6 nights of its owner's own, and was charged RM 20.00 for them.
const ticked = unit({ contract_misc: 1, unit_misc: 0 });
const guestStay = (checkIn, checkOut) => [{ id: 'g1', unit_id: 'a3503a', check_in: checkIn, check_out: checkOut, host_payout: 100000,
  collected_revenue: 0, channel: 'airbnb', external_ref: 'HMOWN', guest_name: 'Guest' }];
const miscWith = (month, guests, ownerNights) =>
  S.computeUnitMonth(month, ticked, S.termsFor(ticked, 25), guests, [], [], 10000, undefined, undefined, ownerNights).miscCharge;

test('October 2026, the owner workbook\'s month, counts the owner\'s own nights', () => {
  // 18 guest nights and 3 of the owner's: 21 of 31, RM 67.74, as the workbook charged AGILE-C3713A.
  const m = miscWith('2026-10', guestStay('2026-10-01', '2026-10-19'), 3);
  assert.equal(m.amount, 6774);
});

test('from November 2026 the owner\'s own nights are not counted', () => {
  // 20 guest nights and 3 of the owner's: 20 of 30, RM 66.67.
  assert.equal(miscWith('2026-11', guestStay('2026-11-01', '2026-11-21'), 3).amount, 6667);
  assert.equal(miscWith('2026-12', guestStay('2026-12-01', '2026-12-04'), 2).amount, Math.round(10000 * 3 / 31));
});

test('a month with only the owner\'s own nights carries no misc charge', () => {
  const m = miscWith('2026-11', [], 6);
  assert.equal(m.amount, 0);
  assert.equal(m.occupancy, 0);
});
