import { type Env, all, one, run, nowIso } from './db';
import { hasColumn } from './auth';
import { priceBook, layoutKey } from './cleaningPrices';
import { finalMonthsFor } from './expenses';
import { TASK_DAY_SQL } from './reviews';
import { planReprice, type RepriceCandidate, type RepricePlan } from '../../src/lib/cleanReprice';

/** The charged cleans of these types on the unit whose own day is on or after `from` (the day chargeClean prices a clean
 *  on), each with the owner price the price list gives it now, sorted into what changes (src/lib/cleanReprice.ts). Only
 *  a charge to the owner written by its job counts: an imported clean (no job), a charge another payer bears and a
 *  record-only one stay as they are. Run it after the new price is written, in the same transaction. Reads only. */
export async function repricePlan(env: Env, unitId: string, kinds: readonly string[], from: string): Promise<RepricePlan> {
  const rows = await all<{ expense_id: string; task_id: string; kind: string; day: string; deduct_month: string; amount: number; task_amount: number | null }>(env, `
    SELECT e.id AS expense_id, t.id AS task_id, t.kind, ${TASK_DAY_SQL('t')} AS day, e.deduct_month, e.amount, t.amount AS task_amount
    FROM expenses e JOIN tasks t ON t.id = e.task_id
    WHERE e.unit_id = ? AND e.category = 'cleaning' AND e.charge_to = 'owner' AND NOT coalesce(e.record_only, false)
      AND t.kind IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND ${TASK_DAY_SQL('t')} >= ?
    ORDER BY 4, e.created_at, e.id`, unitId, JSON.stringify(kinds), from);
  if (!rows.length) return planReprice([], new Set(), new Set());
  const unit = await one<{ layout: string | null; bedrooms: number | null }>(env,
    `SELECT ${(await hasColumn(env, 'units', 'layout_type')) ? 'layout_type' : 'NULL::text'} AS layout, bedrooms FROM units WHERE id = ?`, unitId);
  const price = await priceBook(env, [unitId]);
  const layout = layoutKey(unit?.layout, unit?.bedrooms);
  const candidates: RepriceCandidate[] = rows.map(r => ({
    expenseId: r.expense_id, taskId: r.task_id, day: r.day, deductMonth: r.deduct_month, amount: Number(r.amount),
    taskAmount: r.task_amount == null ? null : Number(r.task_amount), price: price(unitId, r.kind, layout, r.day).external,
  }));
  const monthsTouched = [...new Set(rows.map(r => r.deduct_month))].sort();
  const final = (await finalMonthsFor(env, [unitId], monthsTouched[0])).get(unitId) ?? new Set<string>();
  const locked = new Set((await all<{ month: string }>(env, `SELECT DISTINCT month FROM owner_report_locks
    WHERE unit_id = ? AND stage = 'cleaning' AND month IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, unitId, JSON.stringify(monthsTouched))).map(r => r.month));
  return planReprice(candidates, final, locked);
}

/** Writes a plan: each charge and its job take the new price, with a line in the charge's history; the cleaner's pay is
 *  left alone. A locked month is never written (the caller refuses the plan first); the expenses trigger does not move
 *  a cost whose amount alone changes. One statement each for the charges, the jobs and the history lines. */
export async function applyReprice(env: Env, actor: { userId: string; fullName: string }, plan: RepricePlan, from: string): Promise<void> {
  if (plan.change.length) {
    await run(env, `UPDATE expenses e SET amount = x.now FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, now integer) WHERE e.id = x.id`,
      JSON.stringify(plan.change.map(l => ({ id: l.expenseId, now: l.now }))));
  }
  const jobs = [...plan.change.map(l => ({ id: l.taskId, now: l.now })), ...plan.jobsOnly.map(j => ({ id: j.taskId, now: j.now }))];
  if (jobs.length) await run(env, `UPDATE tasks t SET amount = x.now FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, now integer) WHERE t.id = x.id`, JSON.stringify(jobs));
  if (!plan.change.length) return;
  // As audit() writes each line (functions/_lib/db.ts), all in one INSERT.
  const reason = `the unit's cleaning price from ${from}`;
  await run(env, `INSERT INTO audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at)
    SELECT ?, ?, 'expense.update', 'expenses', x.id, x.before_state, x.after_state, 'web', ? FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, before_state text, after_state text)`,
    actor.userId, actor.fullName, nowIso(), JSON.stringify(plan.change.map(l => ({
      id: l.expenseId, before_state: JSON.stringify({ amount: l.was }), after_state: JSON.stringify({ amount: l.now, taskId: l.taskId, reason }),
    }))));
}
