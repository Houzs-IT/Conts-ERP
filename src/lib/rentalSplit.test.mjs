// node --test src/lib/rentalSplit.test.mjs (npm test). The Profit and loss · Rental split by contract type.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { rentalSplitOf, addSplits } = await import('./rentalSplit.ts');

const row = (group, contract, revenue, deductions, ownerPct, ltGrr, o2 = 0, agentPct = 0) => ({
  group, contract, revenue, cleaning: deductions, utilities: 0, additional: 0, misc: 0, electricity: 0, water: 0, internet: 0, sewerage: 0,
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
  });
});

test('months add up', () => {
  const a = rentalSplitOf([row('LT', 'LT', 300000, 50000, 0, 200000)]);
  const b = rentalSplitOf([row('LT', 'LT', 100000, 0, 0, 80000), row('PS', 'PS', 10000, 0, 70, 0)]);
  assert.deepEqual(addSplits([a, b]), { ps: { income: 3000, units: 1 }, lt: { income: 350000, cost: 280000, units: 2 }, r2r: { income: 0, cost: 0, units: 0 } });
});
