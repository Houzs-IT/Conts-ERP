// Conts only (Dream Crafter AI Connector, ported from the Carres engine): how many tool calls a person may make.
// Counted from the call log itself (mcp_calls), so the limit and the record can never disagree.
import type { Env } from "../../types";

type Db = Env["DB"];

export const RATE_PER_MINUTE = 60;
export const RATE_PER_DAY = 3000;
export const RATE_LIMITED_NOTE = "rate limited";
export const TOO_MANY_PER_MINUTE = "Too many requests. Wait a minute and try again.";
export const DAILY_LIMIT_REACHED = "Daily limit reached: the AI connector allows 3,000 lookups per person in 24 hours. Try again later, or use Dream Crafter ERP directly.";

export type CallCounts = { minute: number; day: number };

/** The refusal for these counts, or null when the call may go ahead. */
export function rateDecision(n: CallCounts): string | null {
  if (n.day >= RATE_PER_DAY) return DAILY_LIMIT_REACHED;
  if (n.minute >= RATE_PER_MINUTE) return TOO_MANY_PER_MINUTE;
  return null;
}

/** This person's counted calls in the last minute and the last 24 h (one indexed read). Refused calls do not count. */
export async function recentCallCounts(db: Db, userId: number, now: number): Promise<CallCounts> {
  const minuteAgo = new Date(now - 60_000).toISOString();
  const dayAgo = new Date(now - 24 * 3600_000).toISOString();
  const r = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN created_at > ? THEN 1 ELSE 0 END), 0) AS m, COUNT(*) AS d
         FROM mcp_calls
        WHERE user_id = ? AND created_at > ? AND (note IS NULL OR note <> ?)`,
    )
    .bind(minuteAgo, userId, dayAgo, RATE_LIMITED_NOTE)
    .first<Record<string, unknown>>();
  return { minute: Number(r?.m ?? 0) || 0, day: Number(r?.d ?? 0) || 0 };
}

/**
 * The refusal text when this person is over a limit, else null. If the count cannot be read the call goes ahead
 * (and is logged): a broken counter must not take the connector down; the call log itself is the record.
 */
export async function rateLimitRefusal(db: Db, userId: number, now: number): Promise<string | null> {
  try {
    return rateDecision(await recentCallCounts(db, userId, now));
  } catch (e) {
    console.warn("[mcp] rate-limit count failed, call allowed:", e instanceof Error ? e.message : String(e));
    return null;
  }
}
