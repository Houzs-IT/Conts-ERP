// node --experimental-strip-types --test src/lib/cleanerPayPrices.test.mjs. Cleaner pay (the internal cost of a cleaning
// item) reaches, and is changed by, only people with the Cleaner pay grant: the real handlers, a stand-in database.
// Synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const api = name => import(`../../functions/api/${name}.ts`);
const unitPrices = await api('housekeeping/unit-prices');
const priceRaise = await api('housekeeping/price-raise');
const tablePrices = await api('housekeeping/prices');
const list = await api('operations/service-prices/index');
const one = await api('operations/service-prices/[id]');
const change = await api('operations/service-prices/[id]/prices');
const csv = await api('operations/service-prices/export');
const scheduled = await api('units/scheduled-changes');
const { planImport, priceGrids, wouldDropPay, keepStoredCost } = await import('../../functions/_lib/servicePrices.ts');
const { historyView } = await import('../../functions/_lib/auditView.ts');

const PAY = 4321, OWNER = 9000, UPKEEP = 7654;
const item = (id, domain, kind) => ({ id, code: id, name: id, domain, category: kind ?? 'general', unit_label: 'job', clean_kind: kind, by_layout: 0, by_bed: 0, active: 1 });
const ITEMS = [item('zz-basic', 'cleaning', 'turnover'), item('zz-fix', 'maintenance', null)];
const price = (id, cost) => ({ id: `p-${id}`, item_id: id, layout: 'all', effective_from: '2026-01-01', owner_price: OWNER, internal_cost: cost, guest_price: null, note: null, created_at: '2026-01-01', created_by_name: 'ZZTEST' });
const PRICES = [price('zz-basic', PAY), price('zz-fix', UPKEEP)];
const OWN = { unit_id: 'zz-unit', item_id: 'zz-basic', kind: 'turnover', effective_from: '2000-01-01', owner_price: OWNER, internal_cost: PAY, external_charge: OWNER, guest_price: null, guest_charge: null };
const FUTURE = { ...OWN, effective_from: '2099-01-01', name: 'zz-basic', domain: 'cleaning', clean_kind: 'turnover', unit_number: '1', unit_code: null, bedrooms: 1, layout_type: null, building: 'ZZ', owner_name: 'ZZ', updated_at: null, set_by: null };

