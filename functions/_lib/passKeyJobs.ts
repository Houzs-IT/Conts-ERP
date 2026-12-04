import { type Env, all, one, run, audit, transaction, nowIso, mytToday } from './db';
import { hasColumn } from './auth';
import { LIVE_STAY_SQL } from './cleaning';
import { rentalOnly } from './unitPurpose';
import { repairNotice } from './notices';
import { MYT_DAY } from './maintenance';
import { openDeduction } from './expenses';

export type PassKeyScope = { from: string; to: string } | { reservationIds: string[] };

interface ScopeFilter { sql: string; args: unknown[] }

const CHECK_IN_AT = `r.check_in || 'T' || COALESCE(NULLIF(r.check_in_time, ''), '15:00') || ':00+08:00'`;
const WINDOW_END = `to_char(((${CHECK_IN_AT})::timestamptz + interval '1 hour') AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI":00+08:00"')`;
const WINDOW_NOTE = 'Guest check-in';
const AUTO_JOB = `m.source = 'booking' AND m.job_type = 'pass_key'`;
const UNTOUCHED = `m.state = 'open' AND (m.vendor_name IS NULL OR trim(m.vendor_name) = '') AND m.started_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.maintenance_id = m.id)`;
const CHECK_IN_DUE = `m.due_on <= ${MYT_DAY(1)}`;
const urgencyDueSql = (hasUrgentByHand: boolean): string =>
  `CASE WHEN ${hasUrgentByHand ? 'm.urgent_by_hand IS TRUE OR ' : ''}${CHECK_IN_DUE} THEN 'urgent' ELSE 'normal' END`;
const urgencyStaleSql = (hasUrgentByHand: boolean): string =>
  `m.job_type = 'pass_key' AND m.state != 'resolved' AND m.urgency IS DISTINCT FROM ${urgencyDueSql(hasUrgentByHand)}`;

export const PASS_KEY_DONE_ONLY = 'A Pass key job is finished with Pass key done, not as a repair.';

export interface UrgencyChange { id: string; urgency: string }

export const hasUrgentByHand = (env: Env): Promise<boolean> => hasColumn(env, 'maintenance_issues', 'urgent_by_hand');

export async function passKeyUrgencyChanges(env: Env): Promise<UrgencyChange[]> {
  const byHand = await hasUrgentByHand(env);
  return all<UrgencyChange>(env, `SELECT m.id, ${urgencyDueSql(byHand)} AS urgency FROM maintenance_issues m WHERE ${urgencyStaleSql(byHand)}`);
}

export async function applyPassKeyUrgency(env: Env): Promise<UrgencyChange[]> {
  const byHand = await hasUrgentByHand(env);
  return all<UrgencyChange>(env, `
    UPDATE maintenance_issues m SET urgency = ${urgencyDueSql(byHand)}, updated_at = ?
    WHERE ${urgencyStaleSql(byHand)}
    RETURNING m.id, m.urgency`, nowIso());
}

export const hasPassKeyJobs = (env: Env): Promise<boolean> => hasColumn(env, 'maintenance_issues', 'reservation_id');

function scopeFilter(scope: PassKeyScope): ScopeFilter | null {
  if ('reservationIds' in scope) {
    const ids = scope.reservationIds.filter(Boolean);
    return ids.length ? { sql: 'r.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))', args: [JSON.stringify(ids)] } : null;
  }
  return scope.to < scope.from ? null : { sql: 'r.check_in >= ? AND r.check_in <= ?', args: [scope.from, scope.to] };
}

async function logSystem(env: Env, action: string, rows: { id: string; reservation_id: string }[]): Promise<void> {
  if (!rows.length) return;
  await run(env, `
    INSERT INTO audit_log (actor_id, actor_label, action, entity_table, entity_id, after_state, source, occurred_at)
    SELECT NULL, 'System', ?, 'maintenance_issues', x->>'id', jsonb_build_object('reservationId', x->>'reservationId')::text, 'system', ?
    FROM jsonb_array_elements(?::text::jsonb) x`,
    action, nowIso(), JSON.stringify(rows.map(row => ({ id: row.id, reservationId: row.reservation_id }))));
}

