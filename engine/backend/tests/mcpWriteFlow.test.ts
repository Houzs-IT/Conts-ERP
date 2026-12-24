// The confirm-first write flow, end to end, against a stand-in app: an in-memory SQLite copy of mcp_pending_actions
// (migrations-pg/0476's columns) and a fake engine whose "middleware" checks the write permit exactly as
// middleware/auth.ts does and whose "route" checks its own permission and company. Synthetic data only (ZZTEST*).
import Database from "better-sqlite3";
import { beforeEach, describe, expect, test } from "vitest";
import { approveInApp, confirmAction, cancelAction, HIGH_SWITCH, MAIN_SWITCH, listAwaitingApprovals, listWriteActions, MAX_VALUE_CHARS, moduleSwitch, offered, proposeChange, rejectInApp } from "../src/conts/mcp/write/flow";
import { reserveDailyPlace } from "../src/conts/mcp/write/store";
import { DAILY_WRITE_LIMIT } from "../src/conts/mcp/write/limits";
import { sha256Hex, takeWritePermit, writePermitDecision } from "../src/conts/mcp/write/permit";
import type { CatalogEntry, WriteAdapter, WriteAuditRow, WriteDb, WritePerson } from "../src/conts/mcp/write/types";
import { callWriteTool, writeToolDefs } from "../src/conts/mcp/write/tools";

const DDL = `CREATE TABLE mcp_pending_actions (
  id text primary key, user_id bigint not null, token_id text, client_id text, action_id text not null,
  tier text not null check (tier in ('normal','high')), method text not null, path text not null, body text,
  before_json text, before_hash text not null default '', summary text, app_name text,
  created_at text not null, expires_at text not null, used_at text, outcome text, status integer, note text,
  awaiting_since text, decided_by bigint, decided_at text);
CREATE TABLE mcp_write_counts (user_id bigint not null, day text not null, tier text not null, n integer not null default 0, primary key (user_id, day, tier))`;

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
  entry({ id: "zz_note_patch_high", tier: "high" }),
  entry({ id: "zz_lines_put", method: "PUT", tier: "high", body: { keys: ["lines"], strict: true }, keepLines: [{ body: "lines", before: "lines", match: "position" }], deleteOnlyWhen: { field: "record.posted", not: [true], why: "this record is posted" } }),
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
    approvalPlace: "ZZTEST ERP > AI actions",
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
      const decision = writePermitDecision({ method: call.method, path: call.path, innerOk: true, permit: takeWritePermit(call.permitId), userId: p.id, bodyHash: await sha256Hex(call.body ?? ""), now, catalog: CATALOG, offered, body: call.body ? JSON.parse(call.body) : undefined });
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
const caller = (person: Person, tokenId = "tok_zz") => ({ person, tokenId, clientId: "cl_zz", appName: "Claude" });
const cid = (v: Record<string, unknown>) => String(v.confirmationId);

beforeEach(() => {
  db = sqliteDb();
  records = new Map([
    ["ZZTEST1", { company: 1, note: "old", updated_at: "t0" }],
    ["ZZTEST2", { company: 2, note: "other company", updated_at: "t0" }],
  ]);
  switches = new Set([MAIN_SWITCH, moduleSwitch("renovation")]);
  audits = [];
  writes = 0;
  now = Date.parse("2026-12-13T08:00:00Z");
});

