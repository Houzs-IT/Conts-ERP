// The gap brief follow-up (16 Dec 2026), end to end against a stand-in app: a bulk action that names its records (each
// one read, shown and checked again at approval), a whole-run action shown through the route's own dry run (run again
// at approval; any difference is stale), and a whole-set replace that must send every field. The stand-in checks the
// write permit as middleware/auth.ts does, and its "routes" check their own permission and company. ZZTEST data only.
import Database from "better-sqlite3";
import { beforeEach, describe, expect, test } from "vitest";
import { approveInApp, confirmAction, HIGH_SWITCH, MAIN_SWITCH, MAX_EACH, moduleSwitch, offered, proposeChange, replaceAllRefusal } from "../src/conts/mcp/write/flow";
import { grantWritePermit, sha256Hex, takeWritePermit, writePermitDecision } from "../src/conts/mcp/write/permit";
import type { CatalogEntry, WriteAdapter, WriteDb, WritePerson } from "../src/conts/mcp/write/types";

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
const ALICE: Person = { id: 21, name: "ZZTEST Alice", email: "zztest.alice@example.invalid", company: 1, perms: ["zz.manage"] };
const BOB: Person = { id: 22, name: "ZZTEST Bob", email: "zztest.bob@example.invalid", company: 1, perms: [] };

const gates = [{ kind: "perm" as const, any: ["zz.manage"] }];
const common = { module: "accounting", permission: "zz.manage", gates, tier: "high" as const, read: null };
const CATALOG: CatalogEntry[] = [
  {
    ...common, id: "zz_cases_bulk_assign_post", method: "POST", path: "/api/zz/cases/bulk/assign", summary: "Assign ZZTEST cases (bulk)",
    body: { keys: ["assigned_to", "ids"], strict: true },
    each: { key: "ids", read: "/api/zz/cases/:id", show: ["no"], idType: "number" },
  },
  {
    ...common, id: "zz_opening_post", method: "POST", path: "/api/zz/opening", summary: "Post ZZTEST opening deposits",
    body: { keys: ["rows"], strict: true }, preview: { flag: "dryRun" },
  },
  {
    ...common, id: "zz_seed_apply_post", method: "POST", path: "/api/zz/seed/apply", summary: "Apply ZZTEST seed",
    body: { keys: ["rows"], strict: true }, preview: { path: "/api/zz/seed/preview" },
  },
  // The apply's preview: a route of its own that is never offered by itself.
  { ...common, id: "zz_seed_preview_post", method: "POST", path: "/api/zz/seed/preview", summary: "Preview ZZTEST seed", body: { keys: ["rows"], strict: true } },
  {
    ...common, id: "zz_settings_put", method: "PUT", path: "/api/zz/settings", summary: "Set ZZTEST alert settings", read: "/api/zz/settings",
    body: { keys: [], strict: false }, replaceAll: { except: ["mayEdit"], nested: ["seller"] },
  },
];

