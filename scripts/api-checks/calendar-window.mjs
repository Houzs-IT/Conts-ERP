// The calendar's window (GET /api/reservations/calendar?from=&to=): `to` is the last night shown, so a stay that
// starts on it is on the board, in a one-night read too (from = to). A stay that starts the day after the window,
// or checks out on its first morning, is not. Before the fix (chew, 3 Dec 2026) a stay starting on the last day was
// left out and that day looked free: C-37-13A's owner stay from 30 Dec 2026 was missing from the 1–30 Dec view.
// Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://postgres@127.0.0.1:55441/postgres API_BASE=http://localhost:8891 node scripts/api-checks/calendar-window.mjs
import postgres from 'postgres';
import { call, check, done } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};

// A month nobody uses (May 2029), on a unit the board shows.
const FROM = '2029-05-01', LAST = '2029-05-30';
let r = await call('GET', `/api/reservations/calendar?from=${FROM}&to=${LAST}`);
check('the board loads', r.status === 200, `${r.status} ${r.text.slice(0, 300)}`);
const unitId = r.json?.units?.[0]?.id;
check('a unit on the board', !!unitId, r.text.slice(0, 300));
if (!unitId) done();

const ID = { out: 'cal-window-out-first-morning', inside: 'cal-window-inside', last: 'cal-window-starts-last-day' };
await db(`DELETE FROM reservations WHERE id = ANY($1)`, Object.values(ID));
const stay = (id, checkIn, checkOut, channel) => db(`INSERT INTO reservations (id, unit_id, check_in, check_out, state, channel, gross_booking_value, collected_revenue, created_at, updated_at)
  VALUES ($1, $2, $3, $4, 'confirmed', $5, 0, 0, now()::text, now()::text)`, id, unitId, checkIn, checkOut, channel);
await stay(ID.out, '2029-04-28', FROM, 'direct');            // checks out on the first morning: no night shown
await stay(ID.inside, '2029-05-10', '2029-05-12', 'direct');
await stay(ID.last, LAST, '2029-06-02', 'owner_stay');        // the owner moves in on the last night shown

const shown = async (from, to) => {
  const res = await call('GET', `/api/reservations/calendar?from=${from}&to=${to}`);
  check(`the board loads for ${from} to ${to}`, res.status === 200, `${res.status} ${res.text.slice(0, 300)}`);
  return new Set((res.json?.blocks ?? []).filter(b => b.unitId === unitId).map(b => b.id));
};
try {
  const month = await shown(FROM, LAST);
  check('a stay starting on the last day shown is on the board', month.has(ID.last), [...month].join(', '));
  check('a stay inside the window is on the board', month.has(ID.inside), [...month].join(', '));
  check('a stay checking out on the first morning is not', !month.has(ID.out), [...month].join(', '));
  const night = await shown(LAST, LAST);
  check('a one-night read of that day has the stay starting on it', night.has(ID.last), [...night].join(', '));
  const before = await shown(FROM, '2029-05-29');
  check('a window ending the day before it starts does not have it', !before.has(ID.last) && before.has(ID.inside), [...before].join(', '));
} finally {
  await db(`DELETE FROM reservations WHERE id = ANY($1)`, Object.values(ID));
}
done();
