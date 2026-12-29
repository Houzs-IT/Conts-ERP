import { type Env, all, one, run, json, fail, audit, transaction, nowIso } from '../../../_lib/db';
import { requireSession, type Session } from '../../../_lib/auth';
import { can } from '../../../_lib/access';
import { kpiReady, kpiNotReady, lockKpiMonth, replaceCredits } from '../../../_lib/cleanerKpiStore';

const MAX_CLEANERS_PER_REVIEW = 4;
const MIN_LEFT_OUT_REASON_LENGTH = 3;
const MAX_LEFT_OUT_REASON_LENGTH = 300;

interface ReviewChange { cleanerIds?: string[]; leftOutReason?: string | null }
type ReadChange = { ok: true; change: ReviewChange } | { ok: false; error: string };

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every(entry => typeof entry === 'string' && entry !== '');

function readChange(body: unknown): ReadChange {
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'Nothing to change.' };
  const change: ReviewChange = {};
  if ('cleanerIds' in body) {
    const cleanerIds = isTextList(body.cleanerIds) ? [...new Set(body.cleanerIds)] : [];
    if (!cleanerIds.length || cleanerIds.length > MAX_CLEANERS_PER_REVIEW) return { ok: false, error: `Pick 1 to ${MAX_CLEANERS_PER_REVIEW} cleaners.` };
    change.cleanerIds = cleanerIds;
  }
  if ('leftOutReason' in body) {
    const reason = typeof body.leftOutReason === 'string' ? body.leftOutReason.trim() : body.leftOutReason;
    const isValidText = typeof reason === 'string' && reason.length >= MIN_LEFT_OUT_REASON_LENGTH && reason.length <= MAX_LEFT_OUT_REASON_LENGTH;
    if (reason !== null && !isValidText) return { ok: false, error: `Give a reason of ${MIN_LEFT_OUT_REASON_LENGTH} to ${MAX_LEFT_OUT_REASON_LENGTH} characters.` };
    change.leftOutReason = typeof reason === 'string' ? reason : null;
  }
  return Object.keys(change).length ? { ok: true, change } : { ok: false, error: 'Nothing to change.' };
}

async function areKnownCleaners(tx: Env, cleanerIds: readonly string[]): Promise<boolean> {
  const marks = cleanerIds.map(() => '?').join(', ');
  return (await all(tx, `SELECT id FROM cleaners WHERE id IN (${marks})`, ...cleanerIds)).length === cleanerIds.length;
}

const reviewState = (tx: Env, reviewId: string): Promise<Record<string, unknown> | null> =>
  one(tx, `SELECT r.problem, r.left_out_reason,
            (SELECT string_agg(k.cleaner_id, ',' ORDER BY k.cleaner_id) FROM cleaner_kpi_credits k WHERE k.review_id = r.id) AS cleaner_ids
       FROM cleaner_kpi_reviews r WHERE r.id = ?`, reviewId);

async function applyChange(tx: Env, session: Session, reviewId: string, change: ReviewChange): Promise<void> {
  const { cleanerIds, leftOutReason } = change;
  const changedBy = session.fullName || session.email;
  if (cleanerIds) {
    await replaceCredits(tx, reviewId, cleanerIds);
    await run(tx, 'UPDATE cleaner_kpi_reviews SET assigned_by = ?, problem = NULL, updated_at = ? WHERE id = ?', changedBy, nowIso(), reviewId);
  }
  if (leftOutReason !== undefined) {
    await run(tx, 'UPDATE cleaner_kpi_reviews SET left_out_reason = ?, left_out_by = ?, updated_at = ? WHERE id = ?',
      leftOutReason, leftOutReason === null ? null : changedBy, nowIso(), reviewId);
  }
}

const monthOfReview = async (tx: Env, reviewId: string): Promise<string | null> =>
  (await one<{ month: string }>(tx, 'SELECT month FROM cleaner_kpi_reviews WHERE id = ?', reviewId))?.month ?? null;

async function changeReview(tx: Env, session: Session, reviewId: string, change: ReviewChange): Promise<Response> {
  const month = await monthOfReview(tx, reviewId);
  if (!month) return fail('NOT_FOUND', 'That review no longer exists.', 404);
  const { approvedAt } = await lockKpiMonth(tx, month);
  if (await monthOfReview(tx, reviewId) !== month) return fail('CONFLICT', 'This review just moved to another month. Reload the page.', 409);
  if (approvedAt !== null) return fail('CONFLICT', 'This month is approved. Reopen it to make changes.', 409);
  if (change.cleanerIds && !(await areKnownCleaners(tx, change.cleanerIds))) return fail('VALIDATION', 'Pick cleaners from the list.', 422);
  const before = await reviewState(tx, reviewId);
  await applyChange(tx, session, reviewId, change);
  await audit(tx, {
    actorId: session.userId, actorLabel: session.fullName, action: 'cleaner_kpi.review_changed',
    entityTable: 'cleaner_kpi_reviews', entityId: reviewId, before, after: await reviewState(tx, reviewId),
  });
  return json({ ok: true });
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response ?? fail('UNAUTHENTICATED', 'Sign in to continue.', 401);
  if (!can(session, 'reviews', 'edit')) return fail('FORBIDDEN', 'Changing Cleaner KPI needs Reviews edit access.', 403);
  if (!(await kpiReady(env))) return kpiNotReady();
  const read = readChange(await request.json().catch(() => null));
  if (!read.ok) return fail('VALIDATION', read.error, 422);
  return transaction(env, tx => changeReview(tx, session, String(params.id), read.change));
};
