import { type Env, all, run, nowIso, transaction } from './db';
import { MYT_DATE } from './ops';
import { CLEAN_KINDS_SQL, CLEANING_CANCELLED } from './cleaning';
import { hasJobInvoices } from './jobProfit';
import { detachJobs } from './cleaningBilling';
import { isExpenseLocked } from './expenses';
import { keptCostProblem } from './lockGuards';
import type { Session } from './auth';

export interface CleaningJobActor { userId: string; fullName: string }

export interface CleaningJobSkip { id: string; unitNumber: string | null; reason: string }

export interface CancelledCleaningJobs {
  cancelled: number; skipped: CleaningJobSkip[];
  /** The finished cleans' charges to their units deleted with them: how many, and their total in sen. */
  uncharged: { count: number; amount: number };
}

/** What a finished job in the list gets.
 *  - 'keep': it stays (closing overdue jobs, which are never finished).
 *  - 'management': it stays, as only management deletes a finished job. Deleting it takes its charge to the unit off,
 *    and only management deletes a cost (functions/api/expenses/[id].ts).
 *  - 'delete': it goes, with that charge, the cleaner's pay for it and its photos and videos. chew, 8 Dec 2026:
 *    "要可以删除，因为他们会update错": staff mark the wrong job done, and the unit is charged for a clean that never happened. */
export type FinishedJobs = 'keep' | 'management' | 'delete';

/** What decides whether a job may go. */
export interface KeepFacts {
  state: string; started_at: string | null; files: number; damage: number; money: number;
  /** The finished clean's charge to its unit (chargeClean): the one cost deleted with it. */
  charge_id: string | null;
}

interface CancelCandidate extends KeepFacts {
  id: string; kind: string; title: string; unit_id: string | null; reservation_id: string | null;
  day: string; unit_number: string | null; cleaners: string | null; completed_at: string | null;
  /** The client's invoice this outside job is billed on (migration 0393): it is taken off it first. */
  billed: string | null; invoice_id: string | null;
  charge_unit_id: string | null; charge_month: string | null; charge_amount: number | null; charge_on: string | null;
  charge_category: string | null; charge_description: string | null; charge_to: string | null;
}

interface AuditEntry { task: string; action: string; table: string; id: string; before: string | null; after: string | null }

/** Why the job is kept, or null when it may be deleted. An open job with photos or videos stays: it is being cleaned. A
 *  finished one's photos and videos go with it (half of December's finished jobs have some, the wrong unit's included). */
export function whyKept(job: KeepFacts, finished: FinishedJobs = 'keep'): string | null {
  const done = job.state === 'resolved';
  if (done && finished === 'keep') return 'already done';
  if (done && finished === 'management') return 'it is done; only management deletes a finished job';
  if (!done && (job.started_at || job.state === 'in_progress')) return 'a cleaner started it; mark it done instead';
  if (!done && Number(job.files) > 0) return 'it has photos or videos; mark it done instead';
  if (Number(job.damage) > 0) return 'damage was reported from it';
  const otherMoney = Number(job.money) - (done && job.charge_id ? 1 : 0);
  if (otherMoney > 0) return done ? 'money other than its charge to the unit is recorded on it' : 'money is already recorded on it';
  return null;
}

/** Why a finished clean's charge cannot come off: its owner statement is final, or a Cleaning lock keeps it (unlock first,
 *  as for any cost a lock keeps). */
async function chargeKept(env: Env, job: CancelCandidate): Promise<string | null> {
  if (!job.charge_id || !job.charge_unit_id || !job.charge_month) return null;
  if (await isExpenseLocked(env, { unit_id: job.charge_unit_id, deduct_month: job.charge_month })) {
    return `its charge to the unit is on a final owner statement (${job.charge_month})`;
  }
  if (await keptCostProblem(env, job.charge_id)) return `its charge to the unit is locked on the unit report (${job.charge_month}); unlock it first`;
  return null;
}

