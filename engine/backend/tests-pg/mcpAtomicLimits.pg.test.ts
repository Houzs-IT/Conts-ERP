import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { d1Compat } from "../src/db/d1-compat";
import { rateDay, rateLimitRefusal, rateMinute, RATE_PER_DAY, RATE_PER_MINUTE } from "../src/conts/mcp/ratelimit";
import { registerClient, registerHour, REGISTER_GLOBAL, REGISTER_PER_IP } from "../src/conts/mcp/store";

/* Read hardening (14 Dec 2026): the AI connector's per-call rate limit and /register throttle, RACED on real Postgres
   through the engine's D1 adapter. Before, both counted the guarded table and wrote the row afterwards, so N callers
   arriving together all saw the same count and all went ahead. Now each is one statement (ratelimit.ts
   CLAIM_CALL_SQL, store.ts REGISTER_SQL) over the counters migration 0477 adds; these tests fire N at once, one
   connection each, with the counter one below its limit, and exactly one may pass.
   Migrations 0474, 0476 and 0477 are applied as files (0477 twice: it must re-run). SKIPPED without TEST_DATABASE_URL,
   which must be a throwaway database: this drops schema public. Synthetic data only. */

const url = process.env.TEST_DATABASE_URL ?? "";
const describePg = url ? describe : describe.skip;
const N = 30;
let sql: Sql;
const DB = () => d1Compat(() => sql) as never;
const migration = (name: string) => readFileSync(resolve(__dirname, `../../../migrations-pg/${name}`), "utf8");

describePg("AI connector limits on real Postgres", () => {
  beforeAll(async () => {
    sql = postgres(url, { max: N, prepare: false, fetch_types: false, onnotice: () => {} });
    await sql.unsafe(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'scm_engine') then create role scm_engine; end if;
        if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
      end $$;
      drop schema if exists public cascade; create schema public; grant usage, create on schema public to scm_engine;
      create schema if not exists extensions;
    `);
    for (const f of ["0474_dream_crafter_ai_connector.sql", "0476_dream_crafter_ai_write_actions.sql", "0477_mcp_atomic_rate_counts.sql", "0477_mcp_atomic_rate_counts.sql"]) {
      await sql.begin((tx) => tx.unsafe(migration(f)));
    }
  });
  afterAll(async () => { await sql?.end(); });
  beforeEach(async () => {
    await sql`truncate mcp_call_counts, mcp_register_counts, mcp_oauth_clients`;
  });

  const T = Date.parse("2026-12-14T03:04:05Z");

  test("0477 tables are scm_engine's and closed to every other role", async () => {
    const rows = await sql`select c.relname, pg_get_userbyid(c.relowner) as owner, c.relrowsecurity as rls from pg_class c where c.relname in ('mcp_call_counts', 'mcp_register_counts') order by 1`;
    expect(rows.map((r) => [r.relname, r.owner, r.rls])).toEqual([["mcp_call_counts", "scm_engine", true], ["mcp_register_counts", "scm_engine", true]]);
  });

  test(`${N} parallel calls at the minute limit - 1: exactly one runs`, async () => {
    await sql`insert into mcp_call_counts values (7, ${rateMinute(T)}, ${RATE_PER_MINUTE - 1}, ${rateDay(T)}, 10)`;
    const answers = await Promise.all(Array.from({ length: N }, () => rateLimitRefusal(DB(), 7, T)));
    expect(answers.filter((a) => a === null)).toHaveLength(1);
    expect(answers.filter((a) => a?.note === "rate limited")).toHaveLength(N - 1);
    const [row] = await sql`select minute_n, day_n from mcp_call_counts where user_id = 7`;
    expect([row.minute_n, row.day_n]).toEqual([RATE_PER_MINUTE, 11]);
  });

  test(`${N} parallel calls at the daily limit - 1: exactly one runs`, async () => {
    await sql`insert into mcp_call_counts values (7, ${rateMinute(T - 120_000)}, 0, ${rateDay(T)}, ${RATE_PER_DAY - 1})`;
    const answers = await Promise.all(Array.from({ length: N }, () => rateLimitRefusal(DB(), 7, T)));
    expect(answers.filter((a) => a === null)).toHaveLength(1);
    expect(answers.filter((a) => a !== null).every((a) => a?.message.startsWith("Daily limit"))).toBe(true);
  });

  test(`${N} parallel first calls of a person: all ${N} run and all ${N} are counted`, async () => {
    const answers = await Promise.all(Array.from({ length: N }, () => rateLimitRefusal(DB(), 8, T)));
    expect(answers.every((a) => a === null)).toBe(true);
    const [row] = await sql`select minute_n, day_n from mcp_call_counts where user_id = 8`;
    expect([row.minute_n, row.day_n]).toEqual([N, N]);
  });

  test(`${N} parallel registrations from one address at its limit - 1: exactly one client is stored`, async () => {
    await sql`insert into mcp_register_counts values ('ip:203.0.113.7', ${registerHour(T)}, ${REGISTER_PER_IP - 1})`;
    const answers = await Promise.all(Array.from({ length: N }, () => registerClient(DB(), "ZZTEST app", ["https://claude.ai/api/mcp/auth_callback"], "203.0.113.7", T)));
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers.filter((a) => !a.ok && a.status === 429 && a.message.includes("this address"))).toHaveLength(N - 1);
    const [c] = await sql`select count(*)::int as n, min(registered_ip) as ip from mcp_oauth_clients`;
    expect([c.n, c.ip]).toEqual([1, "203.0.113.7"]);
  });

  test(`${N} parallel registrations from ${N} addresses at the overall limit - 1: exactly one client is stored`, async () => {
    await sql`insert into mcp_register_counts values ('all', ${registerHour(T)}, ${REGISTER_GLOBAL - 1})`;
    const answers = await Promise.all(Array.from({ length: N }, (_, i) => registerClient(DB(), "ZZTEST app", ["https://claude.ai/api/mcp/auth_callback"], `198.51.100.${i + 1}`, T)));
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers.filter((a) => !a.ok && a.message === "Too many app registrations just now. Try again later.")).toHaveLength(N - 1);
    const [c] = await sql`select count(*)::int as n from mcp_oauth_clients`;
    expect(c.n).toBe(1);
  });

  test("a new hour starts the counts again", async () => {
    await sql`insert into mcp_register_counts values ('ip:203.0.113.7', ${registerHour(T)}, ${REGISTER_PER_IP})`;
    expect(await registerClient(DB(), "ZZTEST app", ["http://localhost:4100/cb"], "203.0.113.7", T)).toMatchObject({ ok: false, status: 429 });
    expect(await registerClient(DB(), "ZZTEST app", ["http://localhost:4100/cb"], "203.0.113.7", T + 3600_000)).toMatchObject({ ok: true });
  });
});
