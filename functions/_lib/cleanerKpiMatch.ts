import { type Env, all } from './db';
import { MYT_DATE } from './ops';
import { isStarRating, MAX_CATEGORY_COMMENTS, MAX_CATEGORY_LENGTH, MAX_TAGS, MAX_TAG_LENGTH, RATED_CATEGORIES, type AirbnbReviewRow, type MatchProblem } from '../../src/lib/cleanerKpi';

export const MAX_IMPORT_ROWS = 2000;
const MAX_LISTING_NAME_LENGTH = 200;
const MAX_COMMENT_LENGTH = 4000;
const CONFIRMATION_CODE = /^[A-Z0-9]{6,20}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAYS_BEFORE_FIRST_STAY = 14;

export interface KpiMatch {
  code: string;
  reservationId: string | null;
  unitId: string | null;
  taskId: string | null;
  cleanedOn: string | null;
  problem: MatchProblem | null;
  cleanerIds: string[];
}

const isRealDay = (value: unknown): value is string => {
  if (typeof value !== 'string' || !ISO_DAY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const isText = (value: unknown, maxLength: number): value is string =>
  typeof value === 'string' && value.length <= maxLength && !value.includes('\u0000') && !/\p{Surrogate}/u.test(value);

const isCategoryRating = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && 'category' in value && 'rating' in value
  && RATED_CATEGORIES.some(category => category === value.category) && isStarRating(value.rating);

const isCategoryComment = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && 'category' in value && 'comment' in value
  && isText(value.category, MAX_CATEGORY_LENGTH) && isText(value.comment, MAX_COMMENT_LENGTH);

export function isAirbnbReviewRow(value: unknown): value is AirbnbReviewRow {
  if (typeof value !== 'object' || value === null) return false;
  const row: Partial<Record<keyof AirbnbReviewRow, unknown>> = value;
  return typeof row.confirmationCode === 'string' && CONFIRMATION_CODE.test(row.confirmationCode)
    && isStarRating(row.overall) && isStarRating(row.cleanliness)
    && isRealDay(row.publishedOn) && isRealDay(row.checkIn) && isRealDay(row.checkOut)
    && isText(row.listingName, MAX_LISTING_NAME_LENGTH)
    && [row.comment, row.cleanlinessComment, row.privateNote, row.hostReply].every(text => isText(text, MAX_COMMENT_LENGTH))
    && Array.isArray(row.categoryRatings) && row.categoryRatings.length <= RATED_CATEGORIES.length && row.categoryRatings.every(isCategoryRating)
    && Array.isArray(row.categoryComments) && row.categoryComments.length <= MAX_CATEGORY_COMMENTS && row.categoryComments.every(isCategoryComment)
    && Array.isArray(row.tags) && row.tags.length <= MAX_TAGS && row.tags.every(tag => isText(tag, MAX_TAG_LENGTH));
}

const MATCH_SQL = `
  WITH wanted AS (SELECT w.code FROM jsonb_to_recordset(?::text::jsonb) AS w(code text)),
  booked AS (
    SELECT w.code, count(*)::int AS bookings, min(r.id) AS reservation_id
    FROM wanted w JOIN reservations r ON upper(btrim(r.external_ref)) = w.code
    GROUP BY w.code)
  SELECT w.code, COALESCE(b.bookings, 0) AS bookings, r.id AS reservation_id, r.unit_id, clean.id AS task_id, clean.cleaned_on, crew.cleaner_ids
  FROM wanted w
  LEFT JOIN booked b ON b.code = w.code
  LEFT JOIN reservations r ON r.id = b.reservation_id AND b.bookings = 1
  LEFT JOIN LATERAL (
    SELECT p.check_out FROM reservations p
    WHERE p.unit_id = r.unit_id AND p.id <> r.id AND p.channel <> 'maintenance_block' AND p.state NOT IN ('cancelled', 'no_show', 'inquiry', 'pending') AND p.check_out <= r.check_in
    ORDER BY p.check_out DESC LIMIT 1) previous ON TRUE
  LEFT JOIN LATERAL (
    SELECT t.id, t.cleaner_id, t.assignee_id, ${MYT_DATE('COALESCE(t.scheduled_for, t.due_at, t.created_at)')} AS cleaned_on
    FROM tasks t
    WHERE t.unit_id = r.unit_id AND t.kind IN ('turnover', 'deep_clean', 'light_clean') AND t.state = 'resolved' AND t.completed_at IS NOT NULL
      AND ${MYT_DATE('COALESCE(t.scheduled_for, t.due_at, t.created_at)')}
        BETWEEN COALESCE(previous.check_out, to_char(r.check_in::date - ${DAYS_BEFORE_FIRST_STAY}, 'YYYY-MM-DD')) AND r.check_in
    ORDER BY cleaned_on DESC, t.completed_at DESC, t.id DESC LIMIT 1) clean ON TRUE
  LEFT JOIN LATERAL (
    SELECT COALESCE(
      (SELECT json_agg(DISTINCT c.id) FROM task_cleaners tc
         JOIN cleaners c ON c.id = tc.cleaner_id OR (tc.cleaner_id IS NULL AND c.user_id = tc.user_id)
        WHERE tc.task_id = clean.id),
      (SELECT json_agg(c.id) FROM cleaners c WHERE c.id = clean.cleaner_id),
      (SELECT json_agg(c.id) FROM cleaners c WHERE c.user_id = clean.assignee_id))::text AS cleaner_ids) crew ON TRUE`;

interface MatchRow {
  code: string;
  bookings: number;
  reservation_id: string | null;
  unit_id: string | null;
  task_id: string | null;
  cleaned_on: string | null;
  cleaner_ids: string | null;
}

const readCleanerIds = (json: string | null): string[] => {
  const parsed: unknown = JSON.parse(json ?? '[]');
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
};

const matchProblem = (match: MatchRow, cleanerIds: readonly string[]): MatchProblem | null => {
  if (match.bookings === 0) return 'no_booking';
  if (match.bookings > 1) return 'several_bookings';
  if (!match.task_id) return 'no_clean';
  return cleanerIds.length ? null : 'no_cleaner';
};

export async function matchReviews(env: Env, reviews: readonly AirbnbReviewRow[]): Promise<Map<string, KpiMatch>> {
  const wanted = reviews.map(review => ({ code: review.confirmationCode }));
  const matches = await all<MatchRow>(env, MATCH_SQL, JSON.stringify(wanted));
  return new Map(matches.map(match => {
    const cleanerIds = readCleanerIds(match.cleaner_ids);
    return [match.code, {
      code: match.code, reservationId: match.reservation_id, unitId: match.unit_id, taskId: match.task_id,
      cleanedOn: match.cleaned_on, problem: matchProblem(match, cleanerIds), cleanerIds,
    }];
  }));
}
