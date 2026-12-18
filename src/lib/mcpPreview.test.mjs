// node --test src/lib/mcpPreview.test.mjs. The AI Connector's dry run for bulk and whole-run actions, and the
// whole-set replaces (owner, 16 Dec 2026: "propose_change computes and shows exactly which records will change and
// how, without writing; confirm re-computes, refuses if the result differs, and runs the one route call"; "start from
// the current full record, so nothing is silently reset"). The real route on a real database is pinned by
// scripts/api-checks/mcp-preview.mjs; here the plan's normal form, the refusals, and the propose/approve flow against
// a stand-in ERP. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const P = await import('../../functions/_lib/mcpPreview.ts');

const NOW = Date.parse('2026-12-16T02:00:00Z');
const ALL_ON = { main: true, modules: Object.fromEntries(C.WRITE_MODULES.map(m => [m, true])), high: true };
const PREVIEWED = C.CATALOG.filter(e => e.preview);

/** A plan as a dry run gives it (after withStoredBefore): one new record pointing at another, one changed record. */
const plan = (newId, at, amount = 12000) => [
  { table: 'payouts', id: newId, action: 'payouts.insert', before: null, after: { id: newId, statement_id: 'ZZTEST-ST1', amount, state: 'pending', created_at: at } },
  { table: 'owner_statements', id: 'ZZTEST-ST1', action: 'owner_statements.update', before: { state: 'finalised', updated_at: '2026-12-01T00:00:00Z' }, after: { state: 'paying', updated_at: at } },
];

test('normal form: the ids the run made and the times it stamped are placeholders, so the same work twice has one key', async () => {
  const a = plan('0b1c2d3e-0000-4000-8000-000000000001', '2026-12-16T02:00:00.000Z');
  const b = plan('0b1c2d3e-0000-4000-8000-000000000002', '2026-12-16T02:09:59.999Z');
  assert.equal(await P.planKey(a), await P.planKey(b));
  const n = P.normalPlan(a);
  assert.equal(n[0].id, 'new#1');
  assert.equal(n[0].after.id, 'new#1');
  assert.equal(n[0].after.created_at, '(when it runs)');
  assert.equal(n[1].after.updated_at, '(when it runs)');
  // A different amount, or a different record touched, is a different plan.
  assert.notEqual(await P.planKey(plan('x', 't', 12001)), await P.planKey(plan('x', 't')));
  assert.notEqual(await P.planKey([plan('x', 't')[0]]), await P.planKey(plan('x', 't')));
});

