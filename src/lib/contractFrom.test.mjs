// node --test src/lib/contractFrom.test.mjs. "From which month?" on the Contract tab (chew, 11 Dec 2026: a change of
// terms needs the date it takes effect): the months offered, the one offered first, the final months a change reaches,
// and which changes ask. Then the server side: which saves change the terms (termsDiffer), the month's contract after a
// change from a later month (unitForMonth), and PS YGRR's guarantee years running on across it (ygrrSpan).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const F = await import('./contractFrom.ts');
const R = await import('../../functions/_lib/revenueModel.ts');
const S = await import('../../functions/_lib/ownerStatement.ts');

test('the months offered: the contract start, then two years of months up to a year ahead or the end month', () => {
  const months = F.monthsFrom('2026-07-02', '2028-07-01', '2026-12-11');
  assert.equal(months[0], '2026-07');
  assert.equal(months[1], '2026-08');
  assert.equal(months.at(-1), '2027-12');
  // An older contract: its start, then from a year before this month.
  const old = F.monthsFrom('2020-03-15', null, '2026-12-11');
  assert.deepEqual(old.slice(0, 3), ['2020-03', '2025-12', '2026-01']);
  assert.equal(old.at(-1), '2027-12');
  // A contract ending sooner stops at its end month; one starting this month has only that month.
  assert.equal(F.monthsFrom('2026-07-02', '2027-03-31', '2026-12-11').at(-1), '2027-03');
  assert.deepEqual(F.monthsFrom('2026-12-01', null, '2026-12-11').slice(0, 2), ['2026-12', '2027-01']);
  assert.deepEqual(F.monthsFrom('2026-12-01', '2026-12-31', '2026-12-11'), ['2026-12']);
  // A contract that ran out (its end date not moved on yet): its own months, up to its end.
  const lapsed = F.monthsFrom('2025-01-01', '2025-09-19', '2026-12-11');
  assert.equal(lapsed.length, 9);
  assert.equal(lapsed.at(-1), '2025-09');
});

test('the month offered first is the one after the owner\'s last final statement', () => {
  const months = F.monthsFrom('2026-07-02', '2028-07-01', '2026-12-11');
  // October and November final (an old October draft does not count): December.
  assert.equal(F.firstOpenMonth(['2026-08', '2026-09', '2026-10', '2026-11'], months), '2026-12');
  assert.equal(F.firstOpenMonth(['2026-11', '2026-09'], months), '2026-12');
  // No final statement yet, or none since the contract began: from the contract start.
  assert.equal(F.firstOpenMonth([], months), '2026-07');
  assert.equal(F.firstOpenMonth(['2026-05'], months), '2026-07');
  // A contract that ended before then: its end month, the last one offered.
  assert.equal(F.firstOpenMonth(['2026-11'], F.monthsFrom('2025-01-01', '2025-09-19', '2026-12-11')), '2025-09');
});

test('the final months a change reaches are those from its month on', () => {
  const finals = ['2026-09', '2026-10', '2026-11'];
  assert.deepEqual(F.finalFrom(finals, '2026-12'), []);
  assert.deepEqual(F.finalFrom(finals, '2026-11'), ['2026-11']);
  assert.deepEqual(F.finalFrom(finals, '2026-07'), finals);
});

test('a change to the share, rent, minimum, type or misc asks; dates and names do not', () => {
  const body = { revenueModel: 'management', contractCode: 'PS', ownerPct: 70, managementPct: 30, agentPct: 0, miscCharges: true,
    startsOn: '2026-07-02', endsOn: '2028-07-01', renewsOn: null, agentName: null };
  assert.equal(F.termsChanged(body, { ...body }), false);
  assert.equal(F.termsChanged(body, { ...body, endsOn: '2029-07-01', renewsOn: '2028-06-01', agentName: 'Agent' }), false);
  assert.equal(F.termsChanged(body, { ...body, ownerPct: 75, managementPct: 25 }), true);
  assert.equal(F.termsChanged(body, { ...body, miscCharges: false }), true);
  assert.equal(F.termsChanged(body, { ...body, revenueModel: 'long_term', contractCode: 'LT', monthlyRent: 310000 }), true);
});

