import { type Env, all, json, fail, mytToday } from '../../../_lib/db';
import { requireSession, isFieldRole, type Session } from '../../../_lib/auth';
import { can } from '../../../_lib/access';
import { maySeeCleanerPay } from '../../../_lib/cleaningPowers';
import { isPeriod } from '../../../_lib/payroll';
import { kpiReady, kpiNotReady, hasMonthEnded, readKpiMonth, monthsWithReviews, readMonthReviews, cleanerRows } from '../../../_lib/cleanerKpiStore';
import type { OfficeKpiPayload } from '../../../../src/lib/cleanerKpi';

async function officePayload(env: Env, session: Session, askedMonth: string | null): Promise<OfficeKpiPayload> {
  const thisMonth = mytToday().slice(0, 7);
  const reviewMonths = await monthsWithReviews(env);
  const month = isPeriod(askedMonth) ? askedMonth : reviewMonths[0] ?? thisMonth;
  const [stored, reviews, cleanerOptions] = await Promise.all([
    readKpiMonth(env, month),
    readMonthReviews(env, month),
    all<{ id: string; name: string }>(env, 'SELECT id, full_name AS name FROM cleaners WHERE is_active = 1 ORDER BY full_name'),
  ]);
  const cleaners = stored.snapshot ?? cleanerRows(reviews);
  const canSeePay = maySeeCleanerPay(session);
  const canEdit = can(session, 'reviews', 'edit');
  return {
    month,
    months: [...new Set([thisMonth, ...reviewMonths])].sort().reverse(),
    canEdit,
    canApprove: canEdit && canSeePay,
    hasMonthEnded: hasMonthEnded(month),
    lastUploadedAt: stored.uploadedAt,
    approval: stored.approval,
    cleaners: canSeePay ? cleaners : cleaners.map(cleaner => ({ ...cleaner, money: null })),
    reviews,
    cleanerOptions,
  };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response ?? fail('UNAUTHENTICATED', 'Sign in to continue.', 401);
  if (isFieldRole(session.role) || session.role === 'owner') return fail('FORBIDDEN', 'Reviews are visible to operations, finance and management.', 403);
  if (!(await kpiReady(env))) return kpiNotReady();
  return json(await officePayload(env, session, new URL(request.url).searchParams.get('month')));
};
