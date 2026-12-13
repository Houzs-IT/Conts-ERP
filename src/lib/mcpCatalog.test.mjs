// node --test src/lib/mcpCatalog.test.mjs. The AI Connector's write catalog (owner, 13 Dec 2026): the ratchet (every
// write route under functions/api has exactly one catalog entry; a new route without one fails CI), the fence over
// the catalog, and propose_change / confirm_action per tier against a stand-in ERP (functions/_lib/mcpCatalog.ts,
// mcpChange.ts, mcpActions.ts), plus migration 0475 on real SQL (PGlite). Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import fs from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const A = await import('../../functions/_lib/mcpActions.ts');
const { build } = await import('../../scripts/gen-api-routes.mjs');

const NOW = Date.parse('2026-12-13T02:00:00Z');

/* ---------- the ratchet ---------- */

test('ratchet: every write route under functions/api has exactly one catalog entry, and every entry a route', () => {
  const { writes } = build();
  const key = e => `${e.method} ${e.path}`;
  const entries = new Map();
  for (const e of C.CATALOG) {
    assert.ok(!entries.has(key(e)), `two catalog entries for ${key(e)}`);
    entries.set(key(e), e);
  }
  const catchAll = writes.filter(w => w.method === 'ANY' && w.path !== '/api/:path*').map(w => w.path.replace(/\/:\w+\*$/, '/'));
  const missing = [];
  for (const w of writes) {
    // The root catch-all only answers 404 for an unknown address.
    if (w.path === '/api/:path*') continue;
    if (w.method === 'ANY') {
      const prefix = w.path.replace(/\/:\w+\*$/, '/');
      if (!C.CATALOG.some(e => e.path.startsWith(prefix))) missing.push(`${w.path} (catch-all: list its writes)`);
      continue;
    }
    if (!entries.has(key(w))) missing.push(key(w));
  }
  assert.deepEqual(missing, [], `write routes with no entry in functions/_lib/mcpCatalogData.ts: add one each (tier, summary, body keys)\n${missing.join('\n')}`);
  const routes = new Set(writes.map(key));
  const stale = C.CATALOG.filter(e => !routes.has(key(e)) && !catchAll.some(p => e.path.startsWith(p))).map(key);
  assert.deepEqual(stale, [], 'catalog entries whose route is gone');
});

test('catalog entries are well formed', () => {
  const ids = new Set();
  for (const e of C.CATALOG) {
    assert.match(e.id, /^[a-z][a-z0-9_]{2,60}$/, e.id);
    assert.ok(!ids.has(e.id), `duplicate id ${e.id}`);
    ids.add(e.id);
    assert.ok(C.isWriteModule(e.module), `${e.id}: module ${e.module}`);
    assert.ok(['normal', 'high', 'excluded'].includes(e.tier), e.id);
    assert.ok(e.summary && e.summary.length <= 120, `${e.id}: summary`);
    assert.ok(Array.isArray(e.body) || e.body === 'any' || e.body === 'list', `${e.id}: body`);
    if (e.tier === 'excluded') assert.ok(e.reason, `${e.id}: an excluded entry says why`);
    else assert.ok(e.read === null || (typeof e.read === 'string' && e.read.startsWith('/api/')), `${e.id}: read`);
    for (const k of Object.keys(e.highWhen ?? {})) assert.ok(Array.isArray(e.body) && e.body.includes(k), `${e.id}: highWhen ${k} is a body key`);
  }
  // The brief's tiers, spot-checked: deletes and cancels, money, access, sending outside are high; sign-in, webhooks,
  // cron, the connector itself and uploads are excluded.
  const at = (m, p) => C.CATALOG.find(e => e.method === m && e.path === p)?.tier;
  assert.equal(at('DELETE', '/api/maintenance/issues/:id'), 'high');
  assert.equal(at('POST', '/api/meetings/meetings/:id/cancel'), 'high');
  assert.equal(at('POST', '/api/messages'), 'high');
  assert.equal(at('POST', '/api/reviews/:id/reply'), 'high');
  for (const e of C.CATALOG.filter(x => /^\/api\/(auth|mcp|ai-connector|cron|webhooks|demo)\b/.test(x.path))) assert.equal(e.tier, 'excluded', e.path);
  for (const e of C.CATALOG.filter(x => /\/(payouts|refunds?)(\/|$)/.test(x.path))) assert.notEqual(e.tier, 'normal', e.path);
});