type Case = { id: number; company: number; no: string; assigned_to: number | null; status: string };
let db: WriteDb;
let cases: Case[];
let deposits: { company: number; amount: number }[];
let settings: { minSen: number; hodNotify: boolean; seller: { tin: string; city: string } };
let switches: Set<string>;
let writes: number;
let dryRuns: number;
let calls: string[];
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
    personMay: (p, g) => g.every((x) => x.kind !== "perm" || x.any.some((k) => p.perms.includes(k))),
    // Each case is read alone, the person's company only, as the app's own GET does.
    async readAs(p, path) {
      const m = /^\/api\/zz\/cases\/(\d+)$/.exec(path);
      if (m) {
        const c = cases.find((x) => x.id === Number(m[1]) && x.company === p.company);
        return c ? { ok: true, status: 200, value: { case: { ...c } } } : { ok: false, status: 404, message: "not_found" };
      }
      if (path === "/api/zz/settings") return { ok: true, status: 200, value: { ...settings, seller: { ...settings.seller }, mayEdit: true } };
      return { ok: false, status: 404, message: "not_found" };
    },
    async invoke(p, call) {
      const body = call.body ? (JSON.parse(call.body) as Record<string, unknown>) : {};
      const decision = writePermitDecision({ method: call.method, path: call.path, innerOk: true, permit: takeWritePermit(call.permitId), userId: p.id, bodyHash: await sha256Hex(call.body ?? ""), now, catalog: CATALOG, offered, body });
      if (decision !== "write") return { status: 403, value: { error: "not confirmed" } };
      calls.push(`${call.method} ${call.path}${body.dryRun ? " (dry run)" : ""}`);
      if (!p.perms.includes("zz.manage")) return { status: 403, value: { error: "You don't have permission to do that." } };
      if (call.path === "/api/zz/cases/bulk/assign") {
        const ids = body.ids as number[];
        for (const id of ids) {
          const c = cases.find((x) => x.id === id && x.company === p.company);
          if (c) c.assigned_to = body.assigned_to as number;
        }
        writes += 1;
        return { status: 200, value: { ok: ids.length } };
      }
      if (call.path === "/api/zz/opening" || call.path === "/api/zz/seed/preview" || call.path === "/api/zz/seed/apply") {
        const rows = (body.rows as { amount: number }[] | undefined) ?? [];
        if (rows.some((r) => !(r.amount > 0))) return { status: 409, value: { error: "Every row needs an amount above zero." } };
        // The plan depends on what is posted already: a deposit posted in between changes it.
        const plan = { rows: rows.length, totalSen: rows.reduce((t, r) => t + r.amount, 0), alreadyPosted: deposits.filter((d) => d.company === p.company).length };
        if (body.dryRun === true || call.path === "/api/zz/seed/preview") {
          dryRuns += 1;
          return { status: 200, value: { dryRun: true, ...plan } };
        }
        for (const r of rows) deposits.push({ company: p.company, amount: r.amount });
        writes += 1;
        return { status: 200, value: { ok: true, ...plan } };
      }
      if (call.path === "/api/zz/settings") {
        writes += 1;
        settings = { minSen: Number(body.minSen ?? 0), hodNotify: body.hodNotify === true, seller: { tin: "", city: "", ...(body.seller as object) } };
        return { status: 200, value: settings };
      }
      return { status: 404, value: { error: "not_found" } };
    },
    audit: async () => {},
    now: () => now,
  };
}
const caller = (person: Person) => ({ person, tokenId: "tok_zz", clientId: "cl_zz", appName: "Claude" });
const cid = (v: Record<string, unknown>) => String(v.confirmationId);
async function proposeAndApprove(ad: WriteAdapter<Person>, who: Person, args: Record<string, unknown>, between?: () => void) {
  const p = await proposeChange(ad, caller(who), args);
  expect(p.ok).toBe(true);
  expect((await confirmAction(ad, caller(who), { confirmationId: cid(p.value) })).status).toBe(202);
  between?.();
  return approveInApp(ad, who, cid(p.value));
}

beforeEach(() => {
  db = sqliteDb();
  cases = [
    { id: 1, company: 1, no: "ZZTEST-C1", assigned_to: null, status: "open" },
    { id: 2, company: 1, no: "ZZTEST-C2", assigned_to: 7, status: "open" },
    { id: 3, company: 2, no: "ZZTEST-C3 other company", assigned_to: null, status: "open" },
  ];
  deposits = [];
  settings = { minSen: 100, hodNotify: true, seller: { tin: "ZZTEST-TIN", city: "ZZTEST City" } };
  switches = new Set([MAIN_SWITCH, moduleSwitch("accounting"), HIGH_SWITCH]);
  writes = 0;
  dryRuns = 0;
  calls = [];
  now = Date.parse("2026-12-16T08:00:00Z");
});

