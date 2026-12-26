// node --test src/lib/auditFeedWords.test.mjs. The System health history feed (card W-E, 26 Dec 2026; W8-29 found
// "Lee Wei Siang access rules insert - access rules - c23f4d8e-078"): one sentence per change, the record by its name,
// and a database-row entry left out beside the named action it echoes. The words (src/lib/auditFeedWords.ts) and the
// SQL (functions/_lib/auditFeed.ts) on real SQL (PGlite). Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import fs from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const W = await import('./auditFeedWords.ts');
const F = await import('../../functions/_lib/auditFeed.ts');

/* A few of the record History panel's words (components/RecordHistory.tsx ACTION), as the page passes them in. */
const ACTION = { 'user.invite': 'invited this person', 'guest.create': 'added this guest', 'reservation.create': 'created this reservation', 'reservation.cancel': 'cancelled the reservation', 'owner.create': 'added this owner' };
const known = (a) => ACTION[a];

test('a named action reads as a sentence, with the record in it by name', () => {
  assert.equal(W.feedPhrase('user.invite', 'W8 Walk Test', known), 'invited W8 Walk Test');
  assert.equal(W.feedPhrase('user.invite', null, known), 'invited a person');
  assert.equal(W.feedPhrase('owner.create', null, known), 'added an owner');
  assert.equal(W.feedPhrase('reservation.create', 'Ahmad Ali', known), 'created a reservation: Ahmad Ali');
  assert.equal(W.feedPhrase('reservation.cancel', 'Ahmad Ali', known), 'cancelled the reservation: Ahmad Ali');
});

test('a database-row entry reads as what changed, not as the table write', () => {
  assert.equal(W.feedPhrase('access_rules.insert', 'Sales', known), 'added an access rule: Sales');
  assert.equal(W.feedPhrase('users.insert', null, known), 'added an account');
  assert.equal(W.feedPhrase('task_cleaners.delete', 'Vista A-12-03 · Turnover', known), 'removed a cleaner on a cleaning job: Vista A-12-03 · Turnover');
  assert.equal(W.rowPhrase('user.invite'), null);
});

test('an action nobody has worded reads as words, never as its code', () => {
  assert.equal(W.feedPhrase('rate_card.delete', null, known), 'deleted a rate card');
  assert.equal(W.feedPhrase('settings.agreement_template', null, known), 'recorded: settings agreement template');
});

test('every action the server writes reads without "performed", a code or an id', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.ts$/.test(e.name) ? [`${d}/${e.name}`] : []);
  const actions = new Set();
  for (const f of walk('functions')) for (const m of fs.readFileSync(f, 'utf8').matchAll(/\baction: '([a-z_]+(?:\.[a-z_]+)+)'/g)) actions.add(m[1]);
  for (const t of ['reservations', 'users', 'access_rules', 'task_cleaners', 'role_access', 'owner_bank_accounts']) for (const op of ['insert', 'update', 'delete']) actions.add(`${t}.${op}`);
  assert.ok(actions.size > 50, `read ${actions.size} actions: the scan must see the server's code`);
  for (const a of actions) {
    for (const record of [null, 'Sales']) {
      const s = W.feedPhrase(a, record, known);
      assert.doesNotMatch(s, /performed/, a);
      assert.doesNotMatch(s, /[a-z]_[a-z]|[a-z]\.[a-z]/, `${a}: ${s}`);
      assert.doesNotMatch(s, /[0-9a-f]{8}-[0-9a-f]{4}-/, a);
    }
  }
});

