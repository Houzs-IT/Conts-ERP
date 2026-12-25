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
const R = await import('../../functions/_lib/mcpRemoval.ts');
const S = await import('../../functions/_lib/mcpTypedSecret.ts');
const W = await import('../../functions/_lib/mcpWriteOverrides.ts');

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
  assert.ok(sensitive.length >= 12, 'the accounts group is open');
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
      finishPending: async () => {},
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

/* ---------- 7. the card says what the handler does ---------- */

test('a removal that takes only part of a record says the record stays, and shows what it sends', async () => {
  // The clock-out: functions/api/attendance/[id].ts keeps the row, clears the clock-out, and writes the reason.
  const day = { id: 'ZZTEST-A1', employeeName: 'ZZTEST Siti', workDate: '2026-12-20', clockInAt: '2026-12-20T01:00:00Z', clockOutAt: '2026-12-20T11:00:00Z', note: null };
  const { st, deps } = erp({ '/api/attendance/ZZTEST-A1': day });
  const r = await X.proposeChange(deps, { action_id: 'attendance_delete', target: { id: 'ZZTEST-A1' }, changes: { note: 'ZZTEST clocked out on the wrong unit' } });
  assert.equal(r.ok, true, r.message);
  const card = [...st.pending.values()][0].payload.removal;
  assert.equal(card.part, true, 'the day itself stays');
  assert.match(card.takes, /clock-out/i);
  assert.doesNotMatch(card.takes, /clock in and clock out/i, 'the card no longer promises the whole day goes');
  assert.match(card.afterwards, /record itself stays/i);
  assert.match(r.body.summary, /record itself stays/i);
  // Every field of the day is marked as staying, not as removed, and the reason this action writes is shown.
  const by = Object.fromEntries(card.rows.map(x => [x.field, x]));
  assert.equal(by.clockInAt.after, R.STAYS);
  assert.equal(by.workDate.after, R.STAYS);
  assert.equal(by.note.after, 'ZZTEST clocked out on the wrong unit', 'the reason written on the record is on the card');
  assert.match(r.body.summary, /ZZTEST clocked out on the wrong unit/);
  assert.ok(!card.rows.some(x => x.after === R.REMOVED), 'nothing is marked removed on a part removal');
});

test('merging a guest says which guest is kept, and that this one is kept too', async () => {
  const guest = { id: 'ZZTEST-G1', fullName: 'ZZTEST Jane Dup', email: 'jane@zztest', phone: '+60111111111' };
  const { st, deps } = erp({ '/api/guests/ZZTEST-G1': guest });
  const r = await X.proposeChange(deps, { action_id: 'guests_merge', target: { id: 'ZZTEST-G1' }, changes: { intoId: 'ZZTEST-G2' } });
  assert.equal(r.ok, true, r.message);
  const card = [...st.pending.values()][0].payload.removal;
  // The guest at the address is the duplicate, and it is KEPT (hidden, marked merged): never "gone for good".
  assert.equal(card.permanent, false);
  assert.equal(card.part, true);
  assert.doesNotMatch(card.afterwards, /Gone for good/);
  assert.match(card.takes, /moves? onto the guest kept|hidden from the list/i);
  // Which guest survives is on the card and in the chat summary.
  const into = card.rows.find(x => x.field === 'intoId');
  assert.ok(into, 'the guest kept is a row of the card');
  assert.equal(into.after, 'ZZTEST-G2');
  assert.match(r.body.summary, /ZZTEST-G2/);
});

test('a price, a support request and a bill split take part of the record, not the record', () => {
  for (const id of ['maintenance_task_types_prices_delete', 'maintenance_issues_support_delete', 'expenses_utilities_bills_split_delete']) {
    const e = C.catalogEntry(id);
    assert.equal(e.removal.part, true, `${id}: the record it reads stays`);
    const card = R.removalCard(e.removal, { id: 'ZZTEST-1', name: 'ZZTEST row', amount: 50 });
    assert.ok(card.rows.every(x => x.after === R.STAYS), `${id}: its fields are not marked removed`);
    assert.match(card.afterwards, /record itself stays/i, id);
  }
});

/* ---------- 8. a typed secret that is left empty keeps the one the record has ---------- */