async function noticeSameDay(env: Env, created: { id: string; due_on: string; starts_at: string }[]): Promise<void> {
  const today = mytToday();
  for (const { id, due_on: checkInDay, starts_at: checkInAt } of created) {
    if (checkInDay === today) await repairNotice(env, id, 'pass_key_today', null, `Check-in ${checkInAt.slice(11, 16)}`);
  }
}

export async function syncPassKeyJobs(env: Env, scope: PassKeyScope, limit = 200): Promise<number> {
  try {
    const filter = scopeFilter(scope);
    if (!filter || !(await hasPassKeyJobs(env))) return 0;
    const needsKey = `(${LIVE_STAY_SQL('r')} AND r.channel != 'owner_stay' AND r.self_check_in IS NOT TRUE
      AND p.needs_pass_key IS TRUE${await rentalOnly(env, 'u')})`;
    const stays = 'reservations r JOIN units u ON u.id = r.unit_id JOIN properties p ON p.id = u.property_id';
    const now = nowIso();

    const removed = await all<{ id: string; reservation_id: string }>(env, `
      DELETE FROM maintenance_issues m USING ${stays}
      WHERE m.reservation_id = r.id AND ${AUTO_JOB} AND ${filter.sql} AND ${UNTOUCHED} AND NOT ${needsKey}
      RETURNING m.id, m.reservation_id`, ...filter.args);
    await logSystem(env, 'maintenance.pass_key_removed', removed);

    await run(env, `
      UPDATE maintenance_issues m SET due_on = r.check_in, updated_at = ?
      FROM reservations r
      WHERE m.reservation_id = r.id AND ${AUTO_JOB} AND m.state != 'resolved' AND ${filter.sql}
        AND m.due_on IS DISTINCT FROM r.check_in`, now, ...filter.args);
    await run(env, `
      UPDATE maintenance_windows w SET starts_at = ${CHECK_IN_AT}, ends_at = ${WINDOW_END}
      FROM maintenance_issues m JOIN reservations r ON r.id = m.reservation_id
      WHERE w.issue_id = m.id AND w.created_by IS NULL AND w.note = ? AND ${AUTO_JOB} AND m.state != 'resolved'
        AND ${filter.sql} AND w.starts_at IS DISTINCT FROM ${CHECK_IN_AT}`, WINDOW_NOTE, ...filter.args);

    const created = await all<{ id: string; reservation_id: string; due_on: string; starts_at: string }>(env, `
      WITH picked AS (
        SELECT gen_random_uuid()::text AS issue_id, r.id AS reservation_id, r.unit_id, r.check_in,
               'Pass key: ' || COALESCE(NULLIF(trim(g.full_name), ''), 'guest') AS title,
               ${CHECK_IN_AT} AS starts_at, ${WINDOW_END} AS ends_at
        FROM ${stays} LEFT JOIN guests g ON g.id = r.guest_id
        WHERE ${filter.sql} AND ${needsKey} AND r.check_in >= ?
          AND NOT EXISTS (SELECT 1 FROM maintenance_issues x WHERE x.reservation_id = r.id AND x.job_type = 'pass_key')
        ORDER BY r.check_in, r.id
        LIMIT ${Math.max(1, Math.min(500, Math.floor(limit)))}
      ), made AS (
        INSERT INTO maintenance_issues (id, unit_id, reservation_id, state, title, category, urgency, source, job_type, severity, due_on,
                                        reported_at, created_at, updated_at)
        SELECT issue_id, unit_id, reservation_id, 'open', title, 'other', 'normal', 'booking', 'pass_key', 'minor', check_in, ?, ?, ?
        FROM picked
        ON CONFLICT DO NOTHING
        RETURNING id, reservation_id, due_on
      ), opened AS (
        INSERT INTO maintenance_windows (id, issue_id, starts_at, ends_at, note, created_by, created_at)
        SELECT gen_random_uuid()::text, made.id, picked.starts_at, picked.ends_at, ?, NULL, ?
        FROM made JOIN picked ON picked.issue_id = made.id
      )
      SELECT made.id, made.reservation_id, made.due_on, picked.starts_at FROM made JOIN picked ON picked.issue_id = made.id`, ...filter.args, mytToday(), now, now, now, WINDOW_NOTE, now);
    await logSystem(env, 'maintenance.pass_key_created', created);
    await applyPassKeyUrgency(env);
    await noticeSameDay(env, created);
    return created.length;
  } catch (error) {
    console.error('syncPassKeyJobs failed', error);
    return 0;
  }
}

