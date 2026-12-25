import { type Env, one, run, json, fail, audit, nowIso, mytToday, transaction } from '../../_lib/db';
import { requireSession, isFieldRole } from '../../_lib/auth';
import { hasTaskTypes, loadTaskTypes, mayEditJobList, isNameClash } from '../../_lib/maintenanceTaskTypes';
import { hasJobKind } from '../../_lib/maintenance';
import { checkTaskType, checkTaskPrice, type TaskPrice } from '../../../src/lib/maintenanceTaskTypes';

/** GET /api/maintenance/task-types — the maintenance job list (migration 0459): every kind of job a technician can be
 *  sent to do, by category, each with the Maintenance department's charge and the technician's pay in force today, the
 *  next change and every dated price (sen; null = not set). The office reads it; `mayEdit` says whether this person may
 *  change it (management, or "Maintenance job list" given on Users and roles). */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'Only the office sees the job list.', 403);
  const today = mytToday();
  if (!(await hasTaskTypes(env))) return json({ ready: false, jobsReady: false, today, types: [], mayEdit: false });
  // jobsReady: a job can be added from the list (migration 0461); until then Add maintenance job opens the old form.
  return json({ ready: true, jobsReady: await hasJobKind(env), today, types: await loadTaskTypes(env, today), mayEdit: mayEditJobList(session) });
};

/** POST /api/maintenance/task-types { category, name, asksOutsource?, needsCheckTarget?, needsFreeText?, directOutsource?,
 *  withHelper?, sortOrder?, price?: { effectiveFrom, deptCharge, techPay } } — a new kind of job, with its first prices
 *  when sent. It goes after the others in its category unless a place is sent. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayEditJobList(session)) return fail('FORBIDDEN', 'Your access does not include the Maintenance job list.', 403);
  if (!(await hasTaskTypes(env))) return fail('NOT_CONFIGURED', 'The job list needs a database update (migration 0459) that is not applied yet.', 501);

  const b = await request.json<any>().catch(() => null);
  const { value, errors } = checkTaskType(b, true);
  let price: TaskPrice | null = null;
  if (b?.price != null) {
    const p = checkTaskPrice(b.price);
    if (p.value) price = p.value;
    else for (const [k, m] of Object.entries(p.errors)) errors[k] = m;
  }
  if (Object.keys(errors).length) return fail('VALIDATION', Object.values(errors)[0], 422, errors);
  const { category, name } = value as { category: string; name: string };
  if (await one(env, 'SELECT 1 AS x FROM maintenance_task_types WHERE category = ? AND lower(btrim(name)) = lower(?) AND active = 1', category, name)) {
    return fail('CONFLICT', 'Another job in this category has this name.', 409, { name: 'Another job in this category has this name.' });
  }

  const id = crypto.randomUUID(), now = nowIso();
  try {
    await transaction(env, async tx => {
      await run(tx, `INSERT INTO maintenance_task_types (id, category, name, asks_outsource, needs_check_target, needs_free_text, direct_outsource, with_helper,
          sort_order, active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, (SELECT COALESCE(MAX(sort_order), 0) + 10 FROM maintenance_task_types WHERE category = ?)), 1, ?, ?)`,
        id, category, name, value.asksOutsource ? 1 : 0, value.needsCheckTarget ? 1 : 0, value.needsFreeText ? 1 : 0, value.directOutsource ? 1 : 0,
        value.withHelper ? 1 : 0, value.sortOrder ?? null, category, now, now);
      if (price) {
        await run(tx, 'INSERT INTO maintenance_task_prices (type_id, effective_from, dept_charge, tech_pay, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
          id, price.effectiveFrom, price.deptCharge, price.techPay, now, session.userId);
      }
      await audit(tx, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.job_list.add', entityTable: 'maintenance_task_types', entityId: id,
        after: { ...value, ...(price ?? {}) } });
    });
  } catch (e) {
    if (isNameClash(e)) return fail('CONFLICT', 'Another job in this category has this name.', 409, { name: 'Another job in this category has this name.' });
    throw e;
  }
  const [type] = await loadTaskTypes(env, mytToday(), id);
  return json({ type }, 201);
};
