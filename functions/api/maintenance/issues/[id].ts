import { type Env, one, all, run, json, fail, audit, nowIso, mytToday } from '../../../_lib/db';
import { can } from '../../../_lib/access';
import { requireSession, isFieldRole } from '../../../_lib/auth';
import { CATEGORIES, URGENCIES, CHARGE_TO, DAY, JOB_TYPES, SEVERITIES, pickAssignee, hasBilling, hasJobType, urgencyOf, approvalRules, ruleNeedsApproval, hasJobKind,
  isContractorJob, mayPriceOutsource, OUTSOURCE_MONEY_ONLY } from '../../../_lib/maintenance';
import { checkTaskJob } from '../../../../src/lib/maintenanceTaskTypes';
import { isPeriodLocked } from '../../../_lib/expenses';
import { repairNotice } from '../../../_lib/notices';
import { applyPassKeyUrgency, deletePassKeyJob, hasUrgentByHand } from '../../../_lib/passKeyJobs';
import { hasServicePrices, serviceBook } from '../../../_lib/servicePrices';
import { layoutKey } from '../../../_lib/cleaningPrices';
import { releaseRepairBlocks } from '../../../_lib/repairBlocks';

/** The money follow-up a finished job still takes (migration 0108): when it is billed, when the payer's money came in,
 *  what the technician or contractor is owed and when accounts paid them. */
const MONEY_KEYS = ['billingDate', 'collectedAt', 'contractorAmount', 'contractorPaidAt'] as const;