describe("bulk action: each record it names", () => {
  const assign = (ids: unknown, to = 9) => ({ action_id: "zz_cases_bulk_assign_post", changes: { ids, assigned_to: to } });

  test("offered with no read of its own; the proposal shows every record as it is now and what it becomes; nothing written", async () => {
    expect(offered(CATALOG[0])).toBe(true);
    const p = await proposeChange(adapter(), caller(ALICE), assign([1, 2]));
    expect(p.ok).toBe(true);
    expect(p.value.changes).toEqual([
      { field: "ids 1", before: { assigned_to: null, no: "ZZTEST-C1", status: "open" }, after: { assigned_to: 9, no: "ZZTEST-C1", status: "open" } },
      { field: "ids 2", before: { assigned_to: 7, no: "ZZTEST-C2", status: "open" }, after: { assigned_to: 9, no: "ZZTEST-C2", status: "open" } },
    ]);
    expect(writes).toBe(0);
    expect(calls).toEqual([]);
  });
  test("validates the list: missing, too long, a record twice, an id of the wrong kind", async () => {
    for (const ids of [undefined, [], Array.from({ length: MAX_EACH + 1 }, (_, i) => i + 1), [1, 1], ["1"]]) {
      const r = await proposeChange(adapter(), caller(ALICE), assign(ids));
      expect(r.ok, JSON.stringify(ids)).toBe(false);
      expect(r.status).toBe(400);
    }
  });
  test("a record of another company is not found: nothing is proposed", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), assign([1, 3]));
    expect(r.ok).toBe(false);
    expect(r.status).toBe(404);
    expect(String(r.value.refused)).toContain("Record 3");
  });
  test("a person without the permission is refused", async () => {
    expect((await proposeChange(adapter(), caller(BOB), assign([1]))).status).toBe(403);
  });
  test("approved in the app: ONE route call with every id, as the person", async () => {
    const a = await proposeAndApprove(adapter(), ALICE, assign([1, 2]));
    expect(a.ok).toBe(true);
    expect(calls).toEqual(["POST /api/zz/cases/bulk/assign"]);
    expect(cases.filter((c) => c.company === 1).map((c) => c.assigned_to)).toEqual([9, 9]);
    expect(cases[2].assigned_to).toBeNull();
  });
  test("stale: one record changed before approval, nothing runs", async () => {
    const a = await proposeAndApprove(adapter(), ALICE, assign([1, 2]), () => { cases[1].status = "closed"; });
    expect(a.ok).toBe(false);
    expect(a.status).toBe(409);
    expect(writes).toBe(0);
    expect(cases[0].assigned_to).toBeNull();
  });
  test("stale: one record moved out of reach before approval, nothing runs", async () => {
    const a = await proposeAndApprove(adapter(), ALICE, assign([1, 2]), () => { cases[1].company = 2; });
    expect(a.status).toBe(409);
    expect(writes).toBe(0);
  });
});

