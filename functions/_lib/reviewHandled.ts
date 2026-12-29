import { type Env, all, fail } from './db';
import { hasColumn } from './auth';

export interface Handled { at: string; by: string | null }

export const handledReady = (env: Env): Promise<boolean> => hasColumn(env, 'review_handled', 'review_id');

export const handledNotReady = (): Response => fail('NOT_READY', 'Handled marks are not set up on this system yet.', 503);

export const IS_HANDLED_SQL = 'EXISTS (SELECT 1 FROM review_handled h WHERE h.review_id = v.id)';

export async function readHandled(env: Env, reviewIds: readonly string[]): Promise<Map<string, Handled>> {
  if (!reviewIds.length) return new Map();
  const marks = await all<{ review_id: string; handled_at: string; full_name: string | null }>(env,
    `SELECT h.review_id, h.handled_at, u.full_name FROM review_handled h LEFT JOIN users u ON u.id = h.handled_by
      WHERE h.review_id IN (SELECT value FROM jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(reviewIds));
  return new Map(marks.map(mark => [mark.review_id, { at: mark.handled_at, by: mark.full_name }]));
}