test('counts per module (for the pull request)', () => {
  const rows = C.WRITE_MODULES.map(m => {
    const of = t => C.CATALOG.filter(e => e.module === m && e.tier === t).length;
    return { module: m, total: C.CATALOG.filter(e => e.module === m).length, normal: of('normal'), high: of('high'), excluded: of('excluded') };
  });
  const sum = rows.reduce((a, r) => a + r.total, 0);
  assert.equal(sum, C.CATALOG.length);
  console.log(JSON.stringify({ total: sum, rows }));
});

test('named wrappers: each names a catalog entry that is not excluded, with only its fields', () => {
  assert.ok(X.NAMED.length >= 10);
  for (const w of X.NAMED) {
    const e = C.catalogEntry(w.entry);
    assert.ok(e && e.tier !== 'excluded', w.name);
    const params = C.paramNames(e.path);
    for (const [k, a] of Object.entries(w.args)) {
      if (a.target) assert.ok(params.includes(a.target), `${w.name}: target ${a.target}`);
      else assert.ok(Array.isArray(e.body) && e.body.includes(a.key ?? k), `${w.name}: ${k} is not a field of ${e.id}`);
    }
    for (const r of w.required) assert.ok(r in w.args, `${w.name}: required ${r}`);
  }
  assert.deepEqual(X.namedToChange(X.NAMED.find(w => w.name === 'propose_reservation_status'), { reservation_id: 'ZZTEST-R1', state: 'checked_in' }),
    { action_id: 'reservation_status', target: { id: 'ZZTEST-R1' }, changes: { state: 'checked_in' } });
});

test('tool annotations: reads read-only; proposals not destructive; confirm_action destructive', async () => {
  const T = Object.fromEntries(X.CHANGE_TOOLS.map(t => [t.name, t.annotations]));
  assert.equal(T.list_write_actions.readOnlyHint, true);
  assert.equal(T.propose_change.readOnlyHint, false);
  assert.equal(T.propose_change.destructiveHint, false);
  assert.equal(T.propose_guest_message.openWorldHint, true, 'it sends outside the company');
  assert.equal(T.propose_cleaning_assign.openWorldHint, false);
  // mcpActionTools.ts imports the whole route table, so its confirm_action definition is read as source here.
  const src = fs.readFileSync(new URL('../../functions/_lib/mcpActionTools.ts', import.meta.url), 'utf8');
  const def = src.slice(src.indexOf("name: 'confirm_action'"), src.indexOf("name: 'cancel_action'"));
  assert.match(def, /annotations: \{ \.\.\.ACT, destructiveHint: true \}/);
  assert.match(def, /second_confirmation/);
});

/* ---------- the rules ---------- */

test('paths, tiers, bodies and the phrase', () => {
  const rs = C.catalogEntry('reservation_status');
  assert.equal(C.entryMatches(rs, 'patch', '/api/reservations/ZZTEST-R1'), true);
  for (const p of ['/api/reservations/../users', '/api/reservations/a/b', '/api/reservations/', '/api/reservations/..']) assert.equal(C.entryMatches(rs, 'PATCH', p), false, p);
  assert.equal(C.fillPath(rs.path, { id: 'a/b' }), '/api/reservations/a%2Fb');
  assert.equal(C.fillPath(rs.path, { id: '..' }), null);
  assert.equal(C.tierFor(rs, { state: 'checked_in' }), 'normal');
  assert.equal(C.tierFor(rs, { state: 'cancelled', reason: 'x' }), 'high');
  assert.equal(C.tierFor(C.catalogEntry('cleaning_job_update'), { amount: 100 }), 'high');
  assert.equal(C.bodyAllowed(rs, { state: 'x', reason: 'y' }), true);
  assert.equal(C.bodyAllowed(rs, { state: 'x', checkOut: '2026-12-20' }), false);
  assert.equal(C.bodyAllowed(rs, [1]), false);
  assert.equal(C.confirmPhrase(rs, 'ZZTESTHM1', { state: 'cancelled' }), 'CANCEL RESERVATION ZZTESTHM1');
  assert.equal(C.confirmPhrase(C.catalogEntry('maintenance_issues_delete'), 'ZZTEST leak'), 'DELETE ISSUE ZZTEST LEAK');
  assert.equal(C.confirmPhrase(C.catalogEntry('meetings_meetings_cancel'), 'ZZTEST sync'), 'CANCEL MEETING ZZTEST SYNC');
  assert.equal(C.samePhrase('  cancel reservation   zztesthm1 ', 'CANCEL RESERVATION ZZTESTHM1'), true);
  assert.equal(C.samePhrase('CANCEL RESERVATION ZZTESTHM2', 'CANCEL RESERVATION ZZTESTHM1'), false);
});