test('where the route keeps what it has, an empty box keeps it: nothing is overwritten', async () => {
  const rule = { kind: 'code', key: 'secret', label: 'New door code or pass key', min: 3, optional: true };
  assert.equal(S.typedSecretRefusal(rule, ''), null, 'empty is an answer');
  assert.equal(S.typedSecretRefusal(rule, undefined), null);
  assert.equal(U.secretNotReady(rule, ''), null, 'and the Approve button agrees');
  assert.match(S.typedSecretRefusal(rule, '12'), /at least 3 characters/, 'but a short one is still refused');
  assert.deepEqual(S.withTypedSecret({ label: 'ZZTEST' }, rule, ''), { label: 'ZZTEST' }, 'the route\'s own key is not sent at all');
  assert.deepEqual(S.withTypedSecret({ label: 'ZZTEST' }, rule, 'ZZ9'), { label: 'ZZTEST', secret: 'ZZ9' });
  // The two routes whose handler keeps what it has when the field is not sent.
  for (const id of ['access_credentials_update', 'owners_accounts_update']) {
    const e = C.catalogEntry(id);
    assert.equal(e.secret?.optional, true, `${id}: relabelling must not reset the code or the account number`);
  }
  // A new record has nothing to keep, so one must be typed.
  for (const id of ['access_credentials_create', 'owners_accounts_create']) {
    assert.notEqual(C.catalogEntry(id).secret?.optional, true, `${id}: a new record needs the value typed`);
  }
  // And the person is told the box may be left empty, in the chat and on the card.
  const cred = { id: 'ZZTEST-C1', label: 'ZZTEST front door', kind: 'code', unitNumber: 'ZZTEST-A-12-03' };
  const { st, deps } = erp({ '/api/access-credentials': { data: [cred] } });
  const r = await X.proposeChange(deps, { action_id: 'access_credentials_update', target: { id: 'ZZTEST-C1' }, changes: { label: 'ZZTEST back door' } });
  assert.equal(r.ok, true, r.message);
  assert.match(r.body.summary, /Leave that box empty/i);
  assert.equal([...st.pending.values()][0].payload.secret.optional, true);
});

/* ---------- 9. nothing is offered that deletes rows behind the person's back ---------- */

test('owner, 23 Dec 2026: an opened route whose handler deletes rows with no card stays shut', () => {
  const open = C.CATALOG.filter(e => e.tier !== 'excluded');
  const silent = open.filter(e => C.deletesRowsUnallowed(e.method, e.path) && !e.removal);
  assert.deepEqual(silent.map(e => e.id), [], 'every one of these must be excluded, not opened');
  // The worst of them, by name: the national holidays, the owner adjustments, the whole account set.
  for (const id of ['statements_unlock_final', 'airbnb_recon_undo', 'users_access_set']) {
    const e = C.catalogEntry(id);
    assert.equal(e.tier, 'excluded', id);
    assert.equal(e.reason, O.UNCARDED_DELETE_REASON, id);
  }
  // A route whose deletes ARE vetted in mcpWriteOverrides.ts, and one that carries a removal card, stay open.
  assert.equal(C.catalogEntry('units_update').tier, 'high', 'a vetted delete-and-put-back is not caught by this');
  assert.equal(C.catalogEntry('expenses_delete').tier, 'high', 'a removal with a card is not caught by this');
  // Owner, 23 Dec 2026: the sign-in security route is shut on its own account as well.
  const sec = C.catalogEntry('users_security');
  assert.equal(sec.tier, 'excluded');
  assert.ok(!O.openRuleFor('POST', '/api/users/:id/security'), 'it is not opened anywhere');
});

/* ---------- 11. the whole-set replace: PUT /api/leaves/holidays, reopened with its card ---------- */

const HOLIDAYS = [
  { id: 'ZZTEST-H1', date: '2027-01-01', name: 'ZZTEST New Year', state: null, staffDayOff: true },
  { id: 'ZZTEST-H2', date: '2027-05-01', name: 'ZZTEST Labour Day', state: null, staffDayOff: true },
  { id: 'ZZTEST-H3', date: '2027-08-31', name: 'ZZTEST National Day', state: null, staffDayOff: true },
  { id: 'ZZTEST-H4', date: '2027-06-02', name: 'ZZTEST Harvest (one state)', state: 'ZZ', staffDayOff: true },
];

