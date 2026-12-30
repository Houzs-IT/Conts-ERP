// node --test src/lib/mcpWords.test.mjs. What staff read for an AI Connector change holds no code: every open action's
// card is made and checked for addresses, code names, status numbers, raw values and timestamps. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const W = await import('../../functions/_lib/mcpWords.ts');
const T = await import('../../functions/_lib/mcpTitles.ts');
const A = await import('../../functions/_lib/mcpAlsoHappens.ts');
const P = await import('./aiApprovalRules.ts');
const R = await import('../../functions/_lib/mcpRemoval.ts');

const CODE = [
  ['an address', /\/api\/|\b(GET|POST|PUT|PATCH|DELETE) \//],
  ['a code name', /[a-z]_[a-z]/],
  ['a camelCase name', /\b[a-z]+[A-Z][a-z]+/],
  ['a status number', /HTTP \d/],
  ['a raw value', /\b(null|undefined|true|false)\b|\[object/],
  ['a permission key', /\barea:|\bownGrant\b|\b[a-z]+\.(read|write|manage)\b/],
  ['a time stamp', /\d{4}-\d{2}-\d{2}T/],
];
// Brand and screen words that look like code names.
const readable = (text, where) => {
  const t = text.replace(/HostPlatform|iPhone/g, '');
  for (const [what, re] of CODE) assert.ok(!re.test(t), `${where} shows ${what}: ${t.match(re)?.[0]} in\n${t}`);
};

const sample = k => (/Sen$|amount|price|fee|pay|cost|rate$|charge/i.test(k) ? 12000 : /date|day$|On$|^from$|^to$/.test(k) ? '2027-04-12' : /At$/.test(k) ? '2027-04-12T06:00:00Z'
  : /Ids$/.test(k) ? ['zz_00112233445566'] : /Id$|_id$|^id$/.test(k) ? 'zz_00112233445566' : /^(is|has|needs|requires|active|enabled|external)/.test(k) ? true
    : /^(state|status|kind|type)$/.test(k) ? 'deep_clean' : 'ZZTEST');

test('every open action makes a card without codes', () => {
  const open = C.CATALOG.filter(e => e.tier !== 'excluded');
  assert.ok(open.length > 200);
  for (const e of open) {
    const keys = Array.isArray(e.body) ? e.body : [];
    const body = e.body === 'list' ? [{ date: '2027-04-12', name: 'ZZTEST', isActive: false }] : Object.fromEntries(keys.map(k => [k, sample(k)]));
    const before = { id: 'zz_00112233445566', name: 'ZZTEST', updatedAt: '2027-04-12T06:00:00Z', isActive: true, payDate: null, ...Object.fromEntries(keys.map(k => [k, sample(k)])) };
    for (const was of [before, null]) {
      if (!was && e.method !== 'POST') continue;
      readable(X.changeSummary(e, { path: e.path, body, before: was, label: 'ZZTEST', tier: 'high' }), e.id);
    }
  }
});

test('money, dates, yes and no, empty and codes read the way the screens write them', () => {
  assert.equal(W.valueWords('amount', 123450), 'RM 1,234.50');
  assert.equal(W.valueWords('dueOn', '2026-12-25'), '25/12/2026');
  assert.equal(W.valueWords('dueAt', '2026-12-25T06:00:00Z'), '25/12/2026 14:00');
  assert.equal(W.valueWords('isActive', false), 'No');
  assert.equal(W.valueWords('notes', null), '(empty)');
  assert.equal(W.valueWords('state', 'checked_in'), 'Checked in');
  assert.equal(W.valueWords('unitId', 'u_8837aabbccdd'), 'ID ending bbccdd');
  assert.equal(W.valueWords('title', 'x\nStatus: Approved'), '"x\\nStatus: Approved"');
});

test('a refusal that is only a code becomes a sentence', () => {
  assert.equal(W.plainError('HTTP 500', 500), 'The Conts had a problem. Try again in a minute, or tell IT');
  assert.equal(W.plainError('OVERLAP', 409), 'somebody else changed it. Read it again first');
  assert.equal(W.plainError('November is closed.', 409), 'November is closed.');
});


test('the first line says this change on this record, and a new record shows no id', () => {
  const say = (id, body, before, record) => T.titleLine(C.catalogEntry(id), { record, body, before, path: '/api/x' });
  assert.equal(say('reservation_status', { state: 'checked_in' }, { guestName: 'ZZ Guest', unitName: 'ZZ-01' }, 'HMABC123'), 'Check in reservation HMABC123 (ZZ Guest, ZZ-01)');
  assert.equal(say('reservation_status', { state: 'pending' }, null, 'HMABC123'), 'Change the status of reservation HMABC123');
  assert.equal(say('suppliers_create', {}, null, ''), 'Add a supplier');
});

test('no open action has a first line that lists everything it could do', () => {
  for (const e of C.CATALOG.filter(x => x.tier !== 'excluded')) {
    const line = T.titleLine(e, { record: '', body: {}, before: null, path: e.path });
    assert.ok(!/[():{}]/.test(line), `${e.id}: ${line}`);
  }
});

test('what else happens is said only for actions that are offered, and only when this change causes it', () => {
  for (const id of Object.keys(A.EFFECTS)) assert.ok(C.catalogEntry(id) && C.catalogEntry(id).tier !== 'excluded', id);
  const also = (id, body, before) => A.alsoHappens(id, { body, before, path: '/api/x' });
  assert.ok(also('reservation_status', { state: 'checked_out' }, { state: 'checked_in' }).some(l => /cleaning job is added/.test(l)));
  assert.deepEqual(also('reservation_status', { state: 'checked_in' }, { state: 'checked_in' }), []);
  assert.deepEqual(also('users_update', { isActive: true }, { email: 'a@zz' }), []);
  assert.deepEqual(also('users_update', { isActive: false }, { email: 'a@zz' }), ['It signs them out everywhere.', 'Any cleaner or technician list entry of theirs is switched off too.']);
});

test('a sentence that depends on the record or on what is sent is said only when it holds', () => {
  const says = (id, words, body, before, path = '/api/x') => A.alsoHappens(id, { body, before, path }).some(l => words.test(l));
  const both = (id, words, yes, no) => {
    assert.ok(says(id, words, ...yes), `${id} ${words}: not said when true`);
    assert.ok(!says(id, words, ...no), `${id} ${words}: said when not true`);
  };
  const to = state => ({ state });
  both('reservation_status', /Nothing is refunded/, [to('cancelled'), to('confirmed')], [to('confirmed'), to('pending')]);
  both('reservation_status', /waiting for a clean/, [to('checked_in'), to('checked_out')], [to('checked_in'), to('confirmed')]);
  both('reservation_status', /goes back to ready/, [to('confirmed'), to('checked_in')], [to('confirmed'), to('pending')]);
  both('reservations_cancel', /Nothing is refunded/, [{}, to('confirmed')], [{}, to('cancelled')]);
  // The owner's own stay is cleaned after as well; a repair block is not (chew agreed, 22 Dec 2026).
  for (const channel of ['direct', 'owner_stay']) assert.ok(says('reservations_create', /cleaning job is planned/, { channel }, {}), channel);
  both('blocks', /cleaning job is planned/, [{ kind: 'owner_stay', from: 'a', to: 'b' }, {}], [{ kind: 'maintenance', from: 'a', to: 'b' }, {}]);
  both('reservations_dates_update', /invoice/, [{}, to('confirmed')], [{}, to('inquiry')]);
  both('reservation_details', /shows the new time/, [{ checkInTime: '14:00' }, {}], [{ checkOutTime: '12:00' }, {}]);
  both('reservation_details', /pass key job is planned/, [{ selfCheckIn: false }, {}], [{ selfCheckIn: true }, {}]);
  both('import_hostplatform_api_create', /preview/, [{ preview: true }, {}], [{}, {}]);
  both('operations_service_prices_import', /Nothing is saved/, [{ dryRun: true }, {}], [{ dryRun: false }, {}]);
  both('tasks_complete', /cleaning charge/, [{}, { kind: 'turnover', state: 'open' }], [{}, { kind: 'inspection', state: 'open' }]);
  both('tasks_complete', /ready/, [{}, { kind: 'turnover', state: 'open' }], [{}, { kind: 'turnover', state: 'resolved' }]);
  both('maintenance_issues_complete', /becomes a cost/, [{ finalAmount: 100 }, to('open')], [{ finalAmount: 0 }, to('open')]);
  both('maintenance_issues_complete', /earlier finish/, [{ finalAmount: 0 }, to('open')], [{ finalAmount: 100 }, to('open')]);
  both('maintenance_issues_complete', /reported it/, [{ finalAmount: 0 }, to('open')], [{ finalAmount: 0 }, to('resolved')]);
  both('statements_adjust', /generated again/, [{}, to('provisional')], [{}, to('finalised')]);
  both('messages_create', /access details/, [{ kind: 'access_details', reservationId: 'ZZ-1' }, {}], [{ kind: 'access_details' }, {}]);
  both('payroll_status', /cannot be reopened/, [{ action: 'pay' }, {}], [{ action: 'approve' }, {}]);
  both('payroll_status', /taken from pay/, [{ action: 'approve' }, {}], [{ action: 'pay' }, {}]);
  both('penalties_create', /straight away/, [{ submit: true }, {}], [{}, {}]);
  both('penalties_decide', /comes off/, [{}, {}, '/api/penalties/1/approve'], [{}, {}, '/api/penalties/1/reject']);
  both('reviews_guest_reviews_decide', /is sent/, [{}, {}, '/api/x/1/approve'], [{}, {}, '/api/x/1/discard']);
  both('users_update', /old email/, [{ email: 'b@zz' }, { email: 'a@zz' }], [{ email: 'a@zz' }, { email: 'a@zz' }]);
  both('users_update', /they can open/, [{ positionId: 'p2' }, { positionId: 'p1' }], [{ positionId: 'p1' }, { positionId: 'p1' }]);
});

test('one card carries at most four of these sentences', () => {
  const states = ['', 'inquiry', 'pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show', 'open', 'provisional'];
  const sent = { isActive: false, email: 'b@zz', departmentId: 'd', positionId: 'p', checkInTime: '14:00', selfCheckIn: false, finalAmount: 100, kind: 'access_details', reservationId: 'r', from: 'a', to: 'b', issueId: 'i' };
  for (const id of Object.keys(A.EFFECTS)) {
    for (const from of states) {
      for (const next of [...states, 'paid', 'failed', 'approve', 'pay', 'reopen']) {
        const n = A.alsoHappens(id, { body: { ...sent, state: next, action: next }, before: { state: from, kind: 'turnover' }, path: `/api/x/${next}` }).length;
        assert.ok(n <= 4, `${id} ${from} ${next}: ${n}`);
      }
    }
  }
});

test('a new PIN or reset link that would reach nobody is not offered, and the reason says where to make it', async () => {
  for (const id of ['housekeeping_cleaners_access', 'maintenance_technicians_access', 'users_reset_link']) {
    const e = C.catalogEntry(id);
    assert.equal(e.tier, 'excluded', id);
    assert.match(e.reason, /shown only on the screen/, id);
  }
});

test('the sign-out removal is on the card only when the login is switched off', async () => {
  const rule = (await import('../../functions/_lib/mcpOpenActions.ts')).OPEN_RULES['PATCH /api/users/:id'].removal;
  const card = body => R.removalCard(rule, { fullName: 'ZZTEST' }, body);
  assert.ok(card({ isActive: false }));
  for (const body of [{}, { isActive: true }, { fullName: 'ZZTEST B' }, { positionId: 'p2' }]) assert.equal(card(body), null, JSON.stringify(body));
});

test('a decided card says what became of it, with the reason when it was refused', () => {
  assert.equal(P.decidedLine('rejected', null), 'Rejected, nothing was changed');
  assert.equal(P.decidedLine('expired', null), 'Expired, nothing was changed');
  assert.equal(P.decidedLine('failed', 'November is closed.'), 'Approved, but not done');
  assert.match(P.afterRefusal('November is closed.'), /^Why: November is closed\. What to do:/);
  assert.match(P.decidedLine('failed', 'it is not known whether it was done.'), /Check the record/);
});


test('a removal card shows what helps recognise the record: in order, nothing empty, nothing twice', () => {
  const row = { id: 'zz_1', amount: 500, notes: 'x', status: 'paid', name: 'ZZ', full_name: null, paidOn: '2026-12-01', invoiceNo: 'INV-1', unitId: 'u1', createdAt: '2026-01-01T00:00:00Z' };
  assert.deepEqual(R.readableFields(row).map(f => f.field), ['invoiceNo', 'name', 'paidOn', 'amount', 'status']);
  const card = R.removalCard({ takes: 'ZZ', permanent: false, part: true }, row, {});
  const lines = R.removalSummaryLines(card, 'INV-1');
  assert.equal(lines.filter(l => /stays, apart from/.test(l)).length, 1);
  assert.ok(lines.every(l => !/-> \(stays\)/.test(l)));
});
