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

test('the approval card keeps every field of the row a removal would take away', () => {
  const row = { id: 'ZZTEST-E1', note: 'ZZTEST taxi to the unit', amountSen: 4500, paidOn: null };
  for (const method of ['DELETE', 'POST', 'PATCH', 'PUT']) {
    const fields = V.changeFields(method, row, method === 'DELETE' ? undefined : { status: 'cancelled' }, true);
    assert.equal(fields.length, 4, `${method}: every field of the row`);
    assert.deepEqual(fields.map(f => f.field), ['id', 'note', 'amountSen', 'paidOn']);
    for (const f of fields) assert.equal(f.after, '(removed)', `${method} ${f.field}`);
    assert.equal(fields.find(f => f.field === 'note').now, 'ZZTEST taxi to the unit');
    assert.equal(fields.find(f => f.field === 'paidOn').now, null);
  }
});

test('owner, 23 Dec 2026: a sensitive route with no page to read first stays shut, it is not let through', () => {
  const sensitive = C.CATALOG.filter(e => e.open && (e.secret || e.replySecret || /accounts, roles and access/.test(e.why ?? '')));
  assert.ok(sensitive.length >= 12, 'the accounts group is open');
  for (const e of sensitive) {
    if (e.path.includes(':')) assert.ok(e.read, `${e.id} (${e.method} ${e.path}): opened with no page to read first`);
  }
  for (const id of ['employees_renovators_access', 'departments_positions_update']) {
    const e = C.catalogEntry(id);
    assert.equal(e.tier, 'excluded', id);
    assert.match(e.reason, /read|shown|page/i, id);
  }
  for (const e of C.CATALOG.filter(x => x.open)) {
    assert.equal(C.hasBeforeRead(e), true, `${e.id}: high risk with nothing to show`);
    if (e.removal) assert.ok(e.read, `${e.id}: a removal with no read`);
    assert.ok(!(e.showsSentOnly && e.read), `${e.id}: carries a read and then shows only what is sent`);
  }
});

test('nothing the AI puts in the body waives a check: the tier, the read and the removal rules are the catalog\'s', () => {
  const flags = { removes_rows: true, removal: true, open: true, skipChecks: true, bulk: true, force: true, tier: 'normal', highRisk: false, unsafe: false };
  const rank = { normal: 0, high: 1, excluded: 2 };
  for (const e of C.CATALOG.filter(x => x.tier !== 'excluded')) {
    const body = e.body === 'list' ? [flags] : flags;
    assert.ok(rank[C.tierFor(e, body)] >= rank[C.tierFor(e, {})], `${e.id}: a body flag lowered the tier`);
    assert.ok(rank[C.tierWithBefore(e, body, { ...flags })] >= rank[C.tierWithBefore(e, {}, null)] || C.tierWithBefore(e, {}, null) === 'high', `${e.id}: a body flag lowered the tier against the record`);
    assert.equal(C.hasBeforeRead({ ...e, ...flags }), C.hasBeforeRead(e), `${e.id}: a body flag changed what is read first`);
  }
  const own = C.CATALOG.find(e => e.ownLines?.length);
  if (own) assert.ok(C.ownLinesRefusal(own, flags, { ...flags }) === null || typeof C.ownLinesRefusal(own, [flags], null) === 'string');
  assert.equal(C.isDeleteAction(flags), true);
});

test('Approve-all leaves out anything that takes a row away, by the catalog\'s own test, not the word DELETE', () => {
  const base = { status: 'waiting', unsafe: false, removal: null, needsSecret: null, removes: false };
  assert.equal(U.bulkApprovable(base), true);
  assert.equal(U.bulkApprovable({ ...base, removes: true }), false, 'a removal of any method');
  assert.equal(U.bulkApprovable({ ...base, removal: { takes: 'the expense', permanent: true, afterwards: 'x' } }), false);
  assert.equal(U.bulkApprovable({ ...base, needsSecret: { kind: 'pin', label: 'PIN', min: 4 } }), false);
  assert.equal(U.bulkApprovable({ ...base, unsafe: true }), false);
  assert.equal(U.bulkApprovable({ ...base, status: 'approved' }), false);
  for (const id of ['meetings_meetings_cancel', 'guests_merge', 'expenses_delete']) {
    const e = C.catalogEntry(id);
    assert.equal(V.removesRows(e.method, e.path, !!e.removal), true, id);
  }
  assert.equal(V.removesRows('PATCH', '/api/expenses/ZZTEST-E1', false), false);
});

