import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const reviews = (await import('../../functions/api/reviews/index.ts')).onRequestGet;
const health = (await import('../../functions/api/reviews/health.ts')).onRequestGet;
const mark = (await import('../../functions/api/reviews/[id]/handled.ts')).onRequestPost;

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
after(() => db.close());
await db.exec(`
  create schema pos; set search_path = pos;
  create table properties (id text primary key, name text);
  create table units (id text primary key, property_id text, unit_number text, unit_code text);
  create table guests (id text primary key, full_name text);
  create table reservations (id text primary key, unit_id text, guest_id text, state text, check_in text, check_out text, external_ref text);
  create table tasks (id text primary key, unit_id text, kind text, state text, scheduled_for text, due_at text, created_at text, cleaner_id text, assignee_id text);
  create table task_cleaners (task_id text, cleaner_id text, user_id text, position int);
  create table cleaners (id text primary key, full_name text);
  create table users (id text primary key, full_name text);
  create table audit_log (actor_id text, actor_label text, action text, entity_table text, entity_id text, before_state text, after_state text, source text, occurred_at text);
  create table reviews (id text primary key, unit_id text, reservation_id text, channel text, rating double precision, comment text, reviewed_at text,
    reply text, replied_at text, channel_reply text, scores jsonb, reply_push_state text, reply_push_error text, channex_review_id text,
    is_hidden int default 0, tags jsonb, guest_name text);
  create table cleaner_kpi_reviews (id text primary key, unit_id text, reservation_id text, overall int, comment text, published_on text, host_reply text,
    scores jsonb, tags jsonb, category_comments jsonb, private_note text);
  insert into users values ('zz-boss', 'ZZTEST Boss'), ('zz-ops', 'ZZTEST Ops');
  insert into reviews (id, channel, rating, reviewed_at, scores) values
    ('zz-good', 'airbnb', 5, now()::text, '[{"category":"clean","score":10}]'),
    ('zz-old', 'airbnb', 2, '2020-01-01T09:00:00Z', '[{"category":"clean","score":2}]');
  insert into cleaner_kpi_reviews (id, overall, comment, published_on) values ('zz-kpi', 3, 'ZZTEST', '2026-12-01');
`);
const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

async function call(handler, path, { userId = 'zz-boss', role = 'management', id, body } = {}) {
  const token = await signSession(env.SESSION_SECRET, { userId, email: `${userId}@zztest.invalid`, role, fullName: userId }, 1, 1);
  const request = new Request(`https://erp.zztest.invalid${path}`, { method: body ? 'POST' : 'GET', headers: { cookie: `tc_session=${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const response = await handler({ request, env, params: { id } });
  return { status: response.status, ...await response.json() };
}
const markReview = (id, isHandled, who = {}) => call(mark, `/api/reviews/${id}/handled`, { id, body: { isHandled }, ...who });

test('before the table exists the list still loads and marking says it is not set up', async () => {
  const listed = await call(reviews, '/api/reviews?handled=yes');
  assert.equal(listed.canMarkHandled, false);
  assert.equal(listed.total, 3);
  assert.equal(listed.summary.badNotHandled, listed.summary.bad);
  assert.equal((await markReview('zz-kpi', true)).status, 503);
});

test('a bad review is marked once, keeps the first person, and can be unmarked', async () => {
  await db.exec('create table pos.review_handled (review_id text primary key, handled_by text, handled_at text not null)');
  const laterNow = Date.now() + 61_000;
  mock.method(Date, 'now', () => laterNow);

  assert.equal((await markReview('zz-none', true)).status, 404);
  assert.equal((await markReview('zz-good', true)).status, 422);
  assert.equal((await markReview('zz-kpi', 'yes')).status, 422);
  assert.equal((await markReview('zz-kpi', true, { role: 'housekeeper' })).status, 403);

  const first = await markReview('zz-kpi', true);
  const again = await markReview('zz-kpi', true, { userId: 'zz-ops' });
  assert.equal(first.handled.by, 'ZZTEST Boss');
  assert.deepEqual(again.handled, first.handled);

  const open = await call(reviews, '/api/reviews?bad=1&handled=no');
  assert.deepEqual(open.data.map(review => review.id), ['zz-old']);
  assert.equal(open.summary.badNotHandled, 1);
  assert.deepEqual((await call(reviews, '/api/reviews?handled=yes')).data.map(review => review.handled), [first.handled]);

  assert.equal((await markReview('zz-kpi', false)).handled, null);
  const audited = await db.query('select action from pos.audit_log');
  assert.deepEqual(audited.rows.map(row => row.action), ['review.handled', 'review.unhandled']);
});

test('the months filter narrows the category averages; months=all keeps every review', async () => {
  assert.equal((await call(health, '/api/reviews/health')).categories.cleanliness.reviews, 1);
  assert.equal((await call(health, '/api/reviews/health?months=all')).categories.cleanliness.reviews, 2);
});
