import { type Env, all, json, nowIso } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { usedBySql } from '../../_lib/credentials';
import { MYT_DATE } from '../../_lib/ops';
import { unitLayoutSql, unitMattressesSql, unitLayout } from '../../_lib/unitLayout';
import { taskCleanersReady, mineSql, mineArgs, cleanerListSql, parseCleaners } from '../../_lib/taskCleaners';
import { CLEAN_KINDS_SQL, LIVE_STAY_SQL, mytToday, isDay, standardItems } from '../../_lib/cleaning';
import { hasCleanPrices } from '../../_lib/cleaningPrices';
import { AFTER_FILE_SQL } from '../../_lib/media';
import { standardCheckIn } from '../../_lib/cleanOverdue';
import { nextCheckIn, openToTake } from '../../../src/lib/cleanOverdue';
import { cleaningCheckoutSql } from '../../_lib/lateCheckout';
import { STAY_NAME_SQL } from '../../_lib/ownStay';

const LEFTOVER_DAYS = 14;
type JobScope = 'mine' | 'open' | 'team' | 'outsourced';

/** GET /api/field/tasks?date=today — the signed-in person's own jobs for the day (plus, for today, anything left over from earlier),
 *  with the guest leaving and the guest arriving on each unit, so a cleaner on the phone sees what the office sees.
 *  A cleaner also gets the day's unfinished cleans nobody has (`open`, to take) and the ones in-house teammates hold (`team`, read-only).
 *  Never carries revenue, fees or payout figures. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;

  const today = mytToday();
  const asked = new URL(request.url).searchParams.get('date');
  const date = isDay(asked) ? asked : today;
  // Unfinished jobs from earlier days show on today only, so Tomorrow lists tomorrow's own jobs.
  const carry = date === today;
  const when = MYT_DATE('COALESCE(t.scheduled_for, t.due_at, t.created_at)');
  const ready = await taskCleanersReady(env);
  const layoutSql = await unitLayoutSql(env);
  const usedBy = await usedBySql(env, 'c', 'cleaner');
  const mattressSql = await unitMattressesSql(env);
  // A requested late checkout holds the unit until its time, as on the office's board (lib/lateCheckout).
  const prevOut = await cleaningCheckoutSql(env, 'prev');
  const ext = (await hasCleanPrices(env)) ? 't.external_address, t.external_client, t.external_phone' : 'NULL::text AS external_address, NULL::text AS external_client, NULL::text AS external_phone';
  const mayPick = session.role === 'housekeeper';
  // shortcut: others' unfinished cleans from earlier days only count back 14 days, so stale imports never flood All; widen if the office wants older ones offered.
  const leftoverFrom = new Date(Date.parse(`${today}T00:00:00Z`) - LEFTOVER_DAYS * 864e5).toISOString().slice(0, 10);

  const rows = await all<any>(env, `
    SELECT t.id, t.unit_id, t.assignee_id, t.cleaner_id, t.kind, t.title, t.instructions, t.state, t.due_at, t.scheduled_for, t.next_guest_at, t.requires_photo, t.sync, t.updated_at,
           t.started_at, t.completed_at, t.guest_left_at, ${ext}, ${when} AS day, ${cleanerListSql(ready)} AS cleaner_list,
           COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.readiness, u.bedrooms, u.bathrooms, ${layoutSql} AS layout_type, ${mattressSql} AS mattresses, p.id AS property_id, p.name AS property_name, p.address_line,
           (SELECT c.instruction FROM access_credentials c WHERE c.unit_id = u.id${usedBy} ORDER BY c.updated_at DESC LIMIT 1) AS access_instruction,
           (SELECT COUNT(*) FROM documents d WHERE d.task_id = t.id AND d.kind IN ('photo','video')) AS photo_count,
           (SELECT COUNT(*) FROM documents d WHERE d.task_id = t.id AND d.kind IN ('photo','video') AND ${AFTER_FILE_SQL('d')}) AS after_count,
           (SELECT COUNT(*)::int FROM task_checklist_items c WHERE c.task_id = t.id AND c.done_at IS NOT NULL) AS ticks,
           (SELECT COUNT(*)::int FROM task_checklist_items c WHERE c.task_id = t.id AND c.item_key LIKE 'c-%') AS custom_items,
           prev.id AS prev_id, prev.state AS prev_state, ${prevOut.time} AS prev_time, CASE WHEN prev.id IS NOT NULL THEN ${STAY_NAME_SQL('prev', 'pg')} END AS prev_guest,
           nxt.check_in_time AS next_time, CASE WHEN nxt.id IS NOT NULL THEN ${STAY_NAME_SQL('nxt', 'ng')} END AS next_guest,
           later.check_in AS later_day, later.check_in_time AS later_time
    FROM tasks t LEFT JOIN units u ON u.id = t.unit_id LEFT JOIN properties p ON p.id = u.property_id
    LEFT JOIN LATERAL (
      SELECT r.* FROM reservations r
      WHERE (r.id = t.reservation_id) OR (t.reservation_id IS NULL AND r.unit_id = t.unit_id AND r.check_out = ${when} AND ${LIVE_STAY_SQL('r')})
      ORDER BY (r.id = t.reservation_id) DESC LIMIT 1
    ) prev ON TRUE
    LEFT JOIN guests pg ON pg.id = prev.guest_id
    LEFT JOIN LATERAL (
      SELECT r.* FROM reservations r WHERE r.unit_id = t.unit_id AND r.check_in = ${when} AND ${LIVE_STAY_SQL('r')} AND r.state != 'checked_out' AND r.id IS DISTINCT FROM prev.id
      ORDER BY r.check_in_time LIMIT 1
    ) nxt ON TRUE
    LEFT JOIN guests ng ON ng.id = nxt.guest_id
    -- Nobody arriving that day: the unit's next arrival on a later day, for the order of the list (src/lib/cleanOrder.ts).
    LEFT JOIN LATERAL (
      SELECT r.check_in, r.check_in_time FROM reservations r WHERE r.unit_id = t.unit_id AND r.check_in > ${when} AND ${LIVE_STAY_SQL('r')}
        AND r.state NOT IN ('checked_in','checked_out') ORDER BY r.check_in, r.check_in_time LIMIT 1
    ) later ON nxt.id IS NULL
    WHERE (${mineSql(ready)}${mayPick ? ` OR (t.kind IN ${CLEAN_KINDS_SQL} AND t.state != 'resolved' AND ${when} >= ?)` : ''})
      AND (${when} = ?${carry ? ` OR (t.state != 'resolved' AND ${when} < ?)` : ''})
    ORDER BY p.name NULLS LAST, u.unit_number`, ...mineArgs(ready, session.userId), ...(mayPick ? [leftoverFrom] : []), date, ...(carry ? [date] : []));
  const stdIn = await standardCheckIn(env);
  const defaultOut = (await all<{ value: string }>(env, `SELECT value FROM settings WHERE key IN ('operations.checkOut','ops.check_out') ORDER BY key = 'operations.checkOut' DESC LIMIT 1`))[0]?.value ?? '11:00';

  const jobs = rows.map(r => {
      const cleaners = parseCleaners(r.cleaner_list);
      const isMine = r.assignee_id === session.userId || cleaners.some(c => c.userId === session.userId);
      const isFree = !r.assignee_id && !r.cleaner_id && cleaners.length === 0;
      const scope: JobScope = isMine ? 'mine' : isFree ? 'open' : cleaners.some(c => !c.outsourced) ? 'team' : 'outsourced';
      const sameDay = r.next_guest_at && r.due_at && r.next_guest_at.slice(0, 10) === r.due_at.slice(0, 10);
      const guestOut = !!r.guest_left_at || r.prev_state === 'checked_out';
      // The next guest's real check-in, as on the office's board (src/lib/cleanOverdue.ts).
      const cin = r.next_guest ? nextCheckIn({ day: r.day, reservationTime: r.next_time ?? '', taskNextGuestAt: r.next_guest_at, standard: stdIn }) : null;
      return { scope, job: {
        id: r.id, unitId: r.unit_id, kind: r.kind, state: r.state,
        // An external clean has an address and maybe a client instead of a unit (owner, 17 Oct 2026).
        unit: r.unit_id ? { unitNumber: r.unit_number, propertyName: r.property_name, size: unitLayout(r).size, layout: unitLayout(r).layout }
          : { unitNumber: r.external_address, propertyName: 'External', size: null, layout: null },
        buildingId: r.property_id ?? 'external',
        external: r.unit_id ? null : { address: r.external_address, clientName: r.external_client ?? null, clientPhone: r.external_phone ?? null },
        addressLine: String(r.unit_id ? r.address_line ?? '' : r.external_address ?? '').replace(/[\s,]+$/, ''), accessInstruction: isMine ? r.access_instruction ?? null : null,
        work: r.title, instructions: r.instructions ?? null, day: r.day, dueAt: r.due_at, nextGuestAt: r.next_guest_at, startedAt: r.started_at ?? null, completedAt: r.completed_at ?? null,
        // Who else is on the job with this cleaner (owner, 11 Oct 2026: several cleaners per clean).
        team: cleaners.filter(c => c.userId !== session.userId).map(c => c.name),
        readiness: r.readiness, done: r.state === 'resolved', flag: sameDay ? 'Same-day turnaround' : null,
        requiresPhoto: !!r.requires_photo, photoCount: Number(r.photo_count), afterCount: Number(r.after_count),
        checklist: { done: Number(r.ticks), total: standardItems(r.kind).length + Number(r.custom_items) },
        guestOut, guestLeftAt: r.guest_left_at ?? null, guestLeftAuto: !!r.guest_left_at && r.guest_left_at.endsWith('+08:00'), previous: r.prev_guest ? { guestName: r.prev_guest, checkOutTime: r.prev_time || defaultOut, lateCheckOut: !!r.prev_time && r.prev_time > defaultOut, state: r.prev_state } : null,
        next: cin ? { guestName: r.next_guest, checkInTime: cin, checkInAt: `${r.day}T${cin}:00+08:00` } : null,
        nextLater: !cin && r.later_day ? { day: r.later_day, checkInTime: r.later_time || stdIn } : null,
        sync: r.state === 'resolved' ? 'synced' : r.sync === 'synced' ? null : r.sync,
        syncedAt: r.state === 'resolved' ? r.updated_at : null,
      } };
  });
  const scoped = (wanted: JobScope) => jobs.filter(({ scope }) => scope === wanted).map(({ job }) => job);
  return json({ generatedAt: nowIso(), date, rows: scoped('mine'), open: openToTake(scoped('open'), Date.now()), team: scoped('team'), mayPick });
};
