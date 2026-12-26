// node --test src/lib/reservationTotals.test.mjs. The Reservations list's totals row (card M16, walk W7-41): on the All tab
// it counted a cancelled reservation in "Reservations 11 · Nights 55" while Host payout and the Guests page left it out.
// The totals now leave cancelled and no-show reservations out on every tab but Cancelled, and say how many they left
// out, while the list and its pager still show every row. GET /api/reservations on real SQL (PGlite); ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const list = (await import('../../functions/api/reservations/index.ts')).onRequestGet;

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
const day = (offset) => new Date(Date.now() + 8 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);

await db.exec(`
  create schema pos; set search_path = pos;
  create table properties (id text primary key, name text);
  create table units (id text primary key, property_id text, unit_number text, unit_code text);
  create table guests (id text primary key, full_name text, phone text, country_code text);
  create table reservations (id text primary key, unit_id text, guest_id text, channel text, state text, external_ref text, guests_count int,
    check_in text, check_out text, check_in_time text, check_out_time text, gross_booking_value int, channel_fee int, collected_revenue int, created_at text);
  insert into properties values ('zz-p', 'ZZTEST Residences');
  insert into units values ('zz-u', 'zz-p', '#2207', null);
  insert into guests values ('zz-g', 'ZZTEST Guest', null, null);
  insert into reservations values
    ('zz-r1', 'zz-u', 'zz-g', 'airbnb', 'checked_out', 'ZZ1', 2, '${day(-30)}', '${day(-27)}', '15:00', '11:00', 90000, 13500, 0, '${day(-40)}'),
    ('zz-r2', 'zz-u', 'zz-g', 'booking_com', 'checked_out', 'ZZ2', 2, '${day(-20)}', '${day(-15)}', '15:00', '11:00', 150000, 22500, 0, '${day(-40)}'),
    ('zz-r3', 'zz-u', 'zz-g', 'direct', 'confirmed', 'ZZ3', 2, '${day(5)}', '${day(7)}', '15:00', '11:00', 60000, 0, 0, '${day(-2)}'),
    -- The walk's case: a cancelled reservation, and a no-show.
    ('zz-r4', 'zz-u', 'zz-g', 'direct', 'cancelled', 'ZZ4', 2, '${day(10)}', '${day(13)}', '15:00', '11:00', 90000, 0, 0, '${day(-1)}'),
    ('zz-r5', 'zz-u', 'zz-g', 'agoda', 'no_show', 'ZZ5', 1, '${day(-10)}', '${day(-8)}', '15:00', '11:00', 40000, 6000, 0, '${day(-12)}');
`);
const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

async function read(query) {
  const token = await signSession(env.SESSION_SECRET, { userId: 'zz-boss', email: 'zztest.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const res = await list({ request: new Request(`https://erp.zztest.invalid/api/reservations?${query}`, { headers: { cookie: `tc_session=${token}` } }), env, params: {}, waitUntil: () => {} });
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}

test('the All tab lists every reservation, and its totals count only the live ones and say how many they left out', async () => {
  const all = await read('view=all');
  assert.equal(all.total, 5, 'the list and its pager still show every row');
  assert.equal(all.data.length, 5);
  assert.deepEqual(all.totals, { bookings: 3, nights: 10, gross: 300000, fees: 36000, payout: 264000, outstanding: 264000, cancelled: 2 });
  // Host payout always left them out; now every figure in the row reads the same reservations.
  assert.equal(all.totals.gross - all.totals.fees, all.totals.payout);
});

test('the Cancelled tab still sums what it lists, and the live tabs have nothing to leave out', async () => {
  const cancelled = await read('view=cancelled');
  assert.equal(cancelled.total, 2);
  assert.equal(cancelled.totals.bookings, 2);
  assert.equal(cancelled.totals.nights, 5);
  assert.equal(cancelled.totals.cancelled, 0);
  for (const view of ['upcoming', 'past']) {
    const v = await read(`view=${view}`);
    assert.equal(v.totals.bookings, v.total, view);
    assert.equal(v.totals.cancelled, 0, view);
  }
});