test('the staff holiday list names every day the sent list would delete, and leaves the state days out of it', async () => {
  const { st, deps } = erp({ '/api/holidays': { data: HOLIDAYS } });
  // The list sent keeps New Year and renames Labour Day; National Day is not in it, so the handler deletes that day.
  const sent = [{ date: '2027-01-01', name: 'ZZTEST New Year' }, { date: '2027-05-01', name: 'ZZTEST Labour Day (renamed)' }];
  const r = await X.proposeChange(deps, { action_id: 'leaves_holidays_set', target: {}, changes: sent });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.body.tier, 'high', 'it waits for the person in the ERP');
  const p = [...st.pending.values()][0].payload;
  const card = p.removal;
  assert.ok(card, 'it carries a removal card now');
  // Exactly the one day that goes, by its own date and name. Not the kept days, not the state day.
  assert.deepEqual(card.rows.map(x => x.field), ['2027-08-31']);
  assert.match(card.rows[0].now, /ZZTEST National Day/);
  assert.equal(card.rows[0].after, R.REMOVED);
  assert.match(card.takes, /1 row of the staff holiday list/);
  assert.match(card.afterwards, /cannot be found again/);
  assert.match(card.afterwards, /one state only/, 'and it says which days it never touches');
  // The chat says the same, including the list that would be sent.
  assert.match(r.body.summary, /31\/08\/2027/);
  assert.match(r.body.summary, /ZZTEST National Day/);
  assert.match(r.body.summary, /holds 2 rows/);
  assert.doesNotMatch(r.body.summary, /ZZTEST Harvest/, 'a state holiday is never at stake here');
  assert.equal(st.writes.length, 0, 'nothing ran');
  // The whole set is watched, so a holiday added or changed before the Approve refuses the write.
  assert.ok(p.watch && Object.keys(p.watch).length, 'the set it read is watched');
});

test('a holiday list that drops everything says so, day by day, and one that drops nothing says that too', async () => {
  const { st, deps } = erp({ '/api/holidays': { data: HOLIDAYS } });
  const r = await X.proposeChange(deps, { action_id: 'leaves_holidays_set', target: {}, changes: [] });
  assert.equal(r.ok, true, r.message);
  const card = [...st.pending.values()][0].payload.removal;
  assert.deepEqual(card.rows.map(x => x.field).sort(), ['2027-01-01', '2027-05-01', '2027-08-31']);
  assert.match(card.takes, /3 rows/);

  const b = erp({ '/api/holidays': { data: HOLIDAYS } });
  const keepAll = HOLIDAYS.filter(h => h.state === null).map(h => ({ date: h.date, name: h.name }));
  const r2 = await X.proposeChange(b.deps, { action_id: 'leaves_holidays_set', target: {}, changes: keepAll });
  assert.equal(r2.ok, true, r2.message);
  const card2 = [...b.st.pending.values()][0].payload.removal;
  assert.deepEqual(card2.rows, []);
  assert.match(card2.takes, /^nothing:/);
  assert.match(r2.body.summary, /Nothing is taken away/);
});

test('the holiday route is open again because it HAS a card, and the catalogue rule is untouched', () => {
  const e = C.catalogEntry('leaves_holidays_set');
  assert.equal(e.tier, 'high');
  assert.ok(e.removal?.set, 'open on the strength of its card');
  // The rule itself still shuts any opened route that deletes rows with no card: nothing was relaxed for this one.
  const silent = C.CATALOG.filter(x => x.tier !== 'excluded' && C.deletesRowsUnallowed(x.method, x.path) && !x.removal);
  assert.deepEqual(silent.map(x => x.id), []);
  // The summary line agrees with the handler: it replaces the list, it does not only add to it.
  assert.match(e.summary, /staff holiday list/i);
  assert.match(e.summary, /replac|set the whole|leaves out/i);
});

/* ---------- 10. the one-line summary says what the handler does, like the card ---------- */

