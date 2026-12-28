// node --test src/lib/healthCounts.test.mjs (NODE_OPTIONS=--experimental-strip-types). The database size and the
// 24-hour email counts on System health, on real SQL (PGlite). ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { databaseSize, describeFailure, emails24h, failures, SCHEDULED_JOB_NAMES } = await import('../../functions/_lib/systemHealth.ts');
const { SCHEDULE } = await import('../../functions/_lib/cronJobs.ts');
const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
await db.exec('create table audit_log (occurred_at text, action text, entity_table text, entity_id text, after_state text)');
await db.exec('create table notification_log (state text, channel text, sent_at text, queued_at text)');
const env = { TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };
const at = hours => new Date(Date.now() - hours * 3600e3).toISOString();
const add = (state, channel, hours) => db.query('insert into notification_log values ($1, $2, $3, $4)', [state, channel, state === 'sent' ? at(hours) : null, at(hours)]);

test('emails of the last 24 hours only; one failure is a warning', async () => {
  await add('sent', 'email', 1);
  await add('sent', 'email', 30);
  await add('failed', 'email', 30);
  await add('failed', 'whatsapp', 1);
  let card = await emails24h(env);
  assert.deepEqual([card.value, card.status, card.summary], ['1', 'ok', '1 sent · 0 failed']);
  await add('failed', 'email', 2);
  card = await emails24h(env);
  assert.deepEqual([card.value, card.status, card.summary], ['1', 'warning', '1 sent · 1 failed']);
});

test('database size is GB with one decimal; unreadable says so and raises nothing', async () => {
  const card = await databaseSize({ TX: { unsafe: async () => [{ bytes: 1.5 * 1024 ** 3 }] } });
  assert.deepEqual([card.value, card.status], ['1.5 GB', 'ok']);
  const real = await databaseSize(env);
  assert.match(real.value, /^\d+\.\d GB$/);
  const no = await databaseSize({ TX: { unsafe: async () => { throw new Error('ZZTEST permission denied'); } } });
  assert.deepEqual([no.value, no.status, no.summary], ['—', 'off', 'Could not be read']);
});

test('problems: a wrong password is not one, and the count does not stop at the 20 shown', async () => {
  const log = (action, hours) => db.query("insert into audit_log values ($1, $2, 'cron', 'ZZTEST', null)", [at(hours), action]);
  for (let i = 0; i < 23; i++) await log('cron.failed', 30 + i);
  await log('notification.failed', 2);
  await log('auth.sign_in_failed', 1);
  await log('cron.failed', 24 * 8);
  const f = await failures(env);
  assert.deepEqual([f.lastDay, f.lastWeek, f.recent.length, f.recent[0].action], [1, 24, 20, 'notification.failed']);
});

test('a failed job or notice is named, and every scheduled job has a name', () => {
  assert.equal(describeFailure('cron.failed', 'hostplatformPull'), 'Job failed: HostPlatform reservation pull');
  assert.equal(describeFailure('notification.failed', 'ZZTEST', 'maintenance.overdue'), 'Notice not sent: maintenance overdue');
  assert.equal(describeFailure('payout.failed', 'ZZTEST'), 'payout failed');
  const scheduledJobs = Object.values(SCHEDULE).flat().map(job => job.name);
  assert.deepEqual(Object.keys(SCHEDULED_JOB_NAMES).sort(), scheduledJobs.sort());
});
