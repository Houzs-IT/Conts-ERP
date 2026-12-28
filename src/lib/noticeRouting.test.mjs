// node --test src/lib/noticeRouting.test.mjs. Who is told what (functions/_lib/notices.ts) on real SQL (PGlite):
// the people on the job, the office only when it has to act, never the person who did it, never a switched-off
// account. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const N = await import('../../functions/_lib/notices.ts');
const D = await import('../../functions/_lib/db.ts');
const { deliver } = await import('../../functions/_lib/notify.ts');

const DAY = D.mytToday();
const plus = n => new Date(Date.parse(DAY) + n * 864e5).toISOString().slice(0, 10);

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
  create schema pos; set search_path = pos;
  create table departments (id text primary key, side text, kind text);
  create table users (id text primary key, email text, role text, is_active int default 1, full_name text, department_id text, position_id text, side text);
  create table access_rules (scope text, scope_id text, area text, level text);
  create table user_notifications (id text primary key, user_id text, kind text, title text, body text, link text, entity_table text, entity_id text, dedupe_key text, created_at text, unique (user_id, dedupe_key));
  create table audit_log (actor_id text, actor_label text, action text, entity_table text, entity_id text, after_state text, source text, occurred_at text);
  create table properties (id text primary key, name text);
  create table units (id text primary key, property_id text, unit_code text, unit_number text, owner_id text);
  create table guests (id text primary key, full_name text);
  create table owners (id text primary key, user_id text);
  create table reservations (id text primary key, unit_id text, guest_id text, channel text, state text, check_in text, check_out text, updated_at text default '2026-01-01T00:00:00.000Z');
  create table tasks (id text primary key, reservation_id text, unit_id text, kind text, state text, title text, assignee_id text, cleaner_id text, scheduled_for text, due_at text, created_at text, updated_at text default '2026-01-01T00:00:00.000Z');
  create table cleaners (id text primary key, user_id text);
  create table maintenance_issues (id text primary key, unit_id text, title text, urgency text, vendor_name text, assignee_user_id text, reported_by text,
    quoted_amount int, reservation_id text, state text, owner_approval_required int default 0, charge_to text, owner_approved_at text, updated_at text default '2026-01-01T00:00:00.000Z');
  insert into properties values ('p', 'ZZTEST Tower');
  insert into units values ('u1', 'p', 'A1', '1', null);
