// node --test src/lib/mcpOpenActions.test.mjs. "Open everything" (owner, 22 Dec 2026): everything staff do by hand is
// proposable through The Conts' AI Connector, each at high tier, each still checked against the person's own ERP
// permissions, each inside one red line that no rule can lift. This file covers the three pieces that decision needed:
// mcpOpenActions.ts (what is open, and what can never be), mcpRemoval.ts (the row is read and shown before anything is
// taken away, and read again at Approve) and mcpTypedSecret.ts (a password, PIN or door code is typed by the person on
// the approval card; the AI never sends one and the pending row never holds one). Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const A = await import('../../functions/_lib/mcpActions.ts');
const O = await import('../../functions/_lib/mcpOpenActions.ts');
const R = await import('../../functions/_lib/mcpRemoval.ts');
const S = await import('../../functions/_lib/mcpTypedSecret.ts');

const NOW = Date.parse('2026-12-22T02:00:00Z');
const ALL_ON = { main: true, modules: Object.fromEntries(C.WRITE_MODULES.map(m => [m, true])), high: true };

/* ---------- the red line ---------- */

test('the red line can never be opened, by a rule, an override or a permit', () => {
  assert.ok(O.MUST_NEVER_OPEN.length >= 12);
  for (const [path, why] of O.MUST_NEVER_OPEN) {
    assert.ok(why.trim().length >= 20, `${path}: a reason in plain words`);
    assert.equal(O.mustNeverOpen(path), why, path);
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      assert.equal(O.openRuleFor(m, path), null, `${m} ${path}`);
      // Even an entry that claims to be open is excluded, and the fence admits none of it.
      const e = C.applyWriteRules({ id: 'zz_red', module: 'units', tier: 'normal', summary: 'ZZTEST', need: [], body: [], read: '/api/units', open: true, internal: ['propose_email'], method: m, path });
      assert.equal(e.tier, 'excluded', `${m} ${path}`);
      assert.equal(e.reason, why, `${m} ${path}`);
      assert.equal(e.internal, undefined, `${m} ${path}: no named tool uses it inside its own step either`);
      assert.equal(C.fenceAdmits(e), false, `${m} ${path}`);
    }
    assert.equal(C.connectorLandingOk('POST', path.replace(/:[a-zA-Z]+/g, 'ZZTEST1')), false, path);
  }
  // The red line covers a path below it, and a pattern's :id, not a different route that merely starts the same way.
  assert.ok(O.mustNeverOpen('/api/auth/login'));
  assert.ok(O.mustNeverOpen('/api/guests/ZZTEST-G1/reveal'));
  assert.equal(O.mustNeverOpen('/api/guests/ZZTEST-G1'), null);
  assert.equal(O.mustNeverOpen('/api/authors'), null);
  // Every catalog entry on it is excluded, whatever the data file says.
  for (const e of C.CATALOG) if (O.mustNeverOpen(e.path)) assert.equal(e.tier, 'excluded', `${e.method} ${e.path}`);
});

test('the email a person signs in with is on the red line, on every route that saves one', async () => {
  for (const [key, fields] of Object.entries(O.NEVER_FIELDS)) {
    const [method, path] = key.split(' ');
    // Whatever the data file lists, "any" included, the field is out and the request itself is refused.
    for (const body of [[...fields, 'fullName'], 'any']) {
      const e = C.applyWriteRules({ id: 'zz_never', module: 'system', tier: 'high', summary: 'ZZTEST', need: [], read: '/api/users', method, path, body });
      for (const f of fields) {
        if (Array.isArray(e.body)) assert.ok(!e.body.includes(f), `${key} ${f}`);
        assert.equal(C.bodyAllowed({ ...e, body }, { [f]: 'zztest@example.test' }), false, `${key} ${f}`);
      }
    }
  }
  const e = C.catalogEntry('users_update');
  assert.equal(e.tier, 'high', 'the rest of the account stays open');
  assert.ok(e.body.includes('fullName') && !e.body.includes('email'));
  const deps = { ready: async () => true, switches: async () => ALL_ON, can: async () => true, read: async () => { throw new Error('refused before any read'); } };
  const r = await X.proposeChange(deps, { action_id: 'users_update', target: { id: 'ZZTEST-U1' }, changes: { fullName: 'ZZTEST', email: 'zztest@example.test' } });
  assert.equal(r.ok, false);
  assert.ok(r.message.includes(O.SIGN_IN_FIELD_REASON), r.message);
});

