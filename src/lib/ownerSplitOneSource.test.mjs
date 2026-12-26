// node --test src/lib/ownerSplitOneSource.test.mjs (NODE_OPTIONS=--experimental-strip-types). Operator share and the
// owners' payout over a range come from one place (functions/_lib/ownerEstimate.ts). Performance summed the stored
// statements instead and read RM 18,566.25 and RM 51,477.25 against an income of RM 12,977.00, while the Dashboard
// read RM 3,068.50 and RM 4,205.50 for the same months.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { ownerRangeTotals } = await import('../../functions/_lib/ownerEstimate.ts');

test('a range is its months added up, rounded once', () => {
  const t = ownerRangeTotals(new Map([
    ['2026-08', { income: 831000, ownerCosts: 40000.4, operatorShare: 197750.3, netPayout: 593249.3 }],
    ['2026-09', { income: 466700, ownerCosts: 20000.4, operatorShare: 111675.3, netPayout: 335024.3 }],
  ]));
  assert.deepEqual(t, { statementIncome: 1297700, ownerCosts: 60001, managementFees: 309426, netOwnerPayout: 928274, estimate: true });
  assert.deepEqual(ownerRangeTotals(new Map()), { statementIncome: 0, ownerCosts: 0, managementFees: 0, netOwnerPayout: 0, estimate: true });
});

test('the Dashboard and Performance both print ownerRangeTotals of ownerMonths for their months', () => {
  const read = p => readFileSync(new URL(`../../functions/api/${p}`, import.meta.url), 'utf8');
  for (const [name, src] of [['Dashboard', read('dashboard/trend.ts')], ['Performance', read('analytics/index.ts')]]) {
    assert.match(src, /ownerMonths\(env, periods\)/, `${name} runs the statement engine over its months`);
    assert.match(src, /\.\.\.ownerRangeTotals\(ownerByMonth\)/, `${name} prints the shared totals`);
    assert.doesNotMatch(src, /FROM owner_statements/i, `${name} does not add up stored statements`);
  }
});

test('Performance says the split is an estimate, as the Dashboard does', () => {
  const page = readFileSync(new URL('../pages/AnalyticsPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /Operator share \(estimate\)/);
  assert.match(page, /Net Payout to Owner \(estimate\)/);
  assert.doesNotMatch(page, /A month with no statements adds nothing yet/);
});