export interface PassKeyStatus {
  buildingNeedsKey: boolean;
  selfCheckIn: boolean;
  jobId: string | null;
  jobState: string | null;
  technician: string | null;
}

interface PassKeyRow { needs_pass_key: boolean; self_check_in: boolean; job_id: string | null; job_state: string | null; vendor_name: string | null }

export async function passKeyFor(env: Env, reservationId: string): Promise<PassKeyStatus | null> {
  if (!(await hasPassKeyJobs(env))) return null;
  const row = await one<PassKeyRow>(env, `
    SELECT p.needs_pass_key, r.self_check_in, m.id AS job_id, m.state AS job_state, m.vendor_name
    FROM reservations r JOIN units u ON u.id = r.unit_id JOIN properties p ON p.id = u.property_id
    LEFT JOIN maintenance_issues m ON m.reservation_id = r.id AND m.job_type = 'pass_key'
    WHERE r.id = ?`, reservationId);
  if (!row) return null;
  const { needs_pass_key: buildingNeedsKey, self_check_in: selfCheckIn, job_id: jobId, job_state: jobState, vendor_name: technician } = row;
  return { buildingNeedsKey: buildingNeedsKey === true, selfCheckIn: selfCheckIn === true, jobId, jobState, technician: technician?.trim() || null };
}

export interface PassKeyJobActor { userId: string; fullName: string }

export interface DeletedPassKeyJob { reservationId: string | null; storageKeys: string[] }

interface DeletedPassKeyRow { reservation_id: string | null; title: string; unit_id: string | null; state: string; vendor_name: string | null }

export async function deletePassKeyJob(env: Env, issueId: string, actor: PassKeyJobActor): Promise<DeletedPassKeyJob | null> {
  return transaction(env, async tx => {
    const files = await all<{ storage_key: string }>(tx, 'SELECT storage_key FROM documents WHERE maintenance_id = ?', issueId);
    const deleted = await one<DeletedPassKeyRow>(tx, `
      DELETE FROM maintenance_issues WHERE id = ? AND job_type = 'pass_key' AND state != 'resolved'
      RETURNING reservation_id, title, unit_id, state, vendor_name`, issueId);
    if (!deleted) return null;
    const { reservation_id: reservationId, title, unit_id: unitId, state, vendor_name: technician } = deleted;
    const actorFields = { actorId: actor.userId, actorLabel: actor.fullName };
    await audit(tx, { ...actorFields, action: 'maintenance.delete', entityTable: 'maintenance_issues', entityId: issueId,
      before: { title, unitId, state, technician, reservationId } });
    const markedReservation = reservationId
      ? await one<{ id: string }>(tx, 'UPDATE reservations SET self_check_in = true, updated_at = ? WHERE id = ? AND self_check_in IS NOT TRUE RETURNING id', nowIso(), reservationId)
      : null;
    if (markedReservation) {
      await audit(tx, { ...actorFields, action: 'reservation.details', entityTable: 'reservations', entityId: markedReservation.id,
        before: { selfCheckIn: false }, after: { selfCheckIn: true } });
    }
    return { reservationId, storageKeys: files.map(file => file.storage_key) };
  });
}