test('a managed unit: who collects the rent and the bills the tenant pays ask too', () => {
  const body = { revenueModel: 'management', contractCode: 'MANAGE', ownerPct: 95, managementPct: 5, agentPct: 0, miscCharges: false, ownerAmount: 400000,
    rentCollectedBy: 'company', tenantPays: ['electricity', 'water'], startsOn: '2026-07-02', endsOn: null, renewsOn: null };
  // The form makes the list anew each time: the same bills are no change.
  assert.equal(F.termsChanged(body, { ...body, tenantPays: ['electricity', 'water'] }), false);
  assert.equal(F.termsChanged(body, { ...body, tenantPays: ['electricity'] }), true);
  assert.equal(F.termsChanged(body, { ...body, tenantPays: [] }), true);
  assert.equal(F.termsChanged(body, { ...body, rentCollectedBy: 'owner' }), true);
  assert.equal(F.termsChanged(body, { ...body, ownerAmount: 450000 }), true);
});

// owner_contracts as the server reads them: A-11-06's 30% share.
const row = { id: 'c-old', revenue_model: 'management', model: 'management', management_fee_pct: 30, agent_fee_pct: null, grr_amount: 0,
  minimum_guarantee: 0, misc_charges: 1, starts_on: '2026-07-02', ends_on: '2028-07-01', guarantee_starts_on: null, guarantee_ends_on: null };
const cols = (o) => ({ revenue_model: 'management', management_fee_pct: 30, agent_fee_pct: null, grr_amount: 0, minimum_guarantee: 0, misc_charges: 1, ...o });

test('termsDiffer: the share, rent, minimums, type or misc box change the terms; dates do not', () => {
  assert.equal(R.termsDiffer(row, 'management', 'PS', cols({}), 'PS'), false);
  assert.equal(R.termsDiffer({ ...row, management_fee_pct: '30.0000' }, 'management', 'PS', cols({}), 'PS'), false);
  assert.equal(R.termsDiffer(row, 'management', 'PS', cols({ management_fee_pct: 25 }), 'PS'), true);
  assert.equal(R.termsDiffer(row, 'management', 'PS', cols({ misc_charges: 0 }), 'PS'), true);
  assert.equal(R.termsDiffer(row, 'management', 'PS', cols({ revenue_model: 'long_term', grr_amount: 310000 }), 'LT'), true);
  assert.equal(R.termsDiffer({ ...row, revenue_model: 'management_yearly_guarantee', minimum_guarantee_annual: 3720000 }, 'management_yearly_guarantee', 'PS YGRR',
    cols({ revenue_model: 'management_yearly_guarantee', minimum_guarantee_annual: 4000000 }), 'PS YGRR'), true);
});

test('termsDiffer: who collects a managed unit\'s rent and its tenant\'s bills are terms; a save that leaves them out is no change', () => {
  const managed = { ...row, management_fee_pct: 5, grr_amount: 400000, misc_charges: 0, rent_collected_by: 'company', tenant_pays: 'electricity,water' };
  const save = (o) => cols({ management_fee_pct: 5, grr_amount: 400000, misc_charges: 0, ...o });
  const differ = (o, cur = managed) => R.termsDiffer(cur, 'management', 'MANAGE', save(o), 'MANAGE');
  assert.equal(differ({ rent_collected_by: 'company', tenant_pays: 'electricity,water' }), false);
  assert.equal(differ({}), false);
  assert.equal(differ({ rent_collected_by: 'owner', tenant_pays: null }), true);
  assert.equal(differ({ rent_collected_by: 'company', tenant_pays: 'electricity' }), true);
  assert.equal(differ({ rent_collected_by: 'company', tenant_pays: null }, { ...managed, rent_collected_by: null, tenant_pays: null }), true);
  // A contract of another type, before and after the columns are there.
  assert.equal(R.termsDiffer(row, 'management', 'PS', cols({ rent_collected_by: null, tenant_pays: null }), 'PS'), false);
});

// A unit as the statement engine loads it: its contract in force and its earlier ones (history).
const unit = (o) => ({
  id: 'u-1', owner_id: 'o-1', owner_name: 'Owner', unit_number: 'A-11-06', unit_code: null, property_name: 'Trion KL', address: null,
  package: null, term: null, split_kind: null, split_value: null, unit_misc: 0, contract_misc: 1, model: 'management', grr_amount: 0,
  minimum_guarantee: 0, guarantee_ends_on: null, ...o,
});
const history = (o) => ({ revenue_model: 'management', model: 'management', grr_amount: 0, minimum_guarantee: 0, guarantee_ends_on: null,
  misc_charges: 1, tenant_name: null, agent_fee_pct: null, ...o });

