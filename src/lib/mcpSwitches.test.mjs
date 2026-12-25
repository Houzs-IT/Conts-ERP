// node --test src/lib/mcpSwitches.test.mjs. The AI action switches on System > AI Connector (owner, 14 Dec 2026; the
// IT Hub's docs/ai-connector-page-spec.md): Turn all on / off and the single switch, each ONE transaction with its
// audit rows, `expected` and the 409, who may call it, and the Change history page.
// The store is an in-memory stand-in whose transaction undoes every write when the work throws, the way Postgres does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const S = await import('../../functions/_lib/mcpSwitches.ts');
const { HIGH_SWITCH_KEY, moduleSwitchKey } = await import('../../functions/_lib/mcpCatalog.ts');
const { CATALOG } = await import('../../functions/_lib/mcpCatalogData.ts');

const ERP = 'https://erp.example';
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin', origin: ERP };
const READY = { actions: true, named: true, catalog: true };
const ALL = S.availableSwitches(READY).map(s => s.key);
const sorted = keys => [...keys].sort();

function fakeStore({ on = [], failAudit = false, failWriteAt = -1 } = {}) {
  const settings = new Map(on.map(k => [k, '1']));
  const auditRows = [];
  let transactions = 0, writes = 0, locks = 0;
  const store = {
    async transaction(fn) {
      transactions++;
      const before = new Map(settings), auditBefore = auditRows.length;
      try {
        return await fn({
          lock: async () => { locks++; },
          readOn: async keys => new Set(keys.filter(k => settings.get(k) === '1')),
          write: async (key, value) => {
            if (writes++ === failWriteAt) throw new Error('forced write failure');
            settings.set(key, value ? '1' : '0');
          },
          audit: async row => { if (failAudit) throw new Error('audit_log insert failed'); auditRows.push(row); },
        });
      } catch (e) {
        settings.clear(); for (const [k, v] of before) settings.set(k, v);
        auditRows.length = auditBefore;
        throw e;
      }
    },
  };
  const onKeys = () => sorted([...settings].filter(([, v]) => v === '1').map(([k]) => k));
  return { store, settings, auditRows, onKeys, stats: () => ({ transactions, locks }) };
}

function deps(fake, { admin = true, viaConnector = false } = {}) {
  return {
    viaConnector,
    gate: async () => (admin ? null : S.failJson('FORBIDDEN', 'Only management can manage the AI Connector.', 403)),
    readiness: async () => READY,
    store: () => fake.store,
    state: async () => S.actionsState(READY, new Set(fake.onKeys())),
  };
}