test('the fence admits exactly the entry the permit names, its address, its body keys and query keys', () => {
  const permit = { userId: 'u1', entryId: 'reservation_status', method: 'PATCH', path: '/api/reservations/ZZTEST-R1', exp: NOW + 60_000 };
  const base = { method: 'PATCH', path: '/api/reservations/ZZTEST-R1', innerOk: true, actionId: 'mcpx_zztest0000000000001', permit, userId: 'u1', now: NOW, body: { state: 'checked_in' } };
  assert.equal(A.connectorDecision(base), 'write');
  assert.equal(A.connectorDecision({ ...base, body: { state: 'checked_in', staffNotes: 'x' } }), 'refuse', 'a key the entry does not take');
  assert.equal(A.connectorDecision({ ...base, body: A.UNREADABLE_BODY }), 'refuse', 'not JSON');
  assert.equal(A.connectorDecision({ ...base, path: '/api/reservations/ZZTEST-R2' }), 'refuse', 'another record');
  assert.equal(A.connectorDecision({ ...base, path: '/api/reservations/ZZTEST-R1?x=1' }), 'refuse', 'a query the entry does not read');
  assert.equal(A.connectorDecision({ ...base, method: 'DELETE' }), 'refuse');
  assert.equal(A.connectorDecision({ ...base, permit: { ...permit, entryId: 'auth_login' } }), 'refuse');
  // An excluded entry is never admitted, even with a permit naming it.
  const ex = C.CATALOG.find(e => e.tier === 'excluded' && !e.internal && !C.paramNames(e.path).length);
  assert.equal(A.connectorDecision({ ...base, method: ex.method, path: ex.path, body: undefined, permit: { ...permit, entryId: ex.id, method: ex.method, path: ex.path } }), 'refuse', ex.id);
  // Query keys: only the entry's own, and only the ones the permit carries.
  const as = { userId: 'u1', entryId: 'housekeeping_tasks_assign', method: 'POST', path: '/api/housekeeping/tasks/ZZTEST-T1/assign?force=1', exp: NOW + 60_000 };
  const ab = { ...base, method: 'POST', path: '/api/housekeeping/tasks/ZZTEST-T1/assign?force=1', permit: as, body: { cleanerIds: ['c1'] } };
  assert.equal(A.connectorDecision(ab), 'write');
  assert.equal(A.connectorDecision({ ...ab, path: '/api/housekeeping/tasks/ZZTEST-T1/assign' }), 'refuse', 'the query differs from the permit');
});

/* ---------- propose_change and confirm_action against a stand-in ERP ---------- */

const ALL_ON = { main: true, modules: Object.fromEntries(C.WRITE_MODULES.map(m => [m, true])), high: true };

/** A stand-in ERP: two companies' reservations (the person sees only company A's), the session middleware's gate
 *  (`can`), the route's own permission check (`routeRefuses`), and the pending-action store as mcp_pending_actions
 *  keeps it (single use, high-risk only once armed). */