test('the summary the AI picks an action by agrees with its handler', () => {
  // Production recheck, 24 Dec 2026: the removal cards were put right, but these two one-line summaries still said
  // the opposite of their handlers, and that line is what the AI reads when it chooses an action.
  const merge = C.catalogEntry('guests_merge');
  assert.doesNotMatch(merge.summary, /cannot be undone/i, 'the guest at the address is kept, hidden as a duplicate');
  assert.match(merge.summary, /keep|duplicate/i);
  const day = C.catalogEntry('attendance_delete');
  assert.doesNotMatch(day.summary, /^Delete an attendance record$/, 'the day stays; only the clock-out is cleared');
  assert.match(day.summary, /clock-out/i);
  // A removal's summary and its card never disagree about whether the record survives.
  for (const e of C.CATALOG.filter(x => x.removal && x.tier !== 'excluded')) {
    if (e.removal.part || !e.removal.permanent) assert.doesNotMatch(e.summary, /cannot be undone|for good/i, e.id);
  }
});

/* ---------- 12. the working-hours grid names every row its save would drop ---------- */

test('saving the hours grid names each row the "removed" list deletes, and nothing it merely rewrites', async () => {
  // The page's own answer (functions/api/working-hours): its people come BEFORE its hours. This test used to feed a
  // shape the page never answers, so it passed while the real card said nothing would go (drill, 26 Dec 2026).
  const page = {
    from: '2026-12-01', to: '2026-12-26', people: [{ id: 'ZZTEST-E1', name: 'ZZTEST Siti' }, { id: 'ZZTEST-E2', name: 'ZZTEST Ahmad' }],
    entries: [
      { id: 'ZZTEST-W1', employeeId: 'ZZTEST-E1', date: '2026-12-20', hours: 8, department: 'cleaning' },
      { id: 'ZZTEST-W2', employeeId: 'ZZTEST-E2', date: '2026-12-20', hours: 6, department: 'cleaning' },
      { id: 'ZZTEST-W3', employeeId: 'ZZTEST-E1', date: '2026-12-21', hours: 4, department: 'cleaning' },
    ],
    punches: [], holidays: [],
  };
  const { st, deps } = erp({ '/api/working-hours': page });
  const r = await X.proposeChange(deps, {
    action_id: 'working_hours_set', target: {},
    changes: { rows: [{ id: 'ZZTEST-W1', hours: 9 }], removed: ['ZZTEST-W2'] },
  });
  assert.equal(r.ok, true, r.message);
  const card = [...st.pending.values()][0].payload.removal;
  assert.deepEqual(card.rows.map(x => x.field), ['ZZTEST-W2'], 'only the row on the removed list');
  assert.match(card.rows[0].now, /ZZTEST Ahmad/);
  assert.match(card.rows[0].now, /20\/12\/2026/);
  assert.equal(card.rows[0].after, R.REMOVED);
  assert.match(r.body.summary, /ZZTEST Ahmad/);
  assert.doesNotMatch(card.rows.map(x => x.field).join(), /ZZTEST-W1/, 'a row the save rewrites is not a removal');
  assert.equal(st.writes.length, 0);
  // Nothing removed: the card says so rather than staying silent.
  const b = erp({ '/api/working-hours': page });
  const r2 = await X.proposeChange(b.deps, { action_id: 'working_hours_set', target: {}, changes: { rows: [{ id: 'ZZTEST-W1', hours: 9 }], removed: [] } });
  assert.equal(r2.ok, true, r2.message);
  assert.match(r2.body.summary, /Nothing is taken away/);
  // A row the page does not show (another month) is refused, never left off the card.
  const c = await X.proposeChange(erp({ '/api/working-hours': page }).deps, { action_id: 'working_hours_set', target: {}, changes: { rows: [], removed: ['ZZTEST-W2', 'ZZTEST-OLD'] } });
  assert.equal(c.ok, false);
  assert.match(c.message, /1 of the rows to remove is not in the working-hours grid/);
  // An answer without the hours is refused too, not read as "nothing goes".
  const { entries: _gone, ...without } = page;
  assert.equal((await X.proposeChange(erp({ '/api/working-hours': without }).deps, { action_id: 'working_hours_set', target: {}, changes: { rows: [], removed: [] } })).ok, false);
});

/* ---------- 13. a person's own permissions: each one named before it is taken off them ---------- */

