// node --test src/lib/todayReady.test.mjs. "Is the unit ready tonight?" (card M14, walk W7-26): Operations > Today
// (GET /api/operations/day) and the Cleaning board (GET /api/housekeeping/board) read one fixture on real SQL (PGlite).
// A unit is Ready on Today only when it has no cleaning job still open: an overdue job nobody took (#2207 in the walk)
// left Today saying Ready while the board showed the job Unassigned. Synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const today = (await import('../../functions/api/operations/day.ts')).onRequestGet;
const board = (await import('../../functions/api/housekeeping/board.ts')).onRequestGet;
const { nightStatus, openCleanNote } = await import('../../functions/_lib/unitNight.ts');

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
const day = (offset) => new Date(Date.now() + 8 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);
const TODAY = day(0), LONG_AGO = day(-100), YESTERDAY = day(-1);
const at = (d, hm = '10:00') => `${d}T${hm}:00+08:00`;

await db.exec(`
  create schema pos; set search_path = pos;
  create table settings (key text primary key, value text, updated_at text);
  create table properties (id text primary key, name text);
  create table units (id text primary key, property_id text, unit_number text, unit_code text, readiness text, bedrooms int, bathrooms int, max_guests int);
  create table guests (id text primary key, full_name text);
  create table reservations (id text primary key, unit_id text, guest_id text, channel text, state text, check_in text, check_out text,
    check_in_time text, check_out_time text, guests_count int, maintenance_issue_id text, notes text, created_at text);
  create table users (id text primary key, full_name text);
  create table cleaners (id text primary key, full_name text, user_id text);
  create table tasks (id text primary key, kind text, state text, title text, instructions text, scheduled_for text, due_at text, created_at text,
    started_at text, completed_at text, guest_left_at text, next_guest_at text, assignee_id text, cleaner_id text, unit_id text, reservation_id text);
  create table documents (id text primary key, task_id text, kind text);
  create table task_checklist_items (task_id text, item_key text, done_at text);
  create table audit_log (occurred_at text, entity_table text, entity_id text, action text, after_state text);
  create table maintenance_issues (id text primary key, unit_id text, title text, state text, category text, vendor_name text, blocks_unit int, urgency text,
    reported_at text, blocked_to text, owner_approval_required int, owner_approved_at text, charge_to text, started_at text, ended_at text, resolved_at text, source text);
  create table maintenance_windows (id text primary key, issue_id text, starts_at text, ends_at text, note text);

  insert into properties values ('zz-p', 'ZZTEST Residences');
  insert into users values ('zz-cleaner', 'ZZTEST Cleaner');
  -- The walk's three units, and two that are clean.
  insert into units values
    ('zz-2207', 'zz-p', '#2207', null, 'ready', 1, 1, 2),     -- its own status says ready; an overdue job nobody took is open
    ('zz-b0811', 'zz-p', '#B-08-11', null, 'cleaning', 2, 1, 4), -- its own status says cleaning; today's job is not started
    ('zz-a1203', 'zz-p', '#A-12-03', null, 'dirty', 3, 2, 6), -- a job from yesterday is under way
    ('zz-done', 'zz-p', '#D-01-01', null, 'ready', 1, 1, 2),  -- today's clean is done
    ('zz-clean', 'zz-p', '#C-02-02', null, 'ready', 1, 1, 2); -- no job at all
  insert into tasks (id, kind, state, title, scheduled_for, created_at, assignee_id, unit_id, started_at, completed_at) values
    ('zz-t-2207', 'deep_clean', 'open', 'Deep clean', '${at(LONG_AGO)}', '${at(LONG_AGO)}', null, 'zz-2207', null, null),
    ('zz-t-b0811', 'turnover', 'open', 'Turnover', '${at(TODAY)}', '${at(TODAY)}', 'zz-cleaner', 'zz-b0811', null, null),
    ('zz-t-a1203', 'turnover', 'in_progress', 'Turnover', '${at(YESTERDAY)}', '${at(YESTERDAY)}', 'zz-cleaner', 'zz-a1203', '${at(TODAY, '09:00')}', null),
    ('zz-t-done', 'turnover', 'resolved', 'Turnover', '${at(TODAY)}', '${at(TODAY)}', 'zz-cleaner', 'zz-done', '${at(TODAY, '09:00')}', '${at(TODAY, '10:00')}');
  -- A guest arrives at #2207 tonight: the Check-ins list must not call that unit ready either.
  insert into guests values ('zz-g', 'ZZTEST Guest');
  insert into reservations (id, unit_id, guest_id, channel, state, check_in, check_out, check_in_time, check_out_time, guests_count, created_at) values
    ('zz-r-2207', 'zz-2207', 'zz-g', 'direct', 'confirmed', '${day(1)}', '${day(3)}', '15:00', '11:00', 2, '${at(LONG_AGO)}');
`);
const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