test('every opened route says why, is high, and is never on one confirm from the chat', () => {
  const open = C.CATALOG.filter(e => e.open);
  assert.ok(open.length >= 100, `only ${open.length} opened`);
  for (const e of open) {
    assert.equal(e.tier, 'high', e.id);
    assert.ok(e.why && e.why.length >= 20, `${e.id}: why it was opened`);
    assert.ok(!C.NORMAL_ALLOW.has(e.id), `${e.id} must never run on one confirm`);
    assert.ok(C.hasBeforeRead(e), `${e.id}: shows what it does before it is approved`);
    assert.equal(O.mustNeverOpen(e.path), null, e.id);
    if (e.removal) assert.ok(e.read, `${e.id}: a removal needs a read of its own row`);
  }
  // The lists that say what stays shut are honest: each route is in the catalog and excluded, with a reason.
  for (const [key, why] of [...O.REMOVALS_WITH_NO_READABLE_ROW, ...O.STAYS_SHUT_FLUSHES_ROWS]) {
    const [m, p] = key.split(' ');
    const e = C.CATALOG.find(x => x.method === m && x.path === p);
    assert.ok(e, `${key}: not a route any more (stale list)`);
    assert.equal(e.tier, 'excluded', key);
    assert.ok(why.trim().length >= 20, key);
  }
  for (const k of O.FIELD_APP_ONLY) { const [m, p] = k.split(' '); assert.ok(C.CATALOG.some(x => x.method === m && x.path === p), `${k}: not a route any more (stale list)`); }
});

/* ---------- the removal card ---------- */

test('removal card: the words, what happens afterwards, and the row field by field', () => {
  const card = R.removalCard({ takes: 'the expense', permanent: true }, { id: 'ZZTEST-E1', name: 'ZZTEST taxi', amountSen: 1200, nested: { x: 1 }, note: null });
  assert.equal(card.takes, 'the expense');
  assert.equal(card.afterwards, R.PERMANENT_LINE);
  assert.deepEqual(card.rows.map(r => r.field), ['name', 'amountSen'], 'what helps recognise it: own fields only, no id, nothing empty');
  const lines = R.removalSummaryLines(card, 'ZZTEST-E1');
  assert.equal(lines[0], 'This takes away: the expense (ZZTEST-E1).');
  assert.equal(lines[1], R.PERMANENT_LINE);
  assert.ok(lines.some(l => l === 'Name: ZZTEST taxi -> (removed)'));
  assert.ok(!lines.some(l => /^Note|^ID/.test(l)));
  assert.equal(R.removalCard({ takes: 'x', permanent: false }, { id: 1 }).afterwards, R.KEPT_LINE);
  assert.equal(R.removalCard(undefined, { id: 1 }), null);
});

test('removal card: never proposed without a read, a row, or a field to show; never run once the row is gone', () => {
  const rule = { takes: 'the expense', permanent: true };
  assert.equal(R.removalRefusal({ removal: rule, read: '/api/expenses/:id', path: '/api/expenses/:id' }, { id: 1 }), null);
  assert.match(R.removalRefusal({ removal: rule, read: null, path: '/api/x' }, { id: 1 }), /no page shows which row/);
  assert.match(R.removalRefusal({ removal: rule, read: '/api/x/:id', path: '/api/x/:id' }, null), /could not be read/);
  assert.match(R.removalRefusal({ removal: rule, read: '/api/x/:id', path: '/api/x/:id' }, { nested: { a: 1 } }), /no field to show/);
  assert.equal(R.removalRefusal({ read: null, path: '/api/x' }, null), null, 'not a removal: no card needed');
  assert.equal(R.removalGoneRefusal(rule, { id: 1 }), null);
  assert.match(R.removalGoneRefusal(rule, null), /is gone, or no longer visible to you/);
  assert.equal(R.removalGoneRefusal(undefined, null), null);
});

/* ---------- the typed password, PIN or code ---------- */

