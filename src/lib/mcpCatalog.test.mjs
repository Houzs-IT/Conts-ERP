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
  // Security review round 2 (item A): no second confirmation, phrase or code in the tool, the instructions or any reply.
  assert.doesNotMatch(def, /second_confirmation|phrase/);
  assert.match(def, /never done from the chat/);
  const server = fs.readFileSync(new URL('../../functions/_lib/mcpServer.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(server, /second_confirmation|type the phrase/);
  assert.equal(C.confirmPhrase, undefined);
  assert.equal(C.samePhrase, undefined);
});

/* ---------- the rules ---------- */

test('paths, tiers and bodies', () => {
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
});

test('round 2, Conts: user accounts, access, security and approval settings, invites, reset links and bank accounts are excluded', () => {
  const tierOf = (m, p) => C.CATALOG.find(e => e.method === m && e.path === p)?.tier;
  for (const [m, p] of [
    ['POST', '/api/users'], ['PATCH', '/api/users/:id'], ['PUT', '/api/users/:id/access'], ['PUT', '/api/users/access'], ['PUT', '/api/users/:id/category-access'],
    ['POST', '/api/users/:id/security'], ['POST', '/api/users/:id/reset-link'], ['POST', '/api/users/:id/resend-invite'], ['PUT', '/api/users/org-chart'],
    ['PUT', '/api/settings'], ['PUT', '/api/maintenance/approval-rules'],
    ['POST', '/api/departments'], ['PATCH', '/api/departments/:id'], ['DELETE', '/api/departments/:id'], ['PUT', '/api/departments/:id/category-access'],
    ['POST', '/api/access-credentials'], ['PATCH', '/api/access-credentials/:id'], ['POST', '/api/housekeeping/cleaners/:id/access'],
    ['POST', '/api/maintenance/technicians/:id/access'], ['POST', '/api/employees/renovators/:id/access'],
    ['POST', '/api/owners/:id/invite'], ['POST', '/api/owners/:id/resend-invite'], ['POST', '/api/owners/:id/reset-email'],
    ['POST', '/api/owners/:id/accounts'], ['PATCH', '/api/owners/:id/accounts/:accountId'], ['DELETE', '/api/owners/:id/accounts/:accountId'],
    ['PATCH', '/api/units/:id/bank-account'], ['PUT', '/api/employees'], ['POST', '/api/ai-connector/approvals/:id'],
  ]) assert.equal(tierOf(m, p), 'excluded', `${m} ${p}`);
  for (const id of ['user_access_set', 'department_category_access_set']) assert.equal(C.catalogEntry(id)?.tier ?? 'excluded', 'excluded', id);
  // Money stays, only behind the person's own approval in the ERP (high tier).
  for (const [m, p] of [['POST', '/api/payouts'], ['PATCH', '/api/payouts'], ['POST', '/api/payouts/run'], ['POST', '/api/payment-vouchers'], ['PATCH', '/api/payment-vouchers/:id'],
    ['POST', '/api/reservations/:id/payments'], ['DELETE', '/api/reservations/:id/payments/:paymentId'], ['POST', '/api/reservations/mark-paid-out']]) assert.equal(tierOf(m, p), 'high', `${m} ${p}`);
  // Owners: never their bank or IC details through an AI app.
  for (const [m, p] of [['PATCH', '/api/owners/:id'], ['POST', '/api/owners']]) {
    const e = C.CATALOG.find(x => x.method === m && x.path === p);
    for (const k of ['bankName', 'accountHolder', 'bankAccount', 'accountNumber', 'ic']) assert.equal(e.body.includes(k), false, `${m} ${p} ${k}`);
  }
  // No entry that is not excluded takes a bank account (a utility account number for a unit is not a bank account).
  for (const e of C.CATALOG) if (e.tier !== 'excluded' && Array.isArray(e.body)) assert.equal(e.body.some(k => /bank|iban|accountHolder/i.test(k)), false, e.id);
});

