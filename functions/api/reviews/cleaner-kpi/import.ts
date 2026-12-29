import { type Env, all, run, json, fail, nowIso, audit, transaction } from '../../../_lib/db';
import { requireSession, isFieldRole } from '../../../_lib/auth';
import { can } from '../../../_lib/access';
import { kpiReady, lockKpiMonth } from '../../../_lib/cleanerKpiStore';
import { MAX_IMPORT_ROWS, isAirbnbReviewRow, matchReviews, type KpiMatch } from '../../../_lib/cleanerKpiMatch';
import type { AirbnbReviewRow, KpiImportResult } from '../../../../src/lib/cleanerKpi';

interface StoredReview { id: string; confirmation_code: string; month: string; assigned_by: string | null; left_out_reason: string | null; left_out_by: string | null }
interface PreparedReview { review: AirbnbReviewRow; match: KpiMatch; id: string; isAssignedByOffice: boolean; existing: StoredReview | undefined }
type ImportBody = { ok: true; reviews: AirbnbReviewRow[] } | { ok: false; error: string };

const monthOf = (review: AirbnbReviewRow): string => review.publishedOn.slice(0, 7);

function readImportBody(body: unknown): ImportBody {
  const reviews: unknown = typeof body === 'object' && body !== null && 'reviews' in body ? body.reviews : null;
  if (!Array.isArray(reviews) || !reviews.length) return { ok: false, error: 'There are no reviews to upload.' };
  if (reviews.length > MAX_IMPORT_ROWS) return { ok: false, error: `Upload at most ${MAX_IMPORT_ROWS} reviews at a time.` };
  if (!reviews.every(isAirbnbReviewRow)) {
    const badRow = reviews.findIndex(review => !isAirbnbReviewRow(review)) + 1;
    return { ok: false, error: `Review ${badRow} in this file cannot be read. Check its code, ratings, dates and text length.` };
  }
  if (new Set(reviews.map(review => review.confirmationCode)).size !== reviews.length) return { ok: false, error: 'A confirmation code is in the file twice.' };
  return { ok: true, reviews };
}