function auditEntriesFor(job: CancelCandidate, reason: string, isBulk: boolean): AuditEntry[] {
  const charge = job.charge_id ? { id: job.charge_id, amount: Number(job.charge_amount), month: job.charge_month } : null;
  const cancelled: AuditEntry = {
    task: job.id, action: 'task.cancel', table: 'tasks', id: job.id,
    before: JSON.stringify({ unitId: job.unit_id, unitNumber: job.unit_number, reservationId: job.reservation_id, kind: job.kind, title: job.title, day: job.day, state: job.state, cleaners: job.cleaners ?? null,
      ...(job.state === 'resolved' ? { completedAt: job.completed_at, charge, files: Number(job.files) } : {}) }),
    after: JSON.stringify({ reason, bulk: isBulk }),
  };
  const entries = [cancelled];
  if (job.reservation_id) entries.push({ task: job.id, action: CLEANING_CANCELLED, table: 'reservations', id: job.reservation_id, before: null, after: JSON.stringify({ taskId: job.id, reason, day: job.day }) });
  // As DELETE /api/expenses/:id records it.
  if (charge) entries.push({ task: job.id, action: 'expense.delete', table: 'expenses', id: charge.id, after: null,
    before: JSON.stringify({ unitId: job.charge_unit_id, category: job.charge_category, amount: charge.amount, incurredOn: job.charge_on, description: job.charge_description, chargeTo: job.charge_to }) });
  return entries;
}

const AUDIT_SQL = `
    INSERT INTO audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at)
    SELECT ?, ?, x->>'action', x->>'table', x->>'id', x->>'before', x->>'after', 'web', ?`;

async function loadCandidates(env: Env, taskIds: string[], invoicedSql: string): Promise<Map<string, CancelCandidate>> {
  const day = MYT_DATE('COALESCE(t.scheduled_for, t.due_at, t.created_at)');
  // The clean's own charge: the cleaning cost made for it, on no payment request and with no line items under it.
  const candidates = await all<CancelCandidate>(env, `
    SELECT t.id, t.state, t.kind, t.title, t.unit_id, t.reservation_id, t.started_at, t.completed_at, ${day} AS day, t.cleaning_invoice_no AS billed, t.cleaning_invoice_id AS invoice_id,
           COALESCE(COALESCE(NULLIF(u.unit_code, ''), u.unit_number), t.external_address) AS unit_number,
           (SELECT COUNT(*)::int FROM documents d WHERE d.task_id = t.id) AS files,
           (SELECT COUNT(*)::int FROM maintenance_issues m WHERE m.source_task_id = t.id) AS damage,
           (SELECT COUNT(*)::int FROM expenses e WHERE e.task_id = t.id${invoicedSql}) AS money,
           (SELECT string_agg(COALESCE(c.full_name, x.full_name), ', ') FROM task_cleaners tc LEFT JOIN cleaners c ON c.id = tc.cleaner_id
              LEFT JOIN users x ON x.id = tc.user_id WHERE tc.task_id = t.id) AS cleaners,
           ch.id AS charge_id, ch.unit_id AS charge_unit_id, ch.deduct_month AS charge_month, ch.amount AS charge_amount, ch.incurred_on AS charge_on,
           ch.category AS charge_category, ch.description AS charge_description, ch.charge_to
    FROM tasks t LEFT JOIN units u ON u.id = t.unit_id
    LEFT JOIN LATERAL (
      SELECT e.id, e.unit_id, e.deduct_month, e.amount, e.incurred_on, e.category, e.description, e.charge_to FROM expenses e
      WHERE e.task_id = t.id AND e.category IN ('cleaning', 'housekeeping') AND e.payment_request_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM expenses li WHERE li.parent_expense_id = e.id)
      ORDER BY e.created_at, e.id LIMIT 1) ch ON TRUE
    WHERE t.id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND t.kind IN ${CLEAN_KINDS_SQL}`, JSON.stringify(taskIds));
  return new Map(candidates.map(candidate => [candidate.id, candidate]));
}

class Changed extends Error {}

/** Deletes one finished clean, its charge to the unit and its audit trail together, or nothing (false: it changed
 *  meanwhile). The cleaner's pay (task_cleaners and the job's own pay) and its photos and videos go with the job. */
