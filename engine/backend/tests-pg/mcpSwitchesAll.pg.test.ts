import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres, { type Sql } from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { d1Compat } from "../src/db/d1-compat";
import { HIGH_SWITCH, MAIN_SWITCH, moduleSwitch } from "../src/conts/mcp/write/flow";
import { SWITCH_KEYS, readSwitchHistory, setActionSwitches } from "../src/conts/mcp/write-conts/switches";
import { readSwitches } from "../src/conts/mcp/write-conts/adapter";

/* The AI action switches (owner, 14 Dec 2026: Turn all on / off), on real Postgres through the engine's D1 adapter:
   the switches and their audit_events rows are ONE statement (a failing audit insert leaves every switch as it was),
   `expected` gates the change (none, or exactly the listed ones), nothing to change writes nothing, N admins at once
   change each switch once, and migration 0486 sets the main switch on only when a module switch is already on.
   SKIPPED without TEST_DATABASE_URL, which must be a throwaway database: this drops schema public. Synthetic data only. */

const url = process.env.TEST_DATABASE_URL ?? "";
const describePg = url ? describe : describe.skip;
const N = 12;
let sql: Sql;
const DB = () => d1Compat(() => sql) as never;
const ACTOR = { id: 7, email: "zztest.admin@example.invalid", ip: null, requestId: null };
const migration = (name: string) => readFileSync(resolve(__dirname, `../../../migrations-pg/${name}`), "utf8");
const sorted = (keys: readonly string[]) => [...keys].sort();
const onKeys = async () => sorted([...(await readSwitches(DB()))]);
const auditKeys = async () => sorted((await sql`select entity_id from audit_events where action = 'settings.ai_connector_write'`).map((r) => String(r.entity_id)));

