// node --test src/lib/rentalSplit.test.mjs (npm test). The Profit and loss · Rental split by contract type.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { rentalSplitOf } = await import('./rentalSplit.ts');

const row = (group, contract, revenue, deductions, ownerPct, ltGrr, o2 = 0, agentPct = 0) => ({
  group, unitId: `${group}-1`, contract, revenue, cleaning: deductions, utilities: 0, additional: 0, misc: 0, electricity: 0, water: 0, internet: 0, sewerage: 0,
  ownerPct, agentPct, ltGrr, o2, nights: 0, days: 30,
});

test('PS is the Operator share before the agent; LT and R2R are Net Income less Owner payout', () => {
  const s = rentalSplitOf([
    // PS 80/20, agent 10%: GP 1,000.00, owner 800.00, operator share 200.00 (agent 100.00 is inside it).
    row('PS', 'PS', 120000, 20000, 80, 0, 0, 10),
    // LT: GP 2,500.00, owner rent 2,000.00 + O2 50.00 = payout 2,050.00.
    row('LT', 'LT', 300000, 50000, 0, 200000, 5000),
    // R2R: GP 900.00, rent to owner 1,000.00.
    row('RTR', 'LT', 100000, 10000, 0, 100000),
    // Own use and No contract stay out.
    row('OWN', 'LT', 0, 30000, 0, 150000),
    row('NONE', 'PS', 50000, 0, 100, 0),
  ]);
  assert.deepEqual(s, {
    ps: { income: 20000, units: 1 },
    lt: { income: 250000, cost: 205000, units: 1 },
    r2r: { income: 90000, cost: 100000, units: 1 },
    // The three units' cleaning; the own-use unit's stays out with it.
    cleaning: 80000,
    rentUnits: [{ unitId: 'LT-1', type: 'lt', counted: false }, { unitId: 'RTR-1', type: 'r2r', counted: false }],
  });
});

test("the LT and R2R units are named, each with whether its rent is in the split, so the ledger's rent counts once", () => {
  const s = rentalSplitOf([
    // Let to a tenant with no rent received in the month: no income here, the owner still paid.
    { ...row('LT', 'LT', 0, 0, 0, 200000), unitId: 'tenant' },
    // Let to tenants whose rent the books received (chew, 22 Dec 2026: "A 实际收到的钱"): the row has it, read from the
    // same ledger lines, so the ledger's rent is left out.
    { ...row('LT', 'LT', 64500, 0, 0, 100000), unitId: 'tenants-paid', rentIn: 64500 },
    // Stays, then a tenant in the same month: the stays are here, the tenant's rent is not.
    { ...row('LT', 'LT', 100000, 0, 0, 80000), unitId: 'stays-then-tenant' },
    // A rent to rent whose contract gives the tenant's rent: here already. Without that amount: only the ledger has it.
    { ...row('RTR', 'LT', 300000, 0, 0, 250000), unitId: 'leased', rentIn: 300000 },
    { ...row('RTR', 'LT', 0, 0, 0, 250000), unitId: 'no-rent-out', rentIn: 0 },
    // One unit under two listings: its rent may be booked on either.
    { ...row('LT', 'LT', 0, 0, 0, 80000), unitId: 'main', unitIds: ['main', 'second'] },
    // Listing management is LM's own rent, and a share is no tenant's: neither is named.
    { ...row('MANAGE', 'PS', 50000, 0, 100, 0), unitId: 'managed' },
    { ...row('MANAGE', 'LT', 400000, 0, 0, 380000), unitId: 'managed-let' },
    { ...row('PS', 'PS', 50000, 0, 70, 0), unitId: 'shared' },
  ]);
  assert.deepEqual(s.rentUnits, [
    { unitId: 'tenant', type: 'lt', counted: false },
    { unitId: 'tenants-paid', type: 'lt', counted: true },
    { unitId: 'stays-then-tenant', type: 'lt', counted: false },
    { unitId: 'leased', type: 'r2r', counted: true },
    { unitId: 'no-rent-out', type: 'r2r', counted: false },
    { unitId: 'main', type: 'lt', counted: false },
    { unitId: 'second', type: 'lt', counted: false },
  ]);
  assert.deepEqual(s.lt, { income: 164500, cost: 460000, units: 4 });
});
