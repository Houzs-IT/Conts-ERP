// The confirm-first write flow, end to end, against a stand-in app: an in-memory SQLite copy of mcp_pending_actions
// (migrations-pg/0475's columns) and a fake engine whose "middleware" checks the write permit exactly as
// middleware/auth.ts does and whose "route" checks its own permission and company. Synthetic data only (ZZTEST*).
import Database from "better-sqlite3";
import { beforeEach, describe, expect, test } from "vitest";
import { confirmAction, cancelAction, HIGH_SWITCH, listWriteActions, moduleSwitch, proposeChange } from "../src/conts/mcp/write/flow";
import { DAILY_WRITE_LIMIT } from "../src/conts/mcp/write/limits";
import { sha256Hex, takeWritePermit, writePermitDecision } from "../src/conts/mcp/write/permit";
import type { CatalogEntry, WriteAdapter, WriteAuditRow, WriteDb, WritePerson } from "../src/conts/mcp/write/types";
import { callWriteTool, writeToolDefs } from "../src/conts/mcp/write/tools";

const DDL = `CREATE TABLE mcp_pending_actions (
  id text primary key, user_id bigint not null, token_id text, client_id text, action_id text not null,
  tier text not null check (tier in ('normal','high')), method text not null, path text not null, body text,
  before_json text, before_hash text not null default '', summary text, phrase text, phrase_shown_at text,
  created_at text not null, expires_at text not null, used_at text, outcome text, status integer, note text)`;

function sqliteDb(): WriteDb & { raw: Database.Database } {
  const raw = new Database(":memory:");
  raw.exec(DDL);
  return {
    raw,
    prepare(sql: string) {
      const st = raw.prepare(sql);
      return {
        bind: (...v: unknown[]) => ({
          first: async <T,>() => ((st.reader ? st.get(...(v as never[])) : (st.run(...(v as never[])), undefined)) ?? null) as T | null,
          run: async () => st.run(...(v as never[])),
          all: async <T,>() => ({ results: st.all(...(v as never[])) as T[] }),
        }),
      };
    },
  };
}

type Person = WritePerson & { company: number; perms: string[] };
const ALICE: Person = { id: 1, name: "ZZTEST Alice", email: "zztest.alice@example.invalid", company: 1, perms: ["projects.write"] };
const BOB: Person = { id: 2, name: "ZZTEST Bob", email: "zztest.bob@example.invalid", company: 1, perms: [] };
const CAROL: Person = { id: 3, name: "ZZTEST Carol", email: "zztest.carol@example.invalid", company: 2, perms: ["projects.write"] };

const entry = (over: Partial<CatalogEntry>): CatalogEntry => ({
  id: "x",
  method: "PATCH",
  path: "/api/zz/:id",
  module: "renovation",
  tier: "normal",
  summary: "Update a ZZTEST record",
  permission: "projects.write",
  gates: [{ kind: "perm", any: ["projects.write"] }],
  body: { keys: ["note"], strict: true },
  read: "/api/zz/:id",
  ...over,
});
const CATALOG: CatalogEntry[] = [
  entry({ id: "zz_note_patch" }),
  entry({ id: "zz_delete", method: "DELETE", path: "/api/zz/:id", tier: "high", body: { keys: [], strict: true } }),
  entry({ id: "zz_login", method: "POST", path: "/api/auth/login", tier: "excluded", reason: "sign-in", read: null }),
];

let db: ReturnType<typeof sqliteDb>;
let records: Map<string, { company: number; note: string; updated_at: string }>;
let switches: Set<string>;
let audits: WriteAuditRow[];
let writes: number;
let now: number;

function adapter(): WriteAdapter<Person> {
  return {
    systemName: "ZZTEST ERP",
    catalog: CATALOG,
    modules: { renovation: "Renovation projects" },
    wrappers: [{ name: "zz_add_note", title: "Note a ZZTEST record", description: "Sets the note.", actionId: "zz_note_patch", params: { id: { type: "string", description: "id", required: true, pathParam: "id" }, note: { type: "string", description: "note", required: true, bodyKey: "note" } } }],
    db,
    switchesOn: async (keys) => new Set(keys.filter((k) => switches.has(k))),
    personMay: (p, gates) => gates.every((g) => g.kind !== "perm" || g.any.some((x) => p.perms.includes(x))),
    async readAs(p, path) {
      const r = records.get(path.split("/").pop()!);
      if (!r || r.company !== p.company) return { ok: false, status: 404, message: "not_found" };
      return { ok: true, status: 200, value: { record: { ...r } } };
    },
    // The stand-in engine: the sign-in gate's permit check, then the route's own permission and company checks.
    async invoke(p, call) {
      const decision = writePermitDecision({ method: call.method, path: call.path, innerOk: true, permit: takeWritePermit(call.permitId), userId: p.id, bodyHash: await sha256Hex(call.body ?? ""), now });
      if (decision !== "write") return { status: 403, value: { error: "not confirmed" } };
      if (!p.perms.includes("projects.write")) return { status: 403, value: { error: "You don't have permission to do that." } };
      const id = call.path.split("/").pop()!;
      const r = records.get(id);
      if (!r || r.company !== p.company) return { status: 404, value: { error: "not_found" } };
      writes += 1;
      if (call.method === "DELETE") records.delete(id);
      else records.set(id, { ...r, note: String(JSON.parse(call.body ?? "{}").note), updated_at: `t${writes}` });
      return { status: 200, value: { ok: true } };
    },
    audit: async (row) => void audits.push(row),
    now: () => now,
  };
}
const caller = (person: Person) => ({ person, tokenId: "tok_zz", clientId: "cl_zz" });
const cid = (v: Record<string, unknown>) => String(v.confirmationId);