describe("switches", () => {
  test("main switch off -> propose refused, naming Allow AI actions, whatever the module switch says", async () => {
    switches.delete(MAIN_SWITCH);
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    expect(r.ok).toBe(false);
    expect(String(r.value.refused)).toContain("Allow AI actions");
    expect(String(r.value.refused)).toContain(MAIN_SWITCH);
  });
  test("module switch off -> propose refused, naming the switch", async () => {
    switches.delete(moduleSwitch("renovation"));
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    expect(r.ok).toBe(false);
    expect(String(r.value.refused)).toContain("mcp.write.renovation");
  });
  test("high tier needs the high switch too", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_note_patch_high", target: "ZZTEST1", changes: { note: "new" } });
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
  test("re-review of c86e7181: a body the adapter marks risky is refused on a normal entry, and nothing is stored", async () => {
    const ad = { ...adapter(), normalBodyRefusal: (_e: CatalogEntry, b: Readonly<Record<string, unknown>> | null) => (b && b.note === "ZZTEST customer" ? "ZZTEST refused" : null) };
    const r = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "ZZTEST customer" } });
    expect(r.ok).toBe(false);
    expect(String(r.value.refused)).toContain("ZZTEST refused");
    expect((await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "fine" } })).ok).toBe(true);
  });
  test("propose writes nothing; confirm runs once; the same id again writes nothing more", async () => {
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
    expect(c2.value.alreadyConfirmed).toBe(true);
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
    // Never "nothing was changed": a handler that writes in steps may have saved part of it (drill, 25 Dec 2026).
    expect(String(c.value.refused)).toContain("not known whether the change was made");
    expect(JSON.stringify(c.value)).not.toMatch(/nothing was changed|did not make the change/i);
    expect(JSON.stringify(c.value.recordNow)).toContain("old");
  });
  // An app that lost the reply confirms the same id again (drill, 25 Dec 2026): the first outcome, never a second write.
  test("confirming the same id twice returns what came of the first and writes once", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    expect((await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) })).ok).toBe(true);
    const again = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    expect(again.ok).toBe(true);
    expect(again.value.alreadyConfirmed).toBe(true);
    expect(writes).toBe(1);
    expect((await confirmAction(ad, caller(CAROL), { confirmationId: cid(p.value) })).status).toBe(404);
  });
  test("confirmed twice after a server error: not known, check first, and the server's own text stays inside", async () => {
    const failing = { ...adapter(), invoke: async () => ({ status: 500, value: { error: 'relation "scm.zz" does not exist' } }) };
    const p = await proposeChange(failing, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    await confirmAction(failing, caller(ALICE), { confirmationId: cid(p.value) });
    const again = await confirmAction(failing, caller(ALICE), { confirmationId: cid(p.value) });
    expect(again.ok).toBe(false);
    expect(String(again.value.refused)).toContain("not known whether");
    expect(JSON.stringify(again.value)).not.toContain("relation");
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

describe("security review round 2", () => {
  beforeEach(() => switches.add(HIGH_SWITCH));
  const sendForApproval = async (ad: WriteAdapter<Person>) => {
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch_high", target: "ZZTEST1", changes: { note: "new" } });
    expect(p.ok).toBe(true);
    const c = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    return { p, c, id: cid(p.value) };
  };

  test("A: confirm_action on a high-tier change writes nothing and returns no code, phrase or link", async () => {
    const ad = adapter();
    const { p, c } = await sendForApproval(ad);
    expect(p.value.changes).toMatchObject([{ field: "note", after: "new" }]);
    expect(c.ok).toBe(true);
    expect(c.value.awaitingApproval).toBe(true);
    expect(String(c.value.next)).toContain("ZZTEST ERP > AI actions");
    expect(writes).toBe(0);
    expect(records.has("ZZTEST1")).toBe(true);
    const all = JSON.stringify([p.value, c.value]);
    expect(all).not.toMatch(/phrase|second_confirmation|https?:|code"/i);
    // Calling confirm_action again still writes nothing.
    expect((await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) })).value.awaitingApproval).toBe(true);
    expect(writes).toBe(0);
    expect(writeToolDefs(ad).find((d) => d.name === "confirm_action")!.inputSchema).not.toHaveProperty("properties.second_confirmation");
  });
  test("A: the proposer approves in the app: it runs once (a second click is refused), audited", async () => {
    const ad = adapter();
    const { id } = await sendForApproval(ad);
    const waiting = await listAwaitingApprovals(ad, ALICE);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ id, proposedVia: "Claude", expired: false, changes: [{ field: "note", after: "new" }] });
    const [a1, a2] = await Promise.all([approveInApp(ad, ALICE, id), approveInApp(ad, ALICE, id)]);
    expect([a1.ok, a2.ok].filter(Boolean)).toHaveLength(1);
    expect(writes).toBe(1);
    expect(records.get("ZZTEST1")?.note).toBe("new");
    expect(audits.map((x) => x.event)).toEqual(["awaiting_approval", "approved", "write"]);
    expect(audits[2].approvedInAppAt).not.toBeNull();
    expect(await listAwaitingApprovals(ad, ALICE)).toHaveLength(0);
  });
  test("A: another person cannot approve; reject and expiry never run", async () => {
    const ad = adapter();
    const { id } = await sendForApproval(ad);
    expect((await approveInApp(ad, CAROL, id)).status).toBe(404);
    expect((await approveInApp(ad, BOB, id)).status).toBe(404);
    expect(writes).toBe(0);
    expect((await rejectInApp(ad, ALICE, id)).ok).toBe(true);
    expect((await approveInApp(ad, ALICE, id)).ok).toBe(false);
    expect(writes).toBe(0);
    const second = await sendForApproval(ad);
    now += 24 * 3600_000 + 1;
    const listed = await listAwaitingApprovals(ad, ALICE);
    expect(listed.find((x) => x.id === second.id)?.expired).toBe(true);
    expect((await approveInApp(ad, ALICE, second.id)).status).toBe(410);
    expect(writes).toBe(0);
    expect(audits.map((x) => x.event)).toContain("rejected");
  });
  test("A: a stale 'before' is refused at approval", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch_high", target: "ZZTEST1", changes: { note: "new" } });
    await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    records.set("ZZTEST1", { company: 1, note: "edited by a colleague", updated_at: "t9" });
    const a = await approveInApp(ad, ALICE, cid(p.value));
    expect(a.note).toBe("stale");
    expect(writes).toBe(0);
  });
  test("B: values are shown in full; one too large to show is refused, never cut", async () => {
    const ad = adapter();
    const long = "x".repeat(MAX_VALUE_CHARS - 10);
    const ok = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: long } });
    expect((ok.value.changes as Array<{ after: string }>)[0].after).toBe(long);
    const big = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "y".repeat(MAX_VALUE_CHARS + 1) } });
    expect(big.ok).toBe(false);
    expect(String(big.value.refused)).toContain("in full");
    const bin = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "data:image/png;base64,AAAA" } });
    expect(String(bin.value.refused)).toContain("binary");
  });
  test("C: the daily place is taken in one atomic step; parallel confirms cannot pass the limit", async () => {
    const ad = adapter();
    for (let i = 0; i < DAILY_WRITE_LIMIT.normal - 1; i++) expect(await reserveDailyPlace(db, ALICE.id, "normal", DAILY_WRITE_LIMIT.normal, now)).toBe(true);
    const a = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "a" } });
    const b = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "b" } });
    const [ra, rb] = await Promise.all([confirmAction(ad, caller(ALICE), { confirmationId: cid(a.value) }), confirmAction(ad, caller(ALICE), { confirmationId: cid(b.value) })]);
    expect([ra.status, rb.status].sort()).toEqual([200, 429]);
    expect(writes).toBe(1);
  });
  test("MED: a proposal is bound to the token that made it", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_note_patch", target: "ZZTEST1", changes: { note: "new" } });
    expect((await confirmAction(ad, caller(ALICE, "tok_other"), { confirmationId: cid(p.value) })).status).toBe(404);
    expect((await cancelAction(ad, caller(ALICE, "tok_other"), { confirmationId: cid(p.value) })).ok).toBe(false);
    expect(writes).toBe(0);
    expect((await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) })).ok).toBe(true);
  });
});

