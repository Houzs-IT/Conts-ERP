// node --test src/lib/usersAndHealth.test.mjs. Users and roles, Permissions and System health read one fixture on real SQL
// (PGlite). Card M16: W8-22, a person read "No position" on Users and "Sales Executive" on Permissions; W8-28, System health
// said "Channel status: All up" while Channex was not connected, its band named one of the five checks it listed, and
// its user counts (2 active, 8 invited) disagreed with Users and roles (7 active, 1 invited). Synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const usersList = (await import('../../functions/api/users/index.ts')).onRequestGet;
const permissions = (await import('../../functions/api/users/access.ts')).onRequestGet;
const { measureHealth } = await import('../../functions/_lib/systemHealth.ts');
const { ACCOUNT_STATE, accountState } = await import('./accountState.ts');
const { healthBand, needsAttention, notSetUpLine } = await import('./healthBand.ts');

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
const LOGGED = '2026-12-20T02:00:00Z';
await db.exec(`
  create schema pos; set search_path = pos;
  create table departments (id text primary key, name text, kind text, side text, sort int);
  create table positions (id text primary key, department_id text, name text, sort int);
  create table access_rules (scope text, scope_id text, area text, level text);
  create table users (id text primary key, full_name text, email text, phone text, role text, department text, "position" text, side text,
    department_id text, position_id text, manager_id text, is_active int, must_change_password int, last_login_at text, locked_until text,
    locale text, created_at text);
  create table audit_log (occurred_at text, actor_label text, action text, entity_table text, entity_id text, after_state text);
  create table notification_log (state text, channel text, sent_at text, queued_at text, template text, entity_table text, entity_id text);
  create table settings (key text primary key, value text);
  create table tasks (id text primary key, unit_id text, reservation_id text, kind text, state text, scheduled_for text, due_at text, created_at text, next_guest_at text, updated_at text);
  create table reservations (id text primary key, unit_id text, state text, channel text, check_in text, check_in_time text);
  create table properties (id text primary key, name text);
  create table units (id text primary key, property_id text, unit_number text, unit_code text);

  insert into departments values ('zz-d-mgmt', 'Management', 'management', 'both', 0), ('zz-d-sales', 'Sales', 'staff', 'dream_crafter', 1);
  insert into positions values ('zz-p-exec', 'zz-d-sales', 'Sales Executive', 1), ('zz-p-mgr', 'zz-d-sales', 'Sales Manager', 2);
  insert into users values
    -- The walk's person: placed by id, the position text never filled in.
    ('zz-u-demo', 'Demo Sales Manager', 'zz.demo@zztest.invalid', null, 'operations_staff', null, null, 'both', 'zz-d-sales', 'zz-p-exec', null, 1, 0, null, null, null, '2026-11-01T00:00:00Z'),
    -- A position renamed since the text was written: the id is the truth.
    ('zz-u-old', 'ZZTEST Renamed', 'zz.old@zztest.invalid', null, 'operations_staff', 'Sales', 'Sales Rep', 'both', 'zz-d-sales', 'zz-p-mgr', null, 1, 0, '${LOGGED}', null, null, '2026-11-01T00:00:00Z'),
    -- Placed in a department with no position.
    ('zz-u-none', 'ZZTEST No Position', 'zz.none@zztest.invalid', null, 'operations_staff', 'Sales', null, 'both', 'zz-d-sales', null, null, 1, 0, '${LOGGED}', null, null, '2026-11-01T00:00:00Z'),
    ('zz-u-boss', 'ZZTEST Boss', 'zz.boss@zztest.invalid', null, 'management', 'Management', null, 'both', 'zz-d-mgmt', null, null, 1, 0, '${LOGGED}', null, null, '2026-11-01T00:00:00Z'),
    -- Invited, never signed in; switched off; locked; an owner on the portal; an owner who never signed in.
    ('zz-u-inv', 'ZZTEST Invited', 'zz.inv@zztest.invalid', null, 'operations_staff', 'Sales', 'Sales Executive', 'both', 'zz-d-sales', 'zz-p-exec', null, 1, 1, null, null, null, '2026-12-01T00:00:00Z'),
    ('zz-u-off', 'ZZTEST Off', 'zz.off@zztest.invalid', null, 'operations_staff', 'Sales', 'Sales Executive', 'both', 'zz-d-sales', 'zz-p-exec', null, 0, 0, '${LOGGED}', null, null, '2026-11-01T00:00:00Z'),
    ('zz-u-lock', 'ZZTEST Locked', 'zz.lock@zztest.invalid', null, 'operations_staff', 'Sales', 'Sales Executive', 'both', 'zz-d-sales', 'zz-p-exec', null, 1, 0, '${LOGGED}', '2099-01-01T00:00:00Z', null, '2026-11-01T00:00:00Z'),
    ('zz-u-own', 'ZZTEST Owner', 'zz.own@zztest.invalid', null, 'owner', null, null, 'both', null, null, null, 1, 0, '${LOGGED}', null, null, '2026-11-01T00:00:00Z'),
    ('zz-u-own2', 'ZZTEST Owner Two', 'zz.own2@zztest.invalid', null, 'owner', null, null, 'both', null, null, null, 1, 1, null, null, null, '2026-11-01T00:00:00Z');
`);
const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

