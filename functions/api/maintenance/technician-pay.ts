import { type Env, all, json, fail } from '../../_lib/db';
import { requireSession, isFieldRole } from '../../_lib/auth';
import { MYT_DATE } from '../../_lib/ops';
import { notTestTechnician } from '../../_lib/hr';
import { phoneOutcomesReady, jobPlaceJoin, CHECK_ITEM_CODE } from '../../_lib/maintenance';
import { hasTaskTypes, loadTaskTypes } from '../../_lib/maintenanceTaskTypes';
import { PASS_KEY_CODE } from '../../../src/lib/maintenanceTaskTypes';
import { payLines, payTotals, type PayKind, type FinishedJob, type HandOver } from '../../../src/lib/technicianPay';

/** GET /api/maintenance/technician-pay?month=YYYY-MM — each technician's pay for the month (stage 6 of the task flow;
 *  the rules are in src/lib/technicianPay.ts): the jobs they finished in it (MYT) at the job list's technician pay that
 *  day, a helper's job split in two, and one Check item for each unit and day they handed problems to the office. Office
 *  only, like cleaner pay: the technicians never see it (chew, 9 Dec 2026), and it is not payroll. Test accounts on HR are
 *  left out. `ready` false: the job list, the job's kind or the phone's outcomes are not in the database yet. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role) || session.role === 'owner') return fail('FORBIDDEN', 'Only the office sees technician pay.', 403);
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const month = new URL(request.url).searchParams.get('month') ?? today.slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail('VALIDATION', 'Pick a month.', 422, { month: 'YYYY-MM' });
  if (!(await hasTaskTypes(env)) || !(await phoneOutcomesReady(env))) return json({ month, ready: false, technicians: [], lines: [] });

  const placeJoin = await jobPlaceJoin(env);
  const finished = `substr(${MYT_DATE('m.ended_at')}, 1, 7) = ?`, reported = `substr(${MYT_DATE('m.reported_at')}, 1, 7) = ?`;
  const [kinds, jobRows, handRows, technicians] = await Promise.all([
    loadTaskTypes(env, today),
    all<any>(env, `
      SELECT m.id, m.title, m.job_type, m.task_type_id, m.technician_id, m.helper_technician_id, ${MYT_DATE('m.ended_at')} AS day,
             m.unit_id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS property_name, COALESCE(oc.n, 0) AS outsourced
      FROM maintenance_issues m
      ${placeJoin}
      LEFT JOIN (SELECT from_issue_id, COUNT(*)::int AS n FROM maintenance_issues WHERE from_issue_id IS NOT NULL GROUP BY from_issue_id) oc ON oc.from_issue_id = m.id
      WHERE m.ended_at IS NOT NULL AND ${finished} AND (m.technician_id IS NOT NULL OR m.helper_technician_id IS NOT NULL)
      ORDER BY m.ended_at`, month),
    // Who handed a problem over is an account; the technician is the account's roster entry, the active one first.
    all<any>(env, `
      SELECT m.id, m.title, ${MYT_DATE('m.reported_at')} AS day, m.unit_id, p.id AS building_id,
             COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS property_name, ht.id AS technician_id
      FROM maintenance_issues m
      ${placeJoin}
      LEFT JOIN LATERAL (SELECT t.id FROM technicians t WHERE t.user_id = m.handed_over_by ORDER BY t.is_active DESC, t.created_at LIMIT 1) ht ON TRUE
      WHERE m.handed_over_by IS NOT NULL AND ${reported}
      ORDER BY m.reported_at`, month),
    all<{ id: string; full_name: string; is_active: number; counted: boolean }>(env,
      `SELECT t.id, t.full_name, t.is_active, (${notTestTechnician('t')}) AS counted FROM technicians t`),
  ]);

  const kindById = new Map<string, PayKind>(kinds.map(k => [k.id, { id: k.id, name: k.name, prices: k.prices }]));
  const passKey = kinds.find(k => k.code === PASS_KEY_CODE)?.id ?? null;
  const checkItem = kinds.find(k => k.code === CHECK_ITEM_CODE);
  const jobs: FinishedJob[] = jobRows.map(r => ({
    id: r.id, day: r.day, title: r.title, technicianId: r.technician_id, helperId: r.helper_technician_id,
    // Every Pass key job is the Pass key kind (it keeps its own job type, never a kind).
    kindId: r.job_type === 'pass_key' ? passKey : r.task_type_id,
    unitId: r.unit_id, unitNumber: r.unit_number, propertyName: r.property_name, outsourced: Number(r.outsourced),
  }));
  const handOvers: HandOver[] = handRows.map(r => ({
    id: r.id, day: r.day, title: r.title, technicianId: r.technician_id, unitId: r.unit_id, buildingId: r.building_id,
    unitNumber: r.unit_number, propertyName: r.property_name,
  }));
  const people = new Map(technicians.map(t => [t.id, t]));
  const counted = (id: string | null) => !!id && people.get(id)?.counted === true;
  const lines = payLines(jobs, handOvers, kindById, checkItem ? kindById.get(checkItem.id) ?? null : null).filter(l => counted(l.technicianId));
  const name = (id: string | null) => (id ? people.get(id)?.full_name ?? null : null);
  return json({
    month, ready: true,
    technicians: payTotals(lines)
      .map(t => ({ ...t, name: name(t.technicianId) ?? 'Unknown', active: !!people.get(t.technicianId)?.is_active }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    lines: lines.map(l => ({ ...l, splitWithName: name(l.splitWith) })),
  });
};
