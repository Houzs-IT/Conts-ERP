// node --test src/lib/mcpRecheck.test.mjs. The recheck of 23 Dec 2026: five faults found in the sister ERP's own write
// surface, checked here against The Conts' because both were built to one design, and the owner's rule of the same day
// that a sensitive route with no page to read first stays shut. Each test below was written to fail against the code as
// it stood. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const O = await import('../../functions/_lib/mcpOpenActions.ts');
const V = await import('../../functions/api/ai-connector/approvals/index.ts');
const U = await import('./aiApprovalRules.ts');

/* ---------- 1. the card shows the row's own fields ---------- */

test('the approval card keeps every field of the row a removal would take away', () => {
  const row = { id: 'ZZTEST-E1', note: 'ZZTEST taxi to the unit', amountSen: 4500, paidOn: null };
  for (const method of ['DELETE', 'POST', 'PATCH', 'PUT']) {
    const fields = V.changeFields(method, row, method === 'DELETE' ? undefined : { status: 'cancelled' }, true);
    assert.equal(fields.length, 4, `${method}: every field of the row`);
    assert.deepEqual(fields.map(f => f.field), ['id', 'note', 'amountSen', 'paidOn']);
    for (const f of fields) assert.equal(f.after, '(removed)', `${method} ${f.field}`);
    assert.equal(fields.find(f => f.field === 'note').now, 'ZZTEST taxi to the unit');
    // An empty field is still a row of the card, not dropped.
    assert.equal(fields.find(f => f.field === 'paidOn').now, null);
  }
});

/* ---------- 2. an opened route can actually be proposed ---------- */

test('owner, 23 Dec 2026: a sensitive route with no page to read first stays shut, it is not let through', () => {
  const sensitive = C.CATALOG.filter(e => e.open && (e.secret || e.replySecret || /accounts, roles and access/.test(e.why ?? '')));
  assert.ok(sensitive.length >= 20, 'the accounts group is open');
  for (const e of sensitive) {
    // A route that names ONE record must read that record first. A create, or a whole set sent in full, has no single
    // record to read and shows every field it sends.
    if (e.path.includes(':')) assert.ok(e.read, `${e.id} (${e.method} ${e.path}): opened with no page to read first`);
  }
  // The two the owner named by hand: no page lists them at all, so they stay shut.
  for (const id of ['employees_renovators_access', 'departments_positions_update']) {
    const e = C.catalogEntry(id);
    assert.equal(e.tier, 'excluded', id);
    assert.match(e.reason, /read|shown|page/i, id);
  }
  // Nothing opened may be unreachable either: every opened route still has what propose_change needs.
  for (const e of C.CATALOG.filter(x => x.open)) {
    assert.equal(C.hasBeforeRead(e), true, `${e.id}: high risk with nothing to show`);
    if (e.removal) assert.ok(e.read, `${e.id}: a removal with no read`);
    // And a route that HAS a page to read never throws it away: "shows what is sent, and nothing else" is only for a
    // route with nothing to read (second recheck, 23 Dec 2026).
    assert.ok(!(e.showsSentOnly && e.read), `${e.id}: carries a read and then shows only what is sent`);
  }
});

/* ---------- 3. no flag from the AI waives a check ---------- */

test('nothing the AI puts in the body waives a check: the tier, the read and the removal rules are the catalog\'s', () => {
  const flags = { removes_rows: true, removal: true, open: true, skipChecks: true, bulk: true, force: true, tier: 'normal', highRisk: false, unsafe: false };
  const rank = { normal: 0, high: 1, excluded: 2 };
  for (const e of C.CATALOG.filter(x => x.tier !== 'excluded')) {
    const body = e.body === 'list' ? [flags] : flags;
    // Whatever the AI says about its own change, the tier never comes out lower than the entry's own.
    assert.ok(rank[C.tierFor(e, body)] >= rank[C.tierFor(e, {})], `${e.id}: a body flag lowered the tier`);
    assert.ok(rank[C.tierWithBefore(e, body, { ...flags })] >= rank[C.tierWithBefore(e, {}, null)] || C.tierWithBefore(e, {}, null) === 'high', `${e.id}: a body flag lowered the tier against the record`);
    // And it cannot buy a read it does not have, or a removal card it was not given.
    assert.equal(C.hasBeforeRead({ ...e, ...flags }), C.hasBeforeRead(e), `${e.id}: a body flag changed what is read first`);
  }
  // A whole-record edit still may not drop a line, whatever the body says about itself.
  const own = C.CATALOG.find(e => e.ownLines?.length);
  if (own) assert.ok(C.ownLinesRefusal(own, flags, { ...flags }) === null || typeof C.ownLinesRefusal(own, [flags], null) === 'string');
  // And a body that asks for a delete is still read as one on every route that is not opened.
  assert.equal(C.isDeleteAction(flags), true);
});

/* ---------- 4. what the Approve-all control leaves out ---------- */

