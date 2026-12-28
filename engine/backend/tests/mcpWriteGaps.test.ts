// The gap closers of the write flow (owner's gap brief, 16 Dec 2026), end to end against a stand-in app: a write whose
// record only a LIST reads (readPick), and a reviewed create (no record before it). The stand-in checks the write permit
// as middleware/auth.ts does and its "routes" check their own permission and company. Synthetic data only (ZZTEST*).
import Database from "better-sqlite3";
import { beforeEach, describe, expect, test } from "vitest";
import { approveInApp, confirmAction, HIGH_SWITCH, listWriteActions, MAIN_SWITCH, moduleSwitch, offered, pickFromList, proposeChange } from "../src/conts/mcp/write/flow";
import { sha256Hex, takeWritePermit, writePermitDecision } from "../src/conts/mcp/write/permit";
import type { CatalogEntry, WriteAdapter, WriteAuditRow, WriteDb, WritePerson } from "../src/conts/mcp/write/types";

const DDL = `CREATE TABLE mcp_pending_actions (
  id text primary key, user_id bigint not null, token_id text, client_id text, action_id text not null,
  tier text not null check (tier in ('normal','high')), method text not null, path text not null, body text,
  before_json text, before_hash text not null default '', summary text, app_name text,
  created_at text not null, expires_at text not null, used_at text, outcome text, status integer, note text,
  awaiting_since text, decided_by bigint, decided_at text);
CREATE TABLE mcp_write_counts (user_id bigint not null, day text not null, tier text not null, n integer not null default 0, primary key (user_id, day, tier))`;