async function deleteFinished(env: Env, actor: CleaningJobActor, job: CancelCandidate, reason: string, isBulk: boolean, invoicedSql: string): Promise<boolean> {
  try {
    return await transaction(env, async tx => {
      if (job.charge_id && !(await all(tx, 'DELETE FROM expenses WHERE id = ? AND task_id = ? RETURNING id', job.charge_id, job.id)).length) throw new Changed();
      const gone = await all(tx, `
        DELETE FROM tasks t WHERE t.id = ? AND t.state = 'resolved' AND t.cleaning_invoice_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM maintenance_issues m WHERE m.source_task_id = t.id)
          AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.task_id = t.id${invoicedSql})
        RETURNING t.id`, job.id);
      if (!gone.length) throw new Changed();
      await run(tx, `${AUDIT_SQL} FROM jsonb_array_elements(?::text::jsonb) x`, actor.userId, actor.fullName, nowIso(), JSON.stringify(auditEntriesFor(job, reason, isBulk)));
      return true;
    });
  } catch (e) {
    if (e instanceof Changed) return false;
    throw e;
  }
}

/** A billed outside job is taken off its invoice before it goes (chew, 27 Nov 2026: 开了单能删除); `session` speaks to the
 *  engine for that. Without it, or when the invoice refuses (it would drop below what the client paid), the job stays.
 *  `finished` says what happens to a finished job (FinishedJobs). */
export async function cancelCleaningJobs(env: Env, actor: CleaningJobActor, taskIds: string[], reason: string, session?: Session, finished: FinishedJobs = 'keep'): Promise<CancelledCleaningJobs> {
  const invoicedSql = (await hasJobInvoices(env)) ? ' OR e.invoice_task_id = t.id' : '';
  const candidates = await loadCandidates(env, taskIds, invoicedSql);
  const skipped: CleaningJobSkip[] = [];
  const uncharged = { count: 0, amount: 0 };
  let eligible: CancelCandidate[] = [];
  for (const id of taskIds) {
    const job = candidates.get(id);
    if (!job) { skipped.push({ id, unitNumber: null, reason: 'not a cleaning job any more' }); continue; }
    const reasonKept = whyKept(job, finished) ?? (job.state === 'resolved' ? await chargeKept(env, job) : null);
    if (reasonKept) skipped.push({ id, unitNumber: job.unit_number, reason: reasonKept });
    else eligible.push(job);
  }
  const billed = eligible.filter(job => job.invoice_id);
  if (billed.length) {
    const kept = session ? await detachJobs(env, session, billed.map(job => ({ id: job.id, invoiceId: job.invoice_id! }))) : new Map(billed.map(job => [job.id, `it is billed to the client on ${job.billed}`]));
    for (const [id, why] of kept) skipped.push({ id, unitNumber: candidates.get(id)?.unit_number ?? null, reason: why });
    eligible = eligible.filter(job => !kept.has(job.id));
  }
  if (!eligible.length) return { cancelled: 0, skipped, uncharged };

  const isBulk = taskIds.length > 1;
  const open = eligible.filter(job => job.state !== 'resolved');
  let cancelled = 0;
  if (open.length) {
    const auditRows = await all<{ action: string; entity_id: string }>(env, `
      WITH gone AS (
        DELETE FROM tasks t WHERE t.id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND t.state != 'resolved' AND t.started_at IS NULL AND t.cleaning_invoice_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.task_id = t.id)
          AND NOT EXISTS (SELECT 1 FROM maintenance_issues m WHERE m.source_task_id = t.id)
          AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.task_id = t.id${invoicedSql})
        RETURNING t.id)
      ${AUDIT_SQL}
      FROM jsonb_array_elements(?::text::jsonb) x JOIN gone ON gone.id = x->>'task'
      RETURNING action, entity_id`,
      JSON.stringify(open.map(job => job.id)), actor.userId, actor.fullName, nowIso(),
      JSON.stringify(open.flatMap(job => auditEntriesFor(job, reason, isBulk))));
    const goneIds = new Set(auditRows.filter(row => row.action === 'task.cancel').map(row => row.entity_id));
    cancelled += goneIds.size;
    for (const job of open) {
      if (!goneIds.has(job.id)) skipped.push({ id: job.id, unitNumber: job.unit_number, reason: 'it changed meanwhile; refresh and try again' });
    }
  }
  for (const job of eligible.filter(j => j.state === 'resolved')) {
    if (!(await deleteFinished(env, actor, job, reason, isBulk, invoicedSql))) {
      skipped.push({ id: job.id, unitNumber: job.unit_number, reason: 'it changed meanwhile; refresh and try again' });
      continue;
    }
    cancelled += 1;
    if (job.charge_id) { uncharged.count += 1; uncharged.amount += Number(job.charge_amount ?? 0); }
  }
  return { cancelled, skipped, uncharged };
}