/** PATCH /api/maintenance/issues/:id — any of:
 *   { assigneeName }                             the technician or contractor (a NAME: outside vendors are not accounts);
 *                                                in-house or contractor follows from whether the name is a staff account
 *   { assigneeName, outsource: true }            Arrange a contractor (stage 4 of the task flow): the name must be a
 *                                                contractor, not one of our technicians
 *   { category, urgency, chargeTo, title, detail, quotedAmount }
 *   { skuId }                                    the item from the maintenance catalog; null = Other (not on the list)
 *   { billingDate, collectedAt, contractorAmount, contractorPaidAt }   also on a finished job
 *   { jobType, severity, needsParts, partsArrived, dueOn }   job type (urgent | normal | pass_key), minor | major, whether
 *                                                it waits for parts, the "Parts arrived" tick (true / false) and the due date
 *   { state: 'reopened' }                        a finished job back to work
 *   { taskTypeId, checkTarget?, title? }         the kind from Maintenance > Job list (0461), e.g. a damage report the
 *                                                office makes a job: the kind sets the title and category as when a job
 *                                                is added, and the words the job had move to its notes
 *  A report waiting for the office (0462) stops waiting once it is made a job or someone is named.
 *  On a contractor job (isContractorJob, as this change leaves it) the quote, who pays and what we pay the contractor
 *  are management's (maintenanceOutsource); elsewhere the quote and the money keys stay with finance view.
 *  Nothing here sends a job to the owner: that is "Send to owner for approval" (request-approval.ts) only.
 *  A new billing date on a finished job moves its expense to that day, unless either month's owner statement is final. */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'Cleaners and technicians cannot change maintenance jobs.', 403);

  const id = String(params.id);
  const b = await request.json<any>().catch(() => null);
  const cur = await one<any>(env, 'SELECT * FROM maintenance_issues WHERE id = ?', id);
  if (!cur) return fail('NOT_FOUND', 'That job no longer exists.', 404);
  const now = nowIso();
  const moneyRole = can(session, 'finance', 'view');

  if (b?.state === 'reopened') {
    if (cur.state !== 'resolved') return fail('CONFLICT', 'Only a finished job can be reopened.', 409);
    await run(env, `UPDATE maintenance_issues SET state = 'reopened', final_amount = NULL, resolved_at = NULL, updated_at = ? WHERE id = ?`, now, id);
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.reopen', entityTable: 'maintenance_issues', entityId: id, before: { state: cur.state }, after: { state: 'reopened' } });
    return json({ ok: true, state: 'reopened' });
  }
  const moneyOnly = b && typeof b === 'object' && Object.keys(b).length > 0 && Object.keys(b).every(k => (MONEY_KEYS as readonly string[]).includes(k));
  if (cur.state === 'resolved' && !moneyOnly) return fail('CONFLICT', 'That job is finished. Reopen it to change it.', 409);

  const sets: string[] = [], args: unknown[] = [];
  const before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
  const put = (col: string, key: string, v: unknown) => { sets.push(`${col} = ?`); args.push(v); before[key] = cur[col]; after[key] = v; };

  // The kind from Maintenance > Job list (0461): read first, as it decides who may do the job.
  let kind: { id: string; name: string; direct_outsource: number } | null = null;
  if (b?.taskTypeId !== undefined) {
    if (!(await hasJobKind(env))) return fail('NOT_CONFIGURED', 'A job from the job list needs a database update (migration 0461) that is not applied yet.', 501);
    if (cur.job_type === 'pass_key' || b.jobType === 'pass_key') return fail('VALIDATION', 'A Pass key job has its own form: the key, the day and time.', 422, { taskTypeId: 'Pick another job.' });
    const row = typeof b.taskTypeId === 'string' ? await one<{ id: string; code: string | null; name: string; active: number; needs_check_target: number; needs_free_text: number; direct_outsource: number }>(env,
      'SELECT id, code, name, active, needs_check_target, needs_free_text, direct_outsource FROM maintenance_task_types WHERE id = ?', b.taskTypeId) : null;
    const { value, errors } = checkTaskJob(row && { id: row.id, code: row.code, name: row.name, active: !!row.active,
      needsCheckTarget: !!row.needs_check_target, needsFreeText: !!row.needs_free_text, directOutsource: !!row.direct_outsource }, { checkTarget: b.checkTarget, title: b.title });
    if (!value || !row) return fail('VALIDATION', Object.values(errors)[0] ?? 'Pick a job from the job list.', 422, errors);
    if (row.direct_outsource && b.assigneeName === undefined && cur.vendor_name?.trim() && cur.assignee_kind !== 'contractor') {
      const msg = `${row.name} goes straight to a contractor, and ${cur.vendor_name.trim()} is not one. Pick a contractor.`;
      return fail('VALIDATION', msg, 422, { taskTypeId: msg });
    }
    kind = row;
    if (row.id !== cur.task_type_id) { put('task_type_id', 'taskTypeId', row.id); after.taskType = row.name; }
    if (value.title !== cur.title) {
      put('title', 'title', value.title);
      // The words the job had (a cleaner's report, say) stay with it, in its notes.
      if (b.detail === undefined) put('detail', 'detail', [cur.title, cur.detail].filter(Boolean).join('\n').slice(0, 2000));
    }
    if (value.category !== cur.category) put('category', 'category', value.category);
  }

  const name = typeof b?.assigneeName === 'string' ? b.assigneeName : typeof b?.assigneeId === 'string' ? b.assigneeId : undefined;
  if (b?.outsource !== undefined && (b.outsource !== true || name === undefined)) return fail('VALIDATION', 'Pick the contractor.', 422, { assigneeName: 'Pick the contractor.' });
  if (name !== undefined) {
    if (!name.trim()) return fail('VALIDATION', 'Pick the technician or contractor.', 422, { assigneeName: 'Pick who does the job.' });
    const who = await pickAssignee(env, session, name);
    if (typeof who === 'string') return fail('VALIDATION', who, 422, { assigneeName: who });
    // Arrange a contractor (stage 4): a name picked there that turns out to be one of our technicians is not a contractor.
    if (b.outsource === true && who.kind !== 'contractor') {
      const msg = `${who.name} is one of our technicians. Pick a contractor.`;
      return fail('VALIDATION', msg, 422, { assigneeName: msg });
    }
    // A job of a kind sent straight to a contractor (Pest control, migration 0461) has no technician.
    if (who.kind !== 'contractor' && (kind || cur.task_type_id)) {
      const direct = kind ? (kind.direct_outsource ? kind : null)
        : await one<{ name: string }>(env, 'SELECT name FROM maintenance_task_types WHERE id = ? AND direct_outsource = 1', cur.task_type_id);
      if (direct) { const msg = `${direct.name} goes straight to a contractor. Pick a contractor.`; return fail('VALIDATION', msg, 422, { assigneeName: msg }); }
    }
    put('vendor_name', 'assignee', who.name);
    put('assignee_kind', 'assigneeKind', who.kind);
    if (who.userId !== undefined) put('assignee_user_id', 'assigneeUserId', who.userId);
    if (who.technicianId !== undefined) put('technician_id', 'technicianId', who.technicianId);
  }
  // A contractor job's money is management's (stage 4 of the task flow), judged as this change leaves the job, so naming a
  // contractor and pricing the job in one go asks the same as pricing it later. Read only when money is in the change.
  const pricing = ['quotedAmount', 'chargeTo', 'contractorAmount'].some(k => b?.[k] !== undefined) || b?.skuId != null;
  const contractorJob = pricing && await isContractorJob(env, name !== undefined
    ? { vendor_name: String(after.assignee ?? ''), assignee_kind: String(after.assigneeKind ?? '') }
    : { vendor_name: cur.vendor_name, assignee_kind: cur.assignee_kind, task_type_id: kind?.id ?? cur.task_type_id, office_reason: kind ? null : cur.office_reason });
  const mayPrice = contractorJob ? mayPriceOutsource(session) : moneyRole;
  // With a kind, the kind sets the category and title.
  if (b?.category !== undefined && !kind) {
    if (!CATEGORIES.includes(b.category)) return fail('VALIDATION', 'Pick a category.', 422, { category: 'Pick a category.' });
    put('category', 'category', b.category);
  }
  const cols = await hasJobType(env);
  const nextJobType: unknown = b?.jobType ?? cur.job_type;
  if (cur.source === 'booking' && cur.job_type === 'pass_key' && b?.jobType !== undefined && b.jobType !== 'pass_key') {
    return fail('VALIDATION', 'A Pass key job from a reservation stays a Pass key job. Use Urgency to make it urgent.', 422, { jobType: 'Keep it a Pass key job.' });
  }
  // A job added from the job list (0461) is that kind of job; Pass key is a kind of its own, with its own form.
  if ((cur.task_type_id || kind) && b?.jobType === 'pass_key' && cur.job_type !== 'pass_key') {
    return fail('VALIDATION', 'A job from the job list cannot become a Pass key job. Add a Pass key job instead.', 422, { jobType: 'Normal or Urgent.' });
  }
  const isClearingCheckInDay = b?.dueOn === null || (b?.jobType === 'pass_key' && cur.job_type !== 'pass_key' && !(b?.dueOn ?? cur.due_on));
  if (nextJobType === 'pass_key' && isClearingCheckInDay) return fail('VALIDATION', 'Pick the check-in day.', 422, { dueOn: 'Pick the check-in day.' });
  if (b?.urgentByHand !== undefined) {
    if (typeof b.urgentByHand !== 'boolean') return fail('VALIDATION', 'Normal or urgent.', 422, { urgentByHand: 'Normal or urgent.' });
    if (nextJobType !== 'pass_key') return fail('VALIDATION', 'Only a Pass key job has its own urgency.', 422, { urgentByHand: 'Only for Pass key.' });
    if (!(await hasUrgentByHand(env))) return fail('NOT_CONFIGURED', 'Urgency on a Pass key job needs a database update (migration 0301) that is not applied yet.', 501);
    put('urgent_by_hand', 'urgentByHand', b.urgentByHand);
  } else if (nextJobType !== 'pass_key' && cur.urgent_by_hand === true) {
    put('urgent_by_hand', 'urgentByHand', false);
  }
  if (b?.jobType !== undefined) {
    if (!JOB_TYPES.includes(b.jobType) || (!cols && b.jobType === 'pass_key')) return fail('VALIDATION', 'Urgent, Normal or Pass key.', 422, { jobType: 'Urgent, Normal or Pass key.' });
    if (cols) put('job_type', 'jobType', b.jobType);
    put('urgency', 'urgency', urgencyOf(b.jobType));
  } else if (b?.urgency !== undefined) {
    if (!URGENCIES.includes(b.urgency)) return fail('VALIDATION', 'Normal or urgent.', 422, { urgency: 'Normal or urgent.' });
    put('urgency', 'urgency', b.urgency);
    // Urgency from an older screen moves the type with it; a Pass key job stays one.
    if (cols && cur.job_type !== 'pass_key' && (b.urgency === 'urgent' || cur.job_type === 'urgent')) put('job_type', 'jobType', b.urgency === 'urgent' ? 'urgent' : 'normal');
  }
  if (b?.severity !== undefined || b?.needsParts !== undefined || b?.partsArrived !== undefined || b?.dueOn !== undefined) {
    if (!cols) return fail('NOT_CONFIGURED', 'Severity, parts and due dates need a database update (migration 0126) that is not applied yet.', 501);
    if (b.severity !== undefined) {
      if (!SEVERITIES.includes(b.severity)) return fail('VALIDATION', 'Minor or major.', 422, { severity: 'Minor or major.' });
      put('severity', 'severity', b.severity);
    }
    if (b.needsParts !== undefined) {
      if (typeof b.needsParts !== 'boolean') return fail('VALIDATION', 'Say whether the job needs parts.', 422, { needsParts: 'Yes or no.' });
      put('needs_parts', 'needsParts', b.needsParts ? 1 : 0);
      if (!b.needsParts) put('parts_arrived_at', 'partsArrivedAt', null);
    }
    if (b.partsArrived !== undefined) {
      if (typeof b.partsArrived !== 'boolean') return fail('VALIDATION', 'Say whether the parts arrived.', 422, { partsArrived: 'Yes or no.' });
      if (b.partsArrived) put('needs_parts', 'needsParts', 1);
      put('parts_arrived_at', 'partsArrivedAt', b.partsArrived ? cur.parts_arrived_at ?? now : null);
    }
    if (b.dueOn !== undefined) {
      if (b.dueOn !== null && (typeof b.dueOn !== 'string' || !DAY.test(b.dueOn))) return fail('VALIDATION', 'Pick the due date.', 422, { dueOn: 'Pick the due date.' });
      put('due_on', 'dueOn', b.dueOn);
    }
  }
  if (b?.chargeTo !== undefined) {
    if (contractorJob && !mayPrice) return fail('FORBIDDEN', OUTSOURCE_MONEY_ONLY, 403);
    if (!CHARGE_TO.includes(b.chargeTo)) return fail('VALIDATION', 'Pick who pays.', 422, { chargeTo: 'Pick who pays.' });
    if (!cur.unit_id && b.chargeTo !== 'the_conts') return fail('VALIDATION', 'A job in the building is paid by The Conts.', 422, { chargeTo: 'A job in the building is paid by The Conts.' });
    put('charge_to', 'chargeTo', b.chargeTo);
  }
  if (typeof b?.title === 'string' && !kind) {
    if (!b.title.trim()) return fail('VALIDATION', 'A short title is required.', 422, { title: 'Enter a short title.' });
    put('title', 'title', b.title.trim().slice(0, 160));
  }
  if (b?.skuId !== undefined) {
    if (b.skuId !== null && !(await one(env, 'SELECT 1 AS x FROM maintenance_skus WHERE id = ?', String(b.skuId)))) return fail('NOT_FOUND', 'That catalog item does not exist.', 404, { skuId: 'Pick an item from the catalog, or Other.' });
    put('sku_id', 'skuId', b.skuId === null ? null : String(b.skuId));
    // A newly picked item fills a quote and an internal cost not yet set, from its prices in force today.
    if (b.skuId !== null && mayPrice && cur.unit_id && await hasServicePrices(env)) {
      const u = await one<{ layout_type: string | null; bedrooms: number | null }>(env, 'SELECT * FROM units WHERE id = ?', cur.unit_id);
      const a = (await serviceBook(env, [cur.unit_id])).amounts(String(b.skuId), cur.unit_id, layoutKey(u?.layout_type, u?.bedrooms), mytToday());
      if (cur.quoted_amount == null && b.quotedAmount === undefined && a.owner != null) put('quoted_amount', 'quotedAmount', a.owner);
      if (cur.contractor_amount == null && b.contractorAmount === undefined && a.internal != null && await hasBilling(env)) put('contractor_amount', 'contractorAmount', a.internal);
    }
  }
  if (typeof b?.detail === 'string') put('detail', 'detail', b.detail.trim().slice(0, 2000) || null);
  if (b?.quotedAmount !== undefined) {
    if (!mayPrice) return fail('FORBIDDEN', contractorJob ? OUTSOURCE_MONEY_ONLY : 'Only operations managers, finance and management can set a quote.', 403);
    if (b.quotedAmount !== null && (!Number.isInteger(b.quotedAmount) || b.quotedAmount < 0)) return fail('VALIDATION', 'Enter the quote in sen, RM 0.00 or more.', 422, { quotedAmount: 'Enter the quote.' });
    put('quoted_amount', 'quotedAmount', b.quotedAmount);
  }

  const money = MONEY_KEYS.filter(k => b?.[k] !== undefined);
  if (money.length) {
    // What we pay a contractor follows the contractor job's rule; the dates stay with finance view.
    if (b?.contractorAmount !== undefined && contractorJob && !mayPrice) return fail('FORBIDDEN', OUTSOURCE_MONEY_ONLY, 403);
    if (!moneyRole && !(contractorJob && money.every(k => k === 'contractorAmount'))) return fail('FORBIDDEN', 'Only operations managers, finance and management can record billing and payments.', 403);
    if (!(await hasBilling(env))) return fail('NOT_CONFIGURED', 'Billing dates and payments need a database update (migration 0108) that is not applied yet.', 501);
    for (const [key, col, label] of [['billingDate', 'billing_date', 'the billing date'], ['collectedAt', 'collected_at', 'the day the money came in'], ['contractorPaidAt', 'contractor_paid_at', 'the day the contractor was paid']] as const) {
      if (b?.[key] === undefined) continue;
      if (b[key] !== null && (typeof b[key] !== 'string' || !DAY.test(b[key]))) return fail('VALIDATION', `Pick ${label}.`, 422, { [key]: `Pick ${label}.` });
      put(col, key, b[key]);
    }
    if (b?.contractorAmount !== undefined) {
      if (b.contractorAmount !== null && (!Number.isInteger(b.contractorAmount) || b.contractorAmount < 0)) return fail('VALIDATION', 'Enter the amount owed, RM 0.00 or more.', 422, { contractorAmount: 'Enter the amount owed.' });
      put('contractor_amount', 'contractorAmount', b.contractorAmount);
    }
  }
  // A report waiting for the office (0462) is sorted once it is a job from the job list or someone is named.
  if (cur.office_reason && (kind || name !== undefined)) put('office_reason', 'officeReason', null);
  if (!sets.length) return fail('VALIDATION', 'Nothing to change.', 422);

  // A finished job's expense follows its billing date into the right month.
  let moved: { id: string; from: string; to: string } | null = null;
  if (b?.billingDate !== undefined && cur.state === 'resolved') {
    const exp = await one<{ id: string; incurred_on: string }>(env, 'SELECT id, incurred_on FROM expenses WHERE maintenance_id = ? ORDER BY created_at LIMIT 1', id);
    const to = b.billingDate ?? exp?.incurred_on;
    if (exp && to && to !== exp.incurred_on) {
      if (await isPeriodLocked(env, cur.unit_id, exp.incurred_on)) return fail('PERIOD_LOCKED', 'The owner statement this cost is on is already final, so it cannot move to another month.', 409);
      if (await isPeriodLocked(env, cur.unit_id, to)) return fail('PERIOD_LOCKED', "That month's owner statement is already final, so the cost cannot be added to it.", 409, { billingDate: 'That month is closed.' });
      moved = { id: exp.id, from: exp.incurred_on, to };
    }
  }

  // The state that follows. A job sent to the owner stops waiting only if the company or the guest now pays.
  const payer = b?.chargeTo ?? cur.charge_to;
  const vendor = after.assignee ?? cur.vendor_name;
  let state = cur.state;
  if (cur.state !== 'resolved') {
    if (cur.state === 'waiting' && !cur.owner_approved_at && payer !== 'owner') {
      put('owner_approval_required', 'ownerApprovalRequired', 0);
      state = cur.started_at ? 'in_progress' : vendor ? 'assigned' : 'open';
    }
    // Management's approval rules: a change of category, severity, quote or payer can make a job need the owner's approval
    // before anyone has started or approved it. Rules only ever add the wait; taking a job off it is the payer's change above.
    const touched = ['category', 'severity', 'quotedAmount', 'chargeTo'].some(k => k in after);
    // A job from the job list (0461) is priced on the list, so the rules (about a repair's cost) leave it alone; so is a
    // report still waiting for the office (0462) to make it a job.
    const stillWaiting = !!cur.office_reason && !('officeReason' in after);
    if (cols && touched && payer === 'owner' && !cur.task_type_id && !kind && !stillWaiting && !cur.owner_approval_required && !cur.owner_approved_at && !cur.started_at
      && ruleNeedsApproval(await approvalRules(env), String(after.category ?? cur.category), String(after.severity ?? cur.severity), (after.quotedAmount ?? cur.quoted_amount) as number | null)) {
      put('owner_approval_required', 'ownerApprovalRequired', 1);
      state = 'waiting';
    }
    if (state === 'open' && vendor) state = 'assigned';
    if (state !== cur.state) put('state', 'state', state);
  }

  await run(env, `UPDATE maintenance_issues SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, ...args, now, id);
  if ((b?.jobType ?? cur.job_type) === 'pass_key') await applyPassKeyUrgency(env);
  if (moved) {
    await run(env, 'UPDATE expenses SET incurred_on = ? WHERE id = ?', moved.to, moved.id);
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.update', entityTable: 'expenses', entityId: moved.id, before: { incurredOn: moved.from }, after: { incurredOn: moved.to, reason: 'Maintenance billing date changed' } });
  }
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: name !== undefined ? 'maintenance.assign' : 'maintenance.edit', entityTable: 'maintenance_issues', entityId: id, before, after });
  if (name !== undefined && after.assignee !== before.assignee) await repairNotice(env, id, 'assigned', session.userId);
  return json({ ok: true, state, expenseMovedTo: moved?.to ?? null });
};

/** DELETE /api/maintenance/issues/:id — remove an open job raised by mistake, with its photos, windows and items.
 *  A Pass key job from a reservation marks the booking "Guest checks in by themselves" so the sync does not make it again.
 *  A job is refused while it has a cost on the books (a Pass key job too, once it charged its pass key fee) or, any other
 *  job, stock drawn for it, since deleting would lose that link. */
export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role) || session.role === 'owner') return fail('FORBIDDEN', 'Only the office can delete a maintenance job.', 403);

  const id = String(params.id);
  const job = await one<{ job_type: string | null; state: string; title: string; unit_id: string | null; blocks_unit: number | boolean }>(env,
    'SELECT job_type, state, title, unit_id, blocks_unit FROM maintenance_issues WHERE id = ?', id);
  if (!job) return fail('NOT_FOUND', 'That job no longer exists. Refresh the list.', 404);
  if (job.state === 'resolved') return fail('CONFLICT', 'That job is done. A finished job stays in History.', 409);
  // A Pass key job reopened after it charged the owner its pass key fee keeps that charge, so it stays too.
  if (await one(env, 'SELECT 1 AS x FROM expenses WHERE maintenance_id = ? OR invoice_maintenance_id = ? LIMIT 1', id, id)) return fail('CONFLICT', 'This job has a cost on the books, so it cannot be deleted.', 409);

  if (job.job_type === 'pass_key') {
    const deleted = await deletePassKeyJob(env, id, session);
    if (!deleted) return fail('CONFLICT', 'That job changed while you looked at it. Refresh the job.', 409);
    await dropFiles(env, deleted.storageKeys);
    return json({ ok: true, bookingMarkedSelfCheckIn: deleted.reservationId !== null });
  }

  if (await one(env, 'SELECT 1 AS x FROM maintenance_stock_moves WHERE issue_id = ? LIMIT 1', id)) return fail('CONFLICT', 'Parts were taken from stock for this job, so it cannot be deleted.', 409);

  await releaseRepairBlocks(env, [id], { id: session.userId, label: session.fullName });
  const files = await all<{ storage_key: string }>(env, 'SELECT storage_key FROM documents WHERE maintenance_id = ?', id);
  await run(env, 'DELETE FROM maintenance_issues WHERE id = ?', id);
  if (job.blocks_unit && job.unit_id) {
    const other = await one(env, `SELECT 1 AS x FROM maintenance_issues WHERE unit_id = ? AND blocks_unit = 1 AND state != 'resolved'`, job.unit_id);
    if (!other) await run(env, `UPDATE units SET readiness = 'ready', updated_at = ? WHERE id = ? AND readiness IN ('maintenance','blocked')`, nowIso(), job.unit_id);
  }
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.delete', entityTable: 'maintenance_issues', entityId: id,
    before: { title: job.title, unitId: job.unit_id, state: job.state, jobType: job.job_type, files: files.length } });
  await dropFiles(env, files.map(f => f.storage_key));
  return json({ ok: true });
};

// The rows are gone first, so a failed storage delete leaves an unseen file, never a broken thumbnail.
async function dropFiles(env: Env, keys: string[]): Promise<void> {
  for (const key of keys) {
    try { await env.MEDIA?.delete(key); } catch (e) { console.error('maintenance job storage delete failed', key, e); }
  }
}
