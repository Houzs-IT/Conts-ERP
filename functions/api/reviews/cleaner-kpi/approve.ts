import { type Env, run, json, fail, audit, transaction, nowIso } from '../../../_lib/db';
import { requireSession, type Session } from '../../../_lib/auth';
import { can } from '../../../_lib/access';
import { maySeeCleanerPay } from '../../../_lib/cleaningPowers';
import { isPeriod } from '../../../_lib/payroll';
import { kpiReady, kpiNotReady, hasMonthEnded, lockKpiMonth, readKpiMonth, readMonthReviews, cleanerRows } from '../../../_lib/cleanerKpiStore';
import type { CleanerKpiRow } from '../../../../src/lib/cleanerKpi';

const totalsOf = (cleaners: readonly CleanerKpiRow[]): { cleaners: number } => ({ cleaners: cleaners.length });

const auditMonth = (tx: Env, session: Session, month: string, action: string, before: unknown, after: unknown): Promise<void> =>
  audit(tx, { actorId: session.userId, actorLabel: session.fullName, action, entityTable: 'cleaner_kpi_months', entityId: month, before, after });

async function approveMonth(tx: Env, session: Session, month: string): Promise<Response> {
  if (!hasMonthEnded(month)) return fail('VALIDATION', 'A month can be approved after it has ended.', 422);
  const reviews = await readMonthReviews(tx, month);
  if (!reviews.length) return fail('VALIDATION', 'This month has no reviews to approve.', 422);
  const cleaners = cleanerRows(reviews);
  await run(tx, 'UPDATE cleaner_kpi_months SET approved_at = ?, approved_by = ?, results = ?::text::jsonb WHERE month = ?',
    nowIso(), session.userId, JSON.stringify(cleaners), month);
  await auditMonth(tx, session, month, 'cleaner_kpi.approved', { isApproved: false }, { isApproved: true, ...totalsOf(cleaners) });
  return json({ ok: true });
}

async function reopenMonth(tx: Env, session: Session, month: string): Promise<Response> {
  const { snapshot } = await readKpiMonth(tx, month);
  await run(tx, 'UPDATE cleaner_kpi_months SET approved_at = NULL, approved_by = NULL, results = NULL WHERE month = ?', month);
  await auditMonth(tx, session, month, 'cleaner_kpi.reopened', { isApproved: true, ...totalsOf(snapshot ?? []) }, { isApproved: false });
  return json({ ok: true });
}

function readDecision(body: unknown): { month: string; isApproved: boolean } | null {
  if (typeof body !== 'object' || body === null || !('month' in body) || !('isApproved' in body)) return null;
  const { month, isApproved } = body;
  return isPeriod(month) && typeof isApproved === 'boolean' ? { month, isApproved } : null;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response ?? fail('UNAUTHENTICATED', 'Sign in to continue.', 401);
  if (!can(session, 'reviews', 'edit') || !maySeeCleanerPay(session)) return fail('FORBIDDEN', 'Approving Cleaner KPI needs Reviews edit and Cleaner pay access.', 403);
  if (!(await kpiReady(env))) return kpiNotReady();
  const decision = readDecision(await request.json().catch(() => null));
  if (!decision) return fail('VALIDATION', 'Pick a month.', 422);
  const { month, isApproved } = decision;
  return transaction(env, async tx => {
    const { approvedAt } = await lockKpiMonth(tx, month);
    if (isApproved === (approvedAt !== null)) return fail('CONFLICT', isApproved ? 'This month is already approved.' : 'This month is not approved.', 409);
    return isApproved ? approveMonth(tx, session, month) : reopenMonth(tx, session, month);
  });
};
