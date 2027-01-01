// node --test src/lib/overdueSweep.test.mjs. The hourly overdue sweep and the Background jobs card on real SQL (PGlite).
// A clean somebody has started must stay "in progress": turning it into "overdue" took Mark complete off their phone.
// ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { overdueSweep } = await import('../../functions/_lib/cronJobs.ts');
const { measureHealth } = await import('../../functions/_lib/systemHealth.ts');
const { PGlite } = await import('@electric-sql/pglite');

const db = new PGlite();
await db.exec(`
  create table settings (key text, value text);
  create table tasks (id text primary key, state text, kind text, unit_id text, reservation_id text, scheduled_for text,
    due_at text, next_guest_at text, created_at text, updated_at text);
  create table reservations (id text, unit_id text, check_in text, check_in_time text, state text, channel text);
  create table maintenance_issues (id text, state text, urgency text, job_type text, due_on text, reported_at text);
  create table user_notifications (user_id text, dedupe_key text);
  create table owners (id text, display_name text);
  create table owner_statements (id text, owner_id text, period_start text, state text, finalised_at text);
  create table audit_log (actor_id text, actor_label text, action text, entity_table text, entity_id text,
    before_state text, after_state text, source text, occurred_at text);
  create table notification_log (state text, channel text, sent_at text, queued_at text);
`);
const env = { TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };
const ago = hours => new Date(Date.now() - hours * 3600e3).toISOString();
// Two days back, so every clean is past its day whatever the time of the test run.
const add = (id, state, updatedHoursAgo, kind = 'turnover', due = ago(48)) =>
  db.query('insert into tasks (id, state, kind, unit_id, scheduled_for, due_at, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $5, $7)',
    [id, state, kind, `u-${id}`, ago(48), due, ago(updatedHoursAgo)]);
const states = async () => Object.fromEntries((await db.query('select id, state from tasks order by id')).rows.map(r => [r.id, r.state]));
const jobsCard = async () => (await measureHealth(env, 'https://zztest.invalid', 'message')).checks.find(c => c.key === 'jobs');

test('a started job is not called unmarked, nor one picked up within the hour', async () => {
  await add('started', 'in_progress', 3);
  await add('picked-up', 'assigned', 0);
  await add('started-inspection', 'in_progress', 3, 'inspection');
  const card = await jobsCard();
  assert.deepEqual([card.status, card.summary], ['ok', 'Nothing waiting on them']);
});

test('a job left untouched past its time is still reported', async () => {
  await add('left', 'open', 30);
  await add('left-inspection', 'assigned', 30, 'inspection');
  const card = await jobsCard();
  assert.deepEqual([card.status, card.summary], ['warning', '2 jobs past due and not marked overdue']);
});

test('the sweep marks what nobody started and leaves started jobs in progress', async () => {
  const report = await overdueSweep(env);
  assert.match(report.summary, /^Marked 3 tasks Overdue/);
  assert.deepEqual(await states(), {
    left: 'overdue', 'left-inspection': 'overdue', 'picked-up': 'overdue', started: 'in_progress', 'started-inspection': 'in_progress',
  });
});
