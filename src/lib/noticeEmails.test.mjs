// node --test src/lib/noticeEmails.test.mjs. Who really gets the email that goes with a notice (functions/_lib/notify.ts),
// on real SQL (PGlite) with the mail provider replaced. Synthetic data only (ZZTEST).
import { test, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const H = await import('../../functions/_lib/healthAlerts.ts');
const { notify, notifyUsers } = await import('../../functions/_lib/notify.ts');

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
  create schema pos; set search_path = pos;
  create table departments (id text primary key, side text, kind text);
  create table users (id text primary key, email text, role text, is_active int default 1, department_id text, position_id text, side text);
  create table access_rules (scope text, scope_id text, area text, level text);
  create table user_notifications (id text primary key, user_id text, kind text, title text, body text, link text, entity_table text, entity_id text, dedupe_key text, created_at text, unique (user_id, dedupe_key));
  create table notification_log (id text primary key, template text, recipient text, channel text, entity_table text, entity_id text, idempotency_key text not null unique,
    provider_message_id text, state text, error text, queued_at text, sent_at text, subject text, body text, attempts int default 0, next_attempt_at text);
  create table audit_log (actor_id text, actor_label text, action text, entity_table text, entity_id text, after_state text, source text, occurred_at text);
  create table settings (key text primary key, value text, updated_at text);
  insert into users (id, email, role) values ('boss1', 'zztest.one@example.test', 'management'), ('boss2', 'zztest.two@example.test', 'management');
`);
const env = { MAIL_API_KEY: 'zztest', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };
let sent = [];
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), 'https://api.resend.com/emails');
  sent.push([JSON.parse(init.body).to].flat().join());
  return new Response(JSON.stringify({ id: `m${sent.length}` }), { status: 200 });
};
// Quiet hours put an email off until the morning; the clock stands at noon in Kuala Lumpur here.
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-02-02T04:00:00.000Z') });
after(() => mock.timers.reset());
beforeEach(async () => { sent = []; await db.exec('delete from settings; delete from user_notifications; delete from notification_log'); });

const card = status => [{ key: 'channels', label: 'ZZTEST', status, value: '', summary: 'ZZTEST summary' }];
const both = ['zztest.one@example.test', 'zztest.two@example.test'];

test('an outage reaches every manager by email, not only the first, and so does the all-clear', async () => {
  await H.alertOnChanges(env, card('critical'), 'https://erp.example');
  assert.deepEqual(sent.sort(), both);
  sent = [];
  await H.alertOnChanges(env, card('critical'), 'https://erp.example');
  assert.deepEqual(sent, [], 'the same outage is not mailed again');
  await H.alertOnChanges(env, card('ok'), 'https://erp.example');
  assert.deepEqual(sent.sort(), both);
});

test('a second notice about the same record in the same hour is mailed; the same notice is not', async () => {
  const say = dedupeKey => notifyUsers(env, ['boss1'], { kind: 'zztest', title: 'ZZTEST', entityTable: 'units', entityId: 'u1', dedupeKey, email: true });
  await say('a'); await say('a'); await say('b');
  assert.equal(sent.length, 2);
});

test('the same email pressed twice goes out once, to another person it still goes', async () => {
  const send = recipient => notify(env, { template: 'zztest', recipient, channel: 'email', subject: 'ZZTEST', body: 'ZZTEST', entityTable: 'owners', entityId: 'o1', urgent: true });
  assert.equal((await send(both[0])).state, 'sent');
  assert.match((await send(both[0])).reason, /already recorded/);
  await send(both[1]);
  assert.deepEqual(sent, both);
});
