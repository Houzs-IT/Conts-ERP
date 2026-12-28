import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { d1Compat } from "../src/db/d1-compat";
import { clearOldQuestions, feedbackStore, logCall } from "../src/conts/mcp/store";

/* Phase 2 (16 Dec 2026): migration 0537 (the call log's four new fields, mcp_feedback) and the store SQL that writes
   them, on real Postgres through the engine's D1 adapter. 0474 and 0537 are applied as files (0537 twice: it must
   re-run). SKIPPED without TEST_DATABASE_URL, which must be a throwaway database: this drops schema public. Synthetic
   data only. */

const url = process.env.TEST_DATABASE_URL ?? "";
const describePg = url ? describe : describe.skip;
let sql: Sql;
const DB = () => d1Compat(() => sql) as never;
const migration = (name: string) => readFileSync(resolve(__dirname, `../../../migrations-pg/${name}`), "utf8");

describePg("AI connector wrong-answer reports on real Postgres", () => {
  beforeAll(async () => {
    sql = postgres(url, { max: 4, prepare: false, fetch_types: false, onnotice: () => {} });
    await sql.unsafe(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'scm_engine') then create role scm_engine; end if;
        if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
      end $$;
      drop schema if exists public cascade; create schema public; grant usage, create on schema public to scm_engine;
      create schema if not exists extensions;
    `);
    for (const f of ["0474_dream_crafter_ai_connector.sql", "0537_mcp_feedback_engine.sql", "0537_mcp_feedback_engine.sql"]) {
      await sql.begin((tx) => tx.unsafe(migration(f)));
    }
  });
  afterAll(async () => {
    await sql?.end();
  });

  test("mcp_feedback is scm_engine's and closed to every other role", async () => {
    const rows = await sql`select pg_get_userbyid(c.relowner) as owner, c.relrowsecurity as rls from pg_class c where c.relname = 'mcp_feedback'`;
    expect(rows.map((r) => [r.owner, r.rls])).toEqual([["scm_engine", true]]);
  });

  test("logCall writes the new fields; metric ids as text[]", async () => {
    await logCall(DB(), { tokenId: "t", userId: 42, clientId: "c", tool: "search", target: "search:x", status: 200, ok: true, note: "", ms: 3, questionRedacted: "Tan [number]", metricIds: ["po_open_total", "grn_late"], errorClass: null, clientVersion: "Claude-User/1.0" });
    await logCall(DB(), { tokenId: "t", userId: 42, clientId: "c", tool: "whoami", target: "", status: 429, ok: false, note: "rate limited", ms: 1, errorClass: "rate_limited" });
    // array_to_string: this client reads arrays as text (fetch_types off); the column itself is text[].
    const rows = await sql`select tool, question_redacted, array_to_string(metric_ids, '|') as metric_ids, pg_typeof(metric_ids)::text as t, error_class, client_version from mcp_calls order by tool`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { tool: "search", question_redacted: "Tan [number]", metric_ids: "po_open_total|grn_late", t: "text[]", error_class: null, client_version: "Claude-User/1.0" },
      { tool: "whoami", question_redacted: null, metric_ids: null, t: "text[]", error_class: "rate_limited", client_version: null },
    ]);
  });

  test("feedbackStore counts, finds a filed report and inserts", async () => {
    const now = Date.parse("2026-12-16T03:00:00Z");
    const s = feedbackStore(DB(), () => now);
    const row = { id: "f1", callId: null, kind: "wrong_number" as const, metricId: "po_open_total", mcpValue: "1", staffValue: "2", staffId: "42", idempotencyKey: "k1", hubTicketCode: "CONTS-1", status: "filed" as const, questionRedacted: "q" };
    await s.insert(row);
    await s.insert({ ...row, id: "f2", idempotencyKey: "k2", hubTicketCode: null, status: "hub_failed" });
    expect(await s.countRecent("42")).toBe(2);
    expect(await s.countRecent("7")).toBe(0);
    expect(await s.findFiled("k1")).toEqual({ hubTicketCode: "CONTS-1" });
    expect(await s.findFiled("k2")).toBeNull();
  });

  test("the 180-day clear empties only old question text and deletes no row", async () => {
    const now = Date.parse("2026-12-16T03:00:00Z");
    await sql`insert into mcp_calls (id, user_id, tool, ok, created_at, question_redacted) values
      ('old', 42, 'search', 1, ${new Date(now - 200 * 86_400_000).toISOString()}, 'old q'),
      ('new', 42, 'search', 1, ${new Date(now - 10 * 86_400_000).toISOString()}, 'new q')`;
    const before = (await sql`select count(*)::int as n from mcp_calls`)[0].n;
    expect(await clearOldQuestions(DB(), 180, now + 10 * 3600_000)).toBe(1);
    const rows = await sql`select id, question_redacted from mcp_calls where id in ('old', 'new') order by id`;
    expect(rows.map((r) => [r.id, r.question_redacted])).toEqual([["new", "new q"], ["old", null]]);
    expect((await sql`select count(*)::int as n from mcp_calls`)[0].n).toBe(before);
    expect(await clearOldQuestions(DB(), 180, now + 10 * 3600_000 + 60_000)).toBe(0); // at most once an hour
  });
});