function erp({ switches = ALL_ON, can = true, routeRefuses = false, doneToday = { normal: 0, high: 0 } } = {}) {
  const st = {
    reservations: {
      'ZZTEST-R1': { id: 'ZZTEST-R1', externalRef: 'ZZTESTHM1', company: 'A', state: 'confirmed', staffNotes: '', updatedAt: '2026-12-13T01:00:00Z' },
      'ZZTEST-R9': { id: 'ZZTEST-R9', externalRef: 'ZZTESTHM9', company: 'B', state: 'confirmed', staffNotes: '', updatedAt: '2026-12-13T01:00:00Z' },
    },
    pending: new Map(), writes: [], audits: [], n: 0,
  };
  const deps = {
    ready: async () => true,
    switches: async () => switches,
    can: async () => can,
    read: async (path) => {
      const m = /^\/api\/reservations\/([^/]+)$/.exec(path);
      const r = m && st.reservations[decodeURIComponent(m[1])];
      // Company scope: another company's record reads as not found, as the ERP answers it.
      if (!r || r.company !== 'A') return { ok: false, status: 404, message: 'Not found' };
      return { ok: true, status: 200, value: { ...r } };
    },
    createPending: async ({ tier, actionId, payload, summary }) => {
      const id = `mcpx_zztest${String(++st.n).padStart(16, '0')}`;
      st.pending.set(id, { kind: 'change', tier, actionId, payload, summary, used: false, armed: false });
      return { id, expiresAt: new Date(NOW + 600_000).toISOString() };
    },
    peekPending: async (id) => { const p = st.pending.get(id); return p && !p.used ? { kind: p.kind, tier: p.tier, armed: p.armed, actionId: p.actionId, payload: p.payload } : null; },
    arm: async (id) => { const p = st.pending.get(id); if (!p || p.used || p.armed || p.tier !== 'high') return false; p.armed = true; return true; },
    consumePending: async (id) => { const p = st.pending.get(id); if (!p || p.used || (p.tier === 'high' && !p.armed)) return null; p.used = true; return { id, kind: p.kind, payload: p.payload, summary: p.summary }; },
    finishPending: async (id, outcome) => { st.pending.get(id).outcome = outcome; },
    confirmedToday: async () => {
      const used = [...st.pending.values()].filter(p => p.used);
      return { normal: doneToday.normal + used.filter(p => p.tier !== 'high').length, high: doneToday.high + used.filter(p => p.tier === 'high').length };
    },
    write: async (cid, req) => {
      st.writes.push({ cid, ...req });
      if (routeRefuses) return { status: 403, body: { error: { code: 'FORBIDDEN', message: 'Your access to Reservations is view only.' } } };
      const id = decodeURIComponent(req.path.split('/')[3]);
      Object.assign(st.reservations[id], req.body, { updatedAt: '2026-12-13T02:00:01Z' });
      return { status: 200, body: { ok: true } };
    },
    audit: async (row) => { st.audits.push(row); },
  };
  return { st, deps };
}

const propose = (d, changes, id = 'ZZTEST-R1') => X.proposeChange(d, { action_id: 'reservation_status', target: id, changes });