test('a removal reads the row it would take away, never a parent row or the first row with no id', () => {
  const e = C.catalogEntry('holidays_delete');
  assert.equal(X.readPlan(e, { id: '' })?.pickId ?? null, null, 'an empty id is not a row');
  assert.equal(X.readPlan(e, { id: 'ZZTEST-H1' }).pickId, 'ZZTEST-H1');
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
  const windows = C.catalogEntry('maintenance_issues_windows_delete');
  assert.equal(windows.tier, 'excluded');
  assert.ok(O.REMOVALS_WITH_NO_READABLE_ROW.some(([k, why]) => k === `${windows.method} ${windows.path}` && why.length > 20),
    'the visit window is listed as a removal whose row no page reads back');
});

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

test('a removal that takes only part of a record says the record stays, and shows what it sends', async () => {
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
  assert.equal(card.permanent, false);
  assert.equal(card.part, true);
  assert.doesNotMatch(card.afterwards, /Gone for good/);
  assert.match(card.takes, /moves? onto the guest kept|hidden from the list/i);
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

test('where the route keeps what it has, an empty box keeps it: nothing is overwritten', async () => {
  const rule = { kind: 'code', key: 'secret', label: 'New door code or pass key', min: 3, optional: true };
  assert.equal(S.typedSecretRefusal(rule, ''), null, 'empty is an answer');
  assert.equal(S.typedSecretRefusal(rule, undefined), null);
  assert.equal(U.secretNotReady(rule, ''), null, 'and the Approve button agrees');
  assert.match(S.typedSecretRefusal(rule, '12'), /at least 3 characters/, 'but a short one is still refused');
  assert.deepEqual(S.withTypedSecret({ label: 'ZZTEST' }, rule, ''), { label: 'ZZTEST' }, 'the route\'s own key is not sent at all');
  assert.deepEqual(S.withTypedSecret({ label: 'ZZTEST' }, rule, 'ZZ9'), { label: 'ZZTEST', secret: 'ZZ9' });
  for (const id of ['access_credentials_update', 'owners_accounts_update']) {
    const e = C.catalogEntry(id);
    assert.equal(e.secret?.optional, true, `${id}: relabelling must not reset the code or the account number`);
  }
  for (const id of ['access_credentials_create', 'owners_accounts_create']) {
    assert.notEqual(C.catalogEntry(id).secret?.optional, true, `${id}: a new record needs the value typed`);
  }
  const cred = { id: 'ZZTEST-C1', label: 'ZZTEST front door', kind: 'code', unitNumber: 'ZZTEST-A-12-03' };
  const { st, deps } = erp({ '/api/access-credentials': { data: [cred] } });
  const r = await X.proposeChange(deps, { action_id: 'access_credentials_update', target: { id: 'ZZTEST-C1' }, changes: { label: 'ZZTEST back door' } });
  assert.equal(r.ok, true, r.message);
  assert.match(r.body.summary, /Leave that box empty/i);
  assert.equal([...st.pending.values()][0].payload.secret.optional, true);
});

test('owner, 23 Dec 2026: an opened route whose handler deletes rows with no card stays shut', () => {
  const open = C.CATALOG.filter(e => e.tier !== 'excluded');
  const silent = open.filter(e => C.deletesRowsUnallowed(e.method, e.path) && !e.removal);
  assert.deepEqual(silent.map(e => e.id), [], 'every one of these must be excluded, not opened');
  for (const id of ['statements_unlock_final', 'airbnb_recon_undo', 'users_access_set']) {
    const e = C.catalogEntry(id);
    assert.equal(e.tier, 'excluded', id);
    assert.equal(e.reason, O.UNCARDED_DELETE_REASON, id);
  }
  assert.equal(C.catalogEntry('units_update').tier, 'high', 'a vetted delete-and-put-back is not caught by this');
  assert.equal(C.catalogEntry('expenses_delete').tier, 'high', 'a removal with a card is not caught by this');
  const sec = C.catalogEntry('users_security');
  assert.equal(sec.tier, 'excluded');
  assert.ok(!O.openRuleFor('POST', '/api/users/:id/security'), 'it is not opened anywhere');
});

const HOLIDAYS = [
  { id: 'ZZTEST-H1', date: '2027-01-01', name: 'ZZTEST New Year', state: null, staffDayOff: true },
  { id: 'ZZTEST-H2', date: '2027-05-01', name: 'ZZTEST Labour Day', state: null, staffDayOff: true },
  { id: 'ZZTEST-H3', date: '2027-08-31', name: 'ZZTEST National Day', state: null, staffDayOff: true },
  { id: 'ZZTEST-H4', date: '2027-06-02', name: 'ZZTEST Harvest (one state)', state: 'ZZ', staffDayOff: true },
];

test('the staff holiday list names every day the sent list would delete, and leaves the state days out of it', async () => {
  const { st, deps } = erp({ '/api/holidays': { data: HOLIDAYS } });
  const sent = [{ date: '2027-01-01', name: 'ZZTEST New Year' }, { date: '2027-05-01', name: 'ZZTEST Labour Day (renamed)' }];
  const r = await X.proposeChange(deps, { action_id: 'leaves_holidays_set', target: {}, changes: sent });
  assert.equal(r.ok, true, r.message);
  assert.equal(r.body.tier, 'high', 'it waits for the person in the ERP');
  const p = [...st.pending.values()][0].payload;
  const card = p.removal;
  assert.ok(card, 'it carries a removal card now');
  assert.deepEqual(card.rows.map(x => x.field), ['2027-08-31']);
  assert.match(card.rows[0].now, /ZZTEST National Day/);
  assert.equal(card.rows[0].after, R.REMOVED);
  assert.match(card.takes, /1 row of the staff holiday list/);
  assert.match(card.afterwards, /cannot be found again/);
  assert.match(card.afterwards, /one state only/, 'and it says which days it never touches');
  assert.match(r.body.summary, /2027-08-31/);
  assert.match(r.body.summary, /ZZTEST National Day/);
  assert.match(r.body.summary, /holds 2 rows/);
  assert.doesNotMatch(r.body.summary, /ZZTEST Harvest/, 'a state holiday is never at stake here');
  assert.equal(st.writes.length, 0, 'nothing ran');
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
  const silent = C.CATALOG.filter(x => x.tier !== 'excluded' && C.deletesRowsUnallowed(x.method, x.path) && !x.removal);
  assert.deepEqual(silent.map(x => x.id), []);
  assert.match(e.summary, /staff holiday list/i);
  assert.match(e.summary, /replac|set the whole|leaves out/i);
});

test('the summary the AI picks an action by agrees with its handler', () => {
  const merge = C.catalogEntry('guests_merge');
  assert.doesNotMatch(merge.summary, /cannot be undone/i, 'the guest at the address is kept, hidden as a duplicate');
  assert.match(merge.summary, /keep|duplicate/i);
  const day = C.catalogEntry('attendance_delete');
  assert.doesNotMatch(day.summary, /^Delete an attendance record$/, 'the day stays; only the clock-out is cleared');
  assert.match(day.summary, /clock-out/i);
  for (const e of C.CATALOG.filter(x => x.removal && x.tier !== 'excluded')) {
    if (e.removal.part || !e.removal.permanent) assert.doesNotMatch(e.summary, /cannot be undone|for good/i, e.id);
  }
});

test('saving the hours grid names each row the "removed" list deletes, and nothing it merely rewrites', async () => {
  const rows = [
    { id: 'ZZTEST-W1', employeeName: 'ZZTEST Siti', workDate: '2026-12-20', hours: 8, department: 'ZZTEST Cleaning' },
    { id: 'ZZTEST-W2', employeeName: 'ZZTEST Ahmad', workDate: '2026-12-20', hours: 6, department: 'ZZTEST Cleaning' },
    { id: 'ZZTEST-W3', employeeName: 'ZZTEST Siti', workDate: '2026-12-21', hours: 4, department: 'ZZTEST Cleaning' },
  ];
  const { st, deps } = erp({ '/api/working-hours': { rows } });
  const r = await X.proposeChange(deps, {
    action_id: 'working_hours_set', target: {},
    changes: { rows: [{ id: 'ZZTEST-W1', hours: 9 }], removed: ['ZZTEST-W2'] },
  });
  assert.equal(r.ok, true, r.message);
  const card = [...st.pending.values()][0].payload.removal;
  assert.deepEqual(card.rows.map(x => x.field), ['ZZTEST-W2'], 'only the row on the removed list');
  assert.match(card.rows[0].now, /ZZTEST Ahmad/);
  assert.match(card.rows[0].now, /2026-12-20/);
  assert.equal(card.rows[0].after, R.REMOVED);
  assert.match(r.body.summary, /ZZTEST Ahmad/);
  assert.doesNotMatch(card.rows.map(x => x.field).join(), /ZZTEST-W1/, 'a row the save rewrites is not a removal');
  assert.equal(st.writes.length, 0);
  const b = erp({ '/api/working-hours': { rows } });
  const r2 = await X.proposeChange(b.deps, { action_id: 'working_hours_set', target: {}, changes: { rows: [{ id: 'ZZTEST-W1', hours: 9 }], removed: [] } });
  assert.equal(r2.ok, true, r2.message);
  assert.match(r2.body.summary, /Nothing is taken away/);
});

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
  const e = C.catalogEntry('user_access_set');
  assert.match(e.summary, /own permissions/i);
  assert.match(e.summary, /position/i);
  assert.equal(C.catalogEntry('working_hours_set').summary, 'Save the working-hours grid: the rows in "removed" are deleted');
});