let seq = 0;
/** Calls a handler as a person holding `areas`; `sent` collects every statement with its arguments. */
async function call(handler, path, { areas = {}, role = 'operations_staff', kind = 'staff', method = 'GET', body, params = {}, sent = [], answer = () => undefined } = {}) {
  const userId = `zz-person-${++seq}`;
  const TX = { unsafe: async (sql, args = []) => {
    sent.push({ sql, args });
    const special = answer(sql);
    if (special) return special;
    if (/FROM access_rules/.test(sql)) return Object.entries(areas).map(([area, level]) => ({ scope: 'user', scope_id: userId, area, level }));
    if (/information_schema/.test(sql)) return [{ n: 1 }];
    if (/SELECT 1 AS x FROM units/.test(sql)) return [{ x: 1 }];
    if (/WHERE o\.effective_from > /.test(sql)) return [FUTURE];
    if (/FROM unit_service_prices o JOIN service_items/.test(sql)) return [{ ...OWN, name: 'zz-basic', domain: 'cleaning', clean_kind: 'turnover' }];
    if (/FROM unit_service_prices/.test(sql)) return [OWN];
    if (/FROM service_item_prices/.test(sql)) return /GROUP BY/.test(sql) ? [] : PRICES;
    if (/FROM service_items WHERE id = /.test(sql)) return ITEMS.filter(i => i.id === args[0]);
    if (/FROM service_items/.test(sql)) return ITEMS;
    if (/FROM units/.test(sql)) return [{ id: 'zz-unit', unit_number: '1', bedrooms: 1, layout_type: null, beds: null, property_id: 'zz-p', property_name: 'ZZ' }];
    return [];
  } };
  const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX };
  const token = await signSession(env.SESSION_SECRET, { userId, email: 'zz@zztest.invalid', role, kind, fullName: 'ZZTEST' }, 1, 1);
  const request = new Request(`https://erp.zztest.invalid/api/${path}`, { method, headers: { cookie: `tc_session=${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const res = await handler({ request, env, params, waitUntil: () => {} });
  const text = await res.text();
  return { status: res.status, text, body: text.startsWith('{') ? JSON.parse(text) : null };
}

const NO_GRANT = { areas: { cleaning: 'full', maintenance: 'full', operations: 'full', cleaningPrices: 'edit', scheduledChanges: 'full' } };
const GRANT = { areas: { ...NO_GRANT.areas, cleaningPay: 'view' } };
const BOSS = { role: 'management', kind: 'management' };

test('unit prices: cleaner pay only with the grant', async () => {
  const path = 'housekeeping/unit-prices?unitId=zz-unit';
  const without = await call(unitPrices.onRequestGet, path, NO_GRANT);
  assert.equal(without.status, 200, without.text);
  assert.ok(!without.text.includes(String(PAY)), without.text);
  assert.equal(without.body.showPay, false);
  assert.equal(without.body.rows[0].prices.turnover.externalCharge, OWNER);
  for (const who of [GRANT, BOSS]) {
    const h = await call(unitPrices.onRequestGet, path, who);
    assert.equal(h.body.rows[0].prices.turnover.internalCost, PAY);
    assert.equal(h.body.rows[0].prices.turnover.override.internalCost, PAY);
    assert.equal(h.body.changes[0].internalCost, PAY);
  }
});

test('service prices, one item and the export: a cleaning cost only with the grant, a maintenance cost as before', async () => {
  const reads = [[list, 'operations/service-prices', {}], [csv, 'operations/service-prices/export', {}]];
  for (const [handler, path] of reads) {
    const without = await call(handler.onRequestGet, path, NO_GRANT);
    assert.equal(without.status, 200, without.text);
    assert.ok(!/4321|43\.21/.test(without.text), without.text);
    assert.ok(/7654|76\.54/.test(without.text));
    assert.ok(/4321|43\.21/.test((await call(handler.onRequestGet, path, GRANT)).text));
    assert.ok(/4321|43\.21/.test((await call(handler.onRequestGet, path, BOSS)).text));
  }
  const at = { params: { id: 'zz-basic' } };
  const hidden = await call(one.onRequestGet, 'operations/service-prices/zz-basic', { ...NO_GRANT, ...at });
  assert.equal(hidden.status, 200, hidden.text);
  assert.ok(!hidden.text.includes(String(PAY)));
  const shown = await call(one.onRequestGet, 'operations/service-prices/zz-basic', { ...GRANT, ...at });
  assert.equal(shown.body.history[0].rows[0].internalCost, PAY);
});

test('scheduled changes: a cleaning cost only with the grant', async () => {
  const who = areas => ({ ...BOSS, role: 'operations_staff', kind: 'staff', areas });
  const without = await call(scheduled.onRequestGet, 'units/scheduled-changes', who(NO_GRANT.areas));
  assert.equal(without.status, 200, without.text);
  assert.ok(!without.text.includes(String(PAY)), without.text);
  const boss = await call(scheduled.onRequestGet, 'units/scheduled-changes', BOSS);
  assert.equal(boss.body.rows[0].next.cost, PAY);
});

/** The price rows a save sent to the database. */
const written = sent => sent.filter(s => /INSERT INTO service_item_prices/.test(s.sql)).flatMap(s => JSON.parse(s.args[2]));

test('a list price saved without the grant keeps the stored pay, whatever is sent', async () => {
  const body = { effectiveFrom: '2099-01-01', rows: [{ layout: 'all', ownerPrice: 9500, internalCost: 0 }] };
  for (const [who, kept] of [[NO_GRANT, true], [GRANT, false]]) {
    const sent = [];
    const res = await call(change.onRequestPost, 'operations/service-prices/zz-basic/prices', { ...who, method: 'POST', body, params: { id: 'zz-basic' }, sent });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(written(sent).map(r => [r.owner_price, r.cost_set, r.internal_cost]), [[9500, !kept, kept ? null : 0]]);
  }
  const sent = [];
  await call(tablePrices.onRequestPut, 'housekeeping/prices', { ...NO_GRANT, method: 'PUT', body: { rows: [{ kind: 'turnover', layout: 'studio', internalCost: null, externalCharge: 9500 }] }, sent });
  assert.deepEqual(written(sent).map(r => r.cost_set), [false]);
});

test("a unit's own price saved without the grant keeps its stored pay", async () => {
  for (const effectiveFrom of [undefined, '2099-01-01', '2026-01-02']) {
    const sent = [];
    const res = await call(unitPrices.onRequestPut, 'housekeeping/unit-prices',
      { ...NO_GRANT, method: 'PUT', body: { unitId: 'zz-unit', kind: 'turnover', internalCost: null, externalCharge: 9500, effectiveFrom }, sent });
    assert.equal(res.status, 200, res.text);
    const insert = sent.find(s => /INSERT INTO unit_service_prices/.test(s.sql));
    // With no day every stored row keeps its own pay: none is written, and an existing first row is left alone.
    if (effectiveFrom) assert.ok(insert.args.includes(PAY), JSON.stringify(insert.args));
    else {
      assert.match(insert.sql, /DO NOTHING/);
      assert.ok(!sent.some(s => /(INSERT INTO|UPDATE) unit_service_prices/.test(s.sql) && /internal_cost/.test(s.sql)));
    }
    assert.ok(!sent.some(s => /DELETE FROM unit_service_prices/.test(s.sql)));
  }
  const sent = [];
  await call(unitPrices.onRequestPut, 'housekeeping/unit-prices', { ...GRANT, method: 'PUT', body: { unitId: 'zz-unit', kind: 'turnover', internalCost: 100, externalCharge: 9500 }, sent });
  const args = sent.find(s => /INSERT INTO unit_service_prices/.test(s.sql)).args;
  assert.ok(args.includes(100) && !args.includes(PAY));
});

test('a percent change: without the grant the pay percent is not applied and no pay is answered', async () => {
  const body = { cleanKind: 'turnover', effectiveFrom: '2099-01-01', ownerPct: 10, internalPct: 10, dryRun: true };
  const without = await call(priceRaise.onRequestPost, 'housekeeping/price-raise', { ...NO_GRANT, method: 'POST', body });
  assert.equal(without.status, 200, without.text);
  assert.equal(without.body.list[0].after.internal_cost, null);
  assert.equal(without.body.list[0].after.owner_price, 9900);
  const only = await call(priceRaise.onRequestPost, 'housekeeping/price-raise', { ...NO_GRANT, method: 'POST', body: { ...body, ownerPct: null } });
  assert.equal(only.status, 403, only.text);
  const granted = await call(priceRaise.onRequestPost, 'housekeeping/price-raise', { ...GRANT, method: 'POST', body });
  assert.ok(granted.body.list[0].after.internal_cost > PAY);
});

test('an imported sheet cannot set cleaner pay without the grant', async () => {
  const env = { TX: { unsafe: async () => [] } };
  const rows = [{ Code: 'zz-basic', 'Owner price (RM)': '95', 'Internal cost (RM)': '0' }, { Code: 'zz-fix', 'Internal cost (RM)': '1' }];
  const prices = new Map(PRICES.map(p => [p.item_id, [p]]));
  const plan = planImport(rows, ITEMS, prices, '2099-01-01', await priceGrids(env), domain => domain === 'cleaning');
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.prices.map(p => p.set.rows), [[{ layout: 'all', ownerPrice: 9500 }], [{ layout: 'all', ownerPrice: OWNER, internalCost: 100 }]]);
});

test('price list history: internal cost only with the grant', () => {
  const state = { code: 'ZZ', rows: [{ layout: 'all', ownerPrice: OWNER, internalCost: PAY }] };
  const reader = areas => ({ role: 'operations_staff', levels: areas });
  assert.deepEqual(historyView(reader({ finance: 'full' }), 'service_items', 'service_item.prices', state).rows, [{ layout: 'all', ownerPrice: OWNER }]);
  assert.equal(historyView(reader({ cleaningPay: 'view' }), 'service_items', 'service_item.prices', state).rows[0].internalCost, PAY);
});

test('cancelling a scheduled unit price that changes the pay needs the grant', async () => {
  const cancel = (who, scheduledPay) => {
    const sent = [];
    return call(unitPrices.onRequestDelete, 'housekeeping/unit-prices?unitId=zz-unit&itemId=zz-basic&effectiveFrom=2099-01-01', { ...who, method: 'DELETE', sent,
      answer: sql => (/effective_from = \?|effective_from = \$/.test(sql) && /SELECT/.test(sql) ? [{ ...OWN, internal_cost: scheduledPay }] : undefined) })
      .then(res => ({ status: res.status, text: res.text, deleted: sent.some(s => /DELETE FROM unit_service_prices/.test(s.sql)) }));
  };
  const refused = await cancel(NO_GRANT, 5555);
  assert.equal(refused.status, 403, refused.text);
  assert.ok(!refused.deleted && !refused.text.includes('5555'));
  for (const [who, pay] of [[NO_GRANT, PAY], [GRANT, 5555], [BOSS, 5555]]) {
    const done = await cancel(who, pay);
    assert.equal(done.status, 200, done.text);
    assert.ok(done.deleted);
  }
});

test('starting prices by bed without pay is refused while pay is set by layout', () => {
  const byBed = { by_bed: 1 }, layoutRow = { ...PRICES[0], layout: 'studio' };
  const set = { effectiveFrom: '2026-06-01', note: null, rows: [{ layout: 'beds:1', ownerPrice: OWNER, internalCost: 0 }] };
  const silent = keepStoredCost(set);
  assert.equal(wouldDropPay(byBed, [layoutRow], silent, 'count'), true);
  assert.equal(wouldDropPay(byBed, [layoutRow], set, 'count'), false);
  assert.equal(wouldDropPay(byBed, [layoutRow, { ...layoutRow, layout: 'beds:2', effective_from: '2026-05-01' }], silent, 'count'), false);
  assert.equal(wouldDropPay(byBed, [], silent, 'count'), false);
  assert.equal(wouldDropPay({ by_bed: 0 }, [layoutRow], silent, 'count'), false);
});

test('history: the percent the pay changed by follows the grant too', () => {
  const state = { ownerBasisPoints: 500, internalBasisPoints: 700 };
  const reader = levels => ({ role: 'operations_staff', levels });
  assert.deepEqual(historyView(reader({}), 'service_items', 'service_item.price_raise', state), { ownerBasisPoints: 500 });
  assert.deepEqual(historyView(reader({ cleaningPay: 'view' }), 'service_items', 'service_item.price_raise', state), state);
});
