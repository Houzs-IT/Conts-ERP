// Read hardening (14 Dec 2026), gap 2: the per-call rate limit is claimed in ONE statement before the call runs, so
// parallel calls cannot pass it together (before, mcp_calls was counted and the call logged after it ran). The real
// statement (ratelimit.ts CLAIM_CALL_SQL) on an in-memory SQLite, whose upsert grammar is Postgres's; the real
// Postgres race is tests-pg/mcpAtomicLimits.pg.test.ts. Synthetic data only.
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { CLAIM_CALL_SQL, DAILY_LIMIT_REACHED, RATE_CHECK_FAILED, RATE_PER_DAY, RATE_PER_MINUTE, rateDay, rateLimitRefusal, rateMinute, TOO_MANY_PER_MINUTE } from "../src/conts/mcp/ratelimit";


let raw: Database.Database;
const DB = {
  prepare(sql: string) {
    const st = raw.prepare(sql);
    return {
      bind: (...v: unknown[]) => ({
        first: async () => (st.reader ? st.get(...(v as never[])) : (st.run(...(v as never[])), undefined)) ?? null,
        run: async () => st.run(...(v as never[])),
        all: async () => ({ results: st.all(...(v as never[])) }),
      }),
    };
  },
} as never;

describe("2: each call claims its place in one statement before it runs", () => {
  beforeEach(() => {
    raw = new Database(":memory:");
    raw.exec("CREATE TABLE mcp_call_counts (user_id bigint primary key, minute text not null, minute_n integer not null default 0, day text not null, day_n integer not null default 0)");
  });
  const T = Date.parse("2026-12-14T03:04:05Z");

  it("the 61st call in a minute is refused and takes no place; the next minute starts again", async () => {
    for (let i = 0; i < RATE_PER_MINUTE; i++) expect(await rateLimitRefusal(DB, 7, T)).toBeNull();
    expect(await rateLimitRefusal(DB, 7, T)).toEqual({ message: TOO_MANY_PER_MINUTE, note: "rate limited" });
    expect(raw.prepare("SELECT minute_n, day_n FROM mcp_call_counts WHERE user_id = 7").get()).toEqual({ minute_n: RATE_PER_MINUTE, day_n: RATE_PER_MINUTE });
    expect(await rateLimitRefusal(DB, 7, T + 60_000)).toBeNull();
    expect(await rateLimitRefusal(DB, 8, T)).toBeNull(); // another person has their own count
  });

  it("the daily limit refuses with its own message (Malaysia day), and a new day starts again", async () => {
    raw.prepare("INSERT INTO mcp_call_counts VALUES (7, ?, 0, ?, ?)").run(rateMinute(T), rateDay(T), RATE_PER_DAY);
    expect(await rateLimitRefusal(DB, 7, T)).toEqual({ message: DAILY_LIMIT_REACHED, note: "rate limited" });
    expect(await rateLimitRefusal(DB, 7, Date.parse("2026-12-14T16:00:01Z"))).toBeNull(); // 00:00:01 in Malaysia
  });

  it("a worker with a slower clock counts into the newer minute already stored, never starts it again", async () => {
    raw.prepare("INSERT INTO mcp_call_counts VALUES (7, ?, ?, ?, 100)").run(rateMinute(T), RATE_PER_MINUTE, rateDay(T));
    expect(await rateLimitRefusal(DB, 7, T - 60_000)).toMatchObject({ note: "rate limited" });
  });

  it("N parallel calls at limit - 1 let exactly one through, and a batch's calls each count", async () => {
    raw.prepare("INSERT INTO mcp_call_counts VALUES (7, ?, ?, ?, 10)").run(rateMinute(T), RATE_PER_MINUTE - 1, rateDay(T));
    const answers = await Promise.all(Array.from({ length: 20 }, () => rateLimitRefusal(DB, 7, T)));
    expect(answers.filter((a) => a === null)).toHaveLength(1);
    expect(answers.filter((a) => a?.note === "rate limited")).toHaveLength(19);
  });

  it("fails closed on any database error, including the table missing (migration not applied)", async () => {
    raw.exec("DROP TABLE mcp_call_counts");
    expect(await rateLimitRefusal(DB, 7, T)).toEqual({ message: RATE_CHECK_FAILED, note: "rate check failed" });
  });

  it("is one statement: the check is the WHERE of the claiming upsert", () => {
    expect(CLAIM_CALL_SQL.trim().startsWith("INSERT INTO mcp_call_counts")).toBe(true);
    expect(CLAIM_CALL_SQL).toContain("ON CONFLICT (user_id) DO UPDATE");
    expect(CLAIM_CALL_SQL).toContain("RETURNING");
  });
});
