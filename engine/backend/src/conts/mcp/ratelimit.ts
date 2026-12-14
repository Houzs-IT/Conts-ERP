// Conts only (Dream Crafter AI Connector, ported from the Carres engine): how many tool calls a person may make.
//
// Read hardening (14 Dec 2026, review of #1712): a call takes its place in ONE statement before it runs, so parallel
// calls cannot pass the limit together, and the limits are never looser than the rolling rule they replace (60 in any
// 60 seconds, 3,000 in any 24 hours). The old way counted mcp_calls and the call was logged after it ran, so N calls
// arriving at once all saw the same count and all went ahead.
//
// Each person has one row in mcp_call_counts (migrations-pg/0477):
//   recent  the times (ms) of the calls of the last 60 seconds: the minute rule is exact, a sliding 60 seconds.
//   hours   calls per clock hour ({"<hour number>": n}) for the current hour and the 24 before it. A call is allowed
//           while those 25 hours hold under 3,000. Any 24 hours fall inside 25 clock hours, so this is never looser
//           than 3,000 in 24 hours (at most an hour stricter).
// The claim is an upsert whose WHERE is evaluated on the person's row as it stands under its lock (ON CONFLICT DO
// UPDATE re-reads the newest row version), so parallel calls queue on that row. A refused call takes no place.
import type { Env } from "../../types";

type Db = Env["DB"];

export const RATE_PER_MINUTE = 60;
export const RATE_PER_DAY = 3000;
export const RATE_WINDOW_MS = 60_000;
/** Clock hours a daily count spans: the current one and the 24 before it. */
export const RATE_DAY_HOURS = 25;
export const RATE_LIMITED_NOTE = "rate limited";
export const TOO_MANY_PER_MINUTE = "Too many requests. Wait a minute and try again.";
export const DAILY_LIMIT_REACHED = "Daily limit reached: the AI connector allows 3,000 lookups per person in 24 hours. Try again later, or use Dream Crafter ERP directly.";

/** The clock hour (hours since 1970, UTC) a call is counted in. */
export const rateHour = (now: number): number => Math.floor(now / 3600_000);

/**
 * Check and claim in one statement. ?1 person, ?2 now (ms), ?3 this hour as text (the key in `hours`), ?4 this hour as a
 * number, ?5 the minute limit, ?6 the daily limit. RETURNING a row = the call may run; no row = a limit is reached.
 */
export const CLAIM_CALL_SQL = `INSERT INTO mcp_call_counts AS t (user_id, recent, hours)
VALUES (?1, ARRAY[?2::bigint], jsonb_build_object(?3::text, 1))
ON CONFLICT (user_id) DO UPDATE SET
  recent = ARRAY(SELECT x FROM unnest(t.recent) AS x WHERE x > ?2::bigint - ${RATE_WINDOW_MS} ORDER BY x) || ?2::bigint,
  hours = COALESCE((SELECT jsonb_object_agg(e.k, e.v) FROM jsonb_each(t.hours) AS e(k, v) WHERE e.k::bigint > ?4::bigint - ${RATE_DAY_HOURS}), '{}'::jsonb)
          || jsonb_build_object(?3::text, COALESCE((t.hours ->> ?3::text)::int, 0) + 1)
WHERE (SELECT count(*) FROM unnest(t.recent) AS x WHERE x > ?2::bigint - ${RATE_WINDOW_MS}) < ?5::int
  AND (SELECT COALESCE(sum(e.v::int), 0) FROM jsonb_each_text(t.hours) AS e(k, v) WHERE e.k::bigint > ?4::bigint - ${RATE_DAY_HOURS}) < ?6::int
RETURNING t.user_id`;

/** For the refusal's message only (the refusal itself was decided by the claim): this person's counts now. */
export const CALL_COUNTS_SQL = `SELECT
  (SELECT count(*) FROM unnest(t.recent) AS x WHERE x > ?2::bigint - ${RATE_WINDOW_MS})::int AS minute_n,
  (SELECT COALESCE(sum(e.v::int), 0) FROM jsonb_each_text(t.hours) AS e(k, v) WHERE e.k::bigint > ?3::bigint - ${RATE_DAY_HOURS})::int AS day_n
FROM mcp_call_counts AS t WHERE t.user_id = ?1`;

/** Takes this call's place, or answers which limit refused it. Throws when the database cannot answer. */
export async function claimCall(db: Db, userId: number, now: number): Promise<{ ok: true } | { ok: false; message: string }> {
  const hour = rateHour(now);
  const row = await db.prepare(CLAIM_CALL_SQL).bind(userId, now, String(hour), hour, RATE_PER_MINUTE, RATE_PER_DAY).first<Record<string, unknown>>();
  if (row) return { ok: true };
  const cur = await db
    .prepare(CALL_COUNTS_SQL)
    .bind(userId, now, hour)
    .first<Record<string, unknown>>()
    .catch(() => null);
  const dailyFull = !!cur && Number(cur.day_n ?? 0) >= RATE_PER_DAY;
  return { ok: false, message: dailyFull ? DAILY_LIMIT_REACHED : TOO_MANY_PER_MINUTE };
}

export const RATE_CHECK_FAILED = "The AI connector could not check how many requests you have made just now, so this one was not run. Try again in a moment.";
export const RATE_CHECK_FAILED_NOTE = "rate check failed";

/** At most this many JSON-RPC messages in one batch (security review 2). */
export const MAX_BATCH = 20;

/**
 * Claims this call's place and answers null, or the refusal when this person is over a limit. Every call claims its
 * own place as it starts, so each call of a JSON-RPC batch counts, not one per batch.
 * FAILS CLOSED (security review 2, 13 Dec 2026): if the place cannot be claimed (any database error) the call is refused.
 */
export async function rateLimitRefusal(db: Db, userId: number, now: number): Promise<{ message: string; note: string } | null> {
  try {
    const c = await claimCall(db, userId, now);
    return c.ok ? null : { message: c.message, note: RATE_LIMITED_NOTE };
  } catch (e) {
    console.error("[mcp] rate-limit claim failed, call refused:", e instanceof Error ? e.message : String(e));
    return { message: RATE_CHECK_FAILED, note: RATE_CHECK_FAILED_NOTE };
  }
}
