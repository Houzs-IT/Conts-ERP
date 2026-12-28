// node --experimental-strip-types --test src/lib/cleanBook.test.mjs. cleanBook (functions/_lib/cleaningPrices.ts) reads
// one unit's prices once and answers for every clean type as cleanAmounts does. A stand-in database; synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The functions code imports its siblings without an extension (the bundler adds it); let Node try `.ts`.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { cleanBook, cleanAmounts } = await import('../../functions/_lib/cleaningPrices.ts');

const item = kind => ({ id: `zz-${kind}`, code: kind, name: kind, domain: 'cleaning', category: kind, unit_label: 'job', clean_kind: kind, by_layout: 0, by_bed: 0, active: 1 });
const price = (kind, from, owner, internal) => ({ id: `${kind}-${from}`, item_id: `zz-${kind}`, layout: 'all', effective_from: from, owner_price: owner, internal_cost: internal, guest_price: null });
// Newest first, as the statement orders them.
const PRICES = [price('turnover', '2026-06-01', 8000, 5000), price('deep_clean', '2026-01-01', 20000, 12000), price('turnover', '2026-01-01', 7000, 4000)];
const OWN = [{ unit_id: 'zz-unit', item_id: 'zz-deep_clean', effective_from: '2000-01-01', owner_price: 25000, internal_cost: null, guest_price: null }];

let log = [];
const env = {
  TX: {
    unsafe: async (sql, args = []) => {
      log.push(sql);
      if (/information_schema\.columns/.test(sql)) return [{ n: 1 }];
      if (/FROM units/.test(sql)) return args[0] === 'zz-unit' ? [{ layout: null, bedrooms: 1 }] : [];
      if (/FROM service_item_prices/.test(sql)) return PRICES;
      if (/FROM unit_service_prices/.test(sql)) return OWN;
      if (/FROM service_items/.test(sql)) return [item('turnover'), item('deep_clean')];
      return [];
    },
  },
};
const KINDS = ['turnover', 'deep_clean', 'light_clean'];

test('one read of the prices answers every clean type as cleanAmounts does', async () => {
  log = [];
  const clean = await cleanBook(env, 'zz-unit');
  const got = KINDS.map(k => clean(k, '2026-07-01'));
  assert.equal(log.filter(s => /FROM service_item_prices/.test(s)).length, 1);
  for (const [i, k] of KINDS.entries()) assert.deepEqual(got[i], await cleanAmounts(env, 'zz-unit', k, '2026-07-01'));
  assert.equal(got[0].external, 8000);
  assert.equal(got[2].external, null);
});

test("the unit's own price wins", async () => {
  const a = (await cleanBook(env, 'zz-unit'))('deep_clean', '2026-07-01');
  assert.deepEqual([a.external, a.internal, a.source], [25000, 12000, 'unit']);
});

test('an unknown unit gives nulls', async () => {
  assert.deepEqual((await cleanBook(env, 'zz-none'))('turnover'), { internal: null, external: null, source: null });
});

test('an earlier day takes the earlier price', async () => {
  const a = (await cleanBook(env, 'zz-unit'))('turnover', '2026-03-01');
  assert.deepEqual([a.external, a.internal], [7000, 4000]);
});
