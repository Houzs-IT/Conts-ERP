import { mayWork } from '../../../_lib/access';
import { type Env, one, run, json, fail, audit, transaction, nowIso } from '../../../_lib/db';
import { requireSession } from '../../../_lib/auth';
import { officeReviewsSql } from '../../../_lib/officeReviews';
import { handledReady, handledNotReady, readHandled } from '../../../_lib/reviewHandled';
import { isBadReview } from '../../../../src/lib/reviewRules';

function readIsHandled(body: unknown): boolean | null {
  if (typeof body !== 'object' || body === null || !('isHandled' in body)) return null;
  const { isHandled } = body;
  return typeof isHandled === 'boolean' ? isHandled : null;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response ?? fail('UNAUTHENTICATED', 'Sign in to continue.', 401);
  if (!mayWork(session, ['management'])) return fail('FORBIDDEN', 'Only operations and management can mark reviews handled.', 403);
  if (!(await handledReady(env))) return handledNotReady();
  const isHandled = readIsHandled(await request.json().catch(() => null));
  if (isHandled === null) return fail('VALIDATION', 'Choose handled or not handled.', 422);

  const reviewId = String(params.id);
  const reviews = await officeReviewsSql(env);
  return transaction(env, async tx => {
    await one(tx, 'SELECT 1 AS x FROM (SELECT pg_advisory_xact_lock(hashtext(?::text))) l', `review_handled:${reviewId}`);
    const review = await one<{ rating: number }>(tx, `SELECT v.rating FROM ${reviews} v WHERE v.id = ?`, reviewId);
    if (!review) return fail('NOT_FOUND', 'That review no longer exists.', 404);
    if (!isBadReview(Number(review.rating))) return fail('VALIDATION', 'Only bad reviews can be marked handled.', 422);

    const before = (await readHandled(tx, [reviewId])).get(reviewId) ?? null;
    if (isHandled === (before !== null)) return json({ ok: true, handled: before });
    if (isHandled) await run(tx, 'INSERT INTO review_handled (review_id, handled_by, handled_at) VALUES (?, ?, ?)', reviewId, session.userId, nowIso());
    else await run(tx, 'DELETE FROM review_handled WHERE review_id = ?', reviewId);
    await audit(tx, {
      actorId: session.userId, actorLabel: session.fullName, action: isHandled ? 'review.handled' : 'review.unhandled',
      entityTable: 'review_handled', entityId: reviewId, before: { isHandled: !isHandled }, after: { isHandled },
    });
    return json({ ok: true, handled: (await readHandled(tx, [reviewId])).get(reviewId) ?? null });
  });
};
