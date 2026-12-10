import { type Env, one, run, json, fail, audit, nowIso } from '../../../../_lib/db';
import { requireSession, isFieldRole } from '../../../../_lib/auth';
import { hasJobKind, phoneKind } from '../../../../_lib/maintenance';

/** PUT /api/maintenance/issues/:id/kind { taskTypeId } — the office names what a job was from Maintenance > Job list, so the
 *  technician is paid for it (stage 6 of the task flow). Most of all for the repairs finished before the job list had
 *  kinds (108 on 10 Dec 2026; chew: "办公室选"), and to correct a kind at the close. Only the kind changes: the job keeps
 *  its title, category and everything else, as when a technician names it at Done. The same kinds as the phone: not Pass
 *  key (a Pass key job is always one) and not one only a contractor does; a contractor's job is not paid to a technician. */
export const onRequestPut: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role) || session.role === 'owner') return fail('FORBIDDEN', 'Only the office names what a job was.', 403);
  if (!(await hasJobKind(env))) return fail('NOT_CONFIGURED', 'A job from the job list needs a database update (migration 0461) that is not applied yet.', 501);

  const id = String(params.id);
  const b = await request.json<{ taskTypeId?: unknown }>().catch(() => null);
  const cur = await one<{ job_type: string | null; assignee_kind: string | null; task_type_id: string | null; kind_name: string | null }>(env, `
    SELECT m.job_type, m.assignee_kind, m.task_type_id, tt.name AS kind_name
    FROM maintenance_issues m LEFT JOIN maintenance_task_types tt ON tt.id = m.task_type_id WHERE m.id = ?`, id);
  if (!cur) return fail('NOT_FOUND', 'That job no longer exists. Refresh the list.', 404);
  if (cur.job_type === 'pass_key') return fail('VALIDATION', 'A Pass key job is always Pass key.', 422, { taskTypeId: 'A Pass key job is always Pass key.' });
  if (cur.assignee_kind === 'contractor') {
    return fail('VALIDATION', "A contractor's job is not paid to a technician: it keeps the job it was added as.", 422, { taskTypeId: 'Not for a contractor job.' });
  }
  if (typeof b?.taskTypeId === 'string' && b.taskTypeId === cur.task_type_id) return json({ ok: true, taskTypeId: cur.task_type_id, taskType: cur.kind_name });
  const kind = await phoneKind(env, b?.taskTypeId);
  if (!kind) return fail('VALIDATION', 'Pick a job from the job list.', 422, { taskTypeId: 'Pick a job from the job list.' });

  await run(env, 'UPDATE maintenance_issues SET task_type_id = ?, updated_at = ? WHERE id = ?', kind.id, nowIso(), id);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.update', entityTable: 'maintenance_issues', entityId: id,
    before: { taskType: cur.kind_name, taskTypeId: cur.task_type_id }, after: { taskType: kind.name, taskTypeId: kind.id }, source: 'web' });
  return json({ ok: true, taskTypeId: kind.id, taskType: kind.name });
};