test('round 2, item B: values in full, a value too large or binary refused with the reason', async () => {
  assert.equal(C.valueRefusal({ note: 'x'.repeat(C.MAX_VALUE_CHARS) }), null);
  assert.match(C.valueRefusal({ note: 'x'.repeat(C.MAX_VALUE_CHARS + 1) }), /note is 4001 characters long: over the 4000/);
  assert.match(C.valueRefusal({ note: 'ZZTEST\u0000bin' }), /not plain text/);
  assert.equal(C.MAX_VALUE_CHARS, 4000);
  const long = 'ZZTEST reason '.repeat(60); // 840 characters: was cut at 200
  const { deps } = erp();
  const p = await propose(deps, { state: 'cancelled', reason: long });
  assert.equal(p.ok, true, p.message);
  assert.ok(p.body.summary.includes(`reason: none -> ${long}`) || p.body.summary.includes(long), 'the whole value is shown');
  assert.doesNotMatch(p.body.summary, /…/);
  const big = await propose(erp().deps, { state: 'cancelled', reason: 'y'.repeat(4001) });
  assert.equal(big.ok, false);
  assert.match(big.message, /Not proposed: reason is 4001 characters long/);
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
    pending: new Map(), writes: [], audits: [], sent: [], n: 0,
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
      st.pending.set(id, { kind: 'change', tier, actionId, payload, summary, used: false, armed: false, user: 'u1', expiresAt: NOW + 600_000 });
      return { id, expiresAt: new Date(NOW + 600_000).toISOString() };
    },
    peekPending: async (id) => { const p = st.pending.get(id); return p && !p.used ? { kind: p.kind, tier: p.tier, armed: p.armed, actionId: p.actionId, payload: p.payload } : null; },
    arm: async (id) => { const p = st.pending.get(id); if (!p || p.used || p.armed || p.tier !== 'high') return null; p.armed = true; p.expiresAt = st.clock() + C.APPROVAL_TTL_MS; return new Date(p.expiresAt).toISOString(); },
    // As PENDING_SQL.consumeChange: a normal one only, the day's count in the same step.
    consumePending: async (id) => {
      const p = st.pending.get(id);
      if (!p || p.used || p.tier === 'high') return null;
      p.used = true;
      if ((await deps.confirmedToday()).normal > C.DAILY_LIMITS.normal) { p.used = false; return 'limit'; }
      return { id, kind: p.kind, payload: p.payload, summary: p.summary };
    },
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
    origin: 'https://zztest.example',
  };
  st.clock = () => NOW;
  /** The approval page's deps for one signed-in person (api/ai-connector/approvals/[id].ts): as PENDING_SQL.approveHigh. */
  const approval = (userId = 'u1') => ({
    switches: deps.switches, read: deps.read, write: deps.write, audit: deps.audit, finishPending: deps.finishPending,
    claim: async (id) => {
      const p = st.pending.get(id);
      if (!p || p.used || p.tier !== 'high' || !p.armed || p.user !== userId || p.expiresAt <= st.clock()) return null;
      // (named kinds are stored the same way: see the Connect rule test)
      p.used = true; // one SQL statement in the real store: nothing runs between the check and the claim
      if ((await deps.confirmedToday()).high > C.DAILY_LIMITS.high) { p.used = false; return 'limit'; }
      return { id, kind: p.kind, payload: p.payload, summary: p.summary, actionId: p.actionId };
    },
    runNamed: async (kind, id, payload) => { st.sent.push({ kind, id, payload }); return { ok: true, status: 200, message: `Sent ${kind}` }; },
    reject: async (id) => { const p = st.pending.get(id); if (!p || p.used || p.tier !== 'high' || !p.armed || p.user !== userId) return false; p.used = true; p.outcome = 'cancelled'; return true; },
  });
  return { st, deps, approval };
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

test('high (round 2, item A): confirm in the chat writes nothing, returns no secret, and says where to approve', async () => {
  const { st, deps } = erp();
  const p = await propose(deps, { state: 'cancelled', reason: 'ZZTEST duplicate' });
  assert.equal(p.body.tier, 'high');
  assert.match(p.body.instruction, /never done from the chat/);
  const c = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(c.ok, true);
  assert.equal(c.status, 202);
  assert.equal(c.body.done, false);
  assert.equal(c.body.awaitingApproval, true);
  assert.match(c.body.message, /System > AI Connector > "AI actions waiting for your approval" \(https:\/\/zztest\.example\/system\/ai-connector\?approvals=1\) and click Approve/);
  assert.equal(st.writes.length, 0, 'nothing written');
  assert.equal(st.reservations['ZZTEST-R1'].state, 'confirmed');
  const reply = JSON.stringify([p, c]);
  assert.doesNotMatch(reply, /phrase|second_confirmation|CANCEL RESERVATION/i, 'no code or phrase ever reaches the model');
  assert.equal(Object.keys(c.body).sort().join(), 'awaitingApproval,done,expiresAt,message');
  const again = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(again.ok, false, 'confirming again in the chat does nothing more');
  assert.equal(st.writes.length, 0);
  assert.deepEqual(st.audits.map(a => a.action), ['ai_connector.proposed', 'ai_connector.sent_for_approval']);
  assert.equal(st.audits[0].after.via, 'ai_connector');
});

