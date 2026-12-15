import { type Env, one, run, json, fail, audit, nowIso } from '../../../../_lib/db';
import { requireSession } from '../../../../_lib/auth';
import { CHARGE_TO, DAY, hasBilling, hasOfficeReason, hasJobKind, isContractorJob, mayPriceOutsource } from '../../../../_lib/maintenance';
import { isPeriodLocked } from '../../../../_lib/expenses';
import { keptCostProblem } from '../../../../_lib/lockGuards';
import { releaseRepairBlocks } from '../../../../_lib/repairBlocks';
import { repairNotice } from '../../../../_lib/notices';
import { PASS_KEY_DONE_ONLY } from '../../../../_lib/passKeyJobs';

/** POST /api/maintenance/issues/:id/complete { finalAmount, chargeTo?, billingDate? } — closes the job, puts a blocked unit back
 *  on sale and raises the expense on the unit with the payer chosen (owner through the statement, the company, the guest's
 *  deposit, a warranty). The expense is dated the billing date (sent, or saved on the job), else today, so the cost lands
 *  in the month it is billed. A month whose owner statement is final takes no new expense: the job is refused, not
 *  half-closed. A job finished before and reopened keeps one expense: it is updated, not doubled. Closing sets the final
 *  amount and who pays, so a contractor job is closed by management only (maintenanceOutsource, stage 4 of the task
 *  flow); any other job by people with Full Operations access. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const mayPrice = mayPriceOutsource(session);
  if (!session.manage && !mayPrice) return fail('FORBIDDEN', 'Only people with Full Operations access can close a job.', 403);

  const id = String(params.id);
  const b = await request.json<any>().catch(() => null);
  const amount = b?.finalAmount;
  if (!Number.isInteger(amount) || amount < 0) return fail('VALIDATION', 'Enter the final amount.', 422, { finalAmount: 'Enter the final amount.' });

  if (b?.chargeTo !== undefined && !CHARGE_TO.includes(b.chargeTo)) return fail('VALIDATION', 'Pick who pays.', 422, { chargeTo: 'Pick who pays.' });

  if (b?.billingDate != null && (typeof b.billingDate !== 'string' || !DAY.test(b.billingDate))) return fail('VALIDATION', 'Pick the billing date.', 422, { billingDate: 'Pick the billing date.' });
  const billing = await hasBilling(env);

  const cur = await one<any>(env, `SELECT id, state, job_type, unit_id, title, blocks_unit, charge_to, owner_approval_required, owner_approved_at, vendor_name, assignee_kind${billing ? ', billing_date' : ''}${await hasOfficeReason(env) ? ', office_reason' : ''}${await hasJobKind(env) ? ', task_type_id' : ''} FROM maintenance_issues WHERE id = ?`, id);
  if (!cur) return fail('NOT_FOUND', 'That job no longer exists.', 404);
  if (cur.job_type === 'pass_key') return fail('CONFLICT', PASS_KEY_DONE_ONLY, 409);
  if (cur.state === 'resolved') return json({ ok: true });
  // A report waiting for the office (0462) is made a job (or closed with no job) first: it has no work to close yet.
  if (cur.office_reason) return fail('CONFLICT', 'This report is waiting for the office. Make it a job, or close it with No job needed.', 409);
  const contractorJob = await isContractorJob(env, cur);
  if (contractorJob ? !mayPrice : !session.manage) return fail('FORBIDDEN', contractorJob
    ? 'Only management marks a contractor job done: it sets the final amount and who pays.' : 'Only people with Full Operations access can close a job.', 403);
  const chargeTo: string = b?.chargeTo ?? cur.charge_to;
  if (!cur.unit_id && chargeTo !== 'the_conts') return fail('VALIDATION', 'A job in the building is paid by The Conts.', 422, { chargeTo: 'A job in the building is paid by The Conts.' });
  if (cur.owner_approval_required && !cur.owner_approved_at && chargeTo === 'owner') return fail('APPROVAL_PENDING', 'The owner has not approved this quote yet.', 409);

  const now = nowIso();
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const billingDate: string | null = billing ? (b?.billingDate ?? cur.billing_date ?? null) : null;
  const day = billingDate ?? today;
  const prior = await one<{ id: string; incurred_on: string; amount: number; deduct_month: string; charge_to: string; category: string; description: string | null }>(env, 'SELECT id, incurred_on, amount, deduct_month, charge_to, category, description FROM expenses WHERE maintenance_id = ? ORDER BY created_at LIMIT 1', id);
  const expenseOn = amount > 0 && cur.unit_id ? day : null;
  const unchanged = !!prior && Number(prior.amount) === amount && prior.incurred_on === day;
  if (amount > 0 && cur.unit_id && !unchanged && await isPeriodLocked(env, cur.unit_id, day)) return fail('PERIOD_LOCKED', "That month's owner statement is already final, so the cost cannot be added to it. Pick a later billing date.", 409, { billingDate: 'That month is closed.' });
  if (prior && !unchanged && await isPeriodLocked(env, cur.unit_id, prior.incurred_on)) return fail('PERIOD_LOCKED', 'This job was finished before and its cost is on an owner statement that is already final. Ask finance to adjust it there.', 409);
  // Finishing again at RM 0 removes the job's cost: refused while a lock keeps it, whatever its category is now.
  const lockedPrior = prior && amount <= 0 ? await keptCostProblem(env, prior.id) : null;
  if (lockedPrior) return fail('PERIOD_LOCKED', lockedPrior, 409);
  await run(env, `UPDATE maintenance_issues SET state = 'resolved', final_amount = ?, charge_to = ?, resolved_at = ?, blocks_unit = 0${billing ? ', billing_date = ?' : ''}, updated_at = ? WHERE id = ?`,
    amount, chargeTo, now, ...(billing ? [billingDate ?? (amount > 0 ? day : null)] : []), now, id);
  if (cur.blocks_unit) {
    const other = await one(env, `SELECT 1 AS x FROM maintenance_issues WHERE unit_id = ? AND id != ? AND blocks_unit = 1 AND state != 'resolved'`, cur.unit_id, id);
    if (!other) await run(env, `UPDATE units SET readiness = 'ready', updated_at = ? WHERE id = ? AND readiness IN ('maintenance','blocked')`, now, cur.unit_id);
  }
  if (unchanged) {
    // The cost already on the unit is the same: nothing to write.
  } else if (prior && amount > 0) {
    await run(env, 'UPDATE expenses SET amount = ?, incurred_on = ?, charge_to = ?, description = ? WHERE id = ?', amount, day, chargeTo, cur.title, prior.id);
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.update', entityTable: 'expenses', entityId: prior.id, before: { amount: prior.amount, incurredOn: prior.incurred_on }, after: { amount, incurredOn: day, chargeTo } });
  } else if (prior) {
    await run(env, 'DELETE FROM expenses WHERE id = ?', prior.id);
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.delete', entityTable: 'expenses', entityId: prior.id, before: { amount: prior.amount, incurredOn: prior.incurred_on }, after: { reason: 'Maintenance job closed again at RM 0' } });
  } else if (amount > 0 && cur.unit_id) {
    // A job in the building has no unit to put the cost on (expenses.unit_id is NOT NULL); it stays on the job and in payables.
    await run(env, `
      INSERT INTO expenses (id, unit_id, maintenance_id, category, description, amount, currency, incurred_on, charge_to, created_by, created_at)
      VALUES (?, ?, ?, 'maintenance', ?, ?, 'MYR', ?, ?, ?, ?)`,
      crypto.randomUUID(), cur.unit_id, id, cur.title, amount, day, chargeTo, session.userId, now);
  }
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.complete', entityTable: 'maintenance_issues', entityId: id, before: { state: cur.state, billingDate: cur.billing_date ?? null }, after: { state: 'resolved', finalAmount: amount, chargeTo, billingDate: billing ? (billingDate ?? (amount > 0 ? day : null)) : undefined, expenseOn } });
  // The calendar block "Block unit until fixed" made is given back now, not left for someone to remove by hand.
  const released = await releaseRepairBlocks(env, [id], { id: session.userId, label: session.fullName });
  await repairNotice(env, id, 'done', session.userId);
  return json({ ok: true, chargeTo, expensed: expenseOn !== null, expenseOn, blocksReleased: released.length });
};
