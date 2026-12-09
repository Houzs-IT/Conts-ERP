import { type Env, one, run, json, fail, audit, nowIso } from '../../../../_lib/db';
import { requireSession, isFieldRole } from '../../../../_lib/auth';
import { hasOfficeReason } from '../../../../_lib/maintenance';
import { releaseRepairBlocks } from '../../../../_lib/repairBlocks';

/** POST /api/maintenance/issues/:id/no-job — the office closes a report waiting for it (Maintenance > Waiting for office,
 *  migration 0462) because nothing needs doing. The report is finished with no cost, and keeps its reason, photos and
 *  history, so it reads "No job needed" under Done and History; Reopen puts it back on the office's list. Only a report
 *  still waiting: one the office made a job, or named someone for, is closed as a job. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role) || session.role === 'owner') return fail('FORBIDDEN', 'Only the office can close a report.', 403);
  if (!(await hasOfficeReason(env))) return fail('NOT_CONFIGURED', 'Waiting for office needs a database update (migration 0462) that is not applied yet.', 501);

  const id = String(params.id);
  const cur = await one<{ state: string; unit_id: string | null; office_reason: string | null; blocks_unit: number }>(env,
    'SELECT state, unit_id, office_reason, blocks_unit FROM maintenance_issues WHERE id = ?', id);
  if (!cur) return fail('NOT_FOUND', 'That job no longer exists. Refresh the list.', 404);
  if (cur.state === 'resolved') return fail('CONFLICT', 'That report is already closed.', 409);
  if (!cur.office_reason) return fail('CONFLICT', 'Only a report waiting for the office can be closed with no job. Close a job with Mark done.', 409);

  const now = nowIso();
  // Only while it still waits: a second office person who made it a job a moment ago wins.
  const closed = await one<{ id: string }>(env, `UPDATE maintenance_issues SET state = 'resolved', resolved_at = ?, blocks_unit = 0, updated_at = ?
    WHERE id = ? AND state != 'resolved' AND office_reason IS NOT NULL RETURNING id`, now, now, id);
  if (!closed) return fail('CONFLICT', 'That report changed while you looked at it. Refresh the job.', 409);
  if (cur.blocks_unit && cur.unit_id) {
    const other = await one(env, `SELECT 1 AS x FROM maintenance_issues WHERE unit_id = ? AND id != ? AND blocks_unit = 1 AND state != 'resolved'`, cur.unit_id, id);
    if (!other) await run(env, `UPDATE units SET readiness = 'ready', updated_at = ? WHERE id = ? AND readiness IN ('maintenance','blocked')`, now, cur.unit_id);
  }
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.no_job', entityTable: 'maintenance_issues', entityId: id,
    before: { state: cur.state }, after: { state: 'resolved' } });
  // Nights blocked for it are given back, as when a job is closed.
  await releaseRepairBlocks(env, [id], { id: session.userId, label: session.fullName });
  return json({ ok: true, state: 'resolved' });
};