describe("whole-run action: the route's own dry run", () => {
  const opening = (rows: unknown) => ({ action_id: "zz_opening_post", changes: { rows } });

  test("the proposal runs the dry run as the person and shows its answer; nothing written", async () => {
    expect(offered(CATALOG[1])).toBe(true);
    const p = await proposeChange(adapter(), caller(ALICE), opening([{ amount: 500 }, { amount: 250 }]));
    expect(p.ok).toBe(true);
    expect(calls).toEqual(["POST /api/zz/opening (dry run)"]);
    expect(writes).toBe(0);
    const shown = p.value.changes as { field: string; after: unknown }[];
    expect(shown.find((c) => c.field === "what it will do: totalSen")?.after).toBe(750);
    expect(shown.find((c) => c.field === "rows")?.after).toEqual([{ amount: 500 }, { amount: 250 }]);
  });
  test("the dry run's flag is the connector's: an AI app sending it is refused", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_opening_post", changes: { rows: [{ amount: 1 }], dryRun: false } });
    expect(r.status).toBe(400);
    expect(calls).toEqual([]);
  });
  test("validates through the route: a dry run that refuses proposes nothing", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), opening([{ amount: 0 }]));
    expect(r.ok).toBe(false);
    expect(r.status).toBe(409);
    expect(String(r.value.refused)).toContain("amount above zero");
  });
  test("a person without the permission: refused before any call", async () => {
    expect((await proposeChange(adapter(), caller(BOB), opening([{ amount: 1 }]))).status).toBe(403);
    expect(calls).toEqual([]);
  });
  test("approved: the dry run again, then the ONE real call", async () => {
    const a = await proposeAndApprove(adapter(), ALICE, opening([{ amount: 500 }]));
    expect(a.ok).toBe(true);
    expect(calls).toEqual(["POST /api/zz/opening (dry run)", "POST /api/zz/opening (dry run)", "POST /api/zz/opening"]);
    expect(deposits).toEqual([{ company: 1, amount: 500 }]);
  });
  test("stale: the run works out differently at approval, nothing runs", async () => {
    const a = await proposeAndApprove(adapter(), ALICE, opening([{ amount: 500 }]), () => { deposits.push({ company: 1, amount: 1 }); });
    expect(a.status).toBe(409);
    expect(writes).toBe(0);
    expect(deposits).toHaveLength(1);
  });
  test("a separate preview route: used for the proposal and the approval, never offered alone", async () => {
    expect(offered(CATALOG[3])).toBe(false);
    const a = await proposeAndApprove(adapter(), ALICE, { action_id: "zz_seed_apply_post", changes: { rows: [{ amount: 5 }] } });
    expect(a.ok).toBe(true);
    expect(calls).toEqual(["POST /api/zz/seed/preview", "POST /api/zz/seed/preview", "POST /api/zz/seed/apply"]);
  });
  test("the write fence: a preview route takes a permit only as an offered entry's preview", async () => {
    const decide = async (catalog: CatalogEntry[]) => {
      const permitId = await grantWritePermit({ userId: ALICE.id, method: "POST", path: "/api/zz/seed/preview", body: "{}" }, now);
      return writePermitDecision({ method: "POST", path: "/api/zz/seed/preview", innerOk: true, permit: takeWritePermit(permitId), userId: ALICE.id, bodyHash: await sha256Hex("{}"), now, catalog, offered });
    };
    expect(await decide(CATALOG)).toBe("write");
    expect(await decide(CATALOG.filter((e) => e.id !== "zz_seed_apply_post"))).toBe("refuse");
    expect(await decide(CATALOG.map((e) => (e.id === "zz_seed_apply_post" ? { ...e, tier: "excluded" as const } : e)))).toBe("refuse");
  });
});

describe("whole-set replace: every field sent", () => {
  const full = { minSen: 200, hodNotify: true, seller: { tin: "ZZTEST-TIN", city: "ZZTEST City" } };

  test("a field left out (top level or inside a nested object) is refused, naming it; nothing written", async () => {
    const r = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_settings_put", changes: { minSen: 200, seller: { tin: "ZZTEST-TIN" } } });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(400);
    expect(String(r.value.refused)).toContain("HOD notify");
    expect(String(r.value.refused)).toContain("Seller, City");
    expect(String(r.value.refused)).not.toContain("May edit");
    expect(writes).toBe(0);
  });
  test("every field sent: the card shows each one, changed or kept, and the approval runs it", async () => {
    const p = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_settings_put", changes: full });
    expect(p.ok).toBe(true);
    expect((p.value.changes as { field: string }[]).map((c) => c.field)).toEqual(["minSen", "hodNotify", "seller"]);
    expect((await confirmAction(adapter(), caller(ALICE), { confirmationId: cid(p.value) })).status).toBe(202);
    const a = await approveInApp(adapter(), ALICE, cid(p.value));
    expect(a.ok).toBe(true);
    expect(settings).toEqual(full);
  });
  test("a field added to the setting while the proposal waited is refused at approval", async () => {
    const p = await proposeChange(adapter(), caller(ALICE), { action_id: "zz_settings_put", changes: full });
    await confirmAction(adapter(), caller(ALICE), { confirmationId: cid(p.value) });
    (settings as Record<string, unknown>).pctBp = 5;
    const a = await approveInApp(adapter(), ALICE, cid(p.value));
    expect(a.ok).toBe(false);
    expect(writes).toBe(0);
  });
  test("replaceAllRefusal: not a whole-set entry, or nothing missing, is no refusal", () => {
    expect(replaceAllRefusal(CATALOG[0], {}, {})).toBeNull();
    expect(replaceAllRefusal(CATALOG[4], { ...full }, { ...full, id: 1, updated_at: "x", mayEdit: true })).toBeNull();
  });
});
