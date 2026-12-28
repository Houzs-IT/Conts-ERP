// node --test src/lib/unitMoney.test.mjs (npm test). The engine keeps a unit's money by its contract (engine/frontend/
// src/vendor/shared/unit-money.ts, also in engine/backend/src/scm/shared), and the Unit report says what the owner gets
// by it (functions/_lib/ownerStatement.ts). Both must read the same contract for a month, or a tenant's rent is kept as
// ours for an owner who is paid it, and the other way round. What each contract's money does is tested in the engine
// (backend/src/scm/shared/unit-money.test.ts); that the engine's view gives each contract its kind, against a database
// (scripts/api-checks/unit-pnl.mjs). And the report's kind for a unit is the one of the month's own contract (unitReport.ts
// groupOf).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { termsFor, unitForMonth } = await import('../../functions/_lib/ownerStatement.ts');
const { groupOf } = await import('../../functions/_lib/unitReport.ts');
const { BUILT_IN_CONTRACT_TYPES } = await import('../../functions/_lib/contractTypes.ts');
const { contractIn } = await import('../../engine/frontend/src/vendor/shared/unit-money.ts');

const MONTHS = ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02'];
/* The two ways one unit's contracts are read: the report's row with its history (newest start first), and the engine's. */
const report = (current, others) => ({ id: 'u', contract_id: current.id, starts_on: current.from, ends_on: current.to,
  history: [...others].sort((a, b) => (b.from ?? '').localeCompare(a.from ?? '')).map(c => ({ id: c.id, unit_id: 'u', starts_on: c.from, ends_on: c.to })) });
const engine = (current, others) => [...others.map(c => ({ ...c, current: false })), { ...current, current: true }]
  .map(c => ({ id: c.id, kind: null, startsOn: c.from, endsOn: c.to, current: c.current }));
const same = (current, others, month) => assert.equal(contractIn(engine(current, others), month)?.id, unitForMonth(report(current, others), month).contract_id,
  `${month}: ${JSON.stringify({ current, others })}`);

test('a contract renewed from January: December is the old one, January the new one, in both', () => {
  const old = { id: 'old', from: '2026-01-01', to: '2026-12-31' }, renewed = { id: 'new', from: '2027-01-01', to: '2027-12-31' };
  assert.deepEqual(MONTHS.map(m => contractIn(engine(renewed, [old]), m).id), ['old', 'old', 'old', 'old', 'new', 'new']);
  for (const m of MONTHS) same(renewed, [old], m);
});

test('every pair of contracts around those months, each with or without a start and an end: both read the same one', () => {
  const days = [null, '2026-08-15', '2026-10-01', '2026-10-31', '2026-11-15', '2026-12-31', '2027-01-01'];
  let compared = 0;
  for (const cf of days) for (const af of days) for (const at of days) for (const bf of days) {
    if (af && bf && af === bf) continue; // two that start on one day: either may be read
    const current = { id: 'now', from: cf, to: null }, others = [{ id: 'a', from: af, to: at }, { id: 'b', from: bf, to: '2026-11-30' }];
    for (const m of MONTHS) { same(current, others, m); compared += 1; }
  }
  assert.ok(compared > 10_000);
});

test('a unit we only manage is still one in the months before its contract was renewed, and a share before it became one', () => {
  const contract = (id, code, starts_on, ends_on, more = {}) => ({ id, unit_id: 'u', contract_code: code, revenue_model: 'management', model: 'management', management_fee_pct: 5, grr_amount: 83000, starts_on, ends_on, rent_collected_by: 'company', ...more });
  const groups = (current, earlier) => {
    const u = { ...current, id: 'u', contract_id: current.id, history: [current, earlier] };
    return MONTHS.slice(2).map(m => groupOf(BUILT_IN_CONTRACT_TYPES, u, { terms: termsFor(unitForMonth(u, m), 0) }, m).group);
  };
  const old = contract('old', 'MANAGE', '2026-01-01', '2026-12-31');
  assert.deepEqual(groups(contract('new', 'MANAGE', '2027-01-01', '2027-12-31'), old), ['MANAGE', 'MANAGE', 'MANAGE', 'MANAGE']);
  assert.deepEqual(groups(contract('new', 'PS', '2027-01-01', null, { rent_collected_by: null }), old), ['MANAGE', 'MANAGE', 'PS', 'PS']);
  assert.deepEqual(groups(contract('new', 'MANAGE', '2027-01-01', null), { ...old, contract_code: 'PS', rent_collected_by: null }), ['PS', 'PS', 'MANAGE', 'MANAGE']);
});
