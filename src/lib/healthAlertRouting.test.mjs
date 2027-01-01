// node --test src/lib/healthAlertRouting.test.mjs. Who hears that a System health card turned red
// (functions/_lib/healthAlerts.ts), on real SQL (PGlite). Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const H = await import('../../functions/_lib/healthAlerts.ts');

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
  create schema pos; set search_path = pos;
  create table departments (id text primary key, side text, kind text);
  create table users (id text primary key, email text, role text, is_active int default 1, department_id text, position_id text, side text);
  create table access_rules (scope text, scope_id text, area text, level text);
  create table user_notifications (id text primary key, user_id text, kind text, title text, body text, link text, entity_table text, entity_id text, dedupe_key text, created_at text, unique (user_id, dedupe_key));
  create table audit_log (actor_id text, actor_label text, action text, entity_table text, entity_id text, after_state text, source text, occurred_at text);
  create table settings (key text primary key, value text, updated_at text);
  insert into users (id, role) values ('boss', 'management'), ('it', 'operations_staff'), ('viewer', 'operations_staff');
  insert into access_rules values ('user', 'viewer', 'health', 'view');
`);
const env = { TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

/** Reports the card red twice, then well again; who was told what. */
async function incident(key) {
  await db.exec('delete from settings; delete from user_notifications');
  const card = status => [{ key, label: 'ZZTEST', status, value: '', summary: 'ZZTEST summary' }];
  for (const status of ['critical', 'critical', 'critical', 'ok']) await H.alertOnChanges(env, card(status), 'https://erp.example');
  const r = (await db.query('select user_id, kind from user_notifications order by user_id, kind')).rows;
  return r.map(x => `${x.user_id} ${x.kind}`);
}
const both = who => [`${who} health.alert`, `${who} health.recovered`];

test('a booking channel problem goes to management; anything else to whoever holds History (area health) in full', async () => {
  assert.deepEqual(await incident('jobs'), both('boss'), 'nobody holds it by name');
  await db.exec(`insert into access_rules values ('user', 'it', 'health', 'full')`);
  assert.deepEqual(await incident('jobs'), both('it'), 'once, and once when fixed');
  assert.deepEqual(await incident('channex'), both('boss'));
  await db.exec(`update users set is_active = 0 where id = 'it'`);
  assert.deepEqual(await incident('jobs'), both('boss'));
});

test('a tick on the whole System category does not make somebody the one who hears; naming History does', async () => {
  await db.exec(`
    insert into departments values ('fin', null, 'staff');
    insert into users (id, role, department_id, position_id) values ('clerk', 'operations_staff', 'fin', null), ('keeper', 'operations_staff', 'fin', 'desk');
    insert into access_rules values ('department', 'fin', 'group:System', 'full');
  `);
  assert.deepEqual(await incident('jobs'), both('boss'));
  await db.exec(`insert into access_rules values ('position', 'desk', 'health', 'full')`);
  assert.deepEqual(await incident('jobs'), both('keeper'));
  await db.exec(`insert into access_rules values ('user', 'keeper', 'health', 'none')`);
  assert.deepEqual(await incident('jobs'), both('boss'), 'switched off for this person');
});
