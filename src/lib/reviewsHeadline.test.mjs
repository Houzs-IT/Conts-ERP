// node --test src/lib/reviewsHeadline.test.mjs. The Reviews headline (card M16, walk W7-12) read "6 reviews · Out of 5,
// Airbnb and Booking.com together" beside an Airbnb card of 2 and a Booking.com card of 2: the other 2 came from a channel
// the screen never named. Now every channel the headline counts has a card and is named, so the cards add up to the
// headline. GET /api/reviews on real SQL (PGlite) and the screen's own wording rule; ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const reviews = (await import('../../functions/api/reviews/index.ts')).onRequestGet;
const { otherReviewChannels, reviewSourcesText } = await import('./reviewSources.ts');

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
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
  create table reviews (id text primary key, unit_id text, reservation_id text, channel text, rating double precision, comment text, reviewed_at text,
    reply text, replied_at text, channel_reply text, scores jsonb, reply_push_state text, reply_push_error text, channex_review_id text,
    is_hidden int default 0, tags jsonb, guest_name text);
  insert into properties values ('zz-p', 'ZZTEST Residences');
  insert into units values ('zz-u', 'zz-p', '#2207', null);
  insert into reviews (id, unit_id, channel, rating, comment, reviewed_at, guest_name) values
    ('zz-v1', 'zz-u', 'airbnb', 5, 'ZZTEST', '2026-12-01T09:00:00Z', 'ZZTEST A'),
    ('zz-v2', 'zz-u', 'airbnb', 4.9, 'ZZTEST', '2026-12-02T09:00:00Z', 'ZZTEST B'),
    ('zz-v3', 'zz-u', 'booking_com', 5, 'ZZTEST', '2026-12-03T09:00:00Z', 'ZZTEST C'),
    ('zz-v4', 'zz-u', 'booking_com', 4.95, 'ZZTEST', '2026-12-04T09:00:00Z', 'ZZTEST D'),
    -- The two the walk could not place: they count in the headline, so they must be named and shown.
    ('zz-v5', 'zz-u', 'agoda', 5, 'ZZTEST', '2026-12-05T09:00:00Z', 'ZZTEST E'),
    ('zz-v6', 'zz-u', 'agoda', 5, 'ZZTEST', '2026-12-06T09:00:00Z', 'ZZTEST F');
`);
const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

async function summary() {
  const token = await signSession(env.SESSION_SECRET, { userId: 'zz-boss', email: 'zztest.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const res = await reviews({ request: new Request('https://erp.zztest.invalid/api/reviews?pageSize=1', { headers: { cookie: `tc_session=${token}` } }), env, params: {} });
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}

test('the channel cards add up to the headline count, and the headline names every channel it counts', async () => {
  const s = await summary();
  assert.equal(s.summary.total, 6);
  const cards = [s.byChannel.airbnb.reviews, s.byChannel.booking_com.reviews, ...otherReviewChannels(s.channels).map(c => c.reviews)];
  assert.deepEqual(cards, [2, 2, 2]);
  assert.equal(cards.reduce((a, b) => a + b, 0), s.summary.total);
  assert.equal(reviewSourcesText(s.channels), 'Airbnb, Booking.com and Agoda');
  assert.deepEqual(otherReviewChannels(s.channels), [{ channel: 'agoda', reviews: 2, average: 5 }]);
});

test('with only Airbnb and Booking.com reviews the wording stays as it was', () => {
  const two = [{ channel: 'airbnb', reviews: 3, average: 4.8 }, { channel: 'booking_com', reviews: 1, average: 4.5 }];
  assert.equal(reviewSourcesText(two), 'Airbnb and Booking.com');
  assert.equal(reviewSourcesText([]), 'Airbnb and Booking.com');
  assert.deepEqual(otherReviewChannels(two), []);
  assert.equal(reviewSourcesText([...two, { channel: 'direct', reviews: 1, average: 5 }, { channel: 'agoda', reviews: 4, average: 4 }]), 'Airbnb, Booking.com, Direct and Agoda');
});
