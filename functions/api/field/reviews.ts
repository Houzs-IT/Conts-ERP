import { type Env, all, one, json, fail, mytToday } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { isPeriod } from '../../_lib/payroll';
import { kpiReady, kpiNotReady, readKpiMonth, readMonthReviews, cleanerRows } from '../../_lib/cleanerKpiStore';
import { cleanerKpi, DETAIL_MAX_RATING, type CleanerKpi, type CleanerKpiRow, type FieldKpiPayload, type FieldKpiReview, type KpiReview } from '../../../src/lib/cleanerKpi';

const MAX_MONTHS = 24;

const kpiOfRow = (row: CleanerKpiRow | undefined): CleanerKpi =>
  row?.money ? { ...row.figures, ...row.money } : cleanerKpi([]);

const lowReviewsOf = (reviews: readonly KpiReview[], cleanerId: string): FieldKpiReview[] =>
  reviews
    .filter(review => review.leftOutReason === null && review.cleanliness <= DETAIL_MAX_RATING && review.cleaners.some(cleaner => cleaner.id === cleanerId))
    .map(({ id, unitNumber, buildingName, publishedOn, cleanliness, comment, cleanlinessComment, cleaners }) =>
      ({ id, unitNumber, buildingName, publishedOn, cleanliness, comment, cleanlinessComment, sharedBy: cleaners.length }));

async function fieldPayload(env: Env, cleanerId: string, askedMonth: string | null): Promise<FieldKpiPayload> {
  const thisMonth = mytToday().slice(0, 7);
  const month = isPeriod(askedMonth) ? askedMonth : thisMonth;
  const [stored, reviews, reviewMonths] = await Promise.all([
    readKpiMonth(env, month),
    readMonthReviews(env, month),
    all<{ month: string }>(env,
      `SELECT DISTINCT r.month FROM cleaner_kpi_reviews r JOIN cleaner_kpi_credits k ON k.review_id = r.id
        WHERE k.cleaner_id = ? AND r.left_out_reason IS NULL ORDER BY r.month DESC LIMIT ?`, cleanerId, MAX_MONTHS),
  ]);
  const rows = stored.snapshot ?? cleanerRows(reviews);
  return {
    month,
    months: [...new Set([thisMonth, ...reviewMonths.map(entry => entry.month)])].sort().reverse().slice(0, MAX_MONTHS),
    isApproved: stored.approval !== null,
    kpi: kpiOfRow(rows.find(row => row.cleanerId === cleanerId)),
    lowReviews: lowReviewsOf(reviews, cleanerId),
  };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response ?? fail('UNAUTHENTICATED', 'Sign in to continue.', 401);
  const cleaner = await one<{ id: string }>(env, 'SELECT id FROM cleaners WHERE user_id = ? ORDER BY is_active DESC, id LIMIT 1', session.userId);
  if (!cleaner) return fail('FORBIDDEN', 'Guest reviews are for cleaners.', 403);
  if (!(await kpiReady(env))) return kpiNotReady();
  return json(await fieldPayload(env, cleaner.id, new URL(request.url).searchParams.get('month')));
};
