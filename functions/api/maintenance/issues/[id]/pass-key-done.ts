import { type Env, one, run, json, fail, audit, nowIso, transaction } from '../../../../_lib/db';
import { requireSession, isFieldRole } from '../../../../_lib/auth';
import { isAssignee, hasSupportRequest, hasBilling } from '../../../../_lib/maintenance';
import { repairNotice } from '../../../../_lib/notices';
import { chargePassKey, hasPassKeyFee } from '../../../../_lib/passKeyJobs';

interface PassKeyJob { id: string; state: string; job_type: string | null }

/** POST /api/maintenance/issues/:id/pass-key-done { note? } — a Pass key job is finished once its photo shows the key was
 *  handed over. When the unit has a pass key fee (units.pass_key_fee, migration 0441) its owner is charged it once, dated
 *  the guest's check-in day (functions/_lib/passKeyJobs.ts chargePassKey); the job then carries that amount, owner pays,
 *  billed on that day. `charged` says what was charged, or null. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const isField = isFieldRole(session.role);

  const id = String(params.id);
  const body = await request.json<{ note?: unknown }>().catch(() => null);
  const note = typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 1000) : null;
  const job = await one<PassKeyJob>(env, 'SELECT id, state, job_type FROM maintenance_issues WHERE id = ?', id);
  if (!job) return fail('NOT_FOUND', 'That job no longer exists.', 404);
  if (job.job_type !== 'pass_key') return fail('CONFLICT', 'Only a Pass key job can be marked Pass key done.', 409);
  if (isField && !(await isAssignee(env, id, session.userId))) return fail('FORBIDDEN', 'That job is assigned to someone else.', 403);
  if (job.state === 'resolved') return fail('CONFLICT', 'That Pass key job is already done.', 409);
  const photos = await one<{ count: number }>(env, `SELECT COUNT(*)::int AS count FROM documents WHERE maintenance_id = ? AND kind IN ('photo','video')`, id);
  if (!Number(photos?.count)) return fail('VALIDATION', 'Add a photo first.', 422, { photos: 'Add a photo first.' });

  const doneAt = nowIso();
  const clearSupport = (await hasSupportRequest(env)) ? ', support_requested_at = NULL, support_note = NULL' : '';
  const [feeReady, billing] = await Promise.all([hasPassKeyFee(env), hasBilling(env)]);
  const done = await transaction(env, async tx => {
    const marked = await one(tx, `
      UPDATE maintenance_issues SET state = 'resolved', started_at = COALESCE(started_at, ?), ended_at = COALESCE(ended_at, ?),
        resolved_at = ?, final_amount = 0, blocks_unit = 0, updated_at = ?${clearSupport}
      WHERE id = ? AND state <> 'resolved' RETURNING id`, doneAt, doneAt, doneAt, doneAt, id);
    if (!marked) return null;
    const charge = feeReady ? await chargePassKey(tx, session, id) : null;
    if (charge) {
      await run(tx, `UPDATE maintenance_issues SET final_amount = ?, charge_to = 'owner'${billing ? ', billing_date = ?' : ''} WHERE id = ?`,
        charge.amount, ...(billing ? [charge.incurredOn] : []), id);
    }
    await audit(tx, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.pass_key_done', entityTable: 'maintenance_issues', entityId: id,
      before: { state: job.state }, after: { state: 'resolved', note, charged: charge ? { amount: charge.amount, incurredOn: charge.incurredOn } : null }, source: isField ? 'field_app' : 'web' });
    return { charge };
  });
  if (!done) return fail('CONFLICT', 'That Pass key job is already done.', 409);
  await repairNotice(env, id, 'done', session.userId);
  const c = done.charge;
  return json({ ok: true, doneAt, charged: c ? { amount: c.amount, incurredOn: c.incurredOn, deductMonth: c.deductMonth, rolled: c.rolled } : null });
};