async function storedReviews(tx: Env, reviews: readonly AirbnbReviewRow[]): Promise<Map<string, StoredReview>> {
  const stored = await all<StoredReview>(tx, `
    SELECT id, confirmation_code, month, assigned_by, left_out_reason, left_out_by FROM cleaner_kpi_reviews
    WHERE confirmation_code IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
    JSON.stringify(reviews.map(review => review.confirmationCode)));
  return new Map(stored.map(review => [review.confirmation_code, review]));
}

async function lockOpenMonths(tx: Env, months: readonly string[]): Promise<Set<string>> {
  const openMonths = new Set<string>();
  for (const month of [...new Set(months)].sort()) {
    if (!(await lockKpiMonth(tx, month)).approvedAt) openMonths.add(month);
  }
  return openMonths;
}

async function upsertReviews(tx: Env, prepared: readonly PreparedReview[], at: string): Promise<void> {
  const records = prepared.map(({ review, match, id, existing }) => ({
    id, confirmation_code: review.confirmationCode, month: monthOf(review), published_on: review.publishedOn,
    check_in: review.checkIn, check_out: review.checkOut, listing_name: review.listingName,
    overall: review.overall, cleanliness: review.cleanliness, comment: review.comment,
    cleanliness_comment: review.cleanlinessComment, private_note: review.privateNote,
    host_reply: review.hostReply || null, tags: review.tags, category_comments: review.categoryComments, scores: review.categoryRatings.map(({ category, rating }) => ({ category, score: rating * 2 })),
    reservation_id: match.reservationId, unit_id: match.unitId, task_id: match.taskId, cleaned_on: match.cleanedOn, problem: match.problem,
    assigned_by: existing?.assigned_by ?? null, left_out_reason: existing?.left_out_reason ?? null, left_out_by: existing?.left_out_by ?? null,
  }));
  const columns = 'id, confirmation_code, month, published_on, check_in, check_out, listing_name, overall, cleanliness, comment, cleanliness_comment, private_note, reservation_id, unit_id, task_id, cleaned_on, problem, assigned_by, left_out_reason, left_out_by, host_reply, tags, scores, category_comments';
  await run(tx, `
    INSERT INTO cleaner_kpi_reviews (${columns}, updated_at)
    SELECT ${columns}, ? FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, confirmation_code text, month text, published_on text,
      check_in text, check_out text, listing_name text, overall int, cleanliness int, comment text, cleanliness_comment text,
      private_note text, reservation_id text, unit_id text, task_id text, cleaned_on text, problem text, assigned_by text, left_out_reason text, left_out_by text,
      host_reply text, tags jsonb, scores jsonb, category_comments jsonb)
    ON CONFLICT (confirmation_code) DO UPDATE SET
      month = EXCLUDED.month, published_on = EXCLUDED.published_on, check_in = EXCLUDED.check_in, check_out = EXCLUDED.check_out,
      listing_name = EXCLUDED.listing_name, overall = EXCLUDED.overall, cleanliness = EXCLUDED.cleanliness, comment = EXCLUDED.comment,
      cleanliness_comment = EXCLUDED.cleanliness_comment, private_note = EXCLUDED.private_note,
      host_reply = EXCLUDED.host_reply, tags = EXCLUDED.tags, scores = EXCLUDED.scores, category_comments = EXCLUDED.category_comments, updated_at = EXCLUDED.updated_at,
      reservation_id = CASE WHEN cleaner_kpi_reviews.assigned_by IS NULL THEN EXCLUDED.reservation_id ELSE COALESCE(EXCLUDED.reservation_id, cleaner_kpi_reviews.reservation_id) END,
      unit_id = CASE WHEN cleaner_kpi_reviews.assigned_by IS NULL THEN EXCLUDED.unit_id ELSE COALESCE(EXCLUDED.unit_id, cleaner_kpi_reviews.unit_id) END,
      task_id = CASE WHEN cleaner_kpi_reviews.assigned_by IS NULL THEN EXCLUDED.task_id ELSE cleaner_kpi_reviews.task_id END,
      cleaned_on = CASE WHEN cleaner_kpi_reviews.assigned_by IS NULL THEN EXCLUDED.cleaned_on ELSE cleaner_kpi_reviews.cleaned_on END,
      problem = CASE WHEN cleaner_kpi_reviews.assigned_by IS NULL THEN EXCLUDED.problem ELSE cleaner_kpi_reviews.problem END`,
    at, JSON.stringify(records));
}

async function replaceMatchedCredits(tx: Env, prepared: readonly PreparedReview[]): Promise<void> {
  const rematched = prepared.filter(entry => !entry.isAssignedByOffice);
  await run(tx, 'DELETE FROM cleaner_kpi_credits WHERE review_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))',
    JSON.stringify(rematched.map(entry => entry.id)));
  const credits = rematched.flatMap(entry => entry.match.cleanerIds.map(cleanerId => ({ review_id: entry.id, cleaner_id: cleanerId })));
  await run(tx, `
    INSERT INTO cleaner_kpi_credits (review_id, cleaner_id)
    SELECT x.review_id, x.cleaner_id FROM jsonb_to_recordset(?::text::jsonb) AS x(review_id text, cleaner_id text)`,
    JSON.stringify(credits));
}

async function saveReviews(tx: Env, reviews: readonly AirbnbReviewRow[], matches: ReadonlyMap<string, KpiMatch>): Promise<KpiImportResult> {
  await run(tx, `SELECT pg_advisory_xact_lock(hashtext('cleaner_kpi_import'))`);
  const before = await storedReviews(tx, reviews);
  const openMonths = await lockOpenMonths(tx, [...reviews.map(monthOf), ...[...before.values()].map(review => review.month)]);
  const stored = await storedReviews(tx, reviews);
  const prepared = reviews.flatMap((review): PreparedReview[] => {
    const match = matches.get(review.confirmationCode);
    const existing = stored.get(review.confirmationCode);
    if (!match || !openMonths.has(monthOf(review)) || (existing && !openMonths.has(existing.month))) return [];
    return [{ review, match, id: existing?.id ?? crypto.randomUUID(), isAssignedByOffice: (existing?.assigned_by ?? null) !== null, existing }];
  });
  const at = nowIso();
  await upsertReviews(tx, prepared, at);
  await replaceMatchedCredits(tx, prepared);
  const touchedMonths = [...new Set(prepared.flatMap(({ review }) => [monthOf(review), stored.get(review.confirmationCode)?.month ?? monthOf(review)]))].sort();
  await run(tx, 'UPDATE cleaner_kpi_months SET uploaded_at = ? WHERE month IN (SELECT jsonb_array_elements_text(?::text::jsonb))', at, JSON.stringify(touchedMonths));
  const updated = prepared.filter(({ review }) => stored.has(review.confirmationCode)).length;
  const needsCleaner = prepared.filter(entry => !entry.isAssignedByOffice && entry.match.problem).length;
  return {
    read: reviews.length, added: prepared.length - updated, updated, matched: prepared.length - needsCleaner,
    needsCleaner, skippedApproved: reviews.length - prepared.length, months: touchedMonths,
  };
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }): Promise<Response> => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response ?? fail('UNAUTHENTICATED', 'Your session expired. Sign in to continue.', 401);
  if (isFieldRole(session.role) || session.role === 'owner' || !can(session, 'reviews', 'edit')) {
    return fail('FORBIDDEN', 'Uploading reviews needs edit access to Reviews.', 403);
  }
  if (!(await kpiReady(env))) return fail('NOT_READY', 'Cleaner KPI is not set up on this system yet.', 503);
  const body = readImportBody(await request.json().catch(() => null));
  if (!body.ok) return fail('VALIDATION', body.error, 422);
  const matches = await matchReviews(env, body.reviews);
  const result = await transaction(env, async tx => {
    const saved = await saveReviews(tx, body.reviews, matches);
    const { months, ...counts } = saved;
    await audit(tx, {
      actorId: session.userId, actorLabel: session.fullName || session.email, action: 'cleaner_kpi.import',
      entityTable: 'cleaner_kpi_reviews', entityId: months.join(',') || 'none', after: counts,
    });
    return saved;
  });
  return json(result);
};
