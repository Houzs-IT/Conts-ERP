import { maySeeCleanerPay } from '../../_lib/cleaningPowers';
import { sideKey } from '../../_lib/reviewSide';
import { type Env, all, one, json, fail, nowIso, afterResponse } from '../../_lib/db';
import { requireSession, isFieldRole } from '../../_lib/auth';
import { MYT_DATE, SHEET_CLEANER } from '../../_lib/ops';
import { taskCleanersReady, cleanerListSql, parseCleaners, rosterIdSql } from '../../_lib/taskCleaners';
import { unitLayoutSql, unitMattressesSql, unitLayout } from '../../_lib/unitLayout';
import { CLEAN_KINDS_SQL, LIVE_STAY_SQL, standardItems, windowsOnDay, mytToday, isDay, ensureTurnovers } from '../../_lib/cleaning';
import { hasCleanPrices, priceBook, layoutKey } from '../../_lib/cleaningPrices';
import { nextCheckIn } from '../../../src/lib/cleanOverdue';
import { cleaningCheckoutSql } from '../../_lib/lateCheckout';
import { STAY_NAME_SQL } from '../../_lib/ownStay';

/** GET /api/housekeeping/board?date=YYYY-MM-DD — the Cleaning screen for one day, one row per clean.
 *  Each row carries the guest leaving (check-out time, name, whether they have left) and the guest arriving
 *  (check-in time, name), from the bookings: a late check-out or early check-in on the booking replaces the
 *  default times. Today also shows cleans left over from earlier days. `departures` are guests leaving that
 *  day with no clean planned yet; `repairs` are repair windows on that day. Grouping by building is the
 *  screen's job: every row carries its building. A guest is out once staff tick it, the booking is Checked out, or the
 *  checkout time passes: the cron marks it then, by itself (lib/guestLeft autoGuestLeft, owner 2 Nov 2026); until that
 *  runs the row shows red past the checkout time. `guestLeftAuto` tells the automatic mark from a tap. The checkout time is
 *  the late checkout's once one is requested, paid or not (lib/lateCheckout cleaningCheckoutSql, 2 Nov 2026). With
 *  nobody arriving that day, `nextLater` is the unit's next arrival on a later day, which the screen's order needs
 *  (src/lib/cleanOrder.ts). Each clean carries its amount and cleaner pay; `external` lists cleans at outside addresses. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'Use your own job list.', 403);

  const canSeePay = maySeeCleanerPay(session);
  const today = mytToday();
  const asked = new URL(request.url).searchParams.get('date');
  const date = isDay(asked) ? asked : today;
  const when = MYT_DATE('COALESCE(t.scheduled_for, t.due_at, t.created_at)');
  // Statements with no values go down the request's one connection back to back (db.ts), so these are asked together.
  const [defaults, ready, layoutSql, priced, mattressSql, prevOut, depOut, prices] = await Promise.all([
    all<{ key: string; value: string }>(env, `SELECT key, value FROM settings WHERE key IN ('operations.checkIn','operations.checkOut','ops.check_in','ops.check_out')`),
    taskCleanersReady(env), unitLayoutSql(env), hasCleanPrices(env), unitMattressesSql(env), cleaningCheckoutSql(env, 'prev'), cleaningCheckoutSql(env, 'r'),
    one<{ std: string | null; deep: string | null }>(env, `
      SELECT (SELECT value FROM settings WHERE key = 'operations.cleaningPriceStandard') AS std, (SELECT value FROM settings WHERE key = 'operations.cleaningPriceDeep') AS deep`),
  ]);
  const pick = (a: string, b: string, d: string) => defaults.find(x => x.key === a)?.value ?? defaults.find(x => x.key === b)?.value ?? d;
  const stdIn = pick('operations.checkIn', 'ops.check_in', '15:00');
  const stdOut = pick('operations.checkOut', 'ops.check_out', '11:00');

  const money = priced ? 't.amount, t.cleaner_pay,' : 'NULL::int AS amount, NULL::int AS cleaner_pay,';
  // An overdue job finished today stays on today's board as done, so Done counts it instead of it vanishing (walk W7-27).
  const finishedToday = `${MYT_DATE('t.completed_at')} = ?`;
  // The day's cleans, the external cleans and the guests leaving with no clean go to the database as ONE statement
  // (performance, 12 Nov 2026): a statement that carries a value costs two waits on the request's connection and holds
  // back the ones after it, and these three used to go one after another. Each list comes back as JSON text; every
  // column in them is text, an integer or a boolean, so the parsed rows read exactly as the three statements' did.
  // `ord` keeps each list's own order.
  const rowsSql = `
    SELECT ${money} t.id, t.kind, t.state, t.title, t.instructions, t.scheduled_for, t.due_at, t.started_at, t.completed_at, t.guest_left_at, t.next_guest_at,
           t.assignee_id, t.cleaner_id, t.unit_id, t.reservation_id, ${when} AS day,
           COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.readiness, u.bedrooms, u.bathrooms, ${layoutSql} AS layout_type, ${mattressSql} AS mattresses, p.id AS property_id, p.name AS property_name,
           COALESCE(cl.full_name, a.full_name) AS assignee_name, ${SHEET_CLEANER('t')} AS sheet_cleaner, ${cleanerListSql(ready)} AS cleaner_list, ${rosterIdSql()} AS roster_id,
           prev.id AS prev_id, prev.state AS prev_state, ${prevOut.time} AS prev_time, ${prevOut.requested} AS prev_late_requested, prev.channel AS prev_channel,
           CASE WHEN prev.id IS NOT NULL THEN ${STAY_NAME_SQL('prev', 'pg')} END AS prev_guest,
           (SELECT l.occurred_at FROM audit_log l WHERE prev.state = 'checked_out' AND l.entity_table = 'reservations' AND l.entity_id = prev.id
              AND l.action = 'reservation.status' AND l.after_state LIKE '%"checked_out"%' ORDER BY l.occurred_at DESC LIMIT 1) AS prev_out_at,
           nxt.id AS next_id, nxt.check_in_time AS next_time, nxt.guests_count AS next_guests, nxt.channel AS next_channel,
           CASE WHEN nxt.id IS NOT NULL THEN ${STAY_NAME_SQL('nxt', 'ng')} END AS next_guest,
           later.check_in AS later_day, later.check_in_time AS later_time,
           (SELECT COUNT(*)::int FROM documents d WHERE d.task_id = t.id AND d.kind = 'photo') AS photos,
           (SELECT COUNT(*)::int FROM documents d WHERE d.task_id = t.id AND d.kind = 'video') AS videos,
           (SELECT COUNT(*)::int FROM task_checklist_items c WHERE c.task_id = t.id AND c.done_at IS NOT NULL) AS ticks,
           (SELECT COUNT(*)::int FROM task_checklist_items c WHERE c.task_id = t.id AND c.item_key LIKE 'c-%') AS custom_items,
           row_number() OVER (ORDER BY p.name, u.unit_number) AS ord
    FROM tasks t
    JOIN units u ON u.id = t.unit_id
    JOIN properties p ON p.id = u.property_id
    LEFT JOIN users a ON a.id = t.assignee_id
    LEFT JOIN cleaners cl ON cl.id = t.cleaner_id
    LEFT JOIN LATERAL (
      SELECT r.* FROM reservations r
      WHERE (r.id = t.reservation_id) OR (t.reservation_id IS NULL AND r.unit_id = t.unit_id AND r.check_out = ${when} AND ${LIVE_STAY_SQL('r')})
      ORDER BY (r.id = t.reservation_id) DESC LIMIT 1
    ) prev ON TRUE
    LEFT JOIN guests pg ON pg.id = prev.guest_id
    LEFT JOIN LATERAL (
      SELECT r.* FROM reservations r
      WHERE r.unit_id = t.unit_id AND r.check_in = ${when} AND ${LIVE_STAY_SQL('r')} AND r.state != 'checked_out' AND r.id IS DISTINCT FROM prev.id
      ORDER BY r.check_in_time LIMIT 1
    ) nxt ON TRUE
    LEFT JOIN guests ng ON ng.id = nxt.guest_id
    LEFT JOIN LATERAL (${LATER_ARRIVAL_SQL('t.unit_id', when)}) later ON nxt.id IS NULL
    WHERE t.kind IN ${CLEAN_KINDS_SQL}
      AND (${when} = ? OR (? = ? AND ${when} < ? AND (t.state != 'resolved' OR ${finishedToday})))`;

  // External cleans (an address, no unit): their own group on the board, never a unit's cost.
  const externalSql = `
    SELECT t.id, t.kind, t.state, t.title, t.instructions, t.started_at, t.completed_at, t.assignee_id, t.cleaner_id, t.amount, t.cleaner_pay,
           t.external_address, t.external_client, t.external_phone, ${when} AS day,
           COALESCE(cl.full_name, a.full_name) AS assignee_name, ${cleanerListSql(ready)} AS cleaner_list, ${rosterIdSql()} AS roster_id,
           (SELECT COUNT(*)::int FROM documents d WHERE d.task_id = t.id AND d.kind = 'photo') AS photos,
           (SELECT COUNT(*)::int FROM documents d WHERE d.task_id = t.id AND d.kind = 'video') AS videos,
           row_number() OVER (ORDER BY COALESCE(t.scheduled_for, t.due_at, t.created_at)) AS ord
    FROM tasks t LEFT JOIN users a ON a.id = t.assignee_id LEFT JOIN cleaners cl ON cl.id = t.cleaner_id
    WHERE t.unit_id IS NULL AND t.kind IN ${CLEAN_KINDS_SQL}
      AND (${when} = ? OR (? = ? AND ${when} < ? AND (t.state != 'resolved' OR ${finishedToday})))`;

  // Guests leaving that day with no clean on the unit: the gap the board must not hide. A checkout whose turnover job
  // is not made yet shows here too (it is planned after the answer, below), since this list comes from the bookings.
  // The owner's own stay is one of them from today on; on an earlier day it had no job of its own (ensureTurnovers).
  const departuresSql = `
    SELECT r.id, r.state, ${depOut.time} AS check_out_time, ${depOut.requested} AS late_requested, r.channel, u.id AS unit_id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.bedrooms, u.bathrooms, ${layoutSql} AS layout_type, ${mattressSql} AS mattresses, p.id AS property_id, p.name AS property_name,
           ${STAY_NAME_SQL('r', 'g')} AS guest_name,
           (SELECT n.check_in_time FROM reservations n WHERE n.unit_id = r.unit_id AND n.check_in = r.check_out AND n.id != r.id AND ${LIVE_STAY_SQL('n')} LIMIT 1) AS next_time,
           (SELECT n.id FROM reservations n WHERE n.unit_id = r.unit_id AND n.check_in = r.check_out AND n.id != r.id AND ${LIVE_STAY_SQL('n')} LIMIT 1) AS next_id,
           (SELECT ${STAY_NAME_SQL('n', 'ng')} FROM reservations n LEFT JOIN guests ng ON ng.id = n.guest_id
              WHERE n.unit_id = r.unit_id AND n.check_in = r.check_out AND n.id != r.id AND ${LIVE_STAY_SQL('n')} LIMIT 1) AS next_guest,
           (SELECT x.check_in FROM (${LATER_ARRIVAL_SQL('r.unit_id', 'r.check_out')}) x) AS later_day,
           (SELECT x.check_in_time FROM (${LATER_ARRIVAL_SQL('r.unit_id', 'r.check_out')}) x) AS later_time,
           row_number() OVER (ORDER BY p.name, u.unit_number) AS ord
    FROM reservations r JOIN units u ON u.id = r.unit_id JOIN properties p ON p.id = u.property_id LEFT JOIN guests g ON g.id = r.guest_id
    WHERE r.check_out = ? AND ${LIVE_STAY_SQL('r')}${date >= today ? '' : ` AND r.channel != 'owner_stay'`}
      AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.kind IN ${CLEAN_KINDS_SQL} AND (t.reservation_id = r.id OR (t.unit_id = r.unit_id AND ${when} = r.check_out)))
      -- A cleaning job management cancelled (housekeeping/overdue.ts) is not a gap to plan again.
      AND NOT EXISTS (SELECT 1 FROM audit_log l WHERE l.entity_table = 'reservations' AND l.entity_id = r.id AND l.action = 'cleaning.cancel')`;

  // The ? values go in the order the three lists appear (db.ts numbers them $1, $2, ... down the whole statement).
  const list = (sql: string) => `(SELECT COALESCE(json_agg(x ORDER BY x.ord), '[]'::json)::text FROM (${sql}) x)`;
  const [lists, repairs] = await Promise.all([
    one<{ rows: string | null; external: string | null; departures: string | null }>(env,
      `SELECT ${list(rowsSql)} AS rows, ${priced ? list(externalSql) : 'NULL::text'} AS external, ${list(departuresSql)} AS departures`,
      date, date, today, date, today, ...(priced ? [date, date, today, date, today] : []), date),
    windowsOnDay(env, date),
  ]);
  const rows = JSON.parse(lists?.rows ?? '[]') as any[];
  const external = (lists?.external ? JSON.parse(lists.external) : []) as any[];
  const departures = JSON.parse(lists?.departures ?? '[]') as any[];
  const price = await priceBook(env, rows.map(r => r.unit_id));

  // Checkouts from any path (import, channel sync, older data) get their turnover job: the day being looked at, every
  // time, idempotent, never for a past day, at most 50 jobs. It runs after the answer is ready, no longer before the
  // reads (performance, 12 Nov 2026: with the Pass key sync inside it, it was several writes on every load, and nearly
  // always made nothing, since every booking write plans its own job). A checkout it has not made a job for yet is on
  // the board all the same, under `departures` above (the same bookings: live, no clean on the unit that day), and shows
  // as a job from the next refresh.
  // The next 60 days too, so a backlog clears, at most every few minutes (performance, 12 Nov 2026: sweeping 60 days
  // before every board read, the 30-second refresh included, was most of its 1.2 s). One after the other on one client,
  // as before: two plans running at once could each make the same job.
  const sweep = sweepDue(sideKey(env));
  if (date >= today || sweep) {
    afterResponse(waitUntil, async () => {
      if (date >= today) await ensureTurnovers(env, { from: date, to: date }, 50);
      if (sweep) await ensureTurnovers(env, { from: today, to: plusDays(today, 60) }, 50).catch(() => { lastSweep[sideKey(env)] = 0; });
    });
  }

  const at = (day: string, hm: string | null, d: string) => `${day}T${hm && /^\d{2}:\d{2}$/.test(hm) ? hm : d}:00+08:00`;
  return json({
    generatedAt: nowIso(), date, today, defaults: { checkIn: stdIn, checkOut: stdOut },
    defaultPrices: { standard: Number(prices?.std ?? 8000), deep: Number(prices?.deep ?? 13800) },
    rows: rows.map(r => {
      // The guest is out when the booking is Checked out or someone pressed "Guest left" on the clean. When nobody recorded
      // the moment (an import or a sync checked the booking out), there is no time to show: the checkout time is not one.
      const leftAt: string | null = r.guest_left_at ?? r.prev_out_at ?? null;
      const guestOut = !!r.guest_left_at || r.prev_state === 'checked_out';
      const p = price(r.unit_id, r.kind, layoutKey(r.layout_type, r.bedrooms), r.day);
      // The next guest's real check-in (src/lib/cleanOverdue.ts): the card, time left, the order and overdue all read it.
      const cin = r.next_id ? nextCheckIn({ day: r.day, reservationTime: r.next_time ?? '', taskNextGuestAt: r.next_guest_at, standard: stdIn }) : null;
      const status = r.state === 'resolved' ? 'done'
        : r.state === 'in_progress' ? 'cleaning'
        : guestOut ? 'ready'
        : r.prev_id && r.prev_state === 'checked_in' ? 'guest_in'
        : !r.cleaner_id && !r.assignee_id && !r.sheet_cleaner ? 'unassigned'
        : 'waiting';
      return {
        id: r.id, kind: r.kind, state: r.state, status, title: r.title, instructions: r.instructions ?? null,
        day: r.day, carriedOver: r.day < date,
        unitId: r.unit_id, unitNumber: r.unit_number, readiness: r.readiness, buildingId: r.property_id, propertyName: r.property_name,
        assigneeId: r.assignee_id, cleanerId: r.cleaner_id ?? null,
        cleaners: parseCleaners(r.cleaner_list, { cleanerId: r.roster_id ?? null, userId: r.assignee_id ?? null, name: r.assignee_name ?? null }),
        assigneeName: parseCleaners(r.cleaner_list).map(c => c.name).join(', ') || r.assignee_name || r.sheet_cleaner || null,
        unit: unitLayout(r),
        previous: r.prev_id ? {
          reservationId: r.prev_id, guestName: r.prev_guest, state: r.prev_state, channel: r.prev_channel,
          checkOutTime: r.prev_time || stdOut, lateCheckOut: !!r.prev_time && r.prev_time > stdOut, lateCheckOutUnpaid: !!r.prev_late_requested,
        } : null,
        next: r.next_id ? {
          reservationId: r.next_id, guestName: r.next_guest, guests: Number(r.next_guests ?? 0), channel: r.next_channel,
          checkInTime: cin!, earlyCheckIn: cin! < stdIn, checkInAt: at(r.day, cin, stdIn),
        } : null,
        nextLater: !r.next_id && r.later_day ? { day: r.later_day, checkInTime: r.later_time || stdIn } : null,
        guestOut, guestLeftAt: leftAt, // The automatic mark records the checkout time in +08:00 form (lib/guestLeft); a staff tap is always a UTC instant.
        guestLeftAuto: !!r.guest_left_at && r.guest_left_at.endsWith('+08:00'),
        // What the clean is charged (external) and what the cleaner is paid (internal): the job's own, else the price table.
        amount: r.amount ?? p.external, cleanerPay: canSeePay ? r.cleaner_pay ?? p.internal : null, priceSource: r.amount != null ? 'job' : p.source, external: null,
        startedAt: r.started_at ?? null, completedAt: r.completed_at ?? null,
        photoCount: Number(r.photos), videoCount: Number(r.videos),
        checklist: { done: Number(r.ticks), total: standardItems(r.kind).length + Number(r.custom_items) },
      };
    }),
    departures: departures.map(d => ({
      reservationId: d.id, state: d.state, channel: d.channel, guestName: d.guest_name,
      checkOutTime: d.check_out_time || stdOut, lateCheckOut: !!d.check_out_time && d.check_out_time > stdOut, lateCheckOutUnpaid: !!d.late_requested,
      unitId: d.unit_id, unitNumber: d.unit_number, buildingId: d.property_id, propertyName: d.property_name, unit: unitLayout(d),
      next: d.next_time ? { reservationId: d.next_id, guestName: d.next_guest, checkInTime: d.next_time, checkInAt: at(date, d.next_time, stdIn), earlyCheckIn: d.next_time < stdIn } : null,
      nextLater: !d.next_time && d.later_day ? { day: d.later_day, checkInTime: d.later_time || stdIn } : null,
    })),
    repairs,
    externalEnabled: priced,
    external: external.map(r => ({
      id: r.id, kind: r.kind, state: r.state, title: r.title, instructions: r.instructions ?? null, day: r.day, carriedOver: r.day < date,
      status: r.state === 'resolved' ? 'done' : r.state === 'in_progress' ? 'cleaning' : !r.cleaner_id && !r.assignee_id ? 'unassigned' : 'waiting',
      unitId: null, unitNumber: r.external_address, readiness: '', buildingId: 'external', propertyName: 'External',
      assigneeId: r.assignee_id, cleanerId: r.cleaner_id ?? null,
      cleaners: parseCleaners(r.cleaner_list, { cleanerId: r.roster_id ?? null, userId: r.assignee_id ?? null, name: r.assignee_name ?? null }),
      assigneeName: parseCleaners(r.cleaner_list).map(c => c.name).join(', ') || r.assignee_name || null,
      unit: { bedrooms: null, bathrooms: null, size: null, layout: null }, previous: null, next: null, nextLater: null,
      guestOut: false, guestLeftAt: null, guestLeftAuto: false, startedAt: r.started_at ?? null, completedAt: r.completed_at ?? null,
      photoCount: Number(r.photos), videoCount: Number(r.videos), checklist: { done: 0, total: 0 },
      amount: r.amount, cleanerPay: canSeePay ? r.cleaner_pay : null, priceSource: 'job',
      external: { address: r.external_address, clientName: r.external_client ?? null, clientPhone: r.external_phone ?? null },
    })),
  });
};

/** The unit's next guest arriving after `day` (a stay still to come), soonest first: for the order of the day's jobs. */
const LATER_ARRIVAL_SQL = (unit: string, day: string) => `SELECT r.check_in, r.check_in_time FROM reservations r
  WHERE r.unit_id = ${unit} AND r.check_in > ${day} AND ${LIVE_STAY_SQL('r')} AND r.state NOT IN ('checked_in','checked_out')
  ORDER BY r.check_in, r.check_in_time LIMIT 1`;

const lastSweep = { real: 0, review: 0 };
/** Whether the 60-day turnover sweep the board used to run before every read is due: at most every 5 minutes per
 *  Worker instance, after the response, as closePastStaysSometimes does (lib/autoCheckout.ts). */
function sweepDue(side: keyof typeof lastSweep): boolean {
  const now = Date.now();
  if (now - lastSweep[side] < 5 * 60_000) return false;
  lastSweep[side] = now;
  return true;
}

const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