describePg("AI action switches on real Postgres", () => {
  beforeAll(async () => {
    sql = postgres(url, { max: N, prepare: false, fetch_types: false, onnotice: () => {} });
    await sql.unsafe(`
      drop schema if exists public cascade; create schema public; create schema if not exists extensions;
      create table public.app_settings (key text primary key, value text, updated_at text, updated_by bigint);
      create sequence public.audit_events_id_seq;
      create table public.audit_events (id integer default nextval('audit_events_id_seq') not null primary key, created_at timestamptz default now() not null,
        actor_id integer, actor_email text, action text not null, entity_type text, entity_id text, summary text, meta text, ip text, request_id text);
      create table public.users (id bigint primary key, email text not null, name text);
      insert into public.users (id, email, name) values (7, 'zztest.admin@example.invalid', 'ZZTEST Admin');
    `);
  });
  afterAll(async () => { await sql?.end(); });
  beforeEach(async () => {
    await sql`drop trigger if exists zz_fail_audit on audit_events`;
    await sql`truncate app_settings, audit_events`;
  });

  const set = (keys: readonly string[], enabled: boolean, expected: readonly string[] | null, note: string | null = "Turn all on") =>
    setActionSwitches(DB(), { keys, enabled, expected, actor: ACTOR, note });

  test("turn all on: every switch and one audit row each, in one statement", async () => {
    await sql`insert into app_settings (key, value) values (${moduleSwitch("sales")}, '{"value":true}')`;
    const expected = SWITCH_KEYS.filter((k) => k !== moduleSwitch("sales"));
    const r = await set(SWITCH_KEYS, true, expected);
    expect(r.matches).toBe(true);
    expect(sorted(r.changed)).toEqual(sorted(expected));
    expect(await onKeys()).toEqual(sorted(SWITCH_KEYS));
    expect(await auditKeys()).toEqual(sorted(expected));
    const row = (await sql`select actor_id, meta from audit_events where entity_id = ${HIGH_SWITCH}`)[0];
    expect(row.actor_id).toBe(7);
    expect(JSON.parse(String(row.meta))).toEqual({ key: HIGH_SWITCH, value: true, before: false, note: "Turn all on" });
  });

  test("idempotent: nothing to change writes no row", async () => {
    await set(SWITCH_KEYS, true, null);
    await sql`truncate audit_events`;
    const r = await set(SWITCH_KEYS, true, []);
    expect([r.matches, r.changed]).toEqual([true, []]);
    expect(await auditKeys()).toEqual([]);
  });

  test("expected mismatch: nothing changes", async () => {
    await sql`insert into app_settings (key, value) values (${HIGH_SWITCH}, '{"value":true}')`;
    const r = await set(SWITCH_KEYS, true, SWITCH_KEYS);
    expect(r.matches).toBe(false);
    expect(sorted(r.wouldChange)).toEqual(sorted(SWITCH_KEYS.filter((k) => k !== HIGH_SWITCH)));
    expect(await onKeys()).toEqual([HIGH_SWITCH]);
    expect(await auditKeys()).toEqual([]);
  });

  test("a failing audit insert leaves every switch unchanged (Turn all and the single switch)", async () => {
    await sql.unsafe(`create or replace function zz_fail() returns trigger language plpgsql as $$ begin raise exception 'zz audit refused'; end $$;
      create trigger zz_fail_audit before insert on audit_events for each row execute function zz_fail();`);
    await expect(set(SWITCH_KEYS, true, SWITCH_KEYS)).rejects.toThrow(/zz audit refused/);
    await expect(set([MAIN_SWITCH], true, null, null)).rejects.toThrow(/zz audit refused/);
    expect(await onKeys()).toEqual([]);
    expect(await auditKeys()).toEqual([]);
  });

  test(`${N} admins turn all on at once: each switch changes once, one audit row each`, async () => {
    const results = await Promise.all(Array.from({ length: N }, () => set(SWITCH_KEYS, true, null)));
    expect(results.flatMap((r) => r.changed).length).toBe(SWITCH_KEYS.length);
    expect(await auditKeys()).toEqual(sorted(SWITCH_KEYS));
  });

  test("Change history reads the rows newest first, with the person's name", async () => {
    await set([HIGH_SWITCH], true, null, null);
    await set([HIGH_SWITCH], false, null, "Turn all off");
    const h = await readSwitchHistory(DB(), 1);
    expect([h.total, h.pageSize]).toEqual([2, 25]);
    expect(h.changes.map((c) => [c.name, c.by, c.before, c.after, c.note])).toEqual([
      ["High-risk actions", "ZZTEST Admin", true, false, "Turn all off"],
      ["High-risk actions", "ZZTEST Admin", false, true, ""],
    ]);
  });

  test(`${N} admins turn all on at once, each with the full expected list: one wins, the rest get no change, none fail`, async () => {
    // Rounds alternate a missing row and an off row per switch; locks are taken in key order, so there is no deadlock.
    for (let round = 0; round < 10; round++) {
      await sql`truncate app_settings, audit_events`;
      if (round % 2) for (const k of SWITCH_KEYS) await sql`insert into app_settings (key, value) values (${k}, '{"value":false}')`;
      const results = await Promise.all(Array.from({ length: N }, () => set(SWITCH_KEYS, true, SWITCH_KEYS)));
      expect(results.filter((r) => r.matches).length).toBe(1);
      expect(await auditKeys()).toEqual(sorted(SWITCH_KEYS));
      expect(await onKeys()).toEqual(sorted(SWITCH_KEYS));
    }
  });

  const migrate = () => sql.begin((tx) => tx.unsafe(migration("0486_dream_crafter_ai_main_switch.sql")));

  test("migration 0486: main switch on only when a module switch is already on; re-runs change nothing", async () => {
    await sql`insert into app_settings (key, value) values (${moduleSwitch("renovation")}, '{"value":true}')`;
    await migrate();
    await migrate();
    expect(await onKeys()).toEqual(sorted([MAIN_SWITCH, moduleSwitch("renovation")]));
    expect(await auditKeys()).toEqual([MAIN_SWITCH]);
    // An admin's later "off" is kept on a re-run.
    await set([MAIN_SWITCH], false, null, null);
    await migrate();
    expect(await onKeys()).toEqual([moduleSwitch("renovation")]);
  });

  test("migration 0486: every switch off on the first run writes main off, so a module turned on later never turns it on", async () => {
    await migrate();
    expect(await onKeys()).toEqual([]);
    expect((await sql`select value from app_settings where key = ${MAIN_SWITCH}`).map((r) => r.value)).toEqual(['{"value":false}']);
    expect(await auditKeys()).toEqual([]);
    await set([moduleSwitch("renovation")], true, null, null);
    await migrate();
    expect(await onKeys()).toEqual([moduleSwitch("renovation")]);
    expect(await auditKeys()).toEqual([moduleSwitch("renovation")]);
  });

  test("migration 0486: the Change history index exists", async () => {
    await migrate();
    expect((await sql`select indexdef from pg_indexes where indexname = 'audit_events_ai_switch_idx'`).length).toBe(1);
  });
});