const post = (body, headers = SAME_ORIGIN) => new Request(`${ERP}/api/ai-connector/admin/settings/all`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const offKeysOf = on => ALL.filter(k => !on.includes(k));

test('the page rows: main switch, the named actions, every module, then High-risk actions last', () => {
  const state = S.actionsState(READY, new Set());
  assert.equal(state.list.at(-1).key, HIGH_SWITCH_KEY);
  assert.equal(state.list.at(-1).isHighRisk, true);
  assert.equal(state.list.at(-1).name, 'High-risk actions');
  assert.ok(state.list.every(r => r.name && r.changes && r.needs), 'every row has its name, what it changes and the permission it needs');
  assert.equal(state.list.filter(r => r.isHighRisk).length, 1);
  assert.equal(state.confirmMinutes, 10);
  assert.ok(!('perDay' in state) && !('perDayHigh' in state), 'no daily ceiling on actions to state (25 Dec 2026)');
  assert.equal(S.switchName('mcp.actionsEnabled'), 'Allow AI actions');
  assert.equal(S.switchName(moduleSwitchKey('finance')), 'Finance');
  assert.match(S.moduleNeedsText('hr'), /^Employees \(Edit\)/);
  // A group whose database update is missing is not offered.
  assert.deepEqual(S.availableSwitches({ actions: false, named: true, catalog: true }), []);
  assert.ok(!S.availableSwitches({ actions: true, named: false, catalog: true }).some(s => s.key.startsWith('mcp.action.')));
});

test('turn all on: every switch in ONE transaction, one audit row per switch that changed', async () => {
  const on = [moduleSwitchKey('meetings')];
  const fake = fakeStore({ on });
  const res = await S.switchesAllRoute(post({ enabled: true, expected: offKeysOf(on) }), deps(fake));
  assert.equal(res.status, 200);
  const reply = await res.json();
  assert.deepEqual(fake.stats(), { transactions: 1, locks: 1 });
  assert.deepEqual(fake.onKeys(), sorted(ALL));
  assert.deepEqual(sorted(reply.changed), sorted(offKeysOf(on)));
  assert.deepEqual(sorted(fake.auditRows.map(r => r.key)), sorted(offKeysOf(on)), 'the switch already on writes no row');
  assert.ok(fake.auditRows.every(r => r.before === false && r.after === true && r.note === 'Turn all on'));
  assert.equal(reply.actions.enabled, true);
  assert.ok(reply.actions.list.every(r => r.enabled));
});

test('turn all off: every switch off, high-risk included', async () => {
  const on = ['mcp.actionsEnabled', HIGH_SWITCH_KEY, moduleSwitchKey('finance'), 'mcp.action.note'];
  const fake = fakeStore({ on });
  const res = await S.switchesAllRoute(post({ enabled: false, expected: on }), deps(fake));
  assert.equal(res.status, 200);
  assert.deepEqual(fake.onKeys(), []);
  assert.deepEqual(sorted(fake.auditRows.map(r => r.key)), sorted(on));
  assert.ok(fake.auditRows.every(r => r.before === true && r.after === false && r.note === 'Turn all off'));
});

test('idempotent: nothing to change writes nothing and no audit rows', async () => {
  const allOn = fakeStore({ on: ALL });
  const r1 = await (await S.switchesAllRoute(post({ enabled: true, expected: [] }), deps(allOn))).json();
  assert.deepEqual(r1.changed, []);
  assert.equal(allOn.auditRows.length, 0);
  const allOff = fakeStore();
  const r2 = await (await S.switchesAllRoute(post({ enabled: false, expected: [] }), deps(allOff))).json();
  assert.deepEqual(r2.changed, []);
  assert.equal(allOff.auditRows.length, 0);
  assert.equal(allOff.settings.size, 0);
});

test('expected that is not what would change: 409, nothing changes', async () => {
  const fake = fakeStore({ on: [HIGH_SWITCH_KEY] });
  const shown = ALL; // the dialog listed High-risk actions too, but someone turned it on since
  const res = await S.switchesAllRoute(post({ enabled: true, expected: shown }), deps(fake));
  assert.equal(res.status, 409);
  const reply = await res.json();
  assert.equal(reply.error.code, 'SWITCHES_CHANGED');
  assert.equal(reply.error.message, 'The switches changed since you opened this. Check the list again.');
  assert.deepEqual(sorted(reply.wouldChange), sorted(offKeysOf([HIGH_SWITCH_KEY])));
  assert.deepEqual(fake.onKeys(), [HIGH_SWITCH_KEY]);
  assert.equal(fake.auditRows.length, 0);
  // A shorter list (a switch turned off since) is refused the same way.
  const fewer = await S.switchesAllRoute(post({ enabled: true, expected: offKeysOf([HIGH_SWITCH_KEY]).slice(1) }), deps(fake));
  assert.equal(fewer.status, 409);
});

test('atomic: a failure part way leaves every switch as it was', async () => {
  const fake = fakeStore({ failWriteAt: 3 });
  await assert.rejects(S.switchesAllRoute(post({ enabled: true, expected: ALL }), deps(fake)), /forced write failure/);
  assert.deepEqual(fake.onKeys(), []);
  assert.equal(fake.auditRows.length, 0);
});

test('audit rows are in the same transaction: a failed audit row leaves every switch unchanged', async () => {
  const fake = fakeStore({ on: [moduleSwitchKey('hr')], failAudit: true });
  await assert.rejects(S.switchesAllRoute(post({ enabled: true, expected: offKeysOf([moduleSwitchKey('hr')]) }), deps(fake)), /audit_log insert failed/);
  assert.deepEqual(fake.onKeys(), [moduleSwitchKey('hr')]);
  // The single switch: the same transaction and the same rollback.
  await assert.rejects(S.setSwitches(fake.store, { keys: ['mcp.actionsEnabled'], enabled: true, expected: null, note: null }), /audit_log insert failed/);
  assert.deepEqual(fake.onKeys(), [moduleSwitchKey('hr')]);
});

test('single switch: one audit row when it changes, none when it is already so', async () => {
  const fake = fakeStore();
  const one = await S.setSwitches(fake.store, { keys: [HIGH_SWITCH_KEY], enabled: true, expected: null, note: null });
  assert.deepEqual(one.changed, [{ key: HIGH_SWITCH_KEY, before: false, after: true }]);
  assert.deepEqual(fake.auditRows, [{ key: HIGH_SWITCH_KEY, before: false, after: true, note: null }]);
  const again = await S.setSwitches(fake.store, { keys: [HIGH_SWITCH_KEY], enabled: true, expected: null, note: null });
  assert.deepEqual(again.changed, []);
  assert.equal(fake.auditRows.length, 1);
  await assert.rejects(S.setSwitches(fake.store, { keys: ['settings.anything'], enabled: true, expected: null, note: null }), /Unknown AI action switch/);
});

test('permission: only who may change a single switch (management)', async () => {
  const fake = fakeStore();
  const res = await S.switchesAllRoute(post({ enabled: true, expected: ALL }), deps(fake, { admin: false }));
  assert.equal(res.status, 403);
  assert.deepEqual(fake.stats(), { transactions: 0, locks: 0 });
});

test('a connector token, its headers or a request it set off are refused', async () => {
  const fake = fakeStore();
  for (const [headers, via] of [
    [{ ...SAME_ORIGIN, authorization: 'Bearer ctmcp_abc' }, false],
    [{ ...SAME_ORIGIN, 'x-conts-mcp-inner': 'x' }, false],
    [{ ...SAME_ORIGIN, 'x-conts-mcp-action': 'mcpx_1' }, false],
    [SAME_ORIGIN, true],
  ]) {
    const res = await S.switchesAllRoute(post({ enabled: true, expected: ALL }, headers), deps(fake, { viaConnector: via }));
    assert.equal(res.status, 403);
    assert.match((await res.json()).error.message, /never through the AI/);
  }
  assert.deepEqual(fake.onKeys(), []);
  assert.equal(fake.stats().transactions, 0);
});

test('another origin is refused; the ERP\'s own page is not', async () => {
  const fake = fakeStore();
  for (const headers of [{ 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example' }, {}]) {
    const res = await S.switchesAllRoute(post({ enabled: true, expected: ALL }, headers), deps(fake));
    assert.equal(res.status, 403);
  }
  assert.deepEqual(fake.onKeys(), []);
  assert.equal((await S.switchesAllRoute(post({ enabled: true, expected: ALL }, { origin: ERP }), deps(fake))).status, 200);
});

test('a bad body is refused before anything is read', async () => {
  const fake = fakeStore();
  for (const body of [{ enabled: 'yes', expected: [] }, { enabled: true }, { enabled: true, expected: [1] }]) {
    assert.equal((await S.switchesAllRoute(post(body), deps(fake))).status, 422);
  }
  assert.equal(fake.stats().transactions, 0);
});

test('the route is excluded from the write catalog, and so is the single switch', () => {
  const all = CATALOG.find(e => e.path === '/api/ai-connector/admin/settings/all');
  const one = CATALOG.find(e => e.path === '/api/ai-connector/admin/settings');
  assert.equal(all?.tier, 'excluded');
  assert.equal(one?.tier, 'excluded');
  assert.ok(!all.internal?.length && !one.internal?.length);
});

test('Change history: page clamped, rows read newest first in both the new and the older formats', () => {
  assert.equal(S.historyPage(null), 1);
  assert.equal(S.historyPage('0'), 1);
  assert.equal(S.historyPage('-5'), 1);
  assert.equal(S.historyPage('abc'), 1);
  assert.equal(S.historyPage('2.7'), 2);
  assert.equal(S.historyPage('99999'), S.HISTORY_MAX_PAGE);
  assert.equal(S.HISTORY_PAGE_SIZE, 25);
  const at = new Date('2026-12-14T02:00:00Z');
  assert.deepEqual(S.historyChange({ id: 9, occurred_at: at, actor_label: 'ZZTEST Admin', entity_id: HIGH_SWITCH_KEY, before_state: { enabled: false }, after_state: { enabled: true, note: 'Turn all on' } }),
    { id: '9', at: at.toISOString(), by: 'ZZTEST Admin', key: HIGH_SWITCH_KEY, name: 'High-risk actions', before: false, after: true, note: 'Turn all on' });
  const old = S.historyChange({ id: 3, occurred_at: '2026-12-01T00:00:00Z', actor_label: 'ZZTEST Admin', entity_id: 'mcp.actionsEnabled', before_state: '{"actionsEnabled":true}', after_state: { actionsEnabled: false } });
  assert.deepEqual([old.name, old.before, old.after, old.note], ['Allow AI actions', true, false, '']);
});