async function read(handler, path) {
  const token = await signSession(env.SESSION_SECRET, { userId: 'zz-boss', email: 'zztest.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const request = new Request(`https://erp.zztest.invalid/api/${path}`, { headers: { cookie: `tc_session=${token}` } });
  const after = [];
  // The board plans turnovers after it answers (ensureTurnovers); this small schema has no room for them, and that work
  // is not what is tested here, so its failure is not printed.
  const log = console.error;
  console.error = (...a) => { if (!/^(background work failed|ensureTurnovers failed)/.test(String(a[0]))) log(...a); };
  try {
    const res = await handler({ request, env, params: {}, waitUntil: p => after.push(p) });
    await Promise.allSettled(after);
    assert.equal(res.status, 200, await res.clone().text());
    return await res.json();
  } finally { console.error = log; }
}

test('Today calls a unit Ready only when no cleaning job on it is still open, as the Cleaning board shows', async () => {
  const day0 = await read(today, `operations/day?date=${TODAY}`);
  const status = Object.fromEntries(day0.available.map(u => [u.unitNumber, u]));
  // #2207: the walk's case. Its own status says ready, but the job from 100 days ago was never taken.
  assert.equal(status['#2207'].status, 'needs_cleaning');
  assert.match(status['#2207'].note, /^Cleaning job unassigned, overdue since \d{2}\/\d{2}$/);
  // #B-08-11: the unit was marked cleaning, but nobody started today's job: it is still to do.
  assert.equal(status['#B-08-11'].status, 'needs_cleaning');
  assert.equal(status['#B-08-11'].note, 'Cleaning job to do');
  // #A-12-03: yesterday's job is under way, carried over onto today.
  assert.equal(status['#A-12-03'].status, 'cleaning');
  assert.equal(status['#D-01-01'].status, 'ready');
  assert.equal(status['#C-02-02'].status, 'ready');

  // The board for the same day: every unit with a job not done there is not Ready on Today, and the others are.
  const b = await read(board, `housekeeping/board?date=${TODAY}`);
  const open = new Set(b.rows.filter(r => r.status !== 'done').map(r => r.unitNumber));
  assert.deepEqual([...open].sort(), ['#2207', '#A-12-03', '#B-08-11']);
  for (const u of day0.available) assert.equal(u.status !== 'ready', open.has(u.unitNumber), `${u.unitNumber}: Today ${u.status}`);
  assert.equal(b.rows.find(r => r.unitNumber === '#2207').status, 'unassigned');
});

test('tomorrow, the guest arriving at a unit with an open job is not counted ready, and the free units follow the same rule', async () => {
  const day1 = await read(today, `operations/day?date=${day(1)}`);
  const arrival = day1.arrivals.find(a => a.unitNumber === '#2207');
  assert.equal(arrival.cleanState, 'open');
  assert.equal(arrival.readiness, 'ready'); // the unit's own status, which the screen no longer shows as Unit ready
  assert.equal(day1.available.find(u => u.unitNumber === '#A-12-03').status, 'cleaning');
  assert.equal(day1.available.find(u => u.unitNumber === '#C-02-02').status, 'ready');
});

test('the rule itself: a repair block first, then an open job, then the clean of the day, then the unit status', () => {
  const base = { blocked: false, blockNote: null, readiness: 'ready', tonight: true, today: '2026-12-26', leaving: false, guestOut: false, leavesAt: null, openClean: null, cleanedThatDay: false };
  assert.deepEqual(nightStatus(base), { status: 'ready', note: null });
  assert.deepEqual(nightStatus({ ...base, blocked: true, blockNote: 'Aircon repair', openClean: { day: '2026-12-26', assigned: false, started: true } }), { status: 'blocked', note: 'Aircon repair' });
  assert.deepEqual(nightStatus({ ...base, openClean: { day: '2026-09-17', assigned: false, started: false } }), { status: 'needs_cleaning', note: 'Cleaning job unassigned, overdue since 17/09' });
  // An open job outranks a clean finished that day: an older job nobody finished still means not ready.
  assert.equal(nightStatus({ ...base, cleanedThatDay: true, openClean: { day: '2026-12-20', assigned: true, started: false } }).status, 'needs_cleaning');
  assert.deepEqual(nightStatus({ ...base, leaving: true, leavesAt: '12:00', openClean: { day: '2026-12-26', assigned: true, started: false } }), { status: 'needs_cleaning', note: 'Guest leaves 12:00' });
  assert.equal(nightStatus({ ...base, openClean: { day: '2026-12-20', assigned: true, started: true } }).status, 'cleaning');
  assert.equal(nightStatus({ ...base, readiness: 'dirty' }).status, 'needs_cleaning');
  assert.equal(nightStatus({ ...base, readiness: 'cleaning', tonight: false }).status, 'needs_cleaning');
  assert.equal(openCleanNote({ day: '2026-12-26', assigned: true, started: false }, '2026-12-26'), 'Cleaning job to do');
});
