// node --test src/lib/inviteLine.test.mjs. Walk W8-18 (26 Dec 2026): with the email service down, Users showed a new
// person as "Invited - Sent 26/12/2026", because the row took the date of the invitation itself, which is written whether
// or not the email went out. The row now reads a separate time that only a send that succeeded sets (notification_log
// sent_at, newest invitation only), and says "Email not sent" otherwise, as Hookka's invite list does.
// Real SQL on PGlite; synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { NO_MAIL_INVITE, inviteLine } from './inviteLine.ts';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const users = (await import('../../functions/api/users/index.ts')).onRequestGet;

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
  create schema pos; set search_path = pos;
  create table departments (id text primary key, name text);
  create table positions (id text primary key, name text);
  create table users (id text primary key, full_name text, email text, phone text, role text, department_id text, position_id text, manager_id text,
    is_active int, must_change_password int, last_login_at text, locale text, created_at text, locked_until text);
  create table audit_log (id serial primary key, entity_table text, entity_id text, action text, occurred_at text);
  create table notification_log (id text primary key, template text, recipient text, channel text, entity_table text, entity_id text,
    idempotency_key text, state text, error text, queued_at text, sent_at text);

  insert into users values
    ('zz-boss', 'ZZTEST Boss', 'zztest.boss@zztest.invalid', null, 'management', null, null, null, 1, 0, '2026-12-26T01:00:00Z', 'en-MY', '2026-01-01T00:00:00Z', null),
    ('zz-fail', 'ZZTEST Failed', 'zztest.failed@zztest.invalid', null, 'operations_staff', null, null, null, 1, 1, null, 'en-MY', '2026-12-26T02:00:00Z', null),
    ('zz-sent', 'ZZTEST Sent', 'zztest.sent@zztest.invalid', null, 'operations_staff', null, null, null, 1, 1, null, 'en-MY', '2026-12-26T02:00:00Z', null),
    ('zz-again', 'ZZTEST Again', 'zztest.again@zztest.invalid', null, 'operations_staff', null, null, null, 1, 1, null, 'en-MY', '2026-12-20T02:00:00Z', null),
    ('zz-none', 'ZZTEST None', 'zztest.none@zztest.invalid', null, 'operations_staff', null, null, null, 1, 1, null, 'en-MY', '2026-12-26T02:00:00Z', null);
  insert into audit_log (entity_table, entity_id, action, occurred_at) values
    ('users', 'zz-fail', 'user.invite', '2026-12-26T02:00:00Z'),
    ('users', 'zz-sent', 'user.invite', '2026-12-26T02:00:00Z'),
    ('users', 'zz-again', 'user.invite', '2026-12-20T02:00:00Z'),
    ('users', 'zz-again', 'user.resend_invite', '2026-12-26T03:00:00Z');
  insert into notification_log values
    -- The walk: the mail provider was not configured, so the only invitation failed.
    ('n1', 'account.invited', 'zztest.failed@zztest.invalid', 'email', 'users', 'zz-fail', 'k1', 'failed', 'Mail provider is not configured', '2026-12-26T02:00:01Z', null),
    ('n2', 'account.invited', 'zztest.sent@zztest.invalid', 'email', 'users', 'zz-sent', 'k2', 'sent', null, '2026-12-26T02:00:01Z', '2026-12-26T02:00:03Z'),
    -- Sent once, then re-sent with a new password that failed: the password that went out no longer works.
    ('n3', 'account.invited', 'zztest.again@zztest.invalid', 'email', 'users', 'zz-again', 'k3', 'sent', null, '2026-12-20T02:00:01Z', '2026-12-20T02:00:02Z'),
    ('n4', 'account.invited', 'zztest.again@zztest.invalid', 'email', 'users', 'zz-again', 'k4', 'failed', 'Mail provider is not configured', '2026-12-26T03:00:01Z', null),
    -- Another email to the same person is not an invitation.
    ('n5', 'account.password_reset', 'zztest.failed@zztest.invalid', 'email', 'users', 'zz-fail', 'k5', 'sent', null, '2026-12-26T04:00:00Z', '2026-12-26T04:00:01Z');
`);
const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

async function list() {
  const token = await signSession(env.SESSION_SECRET, { userId: 'zz-boss', email: 'zztest.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const res = await users({ request: new Request('https://erp.zztest.invalid/api/users', { headers: { cookie: `tc_session=${token}` } }), env, params: {}, waitUntil: () => {} });
  assert.equal(res.status, 200);
  return new Map((await res.json()).data.map((u) => [u.id, u]));
}

test('Users reads "sent" only from an invitation email that went out, the newest one', async () => {
  const rows = await list();
  assert.equal(rows.get('zz-fail').inviteSentAt, null, 'the failed invitation is not sent');
  assert.equal(rows.get('zz-fail').lastInvitedAt, '2026-12-26T02:00:00Z', 'the invitation itself is still dated');
  assert.equal(rows.get('zz-sent').inviteSentAt, '2026-12-26T02:00:03Z');
  assert.equal(rows.get('zz-again').inviteSentAt, null, 'the newest invitation failed, so the one that went out no longer counts');
  assert.equal(rows.get('zz-none').inviteSentAt, null);
});

test('the row says "Email not sent" unless the email went out', () => {
  const date = (iso) => iso.slice(0, 10).split('-').reverse().join('/');
  assert.deepEqual(inviteLine(null, date), { text: 'Email not sent', warn: true });
  assert.deepEqual(inviteLine(undefined, date), { text: 'Email not sent', warn: true });
  assert.deepEqual(inviteLine('2026-12-26T02:00:03Z', date), { text: 'Sent 26/12/2026', warn: false });
  assert.equal(NO_MAIL_INVITE, 'Use Reset password on the row to hand them a password yourself.');
});
