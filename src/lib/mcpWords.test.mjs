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

const T = await import('../../functions/_lib/mcpTitles.ts');
const A = await import('../../functions/_lib/mcpAlsoHappens.ts');
const P = await import('./aiApprovalRules.ts');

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
  assert.deepEqual(also('users_update', { isActive: false }, { email: 'a@zz' }), ['It signs them out everywhere.']);
});

test('a decided card says what became of it, with the reason when it was refused', () => {
  assert.equal(P.decidedLine('rejected', null), 'Rejected, nothing was changed');
  assert.equal(P.decidedLine('expired', null), 'Expired, nothing was changed');
  assert.equal(P.decidedLine('failed', 'November is closed.'), 'Approved, but not done');
  assert.match(P.afterRefusal('November is closed.'), /^Why: November is closed\. What to do:/);
  assert.match(P.decidedLine('failed', 'it is not known whether it was done.'), /Check the record/);
});

const R = await import('../../functions/_lib/mcpRemoval.ts');

test('a removal card shows what helps recognise the record: in order, nothing empty, nothing twice', () => {
  const row = { id: 'zz_1', amount: 500, notes: 'x', status: 'paid', name: 'ZZ', full_name: null, paidOn: '2026-12-01', invoiceNo: 'INV-1', unitId: 'u1', createdAt: '2026-01-01T00:00:00Z' };
  assert.deepEqual(R.readableFields(row).map(f => f.field), ['invoiceNo', 'name', 'paidOn', 'amount', 'status']);
  const card = R.removalCard({ takes: 'ZZ', permanent: false, part: true }, row, {});
  const lines = R.removalSummaryLines(card, 'INV-1');
  assert.equal(lines.filter(l => /stays, apart from/.test(l)).length, 1);
  assert.ok(lines.every(l => !/-> \(stays\)/.test(l)));
});