/** Migration 0438: units.pass_key_fee, what the unit's owner pays each time a guest's pass key is handed over (sen). */
export const hasPassKeyFee = (env: Env): Promise<boolean> => hasColumn(env, 'units', 'pass_key_fee');

/** The description of a pass key charge, which the unit's Costs card lists with Other fees (unitCosts.ts kindOf). */
export const PASS_KEY_CHARGE = 'Pass key';

export interface PassKeyCharge { expenseId: string; amount: number; incurredOn: string; deductMonth: string; rolled: boolean }

/** Charges the unit's pass key fee to its owner for a Pass key job marked done (chew, 4 Dec 2026: set on the unit, it
 *  follows the job; only a job marked done is charged, its photo shows the key was handed over). One owner-paid expense
 *  'other' "Pass key", dated the guest's check-in day (the job's due day), linked to the job, with the booking code as
 *  its reference. It comes off before the split with the statement's Additional Deduction, as the owner workbook charged
 *  "PASS KEY 6 TIMES". A month already final takes it on the next open statement, like a late bill. Nothing is charged
 *  when the unit has no fee, the job is not on a unit or not paid by the owner, or the job already has a cost (a job
 *  reopened and done again is charged once). Run inside the transaction that marks the job done. */
export async function chargePassKey(tx: Env, actor: PassKeyJobActor, jobId: string): Promise<PassKeyCharge | null> {
  const job = await one<{ unit_id: string | null; due_on: string | null; charge_to: string | null; fee: number | null; code: string | null }>(tx, `
    SELECT m.unit_id, m.due_on, m.charge_to, u.pass_key_fee AS fee, NULLIF(trim(r.external_ref), '') AS code
    FROM maintenance_issues m JOIN units u ON u.id = m.unit_id LEFT JOIN reservations r ON r.id = m.reservation_id
    WHERE m.id = ? AND m.job_type = 'pass_key'`, jobId);
  const amount = Number(job?.fee ?? 0);
  if (!job?.unit_id || !(amount > 0) || (job.charge_to ?? 'owner') !== 'owner') return null;
  if (await one(tx, 'SELECT 1 AS x FROM expenses WHERE maintenance_id = ? LIMIT 1', jobId)) return null;
  const day = job.due_on && /^\d{4}-\d{2}-\d{2}$/.test(job.due_on) ? job.due_on : mytToday();
  const { deductMonth, rolled } = await openDeduction(tx, job.unit_id, day);
  const id = crypto.randomUUID();
  const made = await one<{ deduct_month: string; rolled: boolean }>(tx, `
    INSERT INTO expenses (id, unit_id, maintenance_id, category, description, amount, currency, incurred_on, deduct_month, rolled, charge_to, reference, created_by, created_at)
    VALUES (?, ?, ?, 'other', ?, ?, 'MYR', ?, ?, ?, 'owner', ?, ?, ?)
    RETURNING deduct_month, rolled`, id, job.unit_id, jobId, PASS_KEY_CHARGE, amount, day, deductMonth, rolled, job.code, actor.userId, nowIso());
  const charge = { expenseId: id, amount, incurredOn: day, deductMonth: made?.deduct_month ?? deductMonth, rolled: made?.rolled ?? rolled };
  await audit(tx, { actorId: actor.userId, actorLabel: actor.fullName, action: 'expense.create', entityTable: 'expenses', entityId: id,
    after: { unitId: job.unit_id, maintenanceId: jobId, category: 'other', description: PASS_KEY_CHARGE, amount, incurredOn: day, deductMonth: charge.deductMonth, chargeTo: 'owner', reason: 'Pass key done' } });
  return charge;
}