test('a password, PIN, token or code is never sent by the AI, at any depth, however it is spelled', () => {
  for (const k of ['password', 'newPassword', 'pin', 'pinCode', 'passcode', 'api_key', 'apiKey', 'totp', 'otp', 'secret', 'private_key', 'credential'])
    assert.equal(S.isSecretKey(k), true, k);
  for (const k of ['invoiceCode', 'countryCode', 'statusCode', 'bankCode', 'postcode', 'label', 'accountHolder', 'bankName'])
    assert.equal(S.isSecretKey(k), false, k);
  assert.match(S.secretBodyRefusal({ a: { b: [{ newPassword: 'ZZTEST' }] } }), /is a password, PIN, code or token/);
  assert.equal(S.secretBodyRefusal({ label: 'ZZTEST', invoiceCode: 'ZZ-1' }), null);
  // The route's own key is refused by name, and the refusal says where it is typed instead.
  const rule = { kind: 'code', key: 'accountNumber', label: 'Bank account number', min: 5 };
  assert.match(S.secretBodyRefusal({ accountNumber: '123456' }, rule), /type the code yourself on the approval card/);
  assert.equal(S.secretBodyRefusal({ accountHolder: 'ZZTEST' }, rule), null);
});

test('what the person types on the card: the same rule as the Approve button', () => {
  const rule = { kind: 'pin', key: 'pin', label: 'PIN', min: 4 };
  assert.match(S.typedSecretRefusal(rule, undefined), /Type the PIN to approve this/);
  assert.match(S.typedSecretRefusal(rule, ''), /Type the PIN/);
  assert.match(S.typedSecretRefusal(rule, '12'), /at least 4 characters/);
  assert.match(S.typedSecretRefusal(rule, '12\n34'), /on one line/);
  assert.match(S.typedSecretRefusal(rule, '1234\u200B'), /hidden or control character/);
  assert.match(S.typedSecretRefusal(rule, '1'.repeat(201)), /too long/);
  assert.equal(S.typedSecretRefusal(rule, '1234'), null);
  assert.equal(S.typedSecretRefusal(undefined, undefined), null);
  assert.match(S.typedSecretRefusal(undefined, 'ZZTEST'), /does not take a password, PIN or code/);
  assert.deepEqual(S.withTypedSecret({ label: 'ZZTEST' }, rule, '1234'), { label: 'ZZTEST', pin: '1234' });
  assert.deepEqual(S.withTypedSecret({ label: 'ZZTEST' }, undefined, '1234'), { label: 'ZZTEST' });
});

/* ---------- end to end, against a stand-in ERP ---------- */

function erp({ switches = ALL_ON, can = true, records } = {}) {
  const st = { records: new Map(Object.entries(records ?? {})), pending: new Map(), writes: [], audits: [], n: 0 };
  const read = async (path) => {
    const r = st.records.get(path.split('?')[0]);
    return r ? { ok: true, status: 200, value: structuredClone(r) } : { ok: false, status: 404, message: 'Not found' };
  };
  const deps = {
    ready: async () => true,
    switches: async () => switches,
    can: async () => can,
    read,
    readRaw: read,
    createPending: async ({ tier, actionId, payload, summary }) => {
      const id = `mcpx_zztest${String(++st.n).padStart(16, '0')}`;
      st.pending.set(id, { kind: 'change', tier, actionId, payload, summary, used: false, armed: false, user: 'u1', expiresAt: NOW + 600_000 });
      return { id, expiresAt: new Date(NOW + 600_000).toISOString() };
    },
    peekPending: async (id) => { const p = st.pending.get(id); return p && !p.used ? { kind: p.kind, tier: p.tier, armed: p.armed, actionId: p.actionId, payload: p.payload } : null; },
    arm: async (id) => { const p = st.pending.get(id); if (!p || p.used || p.armed || p.tier !== 'high') return null; p.armed = true; p.expiresAt = NOW + C.APPROVAL_TTL_MS; return new Date(p.expiresAt).toISOString(); },
    consumePending: async (id) => { const p = st.pending.get(id); if (!p || p.used || p.tier === 'high') return null; p.used = true; return { id, kind: p.kind, payload: p.payload, summary: p.summary }; },
    finishPending: async (id, outcome) => { st.pending.get(id).outcome = outcome; },
    write: async (cid, req) => { st.writes.push({ cid, ...req }); return { status: 200, body: { ok: true, id: 'ZZTEST-NEW1', pin: '9999' } }; },
    audit: async (row) => { st.audits.push(row); },
    origin: 'https://zztest.example',
  };
  const approval = (userId = 'u1') => ({
    switches: deps.switches, read: deps.read, write: deps.write, audit: deps.audit, finishPending: deps.finishPending,
    claim: async (id) => {
      const p = st.pending.get(id);
      if (!p || p.used || p.tier !== 'high' || !p.armed || p.user !== userId || p.expiresAt <= NOW) return null;
      p.used = true;
      return { id, kind: p.kind, payload: p.payload, summary: p.summary, actionId: p.actionId };
    },
    runNamed: async () => ({ ok: false, status: 400, message: 'not used' }),
    reject: async () => false,
  });
  return { st, deps, approval };
}

