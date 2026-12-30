import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { unannouncedOverdueRepairs } = await import('../../functions/_lib/cronJobs.ts');
const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
await db.exec('create table maintenance_issues (id text, state text, urgency text, job_type text, due_on text, reported_at text)');
await db.exec('create table user_notifications (user_id text, dedupe_key text)');
const env = { TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };
const NOW = '2026-12-28T02:00:00.000Z';
const report = (id, daysAgo, urgency = 'normal', state = 'open', jobType = 'repair', dueOn = null) =>
  db.query('insert into maintenance_issues values ($1, $2, $3, $4, $5, $6)', [id, state, urgency, jobType, dueOn, new Date(Date.parse(NOW) - daysAgo * 864e5).toISOString()]);
const overdueIds = async () => (await unannouncedOverdueRepairs(env, NOW)).map(repair => repair.id).sort();

test('an overdue repair is picked until its notice is recorded, then never again', async () => {
  await report('late', 8);
  await report('late-urgent', 2, 'urgent');
  await report('recent', 3);
  await report('finished', 8, 'normal', 'resolved');
  await report('too-old', 61);
  await report('key-for-tomorrow', 8, 'normal', 'open', 'pass_key', '2026-12-29');
  assert.deepEqual(await overdueIds(), ['late', 'late-urgent']);

  await db.query("insert into user_notifications values ('manager', 'repair-overdue-late'), ('manager', 'repair-assigned-late-urgent')");
  assert.deepEqual(await overdueIds(), ['late-urgent']);
});