test('the card shows every record and every field before -> after', () => {
  const lines = P.planLines(plan('0b1c2d3e-0000-4000-8000-000000000001', 't'));
  assert.ok(lines.some(l => /^1\. payouts new#1 \(new\)$/.test(l)), lines.join('\n'));
  assert.ok(lines.some(l => /amount: none -> 12000/.test(l)));
  assert.ok(lines.some(l => /^2\. owner_statements ZZTEST-ST1 \(changed\)$/.test(l)));
  assert.ok(lines.some(l => /state: finalised -> paying/.test(l)));
});

test('refusals: nothing to do, too many records to check one by one, too long to show, any delete', () => {
  assert.match(P.planRefusal([]), /Nothing would change/);
  const many = Array.from({ length: P.MAX_PLAN_CHANGES + 1 }, (_, i) => ({ table: 'tasks', id: `ZZTEST-${i}`, action: 'tasks.update', before: { a: 1 }, after: { a: 2 } }));
  assert.match(P.planRefusal(many), /more than the 200/);
  const long = [{ table: 'tasks', id: 'ZZTEST', action: 'tasks.update', before: { note: '' }, after: { note: 'x'.repeat(P.MAX_PLAN_CHARS + 1) } }];
  assert.match(P.planRefusal(long), /too long/);
  assert.equal(P.planRefusal(plan('x', 't')), null);
  assert.equal(P.planDeletes([{ table: 'tasks', id: '1 row(s)', action: 'tasks.delete', before: null, after: null }]), true);
  assert.equal(P.planDeletes(plan('x', 't')), false);
  // A soft delete: a changed record marked deleted.
  assert.equal(P.planDeletes([{ table: 'expenses', id: 'ZZTEST', action: 'expenses.update', before: { deleted_at: null }, after: { deleted_at: '2026-12-16' } }]), true);
});

test('a dry run refuses every binding but the transaction and plain settings', () => {
  const tx = { TX: { unsafe: () => [] }, HYPERDRIVE: { connectionString: 'postgres://zztest' }, MEDIA: { put() {} }, SESSION_SECRET: 'zztest', LIMIT: 3, OFF: null };
  const g = P.guardEnv(tx);
  assert.equal(g.SESSION_SECRET, 'zztest');
  assert.equal(g.LIMIT, 3);
  assert.equal(g.OFF, null);
  assert.throws(() => g.HYPERDRIVE.connectionString, /dry run: HYPERDRIVE.connectionString refused/);
  assert.throws(() => g.MEDIA.put('k', 'v'), /dry run: MEDIA.put refused/);
  // Awaiting a binding by mistake (a thenable check) does not count as reaching out.
  assert.equal(g.MEDIA.then, undefined);
  // The transaction stays usable until the route answers, then closes (background work cannot write into the run).
  const store = { on: true, tried: [], open: true };
  const h = P.guardEnv(tx, store);
  assert.deepEqual(h.TX.unsafe('select 1'), []);
  store.open = false;
  assert.throws(() => h.TX.unsafe('select 1'), /closed/);
});

test('every previewed entry: high (never from the chat), no reason, admitted by the fence, never a delete', () => {
  // A route the delete scan flags stays closed even with a dry run (review of #1780); the dry run's own delete check
  // is a second layer only.
  for (const id of ['tasks_bulk_assign', 'reservations_create', 'statements_generate', 'housekeeping_assign_building']) {
    const e = C.catalogEntry(id);
    assert.equal(C.deleteBlocked(e), true, id);
    assert.equal(e.tier, 'excluded', id);
  }
  // Closed by the same review: sends queued outside, channel prices, standing rules, runs that never match.
  for (const id of ['payouts_update', 'rates_set', 'rates_bulk', 'pricing_batch', 'holidays_create', 'holidays_load', 'automations_update', 'penalties_create', 'payouts_run']) {
    assert.equal(C.catalogEntry(id).tier, 'excluded', id);
    assert.ok(C.catalogEntry(id).reason, id);
  }
  assert.ok(PREVIEWED.length >= 15, `${PREVIEWED.length}`);
  for (const e of PREVIEWED) {
    assert.equal(e.tier, 'high', e.id);
    assert.equal(e.reason, undefined, e.id);
    assert.ok(C.hasBeforeRead(e), e.id);
    assert.ok(C.fenceAdmits(e), e.id);
    assert.notEqual(e.method, 'DELETE', e.id);
    assert.ok(!C.NORMAL_ALLOW.has(e.id), e.id);
  }
  for (const id of ['payouts_create', 'payroll_generate', 'housekeeping_plan', 'expenses_create', 'contracts_create']) assert.ok(PREVIEWED.some(e => e.id === id), `${id} is previewed`);
  // Made in the engine at once (another system): a dry run cannot roll that back, so they stay closed with the reason.
  for (const id of ['housekeeping_cleaning_invoices_create', 'expenses_utilities_payment_requests_create']) {
    assert.equal(C.catalogEntry(id).tier, 'excluded', id);
    assert.match(C.catalogEntry(id).reason, /finance engine/, id);
  }
});

/** A stand-in ERP whose dry run answers `plans` in turn (the last one repeats). */
function erp({ plans = [{ ok: true, status: 200, answer: {}, changes: plan('0b1c2d3e-0000-4000-8000-000000000001', 't1') }], records = {}, routeRefuses = false, noPreview = false } = {}) {
  const st = { pending: new Map(), writes: [], audits: [], previews: [], commits: [], n: 0 };
  const read = async (path) => (records[path] ? { ok: true, status: 200, value: structuredClone(records[path]) } : { ok: false, status: 404, message: 'Not found' });
  // As mcpPreview.dryRun: with a commit key (approval) the run commits only when its plan has that key, nothing deleted.
  const preview = async (req, commitKey) => {
    st.previews.push(req);
    const r = plans[Math.min(st.previews.length - 1, plans.length - 1)];
    if (!commitKey || !r.ok) return r;
    const committed = !P.planDeletes(r.changes) && (await P.planKey(r.changes)) === commitKey;
    if (committed) st.commits.push(req);
    return { ...r, committed };
  };
  const deps = {
    ready: async () => true, switches: async () => ALL_ON, can: async () => true, read, readRaw: read,
    createPending: async ({ tier, actionId, payload, summary }) => {
      const id = `mcpx_zztest${String(++st.n).padStart(16, '0')}`;
      st.pending.set(id, { kind: 'change', tier, actionId, payload, summary, used: false, armed: false, user: 'u1', expiresAt: NOW + 600_000 });
      return { id, expiresAt: new Date(NOW + 600_000).toISOString() };
    },
    peekPending: async (id) => { const p = st.pending.get(id); return p && !p.used ? { kind: p.kind, tier: p.tier, armed: p.armed, actionId: p.actionId, payload: p.payload } : null; },
    arm: async (id) => { const p = st.pending.get(id); if (!p || p.used || p.armed || p.tier !== 'high') return null; p.armed = true; p.expiresAt = NOW + C.APPROVAL_TTL_MS; return new Date(p.expiresAt).toISOString(); },
    consumePending: async () => null,
    finishPending: async (id, outcome) => { st.pending.get(id).outcome = outcome; },
    confirmedToday: async () => ({ normal: 0, high: 0 }),
    write: async (cid, req) => {
      st.writes.push({ cid, ...req });
      return routeRefuses ? { status: 403, body: { error: { code: 'FORBIDDEN', message: 'Your access does not include this.' } } } : { status: 200, body: { ok: true } };
    },
    audit: async (row) => { st.audits.push(row); },
    origin: 'https://zztest.example',
    ...(noPreview ? {} : { preview }),
  };
  const approval = () => ({
    switches: deps.switches, read: deps.read, write: deps.write, audit: deps.audit, finishPending: deps.finishPending,
    claim: async (id) => {
      const p = st.pending.get(id);
      if (!p || p.used || !p.armed) return null;
      p.used = true;
      return { id, kind: p.kind, payload: p.payload, summary: p.summary, actionId: p.actionId };
    },
    runNamed: async () => ({ ok: false, status: 400, message: 'not used' }), reject: async () => false,
    ...(noPreview ? {} : { preview }),
  });
  return { st, deps, approval };
}

const RUN = { action_id: 'payouts_create', changes: { statementIds: ['ZZTEST-ST1'] } };

test('propose: the dry run lists what it changes on the card, stores its key, and writes nothing', async () => {
  const { st, deps } = erp();
  const p = await X.proposeChange(deps, RUN);
  assert.equal(p.ok, true, p.message);
  assert.equal(st.writes.length, 0);
  assert.equal(st.previews.length, 1);
  assert.deepEqual(st.previews[0], { entryId: 'payouts_create', method: 'POST', path: '/api/payouts', body: RUN.changes });
  const card = p.body.summary;
  assert.match(card, /What it changes when it runs .* 2 records/);
  assert.match(card, /payouts new#1 \(new\)/);
  assert.match(card, /state: finalised -> paying/);
  assert.match(card, /worked out again/);
  const stored = [...st.pending.values()][0].payload;
  assert.equal(stored.planKey, await P.planKey(plan('x', 't')));
  assert.equal(stored.planCount, 2);
});

test('approve: one real run as the person, committed only when it does what was shown; else stale, nothing kept', async () => {
  const same = erp({ plans: [
    { ok: true, status: 200, answer: {}, changes: plan('0b1c2d3e-0000-4000-8000-000000000001', 't1') },
    { ok: true, status: 200, answer: {}, changes: plan('0b1c2d3e-0000-4000-8000-000000000009', 't2') },
  ] });
  const p = await X.proposeChange(same.deps, RUN);
  await X.confirmChange(same.deps, p.body.confirmationId);
  assert.equal(same.st.writes.length, 0, 'the chat never runs it');
  const a = await X.approveChange(same.approval(), p.body.confirmationId);
  assert.equal(a.ok, true, a.message);
  assert.equal(same.st.previews.length, 2, 'one run at propose (rolled back), one at approval');
  assert.equal(same.st.commits.length, 1);
  assert.equal(same.st.commits[0].path, '/api/payouts');
  assert.equal(same.st.writes.length, 0, 'never a second, unchecked call');
  const again = await X.approveChange(same.approval(), p.body.confirmationId);
  assert.equal(again.ok, false, 'approved twice');
  assert.equal(same.st.commits.length, 1);
  assert.ok(same.st.audits.some(r => r.action === 'ai_connector.payouts_create' && r.after?.via === 'ai_connector'));

  const stale = erp({ plans: [
    { ok: true, status: 200, answer: {}, changes: plan('a', 't1') },
    { ok: true, status: 200, answer: {}, changes: plan('a', 't1', 99999) },
  ] });
  const q = await X.proposeChange(stale.deps, RUN);
  await X.confirmChange(stale.deps, q.body.confirmationId);
  const s = await X.approveChange(stale.approval(), q.body.confirmationId);
  assert.equal(s.ok, false);
  assert.equal(s.status, 409);
  assert.match(s.message, /not the same as when it was proposed/);
  assert.equal(stale.st.commits.length, 0);
  assert.equal(stale.st.writes.length, 0);
  // A run that now deletes a row is never kept, even with the same key otherwise.
  const del = erp({ plans: [
    { ok: true, status: 200, answer: {}, changes: plan('a', 't1') },
    { ok: true, status: 200, answer: {}, changes: [...plan('a', 't1'), { table: 'task_cleaners', id: '1 row(s)', action: 'task_cleaners.delete', before: null, after: null }] },
  ] });
  const dq = await X.proposeChange(del.deps, RUN);
  await X.confirmChange(del.deps, dq.body.confirmationId);
  assert.equal((await X.approveChange(del.approval(), dq.body.confirmationId)).status, 409);
  assert.equal(del.st.commits.length, 0);

  // A dry run that now fails (the route refuses, or it reaches outside) is refused too, nothing written.
  const fails = erp({ plans: [{ ok: true, status: 200, answer: {}, changes: plan('a', 't') }, { ok: false, status: 409, message: P.PREVIEW_OUTSIDE }] });
  const r = await X.proposeChange(fails.deps, RUN);
  await X.confirmChange(fails.deps, r.body.confirmationId);
  const f = await X.approveChange(fails.approval(), r.body.confirmationId);
  assert.equal(f.status, 409);
  assert.equal(fails.st.commits.length, 0);
  assert.equal(fails.st.writes.length, 0);
});

test('propose refuses: a route that reaches outside, its own refusal, a delete, nothing to do, and no dry run available', async () => {
  const outside = erp({ plans: [{ ok: false, status: 409, message: P.PREVIEW_OUTSIDE }] });
  const o = await X.proposeChange(outside.deps, RUN);
  assert.equal(o.ok, false);
  assert.match(o.message, /another system/);
  assert.equal(outside.st.pending.size, 0);

  const forbidden = erp({ plans: [{ ok: false, status: 403, message: 'Finance access is required.' }] });
  assert.equal((await X.proposeChange(forbidden.deps, RUN)).status, 403);

  const del = erp({ plans: [{ ok: true, status: 200, answer: {}, changes: [{ table: 'tasks', id: '2 row(s)', action: 'tasks.delete', before: null, after: null }] }] });
  const d = await X.proposeChange(del.deps, RUN);
  assert.equal(d.status, 403);
  assert.match(d.message, /never deletes/);
  assert.equal(del.st.pending.size, 0);

  const none = erp({ plans: [{ ok: true, status: 200, answer: {}, changes: [] }] });
  assert.match((await X.proposeChange(none.deps, RUN)).message, /Nothing would change/);

  const unavailable = erp({ noPreview: true });
  assert.equal((await X.proposeChange(unavailable.deps, RUN)).status, 503);
  assert.equal(unavailable.st.pending.size, 0);
});

/* ---------- whole-set replaces ---------- */

const RULES = Object.fromEntries(C.catalogEntry('payroll_rules_set').wholeSet.keys.map((k, i) => [k, k === 'epfOn' ? true : k.endsWith('Mode') ? 'calendar' : i + 1]));

test('whole set: a rule the proposal leaves out keeps its saved value, and the card lists every rule', async () => {
  const { st, deps, approval } = erp({ noPreview: true, records: { '/api/payroll/rules': { id: 'hr.pay_rules', ...RULES } } });
  const p = await X.proposeChange(deps, { action_id: 'payroll_rules_set', changes: { lateGraceMin: 15 } });
  assert.equal(p.ok, true, p.message);
  const body = [...st.pending.values()][0].payload.body;
  for (const k of Object.keys(RULES)) assert.equal(body[k], k === 'lateGraceMin' ? 15 : RULES[k], k);
  const card = p.body.summary;
  assert.match(card, /Every field it saves/);
  for (const k of Object.keys(RULES)) assert.match(card, new RegExp(`^${k}: `, 'm'), k);
  assert.match(card, new RegExp(`lateGraceMin: ${RULES.lateGraceMin} -> 15`));
  assert.match(card, /epfOn: true \(unchanged\)/);
  await X.confirmChange(deps, p.body.confirmationId);
  const a = await X.approveChange(approval(), p.body.confirmationId);
  assert.equal(a.ok, true, a.message);
  assert.equal(st.writes.length, 1);
  assert.deepEqual(Object.keys(st.writes[0].body).sort(), Object.keys(RULES).sort());
});

test('whole set: limits merge one level down, so a line not named stays; no read, no proposal', async () => {
  const saved = { id: 'finance.unit_pnl_limits', lines: { cleaning: { maxPct: 10 }, utilities: { maxSen: 50000 } }, marginMin: 12 };
  const { st, deps } = erp({ noPreview: true, records: { '/api/finance/unit-pnl-limits': saved } });
  const p = await X.proposeChange(deps, { action_id: 'finance_unit_pnl_limits_set', changes: { lines: { cleaning: { maxPct: 8 } } } });
  assert.equal(p.ok, true, p.message);
  const body = [...st.pending.values()][0].payload.body;
  assert.deepEqual(body, { lines: { cleaning: { maxPct: 8 }, utilities: { maxSen: 50000 } }, marginMin: 12 });
  assert.match(p.body.summary, /marginMin: 12 \(unchanged\)/);

  const blind = erp({ noPreview: true });
  const b = await X.proposeChange(blind.deps, { action_id: 'finance_unit_pnl_limits_set', changes: { marginMin: 5 } });
  assert.equal(b.ok, false);
  assert.equal(blind.st.pending.size, 0);
});