const EXPENSE = { id: 'ZZTEST-E1', name: 'ZZTEST taxi to the unit', amountSen: 4500, paidOn: '2026-12-01', unitId: 'ZZTEST-U1' };
const withExpense = (o = {}) => erp({ ...o, records: { '/api/expenses/ZZTEST-E1': EXPENSE } });

test('a removal end to end: the row is shown, the chat cannot run it, Approve reads it again, then one delete', async () => {
  const e = C.catalogEntry('expenses_delete');
  const { st, deps, approval } = withExpense();
  const p = await X.proposeChange(deps, { action_id: e.id, target: { id: 'ZZTEST-E1' }, changes: {} });
  assert.equal(p.ok, true, p.message);
  assert.equal(p.body.tier, 'high');
  // The card and the chat show the same words, and the row itself.
  assert.match(p.body.summary, /This takes away: the expense/);
  assert.match(p.body.summary, /Gone for good/);
  assert.match(p.body.summary, /ZZTEST taxi to the unit -> \(removed\)/);
  assert.equal(st.writes.length, 0, 'the proposal writes nothing');
  // confirm_action only arms it: still nothing written, and no code or phrase goes back to the AI app.
  const c = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(c.ok, true, c.message);
  assert.equal(st.writes.length, 0, 'the chat never removes anything');
  assert.match(JSON.stringify(c.body), /AI Connector/);
  // Approved in the ERP by the person who proposed it: exactly one DELETE, through the route, as them.
  const a = await X.approveChange(approval(), p.body.confirmationId);
  assert.equal(a.ok, true, a.message);
  assert.deepEqual(st.writes.map(w => [w.method, w.path]), [['DELETE', '/api/expenses/ZZTEST-E1']]);
  assert.equal(a.body.after, 'deleted');
  const row = st.audits.find(r => r.action === `ai_connector.${e.id}`);
  assert.ok(row, 'the audit trail says what was removed');
  assert.equal(row.after.via, 'ai_connector');
  assert.deepEqual(row.before, { id: 'ZZTEST-E1', name: 'ZZTEST taxi to the unit', amountSen: 4500, paidOn: '2026-12-01', unitId: 'ZZTEST-U1' });
});

test('a removal whose row is gone or changed by the time it is approved removes nothing', async () => {
  const e = C.catalogEntry('expenses_delete');
  for (const [what, change] of [['gone', (st) => st.records.delete('/api/expenses/ZZTEST-E1')], ['changed', (st) => st.records.set('/api/expenses/ZZTEST-E1', { ...EXPENSE, amountSen: 9900 })]]) {
    const { st, deps, approval } = withExpense();
    const p = await X.proposeChange(deps, { action_id: e.id, target: { id: 'ZZTEST-E1' }, changes: {} });
    await X.confirmChange(deps, p.body.confirmationId);
    change(st);
    const a = await X.approveChange(approval(), p.body.confirmationId);
    assert.equal(a.ok, false, what);
    assert.equal(a.status, 409, what);
    assert.equal(st.writes.length, 0, what);
  }
  // And one nobody but the proposer can approve.
  const { st, deps, approval } = withExpense();
  const p = await X.proposeChange(deps, { action_id: e.id, target: { id: 'ZZTEST-E1' }, changes: {} });
  await X.confirmChange(deps, p.body.confirmationId);
  const other = await X.approveChange(approval('u2'), p.body.confirmationId);
  assert.equal(other.ok, false);
  assert.equal(st.writes.length, 0);
});

test('a removal is refused outright where the row cannot be read as the person', async () => {
  const e = C.catalogEntry('expenses_delete');
  const { st, deps } = erp({ records: {} }); // another company's expense reads as not found
  const p = await X.proposeChange(deps, { action_id: e.id, target: { id: 'ZZTEST-E1' }, changes: {} });
  assert.equal(p.ok, false);
  assert.equal(st.pending.size, 0);
  // And without the person's own ERP permission for it.
  const noAccess = await X.proposeChange(withExpense({ can: false }).deps, { action_id: e.id, target: { id: 'ZZTEST-E1' }, changes: {} });
  assert.equal(noAccess.ok, false);
  assert.equal(noAccess.status, 403);
});

