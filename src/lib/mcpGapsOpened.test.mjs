// node --test src/lib/mcpGapsOpened.test.mjs. The write actions opened by the coverage-gap pass (owner, 16 Dec 2026):
// each was closed only because nothing read its record first; each now has a read as the person (a minimal GET with
// the same access as the write) and is high, so it is never done from the chat: it waits for the person's own
// approval in the ERP. Per entry, against a stand-in ERP: the body is checked, the switches refuse, propose writes
// nothing, a record the person cannot see (another company's, or not theirs to read) is refused, the first confirm
// writes nothing, approval runs exactly one call through the entry's own route as the person, the route's own refusal
// stands, a changed record is refused as stale, and the audit row says via ai_connector. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const O = await import('../../functions/_lib/mcpOpenActions.ts');

const NOW = Date.parse('2026-12-16T02:00:00Z');
const ALL_ON = { main: true, modules: Object.fromEntries(C.WRITE_MODULES.map(m => [m, true])), high: true };

/** Each opened entry: its read, a target the read finds, the record it reads, and a change the route takes. */
const OPENED = [
  { id: 'attendance_update', read: '/api/attendance/:id', target: { id: 'ZZTEST-ATT1' }, rec: { data: { id: 'ZZTEST-ATT1', clockIn: '09:00', clockOut: null, note: null } }, changes: { clockIn: '08:30', clockOut: '17:30', outNextDay: false, note: 'ZZTEST forgot to clock out' } },
  { id: 'payroll_advances_set', read: '/api/payroll/advances/:id', target: { id: 'ZZTEST-ADV1' }, rec: { data: { id: 'ZZTEST-ADV1', date: '2026-12-01', amountSen: 10000, note: null, status: 'unsettled' } }, changes: { date: '2026-12-02', amountSen: 12000, note: 'ZZTEST' } },
  { id: 'housekeeping_cleaning_invoices_jobs', read: '/api/housekeeping/cleaning-invoices/:id', target: { id: 'ZZTEST-INV1' }, rec: { id: 'ZZTEST-INV1', invoiceNo: 'ZZTEST-CI-1', invoice: null, jobs: [] }, changes: { taskId: 'ZZTEST-T1' } },
  { id: 'housekeeping_cleaning_invoices_total', read: '/api/housekeeping/cleaning-invoices/:id', target: { id: 'ZZTEST-INV1' }, rec: { id: 'ZZTEST-INV1', invoiceNo: 'ZZTEST-CI-1', invoice: null, jobs: [] }, changes: { totalSen: 50000 } },
  { id: 'expenses_utilities_payment_requests_resend', read: '/api/expenses/utilities/payment-requests/:id', target: { id: 'ZZTEST-UPR1' }, rec: { id: 'ZZTEST-UPR1', requestNo: 'ZZTEST-PR-1', status: 'REJECTED', bills: [] }, changes: {} },
  { id: 'expenses_utilities_payment_requests_split', read: '/api/expenses/utilities/payment-requests/:id', target: { id: 'ZZTEST-UPR1' }, rec: { id: 'ZZTEST-UPR1', requestNo: 'ZZTEST-PR-1', status: 'SUBMITTED', bills: [] }, changes: {} },
  { id: 'messages_retry', read: '/api/messages/:id', target: { id: 'ZZTEST-MSG1' }, rec: { data: { id: 'ZZTEST-MSG1', body: 'ZZTEST hello', direction: 'outbound', deliveryState: 'failed' } }, changes: {} },
  { id: 'housekeeping_rules_set', read: '/api/housekeeping/rules', target: undefined, rec: { rule: 'earliest_checkin', strategy: 'least_loaded', prefer: 'any' }, changes: { strategy: 'round_robin' } },
  { id: 'settings_agreement_template_create', read: '/api/settings/agreement-template', target: undefined, rec: { title: 'ZZTEST template', body: 'ZZTEST v1' }, changes: { title: 'ZZTEST template', body: 'ZZTEST v2' } },
];

/** A stand-in ERP holding the opened entries' records. Company scope: the "other company" target reads as not found,
 *  as the ERP's own read answers it for the person. */