/* ---------- the SQL on PGlite ---------- */

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
  create schema pos; set search_path = pos;
  create table audit_log (id int primary key, actor_id text, actor_label text, action text, entity_table text, entity_id text, source text, occurred_at text);
  create table users (id text primary key, full_name text);
  create table cleaners (id text primary key, full_name text);
  create table guests (id text primary key, full_name text);
  create table owners (id text primary key, display_name text);
  create table properties (id text primary key, name text);
  create table departments (id text primary key, name text);
  create table positions (id text primary key, name text);
  create table units (id text primary key, property_id text, unit_code text, unit_number text);
  create table reservations (id text primary key, guest_id text, external_ref text);
  create table tasks (id text primary key, unit_id text, title text);
  create table maintenance_issues (id text primary key, unit_id text, property_id text, title text);
  create table expenses (id text primary key, description text);
  create table issued_documents (id text primary key, doc_no text);
  create table owner_statements (id text primary key, owner_id text);
  insert into users values ('u-1', 'ZZTEST W8 Walk Test');
  insert into departments values ('d-1', 'ZZTEST Sales');
  insert into properties values ('p-1', 'ZZTEST Vista');
  insert into units values ('n-1', 'p-1', 'A-12-03', '12-03');
  insert into guests values ('g-1', 'ZZTEST Ahmad');
  insert into reservations values ('r-1', 'g-1', 'HM123');
  insert into tasks values ('t-1', 'n-1', 'Turnover');
  insert into maintenance_issues values ('m-1', null, 'p-1', 'Lift lobby lights'), ('m-2', 'n-1', null, 'Aircond leaking');
  insert into audit_log values
    (1, 'boss', 'Lee', 'user.invite', 'users', 'u-1', 'web', '2026-12-25T02:00:00.100Z'),
    (2, 'boss', 'Lee', 'users.insert', 'users', 'u-1', 'row', '2026-12-25T02:00:00.300Z'),
    (3, 'boss', 'Lee', 'access_rules.insert', 'access_rules', 'd-1', 'row', '2026-12-25T02:00:01.000Z'),
    (4, 'boss', 'Lee', 'reservations.update', 'reservations', 'r-1', 'row', '2026-12-25T03:00:30.000Z'),
    (5, 'boss', 'Lee', 'reservation.details', 'reservations', 'r-1', 'web', '2026-12-25T03:00:00.000Z'),
    (6, null, 'System', 'tasks.update', 'tasks', 't-1', 'system', '2026-12-25T04:00:00.000Z');
`);
const env = { TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

test('a row entry beside the named action it echoes is left out; one with no named twin stays', async () => {
  const ids = (await db.query(`SELECT a.id FROM audit_log a WHERE ${F.NOT_A_TWIN} ORDER BY a.id`)).rows.map((r) => r.id);
  // 2 echoes 1 (same record, 0.2 s apart). 3 has no named twin. 4 is 30 s from 5. 6 was written by the system.
  assert.deepEqual(ids, [1, 3, 4, 5, 6]);
});

test('the records on a page come back by name, never by id', async () => {
  const names = await F.feedNames(env, [
    { entity_type: 'users', entity_id: 'u-1' }, { entity_type: 'access_rules', entity_id: 'd-1' },
    { entity_type: 'reservations', entity_id: 'r-1' }, { entity_type: 'tasks', entity_id: 't-1' },
    { entity_type: 'units', entity_id: 'n-1' }, { entity_type: 'role_access', entity_id: 'management' },
    { entity_type: 'maintenance_issues', entity_id: 'm-1' }, { entity_type: 'maintenance_issues', entity_id: 'm-2' },
  ]);
  assert.deepEqual(names, {
    'users:u-1': 'ZZTEST W8 Walk Test', 'access_rules:d-1': 'ZZTEST Sales', 'reservations:r-1': 'ZZTEST Ahmad',
    'tasks:t-1': 'ZZTEST Vista A-12-03 · Turnover', 'units:n-1': 'ZZTEST Vista A-12-03',
    'maintenance_issues:m-1': 'ZZTEST Vista · Lift lobby lights', 'maintenance_issues:m-2': 'ZZTEST Vista A-12-03 · Aircond leaking',
  });
  assert.deepEqual(await F.feedNames(env, []), {});
});
