import { type Env, one, run, json, fail, audit, nowIso } from '../../../../_lib/db';
import { hasColumn, requireSession } from '../../../../_lib/auth';
import { CATEGORIES, URGENCIES, isAssignee, hasJobType, hasSupportRequest, phoneOutcomesReady, kindFlags, CHECK_ITEM_CODE } from '../../../../_lib/maintenance';
import { repairNotice } from '../../../../_lib/notices';
import { PASS_KEY_DONE_ONLY } from '../../../../_lib/passKeyJobs';
import { TITLE_MAX } from '../../../../../src/lib/maintenanceTaskTypes';

/** POST /api/maintenance/issues/:id/need-outsource { categories, title, detail?, urgency? } — the phone's Need outsource
 *  (stage 5 of the task flow, migration 0465): the technician's check found work for a contractor.
 *  - His job ends: the check is done and counts for his pay (chew, 9 Dec 2026: a Check that ends in Need outsource pays).
 *  - One new job per kind of repair picked (categories: plumbing, electrical ...) waits for the office to arrange a
 *    contractor (office_reason need_outsource), each linked to his job (from_issue_id) and reported by him.
 *  - A job of a kind without Need outsource refuses it (Need support tells the office instead). A job with no kind (one
 *    added before the job list) becomes a Check item, since checking it is what he did.
 *  Only the technician on the job, once it is started. His photos of the problem follow, one upload per new job
 *  (photos.ts lets the reporter add them). Answers the new jobs' ids. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (session.role !== 'technician') return fail('FORBIDDEN', 'Need outsource is for the technician on the job, from the phone. On the desk, arrange a contractor on the job itself.', 403);
  if (!(await phoneOutcomesReady(env))) return fail('NOT_CONFIGURED', 'Need outsource needs a database update (migration 0465) that is not applied yet.', 501);

  const id = String(params.id);
  const b = await request.json<any>().catch(() => null);
  const cur = await one<any>(env, 'SELECT * FROM maintenance_issues WHERE id = ?', id);
  if (!cur) return fail('NOT_FOUND', 'That job no longer exists.', 404);
  if (cur.job_type === 'pass_key') return fail('CONFLICT', PASS_KEY_DONE_ONLY, 409);
  if (!(await isAssignee(env, id, session.userId))) return fail('FORBIDDEN', 'That job is assigned to someone else.', 403);
  if (cur.state === 'resolved' || cur.ended_at) return fail('CONFLICT', 'That job is already finished.', 409);
  if (!cur.started_at) return fail('CONFLICT', 'Start the job before ending it.', 409);
  const kind = await kindFlags(env, cur.task_type_id);
  if (kind && !kind.asksOutsource) return fail('CONFLICT', `${kind.name} has no Need outsource. Use Need support to tell the office.`, 409);
  // A retired Check item leaves such a job without a kind, as it was.
  const checkItem = kind ? null : await one<{ id: string; name: string }>(env, 'SELECT id, name FROM maintenance_task_types WHERE code = ? AND active = 1', CHECK_ITEM_CODE);

  const categories: string[] = Array.isArray(b?.categories) ? [...new Set<string>(b.categories)] : [];
  if (!categories.length || !categories.every(c => (CATEGORIES as readonly string[]).includes(c))) {
    return fail('VALIDATION', 'Pick what kind of repair it needs.', 422, { categories: 'Pick at least one.' });
  }
  const title = typeof b?.title === 'string' ? b.title.replace(/\s+/g, ' ').trim() : '';
  if (!title) return fail('VALIDATION', 'Say what is wrong.', 422, { title: 'Say what is wrong.' });
  if (title.length > TITLE_MAX) return fail('VALIDATION', `Keep it to ${TITLE_MAX} characters.`, 422, { title: `Keep it to ${TITLE_MAX} characters.` });
  const detail = typeof b?.detail === 'string' && b.detail.trim() ? b.detail.trim().slice(0, 2000) : null;
  const urgency = b?.urgency ?? 'normal';
  if (!(URGENCIES as readonly string[]).includes(urgency)) return fail('VALIDATION', 'Normal or urgent.', 422, { urgency: 'Normal or urgent.' });

  // His job ends first, once: a second tap finds it finished and makes no second set of jobs.
  const now = nowIso();
  const clearSupport = (await hasSupportRequest(env)) ? ', support_requested_at = NULL, support_note = NULL' : '';
  const ended = await one<{ id: string }>(env, `
    UPDATE maintenance_issues SET ended_at = ?, updated_at = ?${clearSupport}${checkItem ? ', task_type_id = ?' : ''}
    WHERE id = ? AND ended_at IS NULL AND state <> 'resolved' RETURNING id`, now, now, ...(checkItem ? [checkItem.id] : []), id);
  if (!ended) return fail('CONFLICT', 'That job is already finished.', 409);

  const [cols, building] = await Promise.all([hasJobType(env), hasColumn(env, 'maintenance_issues', 'property_id')]);
  const propertyId: string | null = building ? cur.property_id ?? null : null;
  const jobType = urgency === 'urgent' ? 'urgent' : 'normal';
  const ids: string[] = [];
  for (const category of categories) {
    const newId = crypto.randomUUID();
    await run(env, `
      INSERT INTO maintenance_issues (id, unit_id${propertyId ? ', property_id' : ''}, reported_by, state, title, detail, charge_to, category, urgency, source,
        reported_at, created_at, updated_at, office_reason, from_issue_id${cols ? ', job_type' : ''})
      VALUES (?, ?${propertyId ? ', ?' : ''}, ?, 'open', ?, ?, ?, ?, ?, 'staff', ?, ?, ?, 'need_outsource', ?${cols ? ', ?' : ''})`,
      newId, cur.unit_id ?? null, ...(propertyId ? [propertyId] : []), session.userId, title, detail, propertyId ? 'the_conts' : 'owner', category, urgency,
      now, now, now, id, ...(cols ? [jobType] : []));
    ids.push(newId);
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.create', entityTable: 'maintenance_issues', entityId: newId,
      after: { unitId: cur.unit_id ?? null, propertyId, title, category, urgency, jobType, source: 'staff', officeReason: 'need_outsource', fromIssueId: id }, source: 'field_app' });
  }
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.need_outsource', entityTable: 'maintenance_issues', entityId: id,
    before: { startedAt: cur.started_at, taskTypeId: cur.task_type_id ?? null },
    after: { endedAt: now, note: title, categories, urgency, jobs: ids, ...(checkItem ? { taskTypeId: checkItem.id, taskType: checkItem.name } : {}) }, source: 'field_app' });
  for (const newId of ids) await repairNotice(env, newId, 'waiting_office', session.userId, 'need_outsource');
  await repairNotice(env, id, 'ended', session.userId);
  return json({ ok: true, endedAt: now, ids }, 201);
};