function erp({ switches = ALL_ON, can = true, routeRefuses = false } = {}) {
  const st = { records: new Map(), pending: new Map(), writes: [], audits: [], n: 0 };
  for (const o of OPENED) st.records.set(C.fillPath(o.read, o.target ?? {}), structuredClone(o.rec));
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
    confirmedToday: async () => ({ normal: 0, high: [...st.pending.values()].filter(p => p.used).length }),
    write: async (cid, req) => {
      st.writes.push({ cid, ...req });
      if (routeRefuses) return { status: 403, body: { error: { code: 'FORBIDDEN', message: 'Your access does not include this.' } } };
      return { status: 200, body: { ok: true } };
    },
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

const propose = (d, o, extra = {}) => X.proposeChange(d, { action_id: o.id, target: o.target, changes: o.changes, ...extra });

test('opened entries: high, with a read the fence and the read gate both accept', () => {
  for (const o of OPENED) {
    const e = C.catalogEntry(o.id);
    assert.ok(e, o.id);
    assert.equal(e.tier, 'high', o.id);
    assert.equal(e.read, o.read, o.id);
    assert.ok(C.hasBeforeRead(e), o.id);
    assert.ok(C.fenceAdmits(e), o.id);
    assert.ok(!C.NORMAL_ALLOW.has(o.id), `${o.id} must never run on one confirm`);
    assert.ok(C.connectorLandingOk('GET', C.fillPath(o.read, Object.fromEntries(Object.keys(o.target ?? {}).map(k => [k, 'ZZTEST'])))), o.id);
  }
});

test('opened entries: a field the route does not take is refused at propose, nothing stored', async () => {
  for (const o of OPENED) {
    const { st, deps } = erp();
    const r = await propose(deps, { ...o, changes: { ...o.changes, zztestUnknown: 1 } });
    assert.equal(r.ok, false, o.id);
    assert.equal(r.status, 400, o.id);
    assert.equal(st.pending.size, 0, o.id);
  }
});

test('opened entries: the module switch or the high switch off refuses, naming it', async () => {
  for (const o of OPENED) {
    const e = C.catalogEntry(o.id);
    const mod = await propose(erp({ switches: { ...ALL_ON, modules: { ...ALL_ON.modules, [e.module]: false } } }).deps, o);
    assert.equal(mod.status, 403, o.id);
    assert.match(mod.message, new RegExp(C.MODULE_LABELS[e.module].replace(/[()]/g, '\\$&')), o.id);
    const high = await propose(erp({ switches: { ...ALL_ON, high: false } }).deps, o);
    assert.equal(high.status, 403, o.id);
    assert.match(high.message, /High-risk/, o.id);
  }
});

test('opened entries: without the access, or for a record the person cannot see (another company), refused', async () => {
  for (const o of OPENED) {
    const no = erp({ can: false });
    const r = await propose(no.deps, o);
    assert.equal(r.status, 403, o.id);
    assert.equal(no.st.pending.size, 0, o.id);
    if (!o.target) continue;
    const other = erp();
    const x = await propose(other.deps, { ...o, target: Object.fromEntries(Object.keys(o.target).map(k => [k, 'ZZTEST-OTHERCO'])) });
    assert.equal(x.ok, false, o.id);
    assert.equal(x.status, 404, o.id);
    assert.equal(other.st.pending.size, 0, o.id);
  }
});

test('opened entries: propose writes nothing; the first confirm writes nothing; approval runs one call through the route', async () => {
  for (const o of OPENED) {
    const { st, deps, approval } = erp();
    const p = await propose(deps, o);
    assert.equal(p.ok, true, `${o.id}: ${p.message}`);
    assert.equal(st.writes.length, 0, o.id);
    const c = await X.confirmChange(deps, p.body.confirmationId);
    assert.equal(c.ok, true, o.id);
    assert.equal(st.writes.length, 0, `${o.id}: the chat never runs a high-risk action`);
    const a = await X.approveChange(approval(), p.body.confirmationId);
    assert.equal(a.ok, true, `${o.id}: ${a.message}`);
    assert.equal(st.writes.length, 1, o.id);
    const e = C.catalogEntry(o.id);
    assert.equal(st.writes[0].method, e.method, o.id);
    assert.equal(st.writes[0].path.split('?')[0], C.fillPath(e.path, o.target ?? {}), o.id);
    const done = st.audits.find(x => x.action === `ai_connector.${o.id}` && x.after?.via === 'ai_connector' && x.after?.confirmationId === p.body.confirmationId);
    assert.ok(done, `${o.id}: audit row with via ai_connector`);
    const again = await X.approveChange(approval(), p.body.confirmationId);
    assert.equal(again.ok, false, `${o.id}: approved twice`);
    assert.equal(st.writes.length, 1, o.id);
  }
});

test('opened entries: the route\'s own refusal stands, and a record changed since the proposal is refused as stale', async () => {
  for (const o of OPENED) {
    const refused = erp({ routeRefuses: true });
    const p = await propose(refused.deps, o);
    await X.confirmChange(refused.deps, p.body.confirmationId);
    const a = await X.approveChange(refused.approval(), p.body.confirmationId);
    assert.equal(a.ok, false, o.id);
    assert.equal(a.status, 403, o.id);

    const stale = erp();
    const q = await propose(stale.deps, o);
    await X.confirmChange(stale.deps, q.body.confirmationId);
    const rec = stale.st.records.get(C.fillPath(o.read, o.target ?? {}));
    (rec.data ?? rec).zztestChangedByColleague = true;
    const s = await X.approveChange(stale.approval(), q.body.confirmationId);
    assert.equal(s.ok, false, `${o.id} stale: ${s.message}`);
    assert.equal(s.status, 409, o.id);
    assert.equal(stale.st.writes.length, 0, o.id);
  }
});

test('owner 22 Dec 2026: outside sends, channel syncs, whole-set replaces and removals are open, each high', () => {
  // Owner, 23 Dec 2026: the three sync runs are SHUT again. Their handlers delete rows (the channel outbox, a unit's
  // planned jobs) and no card says which, so nobody could approve them with their eyes open
  // (src/lib/mcpRecheck.test.mjs test 11 holds the rule; docs/AI-CONNECTOR.md lists every route it shut).
  for (const id of ['integrations_provider_sync', 'integrations_channex_full_sync', 'integrations_sync']) {
    assert.equal(C.catalogEntry(id).tier, 'excluded', id);
  }
  // 24 Dec 2026: payroll_rules_set was in the list below until it was called and found to take ANY field. A PUT of the
  // whole rule set means every rule the message leaves out goes back to its schema default, so a card showing one line
  // changing would have been a lie; its own review had written it excluded and the open rule was lifting that.
  assert.equal(C.catalogEntry('payroll_rules_set').tier, 'excluded');
  assert.equal(C.catalogEntry('payroll_rules_set').body, 'any');
  for (const id of ['statements_send', 'reviews_guest_reviews_run', 'reviews_guest_reviews_create', 'integrations_update',
    'finance_unit_pnl_limits_set', 'attendance_delete', 'payroll_advances_delete']) {
    const e = C.catalogEntry(id);
    assert.ok(e, id);
    assert.equal(e.tier, 'high', id);
    assert.equal(e.open, true, id);
    assert.ok(e.why && e.why.length > 20, `${id}: why it was opened`);
  }
});

test('closed on purpose stays closed: no row to show first, and the red line', () => {
  // These cancel or sweep whole runs of jobs with nothing a person could be shown beforehand.
  for (const id of ['housekeeping_cancel', 'housekeeping_overdue']) {
    const e = C.catalogEntry(id);
    assert.ok(e, id);
    assert.equal(e.tier, 'excluded', id);
    assert.ok(e.reason && e.reason.length > 20, id);
  }
  // Pairing a unit to a channel provider hands out a token: on the red line, which no rule can lift.
  const connect = C.catalogEntry('integrations_provider_connect');
  assert.equal(connect.tier, 'excluded');
  assert.ok(O.mustNeverOpen(connect.path), connect.path);
  assert.equal(C.fenceAdmits(connect), false);
});