test('a change that signs someone out says so on the card, and nothing of theirs is marked gone', async () => {
  const user = { id: 'ZZTEST-U9', fullName: 'ZZTEST Alice', email: 'alice@zztest', role: 'staff', isActive: true };
  const { st, deps } = erp({ '/api/users': { data: [user] } });
  const r = await X.proposeChange(deps, { action_id: 'users_update', target: { id: 'ZZTEST-U9' }, changes: { isActive: false } });
  assert.equal(r.ok, true, r.message);
  const card = [...st.pending.values()][0].payload.removal;
  assert.match(card.takes, /every sign-in this person has open/i);
  assert.match(card.takes, /extra desk roles/i, 'and the roles a move to another position drops');
  assert.equal(card.part, true);
  assert.equal(card.permanent, false, 'they can sign in again');
  assert.match(card.afterwards, /record itself stays/i);
  assert.ok(card.rows.every(x => x.after !== R.REMOVED), 'nothing of the record is marked removed');
  assert.match(r.body.summary, /signs them out everywhere/i, 'the summary the AI reads says it too');
  assert.equal(st.writes.length, 0);
});

test('the sign-out routes are vetted the repo\'s own way, and the department card names the roles it drops', () => {
  for (const k of ['POST /api/users', 'PATCH /api/users/:id', 'POST /api/housekeeping/cleaners/:id/access', 'POST /api/maintenance/technicians/:id/access']) {
    const [m, p] = k.split(' ');
    assert.equal(C.deletesRowsUnallowed(m, p), false, `${k}: its sign-in clear-out is written down`);
    assert.equal(C.CATALOG.find(e => e.method === m && e.path === p).tier, 'high', k);
  }
  assert.equal(C.catalogEntry('users_create').removal, undefined);
  for (const id of ['users_update', 'housekeeping_cleaners_access', 'maintenance_technicians_access']) {
    assert.match(C.catalogEntry(id).removal.takes, /sign-in/i, id);
  }
  assert.match(C.catalogEntry('departments_update').removal.takes, /extra desk roles/i);
  assert.match(C.catalogEntry('departments_update').removal.takes, /Management/);
  assert.deepEqual(C.CATALOG.filter(e => e.tier !== 'excluded' && C.deletesRowsUnallowed(e.method, e.path) && !e.removal).map(e => e.id), []);
});

test('a route that writes its own rows again is vetted in mcpWriteOverrides, never let through by a weaker rule', () => {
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
  assert.ok(!cant.has('POST /api/import/hostplatform-api'));
  assert.equal(C.catalogEntry('import_hostplatform_api_create').tier, 'high');
  for (const [k, why] of cant) {
    const [m, p] = k.split(' ');
    const e = C.CATALOG.find(x => x.method === m && x.path === p);
    assert.ok(e, k);
    assert.equal(e.tier, 'excluded', `${k}: it stays shut`);
    assert.ok(why.trim().length > 40, `${k}: in words the owner can read`);
  }
  assert.equal(C.catalogEntry('users_access_set').tier, 'excluded');
  assert.equal(C.catalogEntry('user_access_set').tier, 'high');
  assert.equal(cant.size + 1, 17, 'the shut half of the 34');
  assert.equal(C.catalogEntry('users_security').tier, 'excluded');
  assert.deepEqual(C.CATALOG.filter(e => e.tier !== 'excluded' && C.deletesRowsUnallowed(e.method, e.path) && !e.removal).map(e => e.id), []);
});
