import { type Env, one, run, json, fail, audit, nowIso, mytToday } from '../../../_lib/db';
import { requireSession } from '../../../_lib/auth';
import { hasTaskTypes, loadTaskTypes, mayEditJobList, isNameClash, COLUMN_OF, toColumn } from '../../../_lib/maintenanceTaskTypes';
import { checkTaskType, type TaskTypeInput } from '../../../../src/lib/maintenanceTaskTypes';

/** PATCH /api/maintenance/task-types/:id { category?, name?, asksOutsource?, needsCheckTarget?, needsFreeText?,
 *  directOutsource?, withHelper?, sortOrder?, active? } — changes a kind of job on the job list; active false retires
 *  it (no new job can use it; jobs that used it keep it), true brings it back. Its prices change on their own route. */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayEditJobList(session)) return fail('FORBIDDEN', 'Your access does not include the Maintenance job list.', 403);
  if (!(await hasTaskTypes(env))) return fail('NOT_CONFIGURED', 'The job list needs a database update (migration 0459) that is not applied yet.', 501);

  const id = String(params.id);
  const [before] = await loadTaskTypes(env, mytToday(), id);
  if (!before) return fail('NOT_FOUND', 'That job is not on the job list.', 404);
  const b = await request.json<any>().catch(() => null);
  const { value, errors } = checkTaskType(b, false, before);
  if (Object.keys(errors).length) return fail('VALIDATION', Object.values(errors)[0], 422, errors);

  // Only what differs is written and kept in the history.
  const changed = (Object.keys(value) as (keyof TaskTypeInput)[]).filter(k => value[k] !== before[k]);
  if (!changed.length) return json({ type: before });
  const category = value.category ?? before.category, name = value.name ?? before.name, active = value.active ?? before.active;
  if (active && (changed.includes('name') || changed.includes('category') || changed.includes('active'))
    && await one(env, 'SELECT 1 AS x FROM maintenance_task_types WHERE category = ? AND lower(btrim(name)) = lower(?) AND active = 1 AND id <> ?', category, name, id)) {
    return fail('CONFLICT', 'Another job in this category has this name.', 409, { name: 'Another job in this category has this name.' });
  }

  try {
    await run(env, `UPDATE maintenance_task_types SET ${changed.map(k => `${COLUMN_OF[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      ...changed.map(k => toColumn(value[k])), nowIso(), id);
  } catch (e) {
    if (isNameClash(e)) return fail('CONFLICT', 'Another job in this category has this name.', 409, { name: 'Another job in this category has this name.' });
    throw e;
  }
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: value.active === false && changed.includes('active') ? 'maintenance.job_list.retire' : 'maintenance.job_list.update',
    entityTable: 'maintenance_task_types', entityId: id,
    before: Object.fromEntries(changed.map(k => [k, before[k]])), after: Object.fromEntries(changed.map(k => [k, value[k]])) });
  const [type] = await loadTaskTypes(env, mytToday(), id);
  return json({ type });
};