async function read(handler, path) {
  const token = await signSession(env.SESSION_SECRET, { userId: 'zz-u-boss', email: 'zz.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const res = await handler({ request: new Request(`https://erp.zztest.invalid/api/${path}`, { headers: { cookie: `tc_session=${token}` } }), env, params: {} });
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}

test('Users and Permissions give each person the same position (W8-22)', async () => {
  const users = (await read(usersList, 'users')).data;
  const chart = await read(permissions, 'users/access');
  const positionName = new Map(chart.departments.flatMap(d => d.positions.map(p => [p.id, p.name])));
  for (const person of chart.people) {
    const u = users.find(x => x.id === person.id);
    assert.equal(u.position ?? null, person.positionId ? positionName.get(person.positionId) : null, person.fullName);
  }
  assert.equal(users.find(x => x.id === 'zz-u-demo').position, 'Sales Executive');
  assert.equal(users.find(x => x.id === 'zz-u-old').position, 'Sales Manager');
  assert.equal(users.find(x => x.id === 'zz-u-none').position, null);
  assert.equal(users.find(x => x.id === 'zz-u-demo').department, 'Sales');
});

test('System health counts active, invited and switched-off users as Users and roles does (W8-28)', async () => {
  const users = (await read(usersList, 'users')).data;
  const by = label => users.filter(u => ACCOUNT_STATE[accountState(u)].label === label).length;
  const health = await measureHealth(env, 'https://erp.zztest.invalid', 'message');
  assert.deepEqual(
    { active: health.counts.users_active, invited: health.counts.users_invited, off: health.counts.users_disabled, locked: health.counts.users_locked },
    { active: by('Active'), invited: by('Invited'), off: by('Inactive'), locked: users.filter(u => u.isLocked).length });
  assert.deepEqual({ active: by('Active'), invited: by('Invited'), off: by('Inactive') }, { active: 4, invited: 1, off: 1 });
});

test('Channel status says Not connected while Channex is not connected, like the Channex card (W8-28)', async () => {
  const health = await measureHealth(env, 'https://erp.zztest.invalid', 'message');
  const card = key => health.checks.find(c => c.key === key);
  assert.equal(card('channex').summary, 'Not connected');
  assert.equal(card('channels').summary, 'Not connected');
  assert.notEqual(card('channels').value, 'All up');
});

test('the band names every check the list below shows; integrations never set up are on their own neutral line (W8-28)', async () => {
  // The walk's screen: four integrations not set up and background jobs stalled.
  const off = (key, label) => ({ key, label, value: '—', status: 'off', notSetUp: true, summary: 'Not set up', detail: `${label} is not set up.` });
  const checks = [off('email', 'Email'), off('channex', 'Channex'), off('whatsapp', 'WhatsApp'), off('hostplatform', 'HostPlatform'),
    { key: 'jobs', label: 'Background jobs', value: 'Stalled', status: 'warning', summary: '2 jobs past due', detail: 'Done by a scheduled worker.' },
    { key: 'bookings', label: 'Live updates', value: '—', status: 'off', summary: 'Needs Channex' },
    // Off for a moment, with an explanation, but neither a fault nor unset: in neither list, only on its own tile.
    { key: 'channels', label: 'Channel status', value: '—', status: 'off', summary: "Channex's status page could not be read", detail: 'This does not mean a channel is down.' },
    { key: 'problems', label: 'Problems 24h', value: '0', status: 'ok', summary: '0 in 7 days' }];
  const d = { db: { ok: true, latency_ms: 120 }, r2: { bound: true, ok: true, latency_ms: 40 }, counts: { users_active: 4 }, checks };
  assert.deepEqual(needsAttention(checks).map(c => c.label), ['Background jobs']);
  assert.equal(notSetUpLine(checks), 'Not set up: Email, Channex, WhatsApp, HostPlatform');
  const band = healthBand(d);
  assert.equal(band.tone, 'amber');
  assert.equal(band.label, 'Needs attention: Background jobs');
  // Production today: Channex (off on purpose until the cutover) and WhatsApp not set up, nothing wrong: green.
  const quiet = [off('channex', 'Channex'), off('whatsapp', 'WhatsApp'), { key: 'email', label: 'Email', value: 'Set', status: 'ok', summary: '12 sent in 7 days' }];
  assert.deepEqual(healthBand({ ...d, checks: quiet }), { tone: 'green', label: 'All systems normal', detail: band.detail });
  assert.equal(notSetUpLine(quiet), 'Not set up: Channex, WhatsApp');
  assert.deepEqual(needsAttention(quiet), []);
  // A check not working leads, and the rest of the list is still named; what is not set up never is.
  const red = healthBand({ ...d, checks: [...checks, { key: 'queue', label: 'Waiting to send', value: '3', status: 'critical', summary: 'Not sent', detail: 'Send again.' }] });
  assert.equal(red.tone, 'red');
  assert.equal(red.label, 'Waiting to send not working · needs attention: Background jobs');
  // A warning with no detail is listed too, with its summary, so the band never names a check the list leaves out.
  assert.deepEqual(needsAttention([{ key: 'problems', label: 'Problems 24h', status: 'warning', summary: '3 in 7 days' }]).map(c => c.label), ['Problems 24h']);
  assert.equal(healthBand({ ...d, checks: [] }).label, 'All systems normal');
  assert.equal(notSetUpLine([]), null);
});

test('measured on a system with no keys, the four integrations are not set up and the band stays green (W8-28)', async () => {
  const health = await measureHealth(env, 'https://erp.zztest.invalid', 'message');
  assert.deepEqual(health.checks.filter(c => c.notSetUp).map(c => c.key), ['email', 'channex', 'whatsapp', 'hostplatform']);
  assert.equal(notSetUpLine(health.checks), 'Not set up: Email, Channex, WhatsApp, HostPlatform');
  assert.deepEqual(needsAttention(health.checks), []);
  assert.equal(healthBand(health).tone, 'green');
  assert.equal(healthBand(health).label, 'All systems normal');
});