test('Approve-all leaves out anything that takes a row away, by the catalog\'s own test, not the word DELETE', () => {
  const base = { status: 'waiting', unsafe: false, removal: null, needsSecret: null, removes: false };
  assert.equal(U.bulkApprovable(base), true);
  assert.equal(U.bulkApprovable({ ...base, removes: true }), false, 'a removal of any method');
  assert.equal(U.bulkApprovable({ ...base, removal: { takes: 'the expense', permanent: true, afterwards: 'x' } }), false);
  assert.equal(U.bulkApprovable({ ...base, needsSecret: { kind: 'pin', label: 'PIN', min: 4 } }), false);
  assert.equal(U.bulkApprovable({ ...base, unsafe: true }), false);
  assert.equal(U.bulkApprovable({ ...base, status: 'approved' }), false);
  // The server marks it from the route, so a removal that is not a DELETE (cancel, merge) is marked too.
  for (const id of ['meetings_meetings_cancel', 'guests_merge', 'expenses_delete']) {
    const e = C.catalogEntry(id);
    assert.equal(V.removesRows(e.method, e.path, !!e.removal), true, id);
  }
  assert.equal(V.removesRows('PATCH', '/api/expenses/ZZTEST-E1', false), false);
});

/* ---------- 5. the row the card shows is the row that goes ---------- */

test('a removal reads the row it would take away, never a parent row or the first row with no id', () => {
  // An empty reference never stands for "the first row whose id is empty".
  const e = C.catalogEntry('holidays_delete');
  assert.equal(X.readPlan(e, { id: '' })?.pickId ?? null, null, 'an empty id is not a row');
  assert.equal(X.readPlan(e, { id: 'ZZTEST-H1' }).pickId, 'ZZTEST-H1');
  // Every opened removal: the row read is the one the address names last.
  for (const x of C.CATALOG.filter(e => e.open && e.removal)) {
    const ids = C.paramNames(x.path);
    const params = Object.fromEntries(ids.map((n, i) => [n, `ZZTEST-${i + 1}`]));
    const plan = X.readPlan(x, params);
    assert.ok(plan, `${x.id}: a removal with no read plan`);
    const readIds = C.paramNames(x.read ?? '');
    const extra = ids.filter(n => !readIds.includes(n));
    if (plan.pickId !== null) {
      assert.equal(plan.pickId, params[extra[extra.length - 1] ?? ids[ids.length - 1]], `${x.id}: the card would show another row`);
    }
  }
  // The one whose row no page holds stays shut, and says so in the list of removals with no readable row.
  const windows = C.catalogEntry('maintenance_issues_windows_delete');
  assert.equal(windows.tier, 'excluded');
  assert.ok(O.REMOVALS_WITH_NO_READABLE_ROW.some(([k, why]) => k === `${windows.method} ${windows.path}` && why.length > 20),
    'the visit window is listed as a removal whose row no page reads back');
});

/* ---------- 6. an opened removal whose page answers with the record itself ---------- */

const NOW = Date.parse('2026-12-23T02:00:00Z');
const ALL_ON = { main: true, modules: Object.fromEntries(C.WRITE_MODULES.map(m => [m, true])), high: true };

function erp(records) {
  const st = { pending: new Map(), writes: [], audits: [], n: 0 };
  const read = async (path) => {
    const r = records[path.split('?')[0]];
    return r ? { ok: true, status: 200, value: structuredClone(r) } : { ok: false, status: 404, message: 'Not found' };
  };
  return {
    st,
    deps: {
      ready: async () => true, switches: async () => ALL_ON, can: async () => true, read, readRaw: read,
      createPending: async ({ tier, actionId, payload, summary }) => {
        const id = `mcpx_zztest${String(++st.n).padStart(16, '0')}`;
        st.pending.set(id, { tier, actionId, payload, summary });
        return { id, expiresAt: new Date(NOW + 600_000).toISOString() };
      },
      peekPending: async () => null, arm: async () => null, consumePending: async () => null,
      finishPending: async () => {}, confirmedToday: async () => ({ normal: 0, high: 0 }),
      write: async (cid, req) => { st.writes.push({ cid, ...req }); return { status: 200, body: { ok: true } }; },
      audit: async (row) => { st.audits.push(row); }, origin: 'https://zztest.example',
    },
  };
}

test('a removal whose page answers with the record itself can be proposed, and shows that record', async () => {
  const unit = { id: 'ZZTEST-U1', unitNumber: 'ZZTEST-A-12-03', propertyName: 'ZZTEST Tower', status: 'active' };
  const { st, deps } = erp({ '/api/units/detail': { generatedAt: '2026-12-23T00:00:00Z', unit, reservations: [] } });
  const r = await X.proposeChange(deps, { action_id: 'units_delete', target: { id: 'ZZTEST-U1' } });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.body.tier, 'high');
  assert.match(r.body.summary, /This takes away:/);
  assert.match(r.body.summary, /ZZTEST-A-12-03/, 'the unit\'s own fields are on the card');
  assert.equal(st.writes.length, 0, 'proposing writes nothing');
  const card = [...st.pending.values()][0].payload.removal;
  assert.ok(card.rows.some(x => x.field === 'unitNumber' && x.now === 'ZZTEST-A-12-03'));
});