test('high: approved in the ERP by the proposer runs once (double click safe); by another person refused', async () => {
  const { st, deps, approval } = erp();
  const p = await propose(deps, { state: 'cancelled', reason: 'ZZTEST duplicate' });
  await X.confirmChange(deps, p.body.confirmationId);
  const other = await X.approveChange(approval('u2'), p.body.confirmationId);
  assert.equal(other.ok, false);
  assert.equal(other.status, 404);
  assert.equal(st.writes.length, 0, 'another person cannot approve it');
  assert.equal((await X.rejectChange(approval('u2'), p.body.confirmationId)).ok, false, 'nor reject it');
  const [a, b] = await Promise.all([X.approveChange(approval(), p.body.confirmationId), X.approveChange(approval(), p.body.confirmationId)]);
  assert.equal([a, b].filter(o => o.ok).length, 1, 'one of two clicks runs it');
  assert.equal(st.writes.length, 1);
  assert.equal(st.reservations['ZZTEST-R1'].state, 'cancelled');
  assert.deepEqual(st.audits.map(x => x.action), ['ai_connector.proposed', 'ai_connector.sent_for_approval', 'ai_connector.reservation_status', 'ai_connector.approved']);
  const write = st.audits[2];
  assert.deepEqual(write.before, { state: 'confirmed', reason: null });
  assert.equal(write.after.state, 'cancelled');
});

