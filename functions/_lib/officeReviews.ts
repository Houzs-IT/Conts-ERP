import type { Env } from './db';
import { kpiReady } from './cleanerKpiStore';

const REVIEW_FIELDS = `id, unit_id, reservation_id, channel, rating, comment, replied_at, reviewed_at, reply, channex_review_id, guest_name,
  scores, channel_reply, channel_replied_at, reply_push_state, reply_push_error, is_hidden, tags`;

export async function officeReviewsSql(env: Env, reviews = 'reviews', isDemo = false): Promise<string> {
  const synced = `SELECT ${REVIEW_FIELDS}, false AS is_imported, NULL::jsonb AS category_comments, NULL::text AS private_note${isDemo ? ', demo_source' : ''} FROM ${reviews}`;
  if (!(await kpiReady(env))) return `(${synced})`;
  return `(${synced}
    UNION ALL
    SELECT k.id, k.unit_id, k.reservation_id, 'airbnb', k.overall::double precision, NULLIF(k.comment, ''), NULL, k.published_on, k.host_reply, NULL, NULL,
      k.scores, NULL, NULL, NULL, NULL, 0, k.tags, true, k.category_comments, NULLIF(k.private_note, '')${isDemo ? ", 'real'::text" : ''}
    FROM cleaner_kpi_reviews k
    WHERE k.reservation_id IS NULL OR NOT EXISTS (SELECT 1 FROM ${reviews} live WHERE live.reservation_id = k.reservation_id))`;
}
