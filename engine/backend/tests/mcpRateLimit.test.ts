// Read hardening (14 Dec 2026), gap 2, and the review of #1712: the per-call rate limit is claimed in ONE statement
// before the call runs, and is never looser than the rolling rule it replaced (60 in any 60 seconds, 3,000 in any 24
// hours). The statement uses Postgres arrays and jsonb, so its behaviour and the parallel race are proven on real
// Postgres in tests-pg/mcpAtomicLimits.pg.test.ts (run by the engine CI with a postgres:16 service). Here: what the
// code does with the database's answers. Synthetic data only.
import { describe, expect, it } from "vitest";
import {
  CALL_COUNTS_SQL,
  CLAIM_CALL_SQL,
  DAILY_LIMIT_REACHED,
  RATE_CHECK_FAILED,
  RATE_PER_DAY,
  RATE_PER_MINUTE,
  rateHour,
  rateLimitRefusal,
  TOO_MANY_PER_MINUTE,
} from "../src/conts/mcp/ratelimit";

type Call = { sql: string; args: unknown[] };
/** A database that answers the claim with `claim` and the counts read with `counts` (or throws an Error given). */
function fakeDb(claim: Record<string, unknown> | null | Error, counts: Record<string, unknown> | null | Error = null) {
  const calls: Call[] = [];
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => ({
        first: async () => {
          calls.push({ sql, args });
          const a = sql === CLAIM_CALL_SQL ? claim : counts;
          if (a instanceof Error) throw a;
          return a;
        },
      }),
    }),
  };
  return { db: db as never, calls };
}

const T = Date.parse("2026-12-14T03:04:05Z");

describe("2: each call claims its place in one statement before it runs", () => {
  it("a claimed place lets the call run; the claim carries the person, the time, the hour and both limits", async () => {
    const { db, calls } = fakeDb({ user_id: 7 });
    expect(await rateLimitRefusal(db, 7, T)).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual([7, T, String(rateHour(T)), rateHour(T), RATE_PER_MINUTE, RATE_PER_DAY]);
  });
  it("no place: the minute message, or the daily one when the last 25 clock hours are full", async () => {
    expect(await rateLimitRefusal(fakeDb(null, { minute_n: RATE_PER_MINUTE, day_n: 10 }).db, 7, T)).toEqual({ message: TOO_MANY_PER_MINUTE, note: "rate limited" });
    expect(await rateLimitRefusal(fakeDb(null, { minute_n: 0, day_n: RATE_PER_DAY }).db, 7, T)).toEqual({ message: DAILY_LIMIT_REACHED, note: "rate limited" });
    // The counts are for the message only: a refusal stands even when they cannot be read.
    expect(await rateLimitRefusal(fakeDb(null, new Error("ZZTEST")).db, 7, T)).toEqual({ message: TOO_MANY_PER_MINUTE, note: "rate limited" });
  });
  it("fails closed on any database error, including the table missing (migration not applied)", async () => {
    expect(await rateLimitRefusal(fakeDb(new Error('relation "mcp_call_counts" does not exist')).db, 7, T)).toEqual({ message: RATE_CHECK_FAILED, note: "rate check failed" });
  });
  it("is one statement: the check is the WHERE of the claiming upsert, over the sliding minute and 25 clock hours", () => {
    expect(CLAIM_CALL_SQL.trim().startsWith("INSERT INTO mcp_call_counts")).toBe(true);
    expect(CLAIM_CALL_SQL).toContain("ON CONFLICT (user_id) DO UPDATE");
    expect(CLAIM_CALL_SQL).toContain("- 60000");
    expect(CLAIM_CALL_SQL).toContain("- 25");
    expect(CLAIM_CALL_SQL).toContain("RETURNING");
    expect(CALL_COUNTS_SQL.trim().startsWith("SELECT")).toBe(true);
  });
});