beforeEach(() => {
  db = sqliteDb();
  records = new Map([
    ["ZZTEST1", { company: 1, note: "old", updated_at: "t0" }],
    ["ZZTEST2", { company: 2, note: "other company", updated_at: "t0" }],
  ]);
  switches = new Set([moduleSwitch("renovation")]);
  audits = [];
  writes = 0;
  now = Date.parse("2026-12-13T08:00:00Z");
});

describe("switches", () => {
  test("module switch off -> propose refused, naming the switch", async () => {
    switches.clear();
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    expect(r.ok).toBe(false);
    expect(String(r.value.refused)).toContain("mcp.write.renovation");
  });
  test("high tier needs the high switch too", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_delete", target: "ZZTEST1" });
    expect(r.ok).toBe(false);
    expect(String(r.value.refused)).toContain(HIGH_SWITCH);
  });
  test("an excluded route is never proposed", async () => {
    switches.add(HIGH_SWITCH);
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_login", changes: {} });
    expect(r.ok).toBe(false);
    expect(String(r.value.refused)).toContain("never available");
  });
});

describe("normal tier", () => {
  test("propose writes nothing; confirm runs once; the same id again is refused", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    expect(p.ok).toBe(true);
    expect(p.value.changes).toEqual([{ field: "note", before: "old", after: "new" }]);
    expect(writes).toBe(0);
    expect(records.get("ZZTEST1")!.note).toBe("old");
    const c1 = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    expect(c1.ok).toBe(true);
    expect(writes).toBe(1);
    expect(records.get("ZZTEST1")!.note).toBe("new");
    const c2 = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    expect(c2.ok).toBe(false);
    expect(writes).toBe(1);
  });
  test("audit row: the person, before, after, via ai_connector", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    expect(audits).toHaveLength(1);
    const a = audits[0];
    expect(a.via).toBe("ai_connector");
    expect(a.personId).toBe(ALICE.id);
    expect(a.confirmationId).toBe(cid(p.value));
    expect(a.actionId).toBe("zz_note_patch");
    expect((a.before as { record: { note: string } }).record.note).toBe("old");
    expect((a.after as { record: { note: string } }).record.note).toBe("new");
  });
  test("stale: the record changed since the proposal -> refused, nothing written", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    records.set("ZZTEST1", { company: 1, note: "edited by a colleague", updated_at: "t9" });
    const c = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    expect(c.ok).toBe(false);
    expect(c.note).toBe("stale");
    expect(writes).toBe(0);
  });
  test("another company's record is refused at propose", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST2", changes: { note: "x" } });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(404);
  });
  test("a person without the permission is refused (list filter, and the route's own check)", async () => {
    const ad = adapter();
    const r = await proposeChange(ad, caller(BOB), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "x" } });
    expect(r.ok).toBe(false);
    // Even if the advisory check let them through, the route itself refuses at confirm.
    const lenient = { ...ad, personMay: () => true };
    const p = await proposeChange(lenient, caller(BOB), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "x" } });
    const c = await confirmAction(lenient, caller(BOB), { confirmationId: cid(p.value) });
    expect(c.ok).toBe(false);
    expect(c.status).toBe(403);
    expect(records.get("ZZTEST1")!.note).toBe("old");
    expect(audits[0].ok).toBe(false);
  });
  test("security review 13: a route's 5xx reaches the AI app as generic text", async () => {
    const ad = adapter();
    const failing = { ...ad, invoke: async () => ({ status: 500, value: { error: 'relation "scm.zz" does not exist at query (pg.ts:41)' } }) };
    const p = await proposeChange(failing, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    const c = await confirmAction(failing, caller(ALICE), { confirmationId: cid(p.value) });
    expect(c.ok).toBe(false);
    expect(JSON.stringify(c.value)).not.toMatch(/relation|pg\.ts/);
    expect(String(c.value.refused)).toContain("something went wrong on the server");
  });
  test("someone else's confirmationId reads as not found", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    const c = await confirmAction(ad, caller(CAROL), { confirmationId: cid(p.value) });
    expect(c.status).toBe(404);
    expect(writes).toBe(0);
  });
  test("strict bodies: a field the action does not take is refused", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "x", status: "VOID" } });
    expect(r.ok).toBe(false);
  });
  test("a lapsed proposal is refused", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    now += 11 * 60_000;
    const c = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    expect(c.status).toBe(410);
    expect(writes).toBe(0);
  });
  test("cancel_action: the proposal can no longer be confirmed", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    expect((await cancelAction(ad, caller(ALICE), { confirmationId: cid(p.value) })).ok).toBe(true);
    expect((await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) })).ok).toBe(false);
    expect(writes).toBe(0);
  });
  test("daily limit hit -> refused", async () => {
    const ad = adapter();
    for (let i = 0; i < DAILY_WRITE_LIMIT.normal; i++) {
      const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: `n${i}` } });
      expect((await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) })).ok).toBe(true);
    }
    const r = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "one more" } });
    expect(r.status).toBe(429);
    expect(writes).toBe(DAILY_WRITE_LIMIT.normal);
  });
});