test('terms changed from December: November and before keep 30%, December on is 25%', () => {
  const u = unit({ contract_id: 'c-new', revenue_model: 'management', management_fee_pct: 25, starts_on: '2026-12-01', ends_on: '2028-07-01', guarantee_starts_on: null,
    history: [history({ id: 'c-new', unit_id: 'u-1', management_fee_pct: 25, starts_on: '2026-12-01', ends_on: '2028-07-01', guarantee_starts_on: null }),
      history({ id: 'c-old', unit_id: 'u-1', management_fee_pct: 30, starts_on: '2026-07-02', ends_on: '2026-11-30', guarantee_starts_on: null })] });
  const pct = (m) => S.termsFor(S.unitForMonth(u, m), 25).ownerPct;
  assert.equal(pct('2026-10'), 70);
  assert.equal(pct('2026-11'), 70);
  assert.equal(pct('2026-12'), 75);
  assert.equal(pct('2027-01'), 75);
});

// PS YGRR (D-25-11's dates): RM 37,200 a year from 2 Jul 2026, 75% to the owner, changed to 70% from December 2026.
const YGRR = { revenue_model: 'management_yearly_guarantee', model: 'management', minimum_guarantee_annual: 3720000 };
const ygrrUnit = (carried) => unit({
  contract_id: 'y-new', ...YGRR, management_fee_pct: 30, starts_on: '2026-12-01', ends_on: '2028-07-01', guarantee_starts_on: carried,
  history: [history({ id: 'y-new', unit_id: 'u-1', ...YGRR, management_fee_pct: 30, starts_on: '2026-12-01', ends_on: '2028-07-01', guarantee_starts_on: carried }),
    history({ id: 'y-old', unit_id: 'u-1', ...YGRR, management_fee_pct: 25, starts_on: '2026-07-02', ends_on: '2026-11-30', guarantee_starts_on: carried })],
});
const yearOf = (u, month) => {
  const asOf = S.unitForMonth(u, month);
  return S.computeUnitMonth(month, { ...asOf, grr_last_total: 0 }, S.termsFor(asOf, 25), [], [], [], 0).yearly;
};

test('PS YGRR changed from a later month: the guarantee year runs on from the contract\'s first day', () => {
  const u = ygrrUnit('2026-07-02');
  const dec = yearOf(u, '2026-12');
  assert.equal(dec.yearFrom, '2026-07');
  assert.equal(dec.yearTo, '2027-07');
  assert.equal(dec.annual, 3720000);
  // The months before, under the old terms, are in the same year, not cut short at November.
  const nov = yearOf(u, '2026-11');
  assert.equal(nov.yearFrom, '2026-07');
  assert.equal(nov.yearTo, '2027-07');
  assert.deepEqual([...S.ygrrSpan(S.unitForMonth(u, '2026-12')).ids].sort(), ['y-new', 'y-old']);
  assert.deepEqual([...S.ygrrSpan(S.unitForMonth(u, '2026-11')).ids].sort(), ['y-new', 'y-old']);
});

test('PS YGRR on a new contract from December starts its guarantee year again', () => {
  // Start a new contract: no day carried on, so the new contract counts from its own start.
  const u = ygrrUnit(null);
  assert.equal(yearOf(u, '2026-12').yearFrom, '2026-12');
  assert.equal(yearOf(u, '2026-11').yearTo, '2026-11');
  assert.deepEqual([...S.ygrrSpan(S.unitForMonth(u, '2026-12')).ids], ['y-new']);
});

test('PS YGRR with one contract works its year out as before', () => {
  const u = unit({ contract_id: 'y-1', ...YGRR, management_fee_pct: 25, starts_on: '2026-07-02', ends_on: '2028-07-01', guarantee_starts_on: '2026-07-02' });
  const dec = yearOf(u, '2026-12');
  assert.equal(dec.yearFrom, '2026-07');
  assert.equal(dec.yearTo, '2027-07');
  const none = unit({ contract_id: 'y-1', ...YGRR, management_fee_pct: 25, starts_on: '2026-07-02', ends_on: '2027-03-31', guarantee_starts_on: null });
  assert.equal(yearOf(none, '2026-12').yearTo, '2027-03');
});