function sqliteDb(): WriteDb {
  const raw = new Database(":memory:");
  raw.exec(DDL);
  return {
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
const ALICE: Person = { id: 11, name: "ZZTEST Alice", email: "zztest.alice@example.invalid", company: 1, perms: ["zz.approve", "zz.create"] };
const BOB: Person = { id: 12, name: "ZZTEST Bob", email: "zztest.bob@example.invalid", company: 1, perms: [] };

const base = { module: "accounting", permission: "zz.approve", read: null } as const;
const CATALOG: CatalogEntry[] = [
  {
    ...base,
    id: "zz_requests_id_approve_post",
    method: "POST",
    path: "/api/zz/requests/:id/approve",
    tier: "high",
    summary: "Approve a ZZTEST request",
    gates: [{ kind: "perm", any: ["zz.approve"] }],
    body: { keys: ["note"], strict: true },
    read: "/api/zz/requests",
    readPick: { field: "id" },
  },
  {
    ...base,
    id: "zz_catalog_uom_patch",
    method: "PATCH",
    path: "/api/zz/catalog/uoms/:code",
    tier: "high",
    summary: "Update a ZZTEST unit",
    gates: [{ kind: "perm", any: ["zz.approve"] }],
    body: { keys: ["label"], strict: true },
    read: "/api/zz/catalog",
    readPick: { field: "code", in: "uoms" },
  },
  {
    ...base,
    id: "zz_requests_post",
    method: "POST",
    path: "/api/zz/requests",
    tier: "high",
    summary: "Create a ZZTEST request",
    permission: "zz.create",
    gates: [{ kind: "perm", any: ["zz.create"] }],
    body: { keys: ["title"], strict: true },
    create: true,
  },
  {
    ...base,
    id: "zz_requests_run_post",
    method: "POST",
    path: "/api/zz/requests/run",
    tier: "high",
    summary: "Run every ZZTEST request",
    gates: [{ kind: "perm", any: ["zz.approve"] }],
    body: { keys: [], strict: true },
  },
];

type Req = { id: string; company: number; status: string; title: string };
let db: WriteDb;
let requests: Req[];
let switches: Set<string>;
let audits: WriteAuditRow[];
let writes: number;
let now: number;

function adapter(): WriteAdapter<Person> {
  return {
    systemName: "ZZTEST ERP",
    approvalPlace: "ZZTEST ERP > AI actions",
    catalog: CATALOG,
    modules: { accounting: "Accounting" },
    wrappers: [],
    db,
    switchesOn: async (keys) => new Set(keys.filter((k) => switches.has(k))),
    personMay: (p, gates) => gates.every((g) => g.kind !== "perm" || g.any.some((x) => p.perms.includes(x))),
    // The list routes answer only the person's company, as scopeToCompany does.
    async readAs(p, path) {
      if (path === "/api/zz/requests") return { ok: true, status: 200, value: { data: requests.filter((r) => r.company === p.company).map((r) => ({ ...r })) } };
      if (path === "/api/zz/catalog") return { ok: true, status: 200, value: { groups: [{ code: "M2", label: "group" }], uoms: [{ code: "M2", label: "square metre" }] } };
      return { ok: false, status: 404, message: "not_found" };
    },
    async invoke(p, call) {
      const decision = writePermitDecision({ method: call.method, path: call.path, innerOk: true, permit: takeWritePermit(call.permitId), userId: p.id, bodyHash: await sha256Hex(call.body ?? ""), now, catalog: CATALOG, offered, body: call.body ? JSON.parse(call.body) : undefined });
      if (decision !== "write") return { status: 403, value: { error: "not confirmed" } };
      const body = call.body ? JSON.parse(call.body) : {};
      if (call.path === "/api/zz/requests") {
        if (!p.perms.includes("zz.create")) return { status: 403, value: { error: "You don't have permission to do that." } };
        writes += 1;
        const r = { id: `ZZTEST${requests.length + 1}`, company: p.company, status: "OPEN", title: String(body.title) };
        requests.push(r);
        return { status: 201, value: { id: r.id } };
      }
      if (!p.perms.includes("zz.approve")) return { status: 403, value: { error: "You don't have permission to do that." } };
      const id = call.path.split("/")[4];
      const r = requests.find((x) => x.id === id && x.company === p.company);
      if (!r) return { status: 404, value: { error: "not_found" } };
      writes += 1;
      r.status = "APPROVED";
      return { status: 200, value: { ok: true } };
    },
    audit: async (row) => void audits.push(row),
    now: () => now,
  };
}
const caller = (person: Person) => ({ person, tokenId: "tok_zz", clientId: "cl_zz", appName: "Claude" });
const cid = (v: Record<string, unknown>) => String(v.confirmationId);

beforeEach(() => {
  db = sqliteDb();
  requests = [
    { id: "ZZTEST1", company: 1, status: "OPEN", title: "first" },
    { id: "ZZTEST2", company: 2, status: "OPEN", title: "other company" },
  ];
  switches = new Set([MAIN_SWITCH, moduleSwitch("accounting"), HIGH_SWITCH]);
  audits = [];
  writes = 0;
  now = Date.parse("2026-12-16T08:00:00Z");
});

describe("pickFromList", () => {
  test("finds the one item by its field, in the list or one level down", () => {
    expect(pickFromList([{ id: 1 }, { id: 2 }], "id", "2")).toEqual({ ok: true, value: { id: 2 } });
    expect(pickFromList({ data: [{ code: "A" }] }, "code", "A")).toEqual({ ok: true, value: { code: "A" } });
    expect(pickFromList({ x: { rows: [{ id: "q" }] } }, "id", "q")).toEqual({ ok: true, value: { id: "q" } });
  });
  test("none, or more than one, is never a match; a named list is the only one looked in", () => {
    expect(pickFromList({ data: [{ id: 1 }] }, "id", "9").ok).toBe(false);
    expect(pickFromList({ a: [{ code: "M2" }], b: [{ code: "M2" }] }, "code", "M2")).toEqual({ ok: false, why: "more than one record matches" });
    expect(pickFromList({ a: [{ code: "M2", w: 1 }], b: [{ code: "M2", w: 2 }] }, "code", "M2", "b")).toEqual({ ok: true, value: { code: "M2", w: 2 } });
    expect(pickFromList({ a: [{ code: "M2" }] }, "code", "M2", "missing").ok).toBe(false);
  });
});

describe("a high-tier write whose record only a list reads", () => {
  test("offered; propose writes nothing and shows the item as the before", async () => {
    expect(offered(CATALOG[0])).toBe(true);
    const p = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_requests_id_approve_post", target: "ZZTEST1", changes: { note: "ok" } });
    expect(p.ok).toBe(true);
    expect(p.value.tier).toBe("high");
    expect(writes).toBe(0);
    expect(requests[0].status).toBe("OPEN");
    expect(JSON.stringify(p.value)).not.toContain("beforeNote");
  });
  test("the item named in a list of several (readPick.in)", async () => {
    const p = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_catalog_uom_patch", target: "M2", changes: { label: "m2" } });
    expect(p.ok).toBe(true);
    expect(p.value.changes).toEqual([{ field: "label", before: "square metre", after: "m2" }]);
  });
  test("validates: a field the action does not take is refused", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_requests_id_approve_post", target: "ZZTEST1", changes: { status: "VOID" } });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(400);
  });
  test("another company's record is not in the person's list: refused, nothing stored", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_requests_id_approve_post", target: "ZZTEST2", changes: { note: "x" } });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(404);
    expect(writes).toBe(0);
  });
  test("a person without the permission is refused (list filter, and the route's own check at the approval)", async () => {
    expect((await proposeChange(adapter(), caller(BOB), { action_id: "zz_requests_id_approve_post", target: "ZZTEST1", changes: {} })).status).toBe(403);
    const lenient = { ...adapter(), personMay: () => true };
    const p = await proposeChange(lenient, caller(BOB), { action_id: "zz_requests_id_approve_post", target: "ZZTEST1", changes: {} });
    await confirmAction(lenient, caller(BOB), { confirmationId: cid(p.value) });
    const a = await approveInApp(lenient, BOB, cid(p.value));
    expect(a.ok).toBe(false);
    expect(a.status).toBe(403);
    expect(requests[0].status).toBe("OPEN");
  });
  test("confirm sends it for approval; the approval runs once through the route, audited with before and after", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_requests_id_approve_post", target: "ZZTEST1", changes: { note: "ok" } });
    const c = await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    expect(c.value.awaitingApproval).toBe(true);
    expect(writes).toBe(0);
    const a = await approveInApp(ad, ALICE, cid(p.value));
    expect(a.ok).toBe(true);
    expect(writes).toBe(1);
    expect(requests[0].status).toBe("APPROVED");
    const w = audits.find((x) => x.event === "write")!;
    expect(w.via).toBe("ai_connector");
    expect((w.before as Req).status).toBe("OPEN");
    expect((w.after as Req).status).toBe("APPROVED");
    expect((await approveInApp(ad, ALICE, cid(p.value))).ok).toBe(false);
    expect(writes).toBe(1);
  });
  test("stale: the item changed while it waited for approval -> refused, nothing written", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_requests_id_approve_post", target: "ZZTEST1", changes: { note: "ok" } });
    await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) });
    requests[0].status = "REJECTED";
    const a = await approveInApp(ad, ALICE, cid(p.value));
    expect(a.ok).toBe(false);
    expect(a.note).toBe("stale");
    expect(writes).toBe(0);
  });
});