describe("high tier", () => {
  beforeEach(() => switches.add(HIGH_SWITCH));
  test("first confirm does not write; a wrong phrase is refused; the right phrase runs", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_delete", target: "ZZTEST1" });
    expect(p.ok).toBe(true);
    expect(p.value.changes).toEqual([{ field: "(record)", before: "exists", after: "deleted" }]);
    expect(JSON.stringify(p.value)).not.toContain("DELETE ZZ ZZTEST1");
    const first = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    expect(first.value.secondConfirmationNeeded).toBe(true);
    expect(first.value.phrase).toBe("DELETE ZZ ZZTEST1");
    expect(writes).toBe(0);
    const wrong = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value), second_confirmation: "DELETE ZZ ZZTEST9" });
    expect(wrong.ok).toBe(false);
    expect(writes).toBe(0);
    const right = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value), second_confirmation: "delete zz zztest1" });
    expect(right.ok).toBe(true);
    expect(writes).toBe(1);
    expect(records.has("ZZTEST1")).toBe(false);
    expect(audits[0].after).toBe("deleted");
  });
  test("the phrase given before the first confirm showed it does not run the write", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_delete", target: "ZZTEST1" });
    const r = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value), second_confirmation: "DELETE ZZ ZZTEST1" });
    expect(r.value.secondConfirmationNeeded).toBe(true);
    expect(writes).toBe(0);
  });
});

describe("write fence", () => {
  test("no permit, a permit for another path or body, or a used permit: refused", async () => {
    const base = { method: "PATCH", path: "/api/zz/ZZTEST1", innerOk: true, userId: 1, now: 0 };
    const bodyHash = await sha256Hex('{"note":"a"}');
    expect(writePermitDecision({ ...base, permit: null, bodyHash })).toBe("refuse");
    const p = { userId: 1, method: "PATCH", path: "/api/zz/ZZTEST1", bodyHash, exp: 10 };
    expect(writePermitDecision({ ...base, permit: p, bodyHash })).toBe("write");
    expect(writePermitDecision({ ...base, permit: { ...p, path: "/api/zz/ZZTEST2" }, bodyHash })).toBe("refuse");
    expect(writePermitDecision({ ...base, permit: p, bodyHash: await sha256Hex('{"note":"b"}') })).toBe("refuse");
    expect(writePermitDecision({ ...base, permit: { ...p, userId: 2 }, bodyHash })).toBe("refuse");
    expect(writePermitDecision({ ...base, permit: p, bodyHash, now: 11 })).toBe("refuse");
    expect(writePermitDecision({ ...base, permit: p, bodyHash, innerOk: false })).toBe("refuse");
    expect(writePermitDecision({ ...base, method: "GET", permit: null, bodyHash })).toBe("read");
    expect(takeWritePermit("no-such-permit")).toBeNull();
  });
});

describe("tools", () => {
  test("every tool carries readOnlyHint and destructiveHint; confirm_action is destructive, propose is not", () => {
    const defs = writeToolDefs(adapter());
    for (const d of defs) {
      expect(typeof d.annotations.readOnlyHint).toBe("boolean");
      expect(typeof d.annotations.destructiveHint).toBe("boolean");
    }
    expect(defs.find((d) => d.name === "confirm_action")!.annotations.destructiveHint).toBe(true);
    expect(defs.find((d) => d.name === "propose_change")!.annotations.destructiveHint).toBe(false);
    expect(defs.find((d) => d.name === "list_write_actions")!.annotations.readOnlyHint).toBe(true);
  });
  test("a quick action is a thin propose_change", async () => {
    const ad = adapter();
    const r = await callWriteTool(ad, caller(ALICE), "zz_add_note", { id: "ZZTEST1", note: "via wrapper" });
    expect(r.ok).toBe(true);
    expect(r.value.action_id).toBe("zz_note_patch");
    expect(writes).toBe(0);
  });
  test("list_write_actions shows only what the person may do", async () => {
    const ad = adapter();
    const mine = await listWriteActions(ad, caller(ALICE), "renovation");
    const none = await listWriteActions(ad, caller(BOB), "renovation");
    expect((mine.value.actions as unknown[]).length).toBe(2);
    expect((none.value.actions as unknown[]).length).toBe(0);
  });
});