test('the door code is typed by the person on the card: the AI never sends it, the pending row never holds it', async () => {
  const e = C.catalogEntry('access_credentials_create');
  assert.deepEqual(e.secret, { kind: 'code', key: 'secret', label: 'Door code or pass key', min: 3 });
  // Sent by the AI: refused, nothing stored.
  const sent = erp();
  const bad = await X.proposeChange(sent.deps, { action_id: e.id, target: {}, changes: { unitId: 'ZZTEST-U1', label: 'ZZTEST front door', secret: 'ZZTEST-1234' } });
  assert.equal(bad.ok, false);
  assert.equal(sent.st.pending.size, 0);
  assert.match(bad.message, /type the code yourself on the approval card/);
  // Proposed without it: the card says the person types it.
  const { st, deps, approval } = erp();
  const p = await X.proposeChange(deps, { action_id: e.id, target: {}, changes: { unitId: 'ZZTEST-U1', label: 'ZZTEST front door', kind: 'door_code' } });
  assert.equal(p.ok, true, p.message);
  assert.match(p.body.summary, /Door code or pass key/);
  assert.match(p.body.summary, /you type it yourself/);
  assert.equal(JSON.stringify([...st.pending.values()]).includes('ZZTEST-1234'), false);
  await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(st.writes.length, 0);
  // Approve with nothing typed, or something that does not fit: nothing is written.
  const { st: st2, deps: d2, approval: ap2 } = erp();
  const q = await X.proposeChange(d2, { action_id: e.id, target: {}, changes: { unitId: 'ZZTEST-U1', label: 'ZZTEST front door' } });
  await X.confirmChange(d2, q.body.confirmationId);
  const none = await X.approveChange(ap2(), q.body.confirmationId);
  assert.equal(none.ok, false);
  assert.match(none.message, /Type the code to approve this/);
  assert.equal(st2.writes.length, 0);
  // Approve with the code the person typed: it fills the route's own key for that one write, and nothing else.
  const a = await X.approveChange(approval(), p.body.confirmationId, 'ZZTEST-door-77');
  assert.equal(a.ok, true, a.message);
  assert.equal(st.writes.length, 1);
  assert.equal(st.writes[0].body.secret, 'ZZTEST-door-77');
  assert.equal(JSON.stringify(st.audits).includes('ZZTEST-door-77'), false, 'the audit trail never holds the code');
  assert.equal(JSON.stringify([...st.pending.values()].map(x => x.payload)).includes('ZZTEST-door-77'), false, 'the pending row never holds it');
  // The route's own answer can carry a PIN or a link, so only its status and the record id go back to the AI app.
  assert.equal(JSON.stringify(a.body.result).includes('9999'), false, 'no PIN goes back to the AI app');
  assert.equal(a.body.result.id, 'ZZTEST-NEW1');
});

test('a short code is refused at Approve with the same words the card shows', async () => {
  const e = C.catalogEntry('access_credentials_create');
  const { st, deps, approval } = erp();
  const p = await X.proposeChange(deps, { action_id: e.id, target: {}, changes: { unitId: 'ZZTEST-U1', label: 'ZZTEST front door' } });
  await X.confirmChange(deps, p.body.confirmationId);
  const a = await X.approveChange(approval(), p.body.confirmationId, 'ab');
  assert.equal(a.ok, false);
  assert.match(a.message, /at least 3 characters/);
  assert.equal(st.writes.length, 0);
  assert.equal(S.typedSecretRefusal(e.secret, 'ab'), 'The code must be at least 3 characters.', 'the card and the ERP say the same');
});

test('an opened route still passes the door only with its own permit, and never off the catalog', () => {
  const permit = { userId: 'u1', entryId: 'expenses_delete', method: 'DELETE', path: '/api/expenses/ZZTEST-E1', exp: NOW + 60_000 };
  const base = { method: 'DELETE', path: '/api/expenses/ZZTEST-E1', innerOk: true, actionId: 'mcpx_zztest0000000000001', permit, userId: 'u1', now: NOW, body: undefined };
  assert.equal(A.connectorDecision(base), 'write');
  assert.equal(A.connectorDecision({ ...base, permit: null }), 'refuse');
  assert.equal(A.connectorDecision({ ...base, permit: { ...permit, userId: 'u2' } }), 'refuse');
  assert.equal(A.connectorDecision({ ...base, permit: { ...permit, exp: NOW } }), 'refuse');
  assert.equal(A.connectorDecision({ ...base, path: '/api/expenses/ZZTEST-E2' }), 'refuse', 'one permit, one row');
  assert.equal(A.connectorDecision({ ...base, innerOk: false }), 'refuse');
});