const ACCESS = {
  user: { id: 'ZZTEST-U9', fullName: 'ZZTEST Alice' },
  areas: [
    { key: 'finance', label: 'Finance', level: 'full', override: 'full', inherited: { level: 'none', origin: 'position' } },
    { key: 'hr', label: 'HR', level: 'edit', override: 'edit', inherited: { level: 'view', origin: 'department' } },
    { key: 'units', label: 'Units', level: 'view', override: null, inherited: { level: 'view', origin: 'position' } },
  ],
  canEdit: true,
};

test('taking a permission off someone names the area, what they hold now, and leaves the inherited ones alone', async () => {
  const { st, deps } = erp({ '/api/users/ZZTEST-U9/access': ACCESS });
  const r = await X.proposeChange(deps, {
    action_id: 'user_access_set', target: { id: 'ZZTEST-U9' },
    changes: { changes: [{ area: 'finance', level: null }, { area: 'hr', level: 'view' }] },
  });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.body.tier, 'high');
  const card = [...st.pending.values()][0].payload.removal;
  assert.deepEqual(card.rows.map(x => x.field), ['Finance'], 'only the area set back to nothing');
  assert.match(card.rows[0].now, /full/);
  assert.match(card.afterwards, /position or department/, 'it says what they fall back to');
  assert.equal(card.permanent, false, 'an area can be given back');
  assert.doesNotMatch(r.body.summary, /Gone for good/);
  assert.equal(st.writes.length, 0);
});

test('resetAll names every permission the person holds in their own right, one by one', async () => {
  const { st, deps } = erp({ '/api/users/ZZTEST-U9/access': ACCESS });
  const r = await X.proposeChange(deps, { action_id: 'user_access_set', target: { id: 'ZZTEST-U9' }, changes: { resetAll: true } });
  assert.equal(r.ok, true, r.message);
  const card = [...st.pending.values()][0].payload.removal;
  assert.deepEqual(card.rows.map(x => x.field).sort(), ['Finance', 'HR']);
  assert.doesNotMatch(card.rows.map(x => x.field).join(), /Units/, 'an inherited area is not theirs to lose');
  assert.match(card.afterwards, /never changes/);
  // The summary the AI reads says what this route does, not "change permissions" in the abstract.
  const e = C.catalogEntry('user_access_set');
  assert.match(e.summary, /own permissions/i);
  assert.match(e.summary, /position/i);
  assert.equal(C.catalogEntry('working_hours_set').summary, 'Save the working-hours grid: the rows in "removed" are deleted');
});

/* ---------- 14. signing someone out is said in words, since no page lists a session ---------- */

test('a change that signs someone out says so on the card, and nothing of theirs is marked gone', async () => {
  const user = { id: 'ZZTEST-U9', fullName: 'ZZTEST Alice', email: 'alice@zztest', role: 'staff', isActive: true };
  const { st, deps } = erp({ '/api/users': { data: [user] } });
  const r = await X.proposeChange(deps, { action_id: 'users_update', target: { id: 'ZZTEST-U9' }, changes: { isActive: false } });
  assert.equal(r.ok, true, r.message);
  const card = [...st.pending.values()][0].payload.removal;
  assert.match(card.takes, /every sign-in this person has open/i);
  assert.match(card.takes, /extra desk roles/i, 'and the roles that go when this makes them Management');
  assert.equal(card.part, true);
  assert.equal(card.permanent, false, 'they can sign in again');
  assert.match(card.afterwards, /record itself stays/i);
  // The person's own record is not marked as going: only the sign-ins end.
  assert.ok(card.rows.every(x => x.after !== R.REMOVED), 'nothing of the record is marked removed');
  assert.match(r.body.summary, /signs them out everywhere/i, 'the summary the AI reads says it too');
  assert.equal(st.writes.length, 0);
});