describe("write fence", () => {
  test("no permit, a permit for another path or body, or a used permit: refused", async () => {
    const base = { method: "PATCH", path: "/api/zz/ZZTEST1", innerOk: true, userId: 1, now: 0, catalog: CATALOG, offered };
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
    // zz_delete is never offered (no delete, ever): the two notes only.
    // zz_delete is never offered (no delete, ever): the two notes and the lines edit.
    expect((mine.value.actions as unknown[]).length).toBe(3);
    expect((none.value.actions as unknown[]).length).toBe(0);
  });
});

describe("no delete, ever: a whole-record edit keeps every line", () => {
  test("a proposal that sends fewer lines than the record has, or whose lines cannot be read, is refused and nothing is stored", async () => {
    switches.add(HIGH_SWITCH);
    const ad = { ...adapter(), readAs: async () => ({ ok: true as const, status: 200, value: { record: { id: "ZZTEST1", posted: false }, lines: [{ id: 1 }, { id: 2 }] } }) };
    const fewer = await proposeChange(ad, caller(ALICE), { action_id: "zz_lines_put", target: "ZZTEST1", changes: { lines: [{ id: 1 }] } });
    expect(fewer.ok).toBe(false);
    expect(String(fewer.value.refused)).toMatch(/never drops a line/);
    const same = await proposeChange(ad, caller(ALICE), { action_id: "zz_lines_put", target: "ZZTEST1", changes: { lines: [{ id: 1 }, { id: 2 }, { id: 3 }] } });
    expect(same.ok).toBe(true);
    const unread = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_lines_put", target: "ZZTEST1", changes: { lines: [{ id: 1 }] } });
    expect(unread.ok).toBe(false);
    expect(String(unread.value.refused)).toMatch(/could not be read|is posted/);
    expect(writes).toBe(0);
  });
  test("review of #1768: the lines and the state are checked again on the fresh read at approval (a record posted while it waited is refused)", async () => {
    switches.add(HIGH_SWITCH);
    let state: Record<string, unknown> = { record: { id: "ZZTEST1", posted: false }, lines: [{ id: 1 }, { id: 2 }] };
    const base = adapter();
    const ad = { ...base, readAs: async () => ({ ok: true as const, status: 200, value: state }) };
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_lines_put", target: "ZZTEST1", changes: { lines: [{ id: 1 }, { id: 2 }] } });
    expect(p.ok).toBe(true);
    await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    // Posted while it waited for approval: the fingerprint covers "lines" and the version keys, not "posted", so only
    // the re-check sees it.
    state = { record: { id: "ZZTEST1", posted: true }, lines: [{ id: 1 }, { id: 2 }] };
    const a = await approveInApp(ad, ALICE, cid(p.value));
    expect(a.ok).toBe(false);
    expect(JSON.stringify(a)).toMatch(/is posted/);
    expect(writes).toBe(0);
    expect(audits.map((x) => x.event)).toContain("stale");
  });
  test("review of #1768: a list the handler replaces even when it is left out must be sent (required)", async () => {
    const { keepLinesRefusal } = await import("../src/conts/mcp/write/classify");
    const e = { keepLines: [{ body: "targets", before: "allocations", match: "keys" as const, keys: ["id"], beforeKeys: ["docId"], required: true }] };
    const before = { allocations: [{ docId: "D1" }] };
    expect(keepLinesRefusal(e, {}, before)).toMatch(/must be sent/);
    expect(keepLinesRefusal(e, null, before)).toMatch(/must be sent/);
    expect(keepLinesRefusal(e, { targets: [{ id: "D1" }] }, before)).toBeNull();
  });
});
