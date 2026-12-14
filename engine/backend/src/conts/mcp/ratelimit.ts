// Conts only (Dream Crafter AI Connector, ported from the Carres engine): how many tool calls a person may make.
//
// Read hardening (14 Dec 2026): a call takes its place in ONE statement before it runs, so parallel calls cannot pass
// the limit together. The old way counted mcp_calls and the call was logged after it ran, so N calls arriving at once
// all saw the same count and all went ahead. Now each person has one row in mcp_call_counts (migrations-pg/0477) with
// this minute's count and today's count; a call adds one to both only while both are under their limits (an upsert
// whose WHERE is checked on the locked row, so parallel calls queue on it). A refused call takes no place.
import type { Env } from "../../types";

type Db = Env["DB"];

export const RATE_PER_MINUTE = 60;
export const RATE_PER_DAY = 3000;
export const RATE_LIMITED_NOTE = "rate limited";
export const TOO_MANY_PER_MINUTE = "Too many requests. Wait a minute and try again.";
export const DAILY_LIMIT_REACHED = "Daily limit reached: the AI connector allows 3,000 lookups per person per day (Malaysia time). Try again tomorrow, or use Dream Crafter ERP directly.";

/** The minute a call is counted in (UTC, to the minute) and the day (Malaysia calendar day, as the write limit). */
export const rateMinute = (now: number): string => new Date(now).toISOString().slice(0, 16);
export const rateDay = (now: number): string => new Date(now + 8 * 3600_000).toISOString().slice(0, 10);

/**
 * Check and claim in one statement: insert the person's row, or move it to this minute / day (starting the count at 1)
 * or add one, only while the counts of the minute and day it is in are under the limits. A clock a little behind on
 * another worker counts into the newer minute already stored, never starts it again. RETURNING a row = the call may
 * run; no row = a limit is reached.
 */
export const CLAIM_CALL_SQL = `INSERT INTO mcp_call_counts (user_id, minute, minute_n, day, day_n) VALUES (?, ?, 1, ?, 1)
ON CONFLICT (user_id) DO UPDATE SET
  minute_n = CASE WHEN excluded.minute > mcp_call_counts.minute THEN 1 ELSE mcp_call_counts.minute_n + 1 END,
  minute   = CASE WHEN excluded.minute > mcp_call_counts.minute THEN excluded.minute ELSE mcp_call_counts.minute END,
  day_n    = CASE WHEN excluded.day > mcp_call_counts.day THEN 1 ELSE mcp_call_counts.day_n + 1 END,
  day      = CASE WHEN excluded.day > mcp_call_counts.day THEN excluded.day ELSE mcp_call_counts.day END
WHERE (excluded.minute > mcp_call_counts.minute OR mcp_call_counts.minute_n < ?)
  AND (excluded.day > mcp_call_counts.day OR mcp_call_counts.day_n < ?)
RETURNING minute_n, day_n`;

/** Takes this call's place, or answers which limit refused it. Throws when the database cannot answer. */
export async function claimCall(db: Db, userId: number, now: number): Promise<{ ok: true } | { ok: false; message: string }> {
  const day = rateDay(now);
  const row = await db.prepare(CLAIM_CALL_SQL).bind(userId, rateMinute(now), day, RATE_PER_MINUTE, RATE_PER_DAY).first<Record<string, unknown>>();
  if (row) return { ok: true };
  // Refused. Which limit, for the message only: the refusal itself was decided above.
  const cur = await db
    .prepare("SELECT day, day_n FROM mcp_call_counts WHERE user_id = ?")
    .bind(userId)
    .first<Record<string, unknown>>()
    .catch(() => null);
  const dailyFull = !!cur && String(cur.day ?? "") >= day && Number(cur.day_n ?? 0) >= RATE_PER_DAY;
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