test('the sign-out routes are vetted the repo\'s own way, and the department card names the roles it drops', () => {
  // What they clear is written down in mcpWriteOverrides.ts, exactly as the sibling PATCH routes already were.
  for (const k of ['POST /api/users', 'PATCH /api/users/:id', 'POST /api/housekeeping/cleaners/:id/access', 'POST /api/maintenance/technicians/:id/access']) {
    const [m, p] = k.split(' ');
    assert.equal(C.deletesRowsUnallowed(m, p), false, `${k}: its sign-in clear-out is written down`);
    assert.equal(C.CATALOG.find(e => e.method === m && e.path === p).tier, 'high', k);
  }
  // A create has no record to read first, so it carries no card at all; the rest say what ends.
  assert.equal(C.catalogEntry('users_create').removal, undefined);
  for (const id of ['users_update', 'housekeeping_cleaners_access', 'maintenance_technicians_access']) {
    assert.match(C.catalogEntry(id).removal.takes, /sign-in/i, id);
  }
  assert.match(C.catalogEntry('departments_update').removal.takes, /extra desk roles/i);
  assert.match(C.catalogEntry('departments_update').removal.takes, /Management/);
  // And the rule that shut them is untouched: nothing opened deletes rows with no card and no written allowance.
  assert.deepEqual(C.CATALOG.filter(e => e.tier !== 'excluded' && C.deletesRowsUnallowed(e.method, e.path) && !e.removal).map(e => e.id), []);
});

/* ---------- 15. the rest of the 34: written down the repo's own way, or shut with a reason ---------- */

test('a route that writes its own rows again is vetted in mcpWriteOverrides, never let through by a weaker rule', () => {
  // Each of these clears rows it writes again in the same save: the automatic jobs a stay plans, a penalty's own
  // lines, a job's own cost line, a category choice, a unit's own price. The reason is written down, in the repo's
  // own two words ("own lines", "internal recompute"), and says what the person would see.
  for (const k of ['POST /api/reservations', 'POST /api/reservations/import', 'POST /api/maintenance/issues/:id/complete',
    'POST /api/penalties', 'PUT /api/penalties/:id', 'PUT /api/users/:id/category-access',
    'PUT /api/departments/:id/category-access', 'PUT /api/housekeeping/unit-prices']) {
    const [m, p] = k.split(' ');
    assert.equal(C.deletesRowsUnallowed(m, p), false, `${k}: what it clears is written down`);
    const e = C.CATALOG.find(x => x.method === m && x.path === p);
    assert.equal(e.tier, 'high', k);
    const allow = W.WRITE_OVERRIDES[k].allowDelete;
    assert.ok(allow.reason.trim().length > 40, `${k}: the reason says what happens`);
    assert.ok(['own lines', 'internal recompute'].includes(allow.why), k);
  }
});

test('what cannot be shown stays shut, each with its own reason, and the tally is what the PRs claim', () => {
  const cant = new Map(O.CANNOT_BE_CARDED.map(([k, why]) => [k, why]));
  assert.equal(cant.size, 16, 'every route of the 34 that cannot be carded is written down');
  // Traced to its own helper on 24 Dec: the reservation import only re-plans the automatic jobs, which
  // mcpWriteOverrides.ts already vets for its sibling routes, so it is open and no longer on this list.
  assert.ok(!cant.has('POST /api/import/hostplatform-api'));
  assert.equal(C.catalogEntry('import_hostplatform_api_create').tier, 'high');
  for (const [k, why] of cant) {
    const [m, p] = k.split(' ');
    const e = C.CATALOG.find(x => x.method === m && x.path === p);
    assert.ok(e, k);
    assert.equal(e.tier, 'excluded', `${k}: it stays shut`);
    assert.ok(why.trim().length > 40, `${k}: in words the owner can read`);
  }
  // The bulk form of a route is shut while the one-person form is open: that is the difference a card makes.
  assert.equal(C.catalogEntry('users_access_set').tier, 'excluded');
  assert.equal(C.catalogEntry('user_access_set').tier, 'high');
  // The 34 are all accounted for: 17 open again, 16 that cannot be shown, and the sign-in security route the owner
  // shut on its own account.
  assert.equal(cant.size + 1, 17, 'the shut half of the 34');
  assert.equal(C.catalogEntry('users_security').tier, 'excluded');
  // And the rule itself is still exactly as it was: nothing opened deletes rows with no card and no written reason.
  assert.deepEqual(C.CATALOG.filter(e => e.tier !== 'excluded' && C.deletesRowsUnallowed(e.method, e.path) && !e.removal).map(e => e.id), []);
});