`);
const env = { TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

/** A person; `areas` are their own permission settings. */
async function person(id, role, areas = {}, active = 1) {
  await db.query('insert into users (id, role, is_active, full_name) values ($1, $2, $3, $4)', [id, role, active, id]);
  for (const [area, level] of Object.entries(areas)) await db.query(`insert into access_rules values ('user', $1, $2, $3)`, [id, area, level]);
}
const office = { operations: 'edit', reservations: 'view' };
await person('ops', 'operations_staff', office);
await person('lead', 'operations_staff', { operations: 'full', reservations: 'view' });
await person('noReservations', 'operations_staff', { operations: 'edit' });
await person('gone', 'operations_staff', office, 0);
await person('cleaner', 'housekeeper');
await person('goneCleaner', 'housekeeper', {}, 0);
await person('tech', 'technician');
await person('otherTech', 'technician');
await person('reporter', 'operations_staff', {});

const stay = async (id, checkIn, checkOut) => db.query(`insert into reservations values ($1, 'u1', null, 'direct', 'confirmed', $2, $3)`, [id, checkIn, checkOut]);
const clean = async (id, reservation, cleaner, day = DAY) => db.query(`insert into tasks values ($1, $2, 'u1', 'turnover', 'open', 'ZZTEST clean', $3, null, $4, null, $4)`, [id, reservation, cleaner, `${day}T04:00:00Z`]);
const job = async (id, fields = {}) => {
  const f = { vendor_name: 'tech', assignee_user_id: 'tech', reported_by: 'reporter', reservation_id: null, ...fields };
  await db.query(`insert into maintenance_issues (id, unit_id, title, vendor_name, assignee_user_id, reported_by, reservation_id, state) values ($1, 'u1', 'ZZTEST tap', $2, $3, $4, $5, 'open')`,
    [id, f.vendor_name, f.assignee_user_id, f.reported_by, f.reservation_id]);
};
/** Runs `fn` on an empty bell and returns who was told, with where each notice leads. */
async function told(fn) {
  await db.exec('delete from user_notifications');
  await fn();
  const r = (await db.query('select user_id, link, entity_table from user_notifications order by user_id, link')).rows;
  assert.equal(new Set(r.map(x => x.user_id)).size, r.length, 'one notice per person');
  return Object.fromEntries(r.map(x => [x.user_id, x.link]));
}
const who = async fn => Object.keys(await told(fn));

test('a booking further away tells nobody unless somebody is on its jobs', async () => {
  await stay('far', plus(5), plus(8));
  assert.deepEqual(await who(() => N.bookingNotice(env, 'far', 'created', null)), []);
  await clean('cFar', 'far', 'cleaner', plus(8));
  await job('jFar', { reservation_id: 'far' });
  const t = await told(() => N.bookingNotice(env, 'far', 'cancelled', null));
  assert.deepEqual(t, { cleaner: '/operations/cleaning?task=cFar', tech: '/operations/maintenance?id=jFar' });
  assert.deepEqual(await who(() => N.bookingNotice(env, 'far', 'cancelled', 'cleaner')), ['tech'], 'not the person who did it');
});

test('a booking today or tomorrow tells operations, each led to a screen they may open', async () => {
  await stay('soon', plus(1), plus(3));
  const t = await told(() => N.bookingNotice(env, 'soon', 'created', 'lead'));
  assert.deepEqual(t, { noReservations: '/operations/today', ops: '/reservations/bookings?open=soon' });
  await stay('moved', plus(9), plus(10));
  assert.ok((await who(() => N.bookingNotice(env, 'moved', 'dates', null, { from: { checkIn: DAY, checkOut: plus(1) } }))).includes('ops'), 'moved off today counts too');
});

test('checked out: the assigned cleaner, operations only when no cleaner can be told', async () => {
  await stay('out', plus(-2), DAY);
  await clean('cOut', 'out', 'cleaner');
  assert.deepEqual(await told(() => N.bookingNotice(env, 'out', 'checked_out', 'ops')), { cleaner: '/operations/cleaning?task=cOut' });
  await db.exec(`update tasks set assignee_id = 'goneCleaner' where id = 'cOut'`);
  assert.deepEqual(await who(() => N.bookingNotice(env, 'out', 'checked_out', 'ops')), ['lead', 'noReservations']);
});

test('cleaning done: operations only when another guest checks in that day', async () => {
  await db.exec(`delete from reservations; delete from tasks`);
  await clean('cDone', null, 'cleaner');
  assert.deepEqual(await who(() => N.cleaningNotice(env, 'cDone', 'completed', 'cleaner')), []);
  await stay('next', DAY, plus(2));
  assert.deepEqual(await who(() => N.cleaningNotice(env, 'cDone', 'completed', 'ops')), ['lead', 'noReservations']);
});

test('repairs: assigned tells the technician, done tells the reporter', async () => {
  await db.exec(`delete from maintenance_issues`);
  await job('j1');
  assert.deepEqual(await who(() => N.repairNotice(env, 'j1', 'assigned', 'ops')), ['tech']);
  assert.deepEqual(await who(() => N.repairNotice(env, 'j1', 'done', 'tech')), ['reporter']);
  assert.deepEqual(await who(() => N.repairNotice(env, 'j1', 'done', 'reporter')), []);
});

test('a visit or the owner\'s decision: technician and reporter, operations when there is no technician', async () => {
  await db.exec(`delete from maintenance_issues`);
  await job('j1');
  await job('j2', { vendor_name: null, assignee_user_id: null });
  for (const event of ['window', 'approval_decided']) {
    assert.deepEqual(await who(() => N.repairNotice(env, 'j1', event, 'ops')), ['reporter', 'tech']);
    assert.deepEqual(await who(() => N.repairNotice(env, 'j2', event, 'ops')), ['lead', 'noReservations', 'reporter']);
  }
});

test('pass key today: the technician of the visit, else the operations leads', async () => {
  await db.exec(`delete from maintenance_issues`);
  await job('k1');
  await job('k2', { vendor_name: null, assignee_user_id: null });
  assert.deepEqual(await who(() => N.repairNotice(env, 'k1', 'pass_key_today', null)), ['tech']);
  assert.deepEqual(await who(() => N.repairNotice(env, 'k2', 'pass_key_today', null)), ['lead']);
});

test('the same change is told once, the same thing happening again is told again', async () => {
  await db.exec(`delete from reservations; delete from tasks; delete from maintenance_issues; delete from user_notifications`);
  await stay('back', plus(40), plus(42));
  await clean('cBack', 'back', 'cleaner', plus(42));
  await job('jBack');
  let minute = 0;
  const save = table => db.query(`update ${table} set updated_at = $1`, [`2026-02-01T00:${String(++minute).padStart(2, '0')}:00.000Z`]);
  const added = async send => {
    const count = async () => Number((await db.query('select count(*) as n from user_notifications')).rows[0].n);
    const before = await count();
    await send();
    return await count() - before;
  };
  const from = { checkIn: plus(41), checkOut: plus(43) };
  for (const [table, send, people] of [
    ['reservations', () => N.bookingNotice(env, 'back', 'dates', null, { from }), 1],
    ['reservations', () => N.bookingNotice(env, 'back', 'cancelled', null), 1],
    ['reservations', () => N.bookingNotice(env, 'back', 'no_show', null), 1],
    ['reservations', () => N.bookingNotice(env, 'back', 'checked_out', null), 1],
    ['tasks', () => N.cleaningNotice(env, 'cBack', 'assigned', null), 1],
    ['maintenance_issues', () => N.repairNotice(env, 'jBack', 'assigned', null), 1],
    ['maintenance_issues', () => N.repairNotice(env, 'jBack', 'ended', null), 2],
    ['maintenance_issues', () => N.repairNotice(env, 'jBack', 'done', null), 1],
  ]) {
    for (let round = 0; round < 3; round++) {
      await save(table);
      assert.deepEqual([await added(send), await added(send)], [people, 0], String(send));
    }
  }
});

test('a phone push is never reported as sent: there is no push service', async () => {
  await assert.rejects(deliver(env, { channel: 'push', template: 'ZZTEST', recipient: 'x', body: 'x' }), /open the app/);
});
