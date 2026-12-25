// Conts only (Dream Crafter AI Connector, ported from the Carres engine): how many tool calls a person may make.
//
// Read hardening (14 Dec 2026, review of #1712): a call takes its place in ONE statement before it runs, so parallel
// calls cannot pass the limit together, and the limit is never looser than the rolling rule it replaced (60 in any
// 60 seconds). There is no daily limit (owner, 25 Dec 2026; it was 3,000 in 24 hours): the minute stops a runaway loop. The old way counted mcp_calls and the call was logged after it ran, so N calls
// arriving at once all saw the same count and all went ahead.
//
// Each person has one row in mcp_call_counts (migrations-pg/0477):
//   recent  the times (ms) of the calls of the last 60 seconds: the minute rule is exact, a sliding 60 seconds.
//   hours   no longer used (it held the daily count).
// The claim is an upsert whose WHERE is evaluated on the person's row as it stands under its lock (ON CONFLICT DO
// UPDATE re-reads the newest row version), so parallel calls queue on that row. A refused call takes no place.
import type { Env } from "../../types";

type Db = Env["DB"];

export const RATE_PER_MINUTE = 60;
export const RATE_WINDOW_MS = 60_000;
export const RATE_LIMITED_NOTE = "rate limited";
export const TOO_MANY_PER_MINUTE = "Too many requests. Wait a minute and try again.";

/**
 * Check and claim in one statement. ?1 person, ?2 now (ms), ?3 the minute limit. RETURNING a row = the call may run; no
 * row = the limit is reached.
 */
export const CLAIM_CALL_SQL = `INSERT INTO mcp_call_counts AS t (user_id, recent)
VALUES (?1, ARRAY[?2::bigint])
ON CONFLICT (user_id) DO UPDATE SET
  recent = ARRAY(SELECT x FROM unnest(t.recent) AS x WHERE x > ?2::bigint - ${RATE_WINDOW_MS} ORDER BY x) || ?2::bigint
WHERE (SELECT count(*) FROM unnest(t.recent) AS x WHERE x > ?2::bigint - ${RATE_WINDOW_MS}) < ?3::int
RETURNING t.user_id`;

/** Takes this call's place, or answers that the minute is full. Throws when the database cannot answer. */
export async function claimCall(db: Db, userId: number, now: number): Promise<{ ok: true } | { ok: false; message: string }> {
  const row = await db.prepare(CLAIM_CALL_SQL).bind(userId, now, RATE_PER_MINUTE).first<Record<string, unknown>>();
  return row ? { ok: true } : { ok: false, message: TOO_MANY_PER_MINUTE };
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