test('switch off: propose_change refuses and names the switch', async () => {
  const off = erp({ switches: { ...ALL_ON, modules: { ...ALL_ON.modules, reservations: false } } });
  const r = await propose(off.deps, { state: 'checked_in' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 403);
  assert.match(r.message, /"Reservations and guests" under AI write actions/);
  assert.equal(off.st.pending.size, 0);
  const main = await propose(erp({ switches: { ...ALL_ON, main: false } }).deps, { state: 'checked_in' });
  assert.match(main.message, /"Allow AI actions"/);
  // A high-risk change needs the high-risk switch too; a normal one of the same module does not.
  const noHigh = erp({ switches: { ...ALL_ON, high: false } });
  assert.match((await propose(noHigh.deps, { state: 'cancelled', reason: 'x' })).message, /High-risk actions/);
  assert.equal((await propose(noHigh.deps, { state: 'checked_in' })).ok, true);
});

test('normal: propose writes nothing; confirm runs once; a second confirm is refused', async () => {
  const { st, deps } = erp();
  const p = await propose(deps, { state: 'checked_in' });
  assert.equal(p.ok, true);
  assert.equal(p.body.tier, 'normal');
  assert.match(p.body.summary, /state: confirmed -> checked_in/);
  assert.equal(st.writes.length, 0, 'propose writes no business data');
  assert.equal(st.reservations['ZZTEST-R1'].state, 'confirmed');
  const c = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(c.ok, true, c.message);
  assert.equal(st.writes.length, 1);
  assert.deepEqual(st.writes[0], { cid: p.body.confirmationId, entryId: 'reservation_status', method: 'PATCH', path: '/api/reservations/ZZTEST-R1', body: { state: 'checked_in' } });
  assert.equal(st.reservations['ZZTEST-R1'].state, 'checked_in');
  const again = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(again, null, 'claimed: not open any more (confirm_action answers "not open")');
  assert.equal(st.writes.length, 1);
});

test('audit: one row with who-agnostic before / after, the confirmationId, the action and via ai_connector', async () => {
  const { st, deps } = erp();
  const p = await propose(deps, { state: 'checked_in' });
  await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(st.audits.length, 1);
  const a = st.audits[0];
  assert.equal(a.action, 'ai_connector.reservation_status');
  assert.equal(a.entityTable, 'reservations');
  assert.equal(a.entityId, 'ZZTEST-R1');
  assert.deepEqual(a.before, { state: 'confirmed' });
  assert.equal(a.after.state, 'checked_in');
  assert.equal(a.after.confirmationId, p.body.confirmationId);
  assert.equal(a.after.actionId, 'reservation_status');
  assert.equal(a.after.via, 'ai_connector');
});

test('stale: a record changed since the proposal is refused, nothing written', async () => {
  const { st, deps } = erp();
  const p = await propose(deps, { state: 'checked_in' });
  st.reservations['ZZTEST-R1'].updatedAt = '2026-12-13T01:30:00Z';
  const c = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(c.ok, false);
  assert.equal(c.status, 409);
  assert.match(c.message, /changed since this was proposed/);
  assert.equal(st.writes.length, 0);
});

test('another company\'s record and a person without the permission are refused', async () => {
  const { st, deps } = erp();
  const other = await propose(deps, { state: 'checked_in' }, 'ZZTEST-R9');
  assert.equal(other.ok, false);
  assert.match(other.message, /not found, or your account cannot see it/);
  const gate = await propose(erp({ can: false }).deps, { state: 'checked_in' });
  assert.equal(gate.ok, false);
  assert.equal(gate.status, 403);
  // The route's own check, run again as the person at confirm.
  const route = erp({ routeRefuses: true });
  const p = await propose(route.deps, { state: 'checked_in' });
  const c = await X.confirmChange(route.deps, p.body.confirmationId);
  assert.equal(c.ok, false);
  assert.equal(c.status, 403);
  assert.match(c.message, /refused it for your account/);
  assert.equal(route.st.audits.length, 0);
  assert.equal(st.pending.size, 0);
});

test('fields the entry does not take are refused at propose', async () => {
  const r = await propose(erp().deps, { state: 'checked_in', checkOut: '2026-12-31' });
  assert.equal(r.ok, false);
  assert.match(r.message, /only these fields: state, status, reason/);
  const ex = await X.proposeChange(erp().deps, { action_id: 'supply_chain_engine_session' });
  assert.equal(ex.ok, false);
  assert.match(ex.message, /Not available through the AI Connector/);
});

test('high: the first confirm writes nothing and answers the phrase; a wrong phrase is refused; the right one runs', async () => {
  const { st, deps } = erp();
  const p = await propose(deps, { state: 'cancelled', reason: 'ZZTEST duplicate' });
  assert.equal(p.body.tier, 'high');
  const first = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(first.ok, true);
  assert.equal(first.body.done, false);
  assert.equal(first.body.phrase, 'CANCEL RESERVATION ZZTESTHM1');
  assert.equal(st.writes.length, 0);
  const wrong = await X.confirmChange(deps, p.body.confirmationId, 'CANCEL RESERVATION ZZTESTHM9');
  assert.equal(wrong.ok, false);
  assert.equal(wrong.status, 400);
  assert.equal(st.writes.length, 0);
  const none = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(none.ok, false, 'armed: a confirm without the phrase does not run it');
  const right = await X.confirmChange(deps, p.body.confirmationId, 'cancel reservation zztesthm1');
  assert.equal(right.ok, true, right.message);
  assert.equal(st.writes.length, 1);
  assert.equal(st.reservations['ZZTEST-R1'].state, 'cancelled');
});

test('daily limit: normal and high counted apart; hit -> refused', async () => {
  const full = erp({ doneToday: { normal: C.DAILY_LIMITS.normal, high: 0 } });
  const p = await propose(full.deps, { state: 'checked_in' });
  const c = await X.confirmChange(full.deps, p.body.confirmationId);
  assert.equal(c.ok, false);
  assert.equal(c.status, 429);
  assert.equal(full.st.writes.length, 0);
  const h = erp({ doneToday: { normal: C.DAILY_LIMITS.normal, high: C.DAILY_LIMITS.high } });
  const hp = await propose(h.deps, { state: 'cancelled', reason: 'x' });
  assert.equal((await X.confirmChange(h.deps, hp.body.confirmationId)).status, 429);
  assert.equal(C.DAILY_LIMITS.normal, 30);
  assert.equal(C.DAILY_LIMITS.high, 10);
  assert.equal(A.MAX_CONFIRMED_PER_DAY, C.DAILY_LIMITS.normal, 'the named actions use the same rule');
});

test('a switch turned off after the proposal stops the confirm too', async () => {
  const sw = { ...ALL_ON, modules: { ...ALL_ON.modules } };
  const { st, deps } = erp({ switches: sw });
  const p = await propose(deps, { state: 'checked_in' });
  sw.modules.reservations = false;
  const c = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(c.status, 403);
  assert.equal(st.writes.length, 0);
});

/* ---------- migration 0475 on real SQL ---------- */

test('migration 0475 on real SQL: change proposals, arming, single use, per-tier counts, and the audit source', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec('CREATE SCHEMA pos; SET search_path = pos, public;');
  await db.exec('CREATE TABLE users (id TEXT PRIMARY KEY)');
  await db.exec("INSERT INTO users VALUES ('u1')");
  const strip = (f) => fs.readFileSync(new URL(`../../migrations-pg/${f}`, import.meta.url), 'utf8')
    .split('\n').filter(l => !/^\s*(set local|select demo\.sync|GRANT |ALTER TABLE .* OWNER TO)/i.test(l)).join('\n');
  await db.exec(strip('0380_mcp_pending_actions.sql'));
  await db.exec(strip('0396_mcp_write_actions.sql'));
  const q = async (sql, ...args) => { let i = 0; return (await db.query(sql.replace(/\?/g, () => `$${++i}`), args)).rows; };
  const iso = (t) => new Date(t).toISOString();
  await assert.rejects(() => q(A.PENDING_SQL.insert, 'x0', 't1', 'u1', 'change', '{}', 's', iso(NOW), iso(NOW + 1e6)), /check/i, 'before 0475');
  // The trigger function writes to pos.audit_log and masks with pos.audit_mask (0473); a minimal stand-in of both.
  await db.exec(`CREATE TABLE audit_log (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id TEXT, actor_label TEXT NOT NULL, action TEXT NOT NULL,
    entity_table TEXT NOT NULL, entity_id TEXT NOT NULL, before_state TEXT, after_state TEXT, source TEXT NOT NULL DEFAULT 'web', occurred_at TEXT NOT NULL, on_behalf_of TEXT);
    CREATE FUNCTION pos.audit_mask(j jsonb) RETURNS jsonb LANGUAGE sql AS 'select j';`);
  // 0378's AI apps table, as 0475 adds the registration throttle's column to it.
  await db.exec('CREATE TABLE mcp_oauth_clients (client_id TEXT PRIMARY KEY, client_name TEXT, redirect_uris TEXT NOT NULL, created_at TEXT NOT NULL)');
  await db.exec(strip('0475_mcp_write_catalog.sql'));
  await db.exec("INSERT INTO mcp_oauth_clients VALUES ('c1', 'ZZTEST', '[]', '2026-12-14T00:00:00Z')");
  await q('UPDATE mcp_oauth_clients SET registered_ip_hash = ? WHERE client_id = ?', 'h1', 'c1');
  await db.exec(strip('0475_mcp_write_catalog.sql')); // RE-RUN: safe

  const ins = (id, tier) => q(A.PENDING_SQL.insertChange, id, 't1', 'u1', '{"phrase":"X"}', 's', iso(NOW), iso(NOW + A.ACTION_TTL_MS), tier, 'reservation_status');
  await ins('n1', 'normal');
  await ins('h1', 'high');
  await assert.rejects(() => ins('bad', 'extreme'), /check/i);
  const now = iso(NOW + 1000);
  assert.deepEqual((await q(A.PENDING_SQL.peekFull, 'h1', 't1', 'u1', now)).map(r => [r.kind, r.tier, r.armed_at, r.action_id]), [['change', 'high', null, 'reservation_status']]);
  assert.equal((await q(A.PENDING_SQL.consumeChange, now, 'h1', 't1', 'u1', now)).length, 0, 'high: not before it is armed');
  assert.equal((await q(A.PENDING_SQL.arm, now, 'h1', 't9', 'u1', now)).length, 0, 'another connection cannot arm it');
  assert.equal((await q(A.PENDING_SQL.arm, now, 'h1', 't1', 'u1', now)).length, 1);
  assert.equal((await q(A.PENDING_SQL.arm, now, 'h1', 't1', 'u1', now)).length, 0, 'armed once');
  assert.equal((await q(A.PENDING_SQL.arm, now, 'n1', 't1', 'u1', now)).length, 0, 'a normal one is never armed');
  assert.equal((await q(A.PENDING_SQL.consumeChange, now, 'h1', 't1', 'u1', now)).length, 1);
  assert.equal((await q(A.PENDING_SQL.consumeChange, now, 'h1', 't1', 'u1', now)).length, 0, 'single use');
  assert.equal((await q(A.PENDING_SQL.consumeChange, now, 'n1', 't1', 'u1', iso(NOW + A.ACTION_TTL_MS + 1))).length, 0, 'lapsed');
  assert.equal((await q(A.PENDING_SQL.consumeChange, now, 'n1', 't1', 'u1', now)).length, 1);
  // The older named actions count as normal.
  await q(A.PENDING_SQL.insert, 'm1', 't1', 'u1', 'meeting', '{}', 's', iso(NOW), iso(NOW + A.ACTION_TTL_MS));
  await q(A.PENDING_SQL.consume, now, 'm1', 't1', 'u1', now);
  assert.deepEqual((await q(A.PENDING_SQL.countDayTiers, 'u1', iso(NOW - 1000)))[0], { normal: 2, high: 1 });

  // Row triggers: a write stamped with app.via says so; the others stay 'row' (a person) and 'system' (no one).
  await db.exec(`CREATE TABLE zztest_things (id TEXT PRIMARY KEY, label TEXT);
    CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON pos.zztest_things FOR EACH ROW EXECUTE FUNCTION pos.audit_row_change('zztest_things', 'id');`);
  await db.exec(`BEGIN; SELECT set_config('app.actor_id', 'u1', true), set_config('app.actor_label', 'ZZTEST Person', true), set_config('app.via', 'ai_connector', true);
    INSERT INTO zztest_things VALUES ('z1', 'a'); COMMIT;`);
  await db.exec(`BEGIN; SELECT set_config('app.actor_id', 'u1', true), set_config('app.actor_label', 'ZZTEST Person', true), set_config('app.via', '', true);
    UPDATE zztest_things SET label = 'b' WHERE id = 'z1'; COMMIT;`);
  await db.exec(`INSERT INTO zztest_things VALUES ('z2', 'c')`);
  // Imports (live test, 14 Dec 2026): by System (a webhook, the worker) and by the person who ran one.
  await db.exec(`BEGIN; SELECT set_config('app.actor_id', '', true), set_config('app.actor_label', 'System', true), set_config('app.via', 'import', true);
    INSERT INTO zztest_things VALUES ('z3', 'd'); COMMIT;`);
  await db.exec(`BEGIN; SELECT set_config('app.actor_id', 'u1', true), set_config('app.actor_label', 'ZZTEST Person', true), set_config('app.via', 'import', true);
    UPDATE zztest_things SET label = 'e' WHERE id = 'z3'; COMMIT;`);
  const rows = (await db.query('SELECT entity_id, action, source, actor_id, actor_label, before_state, after_state FROM audit_log ORDER BY id')).rows;
  assert.deepEqual(rows.map(r => [r.entity_id, r.action, r.source]), [['z1', 'zztest_things.insert', 'ai_connector'], ['z1', 'zztest_things.update', 'row'], ['z2', 'zztest_things.insert', 'system'], ['z3', 'zztest_things.insert', 'import'], ['z3', 'zztest_things.update', 'import']]);
  assert.deepEqual([rows[3].actor_id, rows[3].actor_label], [null, 'System']);
  assert.deepEqual([rows[4].actor_id, rows[4].actor_label], ['u1', 'ZZTEST Person']);
  assert.deepEqual(JSON.parse(rows[1].before_state), { label: 'a' });
  assert.deepEqual(JSON.parse(rows[1].after_state), { label: 'b' });
  await db.close();
});