test('high: rejected or expired never runs; a stale "before" is refused at approval', async () => {
  const r = erp();
  const p = await propose(r.deps, { state: 'cancelled', reason: 'x' });
  await X.confirmChange(r.deps, p.body.confirmationId);
  const rej = await X.rejectChange(r.approval(), p.body.confirmationId);
  assert.equal(rej.ok, true);
  assert.equal((await X.approveChange(r.approval(), p.body.confirmationId)).ok, false, 'rejected: never runs');
  assert.equal(r.st.writes.length, 0);
  assert.equal(r.st.audits.at(-1).action, 'ai_connector.rejected');

  const e = erp();
  const pe = await propose(e.deps, { state: 'cancelled', reason: 'x' });
  const ce = await X.confirmChange(e.deps, pe.body.confirmationId);
  assert.equal(Date.parse(ce.body.expiresAt), NOW + 24 * 3600_000, 'waits 24 hours');
  e.st.clock = () => NOW + 24 * 3600_000 + 1;
  const late = await X.approveChange(e.approval(), pe.body.confirmationId);
  assert.equal(late.ok, false);
  assert.equal(e.st.writes.length, 0, 'expired: never runs');

  const s = erp();
  const ps = await propose(s.deps, { state: 'cancelled', reason: 'x' });
  await X.confirmChange(s.deps, ps.body.confirmationId);
  s.st.reservations['ZZTEST-R1'].updatedAt = '2026-12-13T05:00:00Z';
  const stale = await X.approveChange(s.approval(), ps.body.confirmationId);
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409);
  assert.match(stale.message, /changed since this was proposed/);
  assert.equal(s.st.writes.length, 0);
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
  assert.equal((await X.confirmChange(h.deps, hp.body.confirmationId)).status, 202, 'sending for approval is not an action');
  assert.equal((await X.approveChange(h.approval(), hp.body.confirmationId)).status, 429, 'the approval is counted against the high limit');
  assert.equal(h.st.writes.length, 0);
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

  const ins = (id, tier, user = 'u1') => q(A.PENDING_SQL.insertChange, id, 't1', user, '{"label":"X"}', 's', iso(NOW), iso(NOW + A.ACTION_TTL_MS), tier, 'reservation_status');
  await db.exec("INSERT INTO users VALUES ('u2')");
  await ins('n1', 'normal');
  await ins('h1', 'high');
  await assert.rejects(() => ins('bad', 'extreme'), /check/i);
  const now = iso(NOW + 1000);
  const since = iso(NOW - 24 * 3600_000);
  const day = iso(NOW + 1000 + C.APPROVAL_TTL_MS);
  const consume = (id, tok = 't1', at = now, max = C.DAILY_LIMITS.normal) => q(A.PENDING_SQL.consumeChange, at, id, tok, 'u1', at, 'u1', since, max);
  const approve = (id, user = 'u1', at = now, max = C.DAILY_LIMITS.high) => q(A.PENDING_SQL.approveHigh, at, id, user, at, user, since, max);
  assert.deepEqual((await q(A.PENDING_SQL.peekFull, 'h1', 't1', 'u1', now)).map(r => [r.kind, r.tier, r.armed_at, r.action_id]), [['change', 'high', null, 'reservation_status']]);
  assert.equal((await consume('h1')).length, 0, 'high: never claimed from the chat');
  assert.equal((await approve('h1')).length, 0, 'high: not approvable before it is sent for approval');
  assert.equal((await q(A.PENDING_SQL.arm, now, day, 'h1', 't9', 'u1', now)).length, 0, 'another connection cannot send it');
  assert.deepEqual((await q(A.PENDING_SQL.arm, now, day, 'h1', 't1', 'u1', now)).map(r => r.expires_at), [day]);
  assert.equal((await q(A.PENDING_SQL.arm, now, day, 'h1', 't1', 'u1', now)).length, 0, 'sent once');
  assert.equal((await q(A.PENDING_SQL.arm, now, day, 'n1', 't1', 'u1', now)).length, 0, 'a normal one is never sent for approval');
  assert.equal((await consume('h1')).length, 0, 'sent for approval: still never claimed from the chat');
  assert.equal((await approve('h1', 'u2')).length, 0, 'only the proposer approves');
  assert.equal((await q(A.PENDING_SQL.rejectHigh, now, 'h1', 'u2')).length, 0, 'only the proposer rejects');
  assert.equal((await approve('h1', 'u1', iso(NOW + 1000 + C.APPROVAL_TTL_MS + 1))).length, 0, 'expired: never runs');
  assert.equal((await approve('h1', 'u1', now, 0)).length, 0, 'the high limit is in the claim itself');
  assert.equal((await approve('h1')).length, 1);
  assert.equal((await approve('h1')).length, 0, 'claimed once (double click)');
  await ins('h2', 'high');
  await q(A.PENDING_SQL.arm, now, day, 'h2', 't1', 'u1', now);
  assert.equal((await q(A.PENDING_SQL.rejectHigh, now, 'h2', 'u1')).length, 1);
  assert.equal((await approve('h2')).length, 0, 'rejected: never runs');
  assert.equal((await consume('n1', 't1', iso(NOW + A.ACTION_TTL_MS + 1))).length, 0, 'lapsed');
  assert.equal((await consume('n1', 't1', now, 0)).length, 0, 'the normal limit is in the claim itself');
  assert.equal((await consume('n1')).length, 1);
  assert.equal((await consume('n1')).length, 0, 'single use');
  // The older named actions count as normal, limited in the claim the same way.
  await q(A.PENDING_SQL.insert, 'm1', 't1', 'u1', 'meeting', '{}', 's', iso(NOW), iso(NOW + A.ACTION_TTL_MS));
  assert.equal((await q(A.PENDING_SQL.consumeLimitedTiers, now, 'm1', 't1', 'u1', now, 'u1', since, 1)).length, 0, 'one normal already today, limit 1');
  assert.equal((await q(A.PENDING_SQL.consumeLimitedTiers, now, 'm1', 't1', 'u1', now, 'u1', since, 30)).length, 1);
  assert.deepEqual((await q(A.PENDING_SQL.countDayTiers, 'u1', iso(NOW - 1000)))[0], { normal: 2, high: 1 }, 'a rejected one is not counted');
  // The Connect rule: a named action going outside is high tier; never claimed from the chat, approved by the proposer.
  await q(A.PENDING_SQL.insertNamedHigh, 'x1', 't1', 'u1', 'email', '{"to":["zztest@example.com"]}', 's', iso(NOW), iso(NOW + A.ACTION_TTL_MS));
  assert.equal((await q(A.PENDING_SQL.consumeLimitedTiers, now, 'x1', 't1', 'u1', now, 'u1', since, 30)).length, 0, 'an outside email is never claimed from the chat');
  assert.equal((await approve('x1')).length, 0, 'not before it is sent for approval');
  await q(A.PENDING_SQL.arm, now, day, 'x1', 't1', 'u1', now);
  assert.equal((await approve('x1', 'u2')).length, 0);
  assert.deepEqual((await approve('x1')).map(r => r.kind), ['email']);
  // The approval list: the person's own, with the AI app's return address.
  await db.exec(`CREATE TABLE mcp_tokens (id TEXT PRIMARY KEY, client_id TEXT); INSERT INTO mcp_tokens VALUES ('t1', 'c1');
    UPDATE mcp_oauth_clients SET redirect_uris = '["https://claude.ai/api/mcp/auth_callback"]' WHERE client_id = 'c1';`);
  const list = await q(A.PENDING_SQL.listApprovals, 'u1');
  assert.deepEqual(list.map(r => [r.id, r.kind, r.outcome]).sort(), [['h1', 'change', null], ['h2', 'change', 'cancelled'], ['x1', 'email', null]]);
  assert.equal(list[0].redirect_uris, '["https://claude.ai/api/mcp/auth_callback"]');
  assert.equal((await q(A.PENDING_SQL.listApprovals, 'u2')).length, 0);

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

test('round 2, item A: the approval routes run as the signed-in person (their own cookie session), only their own items', () => {
  const src = f => fs.readFileSync(new URL(`../../functions/api/ai-connector/approvals/${f}`, import.meta.url), 'utf8');
  const post = src('[id].ts');
  assert.match(post, /connectorGate\(request, env, false\)/, 'a signed-in ERP session');
  assert.match(post, /cookie: request\.headers\.get\('cookie'\)/, 'the write goes through the ERP route with the person\'s own session');
  assert.doesNotMatch(post, /authorization|MCP_INNER|grantActionPermit|tokenId/i, 'never the connector token or its permit');
  assert.match(post, /approvePendingHigh\(env, cid, session\.userId\)/);
  assert.match(post, /rejectPendingHigh\(env, cid, session\.userId\)/);
  assert.match(src('index.ts'), /listApprovals\(env, gate\.session\.userId\)/);
  assert.match(src('index.ts'), /'expired'/);
  // The connector's in-process route table never holds the approval routes (functions/api/ai-connector is left out).
  assert.equal(fs.readFileSync(new URL('../../functions/_lib/apiRoutes.generated.ts', import.meta.url), 'utf8').includes('ai-connector'), false);
  const rbac = JSON.parse(fs.readFileSync(new URL('../../scripts/api-checks/rbac-matrix.expected.json', import.meta.url), 'utf8'));
  assert.equal(rbac['GET /api/ai-connector/approvals'], 'AAAAFFFU');
  assert.equal(rbac['POST /api/ai-connector/approvals/[id]'], 'AAAAFFFU');
});

test('the Connect rule: an email / invitation / Mail Center reply going outside, sent for approval, runs only when the proposer approves it in the ERP', async () => {
  const { st, approval } = erp();
  const put = (id, kind, extra = {}) => st.pending.set(id, { kind, tier: 'high', actionId: null, payload: { to: ['zztest@example.com'], subject: 'ZZTEST' }, summary: 'To: zztest@example.com', used: false, armed: true, user: 'u1', expiresAt: NOW + C.APPROVAL_TTL_MS, ...extra });
  put('e1', 'email'); put('e2', 'meeting'); put('e3', 'mail_reply'); put('e4', 'email', { armed: false }); put('e5', 'email', { expiresAt: NOW - 1 });
  assert.equal((await X.approveChange(approval('u2'), 'e1')).ok, false, 'another person cannot send it');
  assert.equal(st.sent.length, 0);
  const [a, b] = await Promise.all([X.approveChange(approval(), 'e1'), X.approveChange(approval(), 'e1')]);
  assert.equal([a, b].filter(o => o.ok).length, 1, 'sent once (double click)');
  assert.equal((await X.approveChange(approval(), 'e2')).ok, true);
  assert.equal((await X.rejectChange(approval(), 'e3')).ok, true);
  assert.equal((await X.approveChange(approval(), 'e3')).ok, false, 'rejected: never sent');
  assert.equal((await X.approveChange(approval(), 'e4')).ok, false, 'not sent for approval from the chat yet');
  assert.equal((await X.approveChange(approval(), 'e5')).ok, false, 'expired: never sent');
  assert.deepEqual(st.sent.map(x => [x.kind, x.id]), [['email', 'e1'], ['meeting', 'e2']]);
  assert.deepEqual(st.audits.filter(x => x.action === 'ai_connector.approved').map(x => x.after.kind), ['email', 'meeting']);
  // The connector side (mcpActionTools.ts, read as source: it imports the whole route table): the tier comes from the
  // recipients; internal-only stays a chat confirm; a high one is only sent for approval, before any claim.
  const src = fs.readFileSync(new URL('../../functions/_lib/mcpActionTools.ts', import.meta.url), 'utf8');
  assert.match(src, /const outside = outsideRecipients\(kind, payload, c\.id\.user\.email\);/);
  assert.match(src, /tier: outside\.length \? 'high' : undefined/);
  const confirm = src.slice(src.indexOf('async function confirmTool'), src.indexOf('const targetOfEmail'));
  assert.ok(confirm.indexOf('armPending(') > 0 && confirm.indexOf('armPending(') < confirm.indexOf('consumePendingAction('), 'sent for approval before any claim');
  assert.match(confirm, /\(peek\.kind === 'meeting' \|\| peek\.kind === 'email'\) && peek\.tier === 'high'/);
  assert.match(src, /export async function runApprovedNamed/);
});
