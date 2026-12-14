import { type Env, one, run, json, fail, audit, nowIso } from '../../../../_lib/db';
import { requireSession, isFieldRole } from '../../../../_lib/auth';
import { isAssignee, hasSupportRequest, hasJobKind, phoneOutcomesReady, phoneKind, kindFlags, type PhoneKind } from '../../../../_lib/maintenance';
import { repairNotice } from '../../../../_lib/notices';
import { PASS_KEY_DONE_ONLY } from '../../../../_lib/passKeyJobs';

/** POST /api/maintenance/issues/:id/end { note?, taskTypeId?, helperTechnicianId? } — records when the repair finished.
 *  The job is not yet resolved: completing it (with the final amount) still raises the expense. This only
 *  stamps the end so the duration can be shown, and tells the office the job is ready to close.
 *  A technician on the phone ends only a job that is theirs, and only with at least one After photo or video.
 *  Stage 5 of the task flow (migration 0465), on the phone: a job with no kind (one added before the job list) is named
 *  one from the job list as it ends, so its pay is known (chew, 9 Dec 2026 "要算"); a job whose kind has a helper ("Big
 *  item + helper") names the technician who helped, who shares its pay ("两人平分"). */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const field = isFieldRole(session.role);

  const id = String(params.id);
  const b = await request.json<any>().catch(() => null);
  const note = typeof b?.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 1000) : null;
  const cur = await one<any>(env, `SELECT id, state, job_type, started_at, ended_at${await hasJobKind(env) ? ', task_type_id' : ''} FROM maintenance_issues WHERE id = ?`, id);
  if (!cur) return fail('NOT_FOUND', 'That job no longer exists.', 404);
  if (cur.job_type === 'pass_key') return fail('CONFLICT', PASS_KEY_DONE_ONLY, 409);
  if (field && !(await isAssignee(env, id, session.userId))) return fail('FORBIDDEN', 'That job is assigned to someone else.', 403);
  if (cur.state === 'resolved') return fail('CONFLICT', 'That job is already finished.', 409);
  if (!cur.started_at) return fail('CONFLICT', 'Start the job before ending it.', 409);
  if (field) {
    const after = await one<{ n: number }>(env, `SELECT COUNT(*)::int AS n FROM documents WHERE maintenance_id = ? AND kind IN ('photo','video') AND file_name LIKE 'after-%'`, id);
    if (!Number(after?.n)) return fail('VALIDATION', 'Add at least one After photo or video of the repair first.', 422, { photos: 'Add an After photo.' });
  }
  // What the job was, when it has no kind yet, and who helped on a job of a kind with a helper.
  let named: PhoneKind | null = null;
  let helper: { id: string; name: string } | null = null;
  if (session.role === 'technician' && !cur.ended_at && await phoneOutcomesReady(env)) {
    if (!cur.task_type_id) {
      named = await phoneKind(env, b?.taskTypeId);
      if (!named) return fail('VALIDATION', 'Pick what the job was from the job list.', 422, { taskTypeId: 'Pick what the job was.' });
    }
    if ((named ?? await kindFlags(env, cur.task_type_id))?.withHelper) {
      const h = typeof b?.helperTechnicianId === 'string' ? await one<{ id: string; full_name: string; user_id: string | null }>(env,
        "SELECT id, full_name, user_id FROM technicians WHERE id = ? AND is_active = 1 AND employment_type = 'internal'", b.helperTechnicianId) : null;
      if (!h) return fail('VALIDATION', 'Name the technician who helped.', 422, { helperTechnicianId: 'Pick who helped.' });
      if (h.user_id === session.userId) return fail('VALIDATION', 'The helper is someone else: pick who helped you.', 422, { helperTechnicianId: 'Pick who helped you.' });
      helper = { id: h.id, name: h.full_name };
    }
  }

  const now = nowIso();
  const endedAt = cur.ended_at ?? now;
  const clearSupport = (await hasSupportRequest(env)) ? ', support_requested_at = NULL, support_note = NULL' : '';
  await run(env, `UPDATE maintenance_issues SET ended_at = ?, updated_at = ?${clearSupport}${named ? ', task_type_id = ?' : ''}${helper ? ', helper_technician_id = ?' : ''} WHERE id = ?`,
    endedAt, now, ...(named ? [named.id] : []), ...(helper ? [helper.id] : []), id);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.end', entityTable: 'maintenance_issues', entityId: id, before: { startedAt: cur.started_at },
    after: { endedAt, note, ...(named ? { taskTypeId: named.id, taskType: named.name } : {}), ...(helper ? { helper: helper.name, helperTechnicianId: helper.id } : {}) }, source: field ? 'field_app' : 'web' });
  if (!cur.ended_at) await repairNotice(env, id, 'ended', session.userId);
  return json({ ok: true, endedAt });
};