describe("a reviewed create (no record before it)", () => {
  test("a high-tier create is offered with no read; a high-tier non-create with no read is not", async () => {
    expect(offered(CATALOG[2])).toBe(true);
    expect(offered(CATALOG[3])).toBe(false);
    const listed = await listWriteActions(adapter(), caller(ALICE), "accounting");
    const ids = ((listed.value.actions ?? []) as { action_id: string }[]).map((a) => a.action_id);
    expect(ids).toContain("zz_requests_post");
    expect(ids).not.toContain("zz_requests_run_post");
    expect((await proposeChange(adapter(), caller(ALICE), { action_id: "zz_requests_run_post", changes: {} })).ok).toBe(false);
  });
  test("propose shows every field as new and writes nothing; the approval creates it once", async () => {
    const ad = adapter();
    const p = await proposeChange(ad, caller(ALICE), { action_id: "zz_requests_post", changes: { title: "ZZTEST new" } });
    expect(p.ok).toBe(true);
    expect(p.value.kind).toBe("create");
    expect(p.value.changes).toEqual([{ field: "title", before: "(none)", after: "ZZTEST new" }]);
    expect(requests).toHaveLength(2);
    expect((await confirmAction(ad, caller(ALICE), { confirmationId: cid(p.value) })).value.awaitingApproval).toBe(true);
    expect(requests).toHaveLength(2);
    expect((await approveInApp(ad, ALICE, cid(p.value))).ok).toBe(true);
    expect(requests).toHaveLength(3);
    expect(requests[2]).toMatchObject({ company: 1, title: "ZZTEST new" });
  });
  test("switched off -> refused, naming the switch", async () => {
    switches.delete(HIGH_SWITCH);
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_requests_post", changes: { title: "x" } });
    expect(r.ok).toBe(false);
    expect(String(r.value.refused)).toContain('"High-risk changes"');
  });
  test("a person without the permission is refused", async () => {
    const r = await proposeChange(adapter(), caller(BOB), { action_id: "zz_requests_post", changes: { title: "x" } });
    expect(r.status).toBe(403);
  });
});
