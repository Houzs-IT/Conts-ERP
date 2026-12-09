import { type Env, one, run, json, fail, audit, nowIso, mytToday } from '../../../../_lib/db';
import { requireSession } from '../../../../_lib/auth';
import { hasTaskTypes, loadTaskTypes, mayEditJobList } from '../../../../_lib/maintenanceTaskTypes';
import { checkTaskPrice } from '../../../../../src/lib/maintenanceTaskTypes';

/** Signed in, allowed to change the job list, and the list is there. */
async function gate(request: Request, env: Env) {
  const { session, response } = await requireSession(request, env);
  if (!session) return { session: null, response: response! };
  if (!mayEditJobList(session)) return { session: null, response: fail('FORBIDDEN', 'Your access does not include the Maintenance job list.', 403) };
  if (!(await hasTaskTypes(env))) return { session: null, response: fail('NOT_CONFIGURED', 'The job list needs a database update (migration 0459) that is not applied yet.', 501) };
  return { session, response: null };
}

/** PUT /api/maintenance/task-types/:id/prices { effectiveFrom, deptCharge, techPay } — the department charge and the
 *  technician pay of a kind of job from a date (sen; null = not set, one of them at least). Sent again for the same date,
 *  it replaces that date's prices. A job takes the prices in force on the day the technician finishes it. */
export const onRequestPut: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await gate(request, env);
  if (!session) return response!;
  const id = String(params.id);
  if (!(await one(env, 'SELECT 1 AS x FROM maintenance_task_types WHERE id = ?', id))) return fail('NOT_FOUND', 'That job is not on the job list.', 404);
  const { value, errors } = checkTaskPrice(await request.json<any>().catch(() => null));
  if (!value) return fail('VALIDATION', Object.values(errors)[0], 422, errors);

  const before = await one<{ dept_charge: number | null; tech_pay: number | null }>(env,
    'SELECT dept_charge, tech_pay FROM maintenance_task_prices WHERE type_id = ? AND effective_from = ?', id, value.effectiveFrom);
  await run(env, `INSERT INTO maintenance_task_prices (type_id, effective_from, dept_charge, tech_pay, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (type_id, effective_from) DO UPDATE SET dept_charge = excluded.dept_charge, tech_pay = excluded.tech_pay,
      created_at = excluded.created_at, created_by = excluded.created_by`,
    id, value.effectiveFrom, value.deptCharge, value.techPay, nowIso(), session.userId);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.job_list.price', entityTable: 'maintenance_task_types', entityId: id,
    before: before ? { effectiveFrom: value.effectiveFrom, deptCharge: before.dept_charge == null ? null : Number(before.dept_charge), techPay: before.tech_pay == null ? null : Number(before.tech_pay) } : undefined,
    after: value });
  const [type] = await loadTaskTypes(env, mytToday(), id);
  return json({ type });
};

/** DELETE /api/maintenance/task-types/:id/prices?from=YYYY-MM-DD — takes away the prices dated that day (a wrong
 *  date, a change no longer wanted); the prices before it apply again from then. */
export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await gate(request, env);
  if (!session) return response!;
  const id = String(params.id);
  const from = new URL(request.url).searchParams.get('from') ?? '';
  const row = await one<{ dept_charge: number | null; tech_pay: number | null }>(env,
    'SELECT dept_charge, tech_pay FROM maintenance_task_prices WHERE type_id = ? AND effective_from = ?', id, from);
  if (!row) return fail('NOT_FOUND', 'No price starts on that date.', 404);
  await run(env, 'DELETE FROM maintenance_task_prices WHERE type_id = ? AND effective_from = ?', id, from);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.job_list.price_remove', entityTable: 'maintenance_task_types', entityId: id,
    before: { effectiveFrom: from, deptCharge: row.dept_charge == null ? null : Number(row.dept_charge), techPay: row.tech_pay == null ? null : Number(row.tech_pay) } });
  const [type] = await loadTaskTypes(env, mytToday(), id);
  return json({ type });
};
