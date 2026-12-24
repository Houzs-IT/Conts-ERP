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
  assert.ok(lines.some(l => /amount: none -> RM 120\.00 \(12000 sen\)$/.test(l)), 'money is RM in a trial run too');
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

test('the dry run opens nothing: every previewed entry was open already, high, and has nothing to read before it', () => {
  const on = C.CATALOG.filter(e => e.preview);
  assert.equal(on.length, C.PREVIEWED.size, 'an id in PREVIEWED that is not an open action with nothing to read');
  for (const e of on) {
    assert.equal(e.tier, 'high', e.id);
    assert.equal(e.open, true, e.id);
    assert.equal(e.showsSentOnly, true, e.id);
    assert.ok(!e.removal, e.id);
    assert.ok(C.PREVIEWED.has(e.id), e.id);
  }
  // Closed since this was first written: a dry run does not bring them back.
  for (const id of ['tasks_bulk_assign', 'statements_generate', 'housekeeping_assign_building', 'housekeeping_clean_prices_create', 'payroll_rules_set', 'settings_set']) {
    assert.equal(C.catalogEntry(id).tier, 'excluded', id);
    assert.equal(C.catalogEntry(id).preview, undefined, id);
  }
});

/** A stand-in ERP whose dry run answers `plans` in turn (the last one repeats). */
/** The statement every run here names, as the ERP's own list has it (mcpRecords.ts reads it for the card). */
const STATEMENTS = { '/api/statements': { data: [{ id: 'ZZTEST-ST1', ownerName: 'ZZTEST Owner', period: '2026-11', state: 'finalised', netPayout: 12000 }] } };
function erp({ plans = [{ ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: plan('0b1c2d3e-0000-4000-8000-000000000001', 't1') }], records = STATEMENTS, routeRefuses = false, noPreview = false } = {}) {
  const st = { pending: new Map(), writes: [], audits: [], previews: [], commits: [], n: 0 };
  const read = async (path) => (records[path] ? { ok: true, status: 200, value: structuredClone(records[path]) } : { ok: false, status: 404, message: 'Not found' });
  // As mcpPreview.dryRun: with a commit key (approval) the run commits only when its plan has that key, nothing deleted.
  const preview = async (req, commitKey) => {
    st.previews.push(req);
    const r0 = plans[Math.min(st.previews.length - 1, plans.length - 1)];
    const r = r0.ok ? { ...r0, key: await P.planKey(r0.changes) } : r0;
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
      return routeRefuses ? { status: 403, body: { error: { code: 'FORBIDDEN', message: 'Your access does not include this.' } } } : { status: 200, body: { created: 1, skipped: [] } };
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
  assert.match(card, /What it changes .* 2 records/);
  assert.match(card, /payouts new#1 \(new\)/);
  assert.match(card, /state: finalised -> paying/);
  assert.match(card, /worked out again/);
  const stored = [...st.pending.values()][0].payload;
  assert.equal(stored.planKey, await P.planKey(plan('x', 't')));
  assert.ok(stored.planFields.some(r => / state$/.test(r.field) && r.now === 'finalised' && r.after === 'paying'), 'the approval page gets the same records');
});

test('approve: one real run as the person, committed only when it does what was shown; else stale, nothing kept', async () => {
  const same = erp({ plans: [
    { ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: plan('0b1c2d3e-0000-4000-8000-000000000001', 't1') },
    { ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: plan('0b1c2d3e-0000-4000-8000-000000000009', 't2') },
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
    { ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: plan('a', 't1') },
    { ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: plan('a', 't1', 99999) },
  ] });
  const q = await X.proposeChange(stale.deps, RUN);
  await X.confirmChange(stale.deps, q.body.confirmationId);
  const s = await X.approveChange(stale.approval(), q.body.confirmationId);
  assert.equal(s.ok, false);
  assert.equal(s.status, 409);
  assert.match(s.message, /no longer change the same records/);
  assert.equal(stale.st.commits.length, 0);
  assert.equal(stale.st.writes.length, 0);
  // A run that now deletes a row is never kept, even with the same key otherwise.
  const del = erp({ plans: [
    { ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: plan('a', 't1') },
    { ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: [...plan('a', 't1'), { table: 'task_cleaners', id: '1 row(s)', action: 'task_cleaners.delete', before: null, after: null }] },
  ] });
  const dq = await X.proposeChange(del.deps, RUN);
  await X.confirmChange(del.deps, dq.body.confirmationId);
  assert.equal((await X.approveChange(del.approval(), dq.body.confirmationId)).status, 409);
  assert.equal(del.st.commits.length, 0);

  // A dry run that now fails (the route refuses, or it reaches outside) is refused too, nothing written.
  const fails = erp({ plans: [{ ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: plan('a', 't') }, { ok: false, status: 409, message: P.PREVIEW_OUTSIDE }] });
  const r = await X.proposeChange(fails.deps, RUN);
  await X.confirmChange(fails.deps, r.body.confirmationId);
  const f = await X.approveChange(fails.approval(), r.body.confirmationId);
  assert.equal(f.status, 409);
  assert.equal(fails.st.commits.length, 0);
  assert.equal(fails.st.writes.length, 0);
});

test('propose refuses: the route\'s own refusal, a delete nobody vetted, nothing to do', async () => {
  const forbidden = erp({ plans: [{ ok: false, status: 403, message: 'Finance access is required.' }] });
  const no = await X.proposeChange(forbidden.deps, RUN);
  assert.equal(no.status, 403);
  assert.match(no.message, /Finance access is required/);
  const invalid = erp({ plans: [{ ok: false, status: 422, message: 'That statement is not final.' }] });
  assert.match((await X.proposeChange(invalid.deps, RUN)).message, /Not proposed: That statement is not final/);

  const gone = { table: 'tasks', id: '2 row(s)', action: 'tasks.delete', before: null, after: null };
  const del = erp({ plans: [{ ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: [gone] }] });
  const d = await X.proposeChange(del.deps, RUN);
  assert.equal(d.status, 403);
  assert.match(d.message, /would delete records/);
  assert.match((await X.proposeChange(erp({ plans: [{ ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: [] }] }).deps, RUN)).message, /nothing would change/);
  for (const x of [forbidden, invalid, del]) { assert.equal(x.st.pending.size, 0); assert.equal(x.st.writes.length, 0); }
});

test('where no list can be made the card says why and works as before: approval sends it once', async () => {
  const many = Array.from({ length: P.MAX_PLAN_CHANGES + 1 }, (_, i) => ({ table: 'expenses', id: `ZZTEST-${i}`, action: 'expenses.update', before: { amount: 1 }, after: { amount: 2 } }));
  for (const [plans, why] of [
    [[{ ok: false, cannot: true, status: 409, message: P.PREVIEW_OUTSIDE }], /another system/],
    [[{ ok: false, cannot: true, status: 409, message: P.PREVIEW_SENDS }], /queues something/],
    [[{ ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: many }], /changes 201 records/],
  ]) {
    const x = erp({ plans });
    const p = await X.proposeChange(x.deps, RUN);
    assert.equal(p.ok, true, p.message);
    assert.match(p.body.summary, /could not be listed beforehand/);
    assert.match(p.body.summary, why);
    assert.match(p.body.summary, /statementIds: none -> /, 'what is sent is still shown');
    const stored = [...x.st.pending.values()][0].payload;
    assert.equal(stored.planKey, undefined);
    assert.match(stored.planNote, why);
    await X.confirmChange(x.deps, p.body.confirmationId);
    assert.equal(x.st.writes.length, 0, 'never from the chat');
    assert.equal((await X.approveChange(x.approval(), p.body.confirmationId)).ok, true);
    assert.equal(x.st.writes.length, 1);
  }
  // A vetted rewrite of a route's own rows (mcpWriteOverrides.ts) is said on the card, not refused.
  const own = erp({ plans: [{ ok: true, status: 200, answer: { created: 1, skipped: [] }, changes: [{ table: 'unit_cleaning_prices', id: '1 row(s)', action: 'unit_cleaning_prices.delete', before: null, after: null }] }] });
  const e = C.catalogEntry('housekeeping_unit_prices_set');
  const p = await X.proposeChange(own.deps, { action_id: e.id, changes: e.body === 'list' ? [] : { [e.body[0]]: 'ZZTEST' } });
  assert.equal(p.ok, true, p.message);
  assert.match(p.body.summary, /rewrites rows of its own \(unit_cleaning_prices/);
});

test('approval refuses hidden characters in the records listed, not only in what was sent', () => {
  const card = { body: { statementIds: ['ZZTEST'] }, label: 'ZZTEST', planFields: [{ field: 'payouts new#1: note', now: '(new record)', after: 'ZZ\u202eTEST' }] };
  assert.match(X.approvalTextRefusal('change', card), /records this would change/);
});
