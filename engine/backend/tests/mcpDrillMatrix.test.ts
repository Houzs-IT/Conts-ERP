// The drill as a test (owner, 25 Dec 2026), Dream Crafter side: EVERY action the connector offers, taken from the
// generated catalogue, through each way it can go wrong between "propose" and "it is done". An action added later is
// drilled the day it is added: one that cannot be driven here fails and says so. An in-memory store and a stand-in
// app; nothing real is read, written or sent, and every value is invented (ZZTEST).
import Database from "better-sqlite3";
import { describe, expect, test } from "vitest";
import { approveInApp, cancelAction, confirmAction, HIGH_SWITCH, MAIN_SWITCH, moduleSwitch, offered, proposeChange, rejectInApp } from "../src/conts/mcp/write/flow";
import { sha256Hex, takeWritePermit, writePermitDecision } from "../src/conts/mcp/write/permit";
import { APPROVAL_TTL_MS, PROPOSAL_TTL_MS } from "../src/conts/mcp/write/store";
import type { CatalogEntry, WriteAdapter, WriteAuditRow, WriteDb, WritePerson } from "../src/conts/mcp/write/types";
import { WRITE_CATALOG } from "../src/conts/mcp/write-conts/catalog.generated";
import { WRITE_MODULES } from "../src/conts/mcp/write-conts/modules";

type Row = Record<string, any>;
/** Offered, but refused at the proposal: the address also fits a closed action (see the test at the end). */
const SHARED = ["assr_bulk_unarchive_post"];
const OPEN = WRITE_CATALOG.filter((e) => offered(e) && !SHARED.includes(e.id));
const DDL = `CREATE TABLE mcp_pending_actions (
  id text primary key, user_id bigint not null, token_id text, client_id text, action_id text not null,
  tier text not null check (tier in ('normal','high')), method text not null, path text not null, body text,
  before_json text, before_hash text not null default '', summary text, app_name text,
  created_at text not null, expires_at text not null, used_at text, outcome text, status integer, note text,
  awaiting_since text, decided_by bigint, decided_at text)`;
function memoryDb(): WriteDb & { raw: Database.Database } {
  const raw = new Database(":memory:");
  raw.exec(DDL);
  return { raw, prepare(sql) { const st = raw.prepare(sql); return { bind: (...v: unknown[]) => ({
    first: async <T,>() => ((st.reader ? st.get(...(v as never[])) : (st.run(...(v as never[])), undefined)) ?? null) as T | null,
    run: async () => st.run(...(v as never[])),
    all: async <T,>() => ({ results: st.all(...(v as never[])) as T[] }),
  }) }; } };
}

const ALICE: WritePerson = { id: 1, name: "ZZTEST Alice", email: "zztest.alice@example.invalid" };
const BOB: WritePerson = { id: 2, name: "ZZTEST Bob", email: "zztest.bob@example.invalid" };

/* ---------- one believable request per action, from its own catalogue entry ---------- */
const params = (path: string) => [...path.matchAll(/:([A-Za-z0-9_]+)(?:\{([^/]+)\})?/g)].map((m) => ({ name: m[1], re: m[2] }));
const target = (e: CatalogEntry): Row => Object.fromEntries(params(e.path).map((p, i) => {
  // A record its read takes by number only is named by number.
  const byNumber = !p.re && !!e.read && params(e.read)[i]?.re === "[0-9]+";
  if (!p.re || p.re === ".+") return [p.name, p.name === "type" ? "so" : byNumber ? `${41 + i}` : `ZZTEST${i + 1}`];
  const options = p.re.replace(/^\(|\)$/g, "").split("|");
  return [p.name, new RegExp(`^${p.re}$`).test(`${41 + i}`) ? `${41 + i}` : options[0]];
}));
const idFor = (e: CatalogEntry) => (e.each?.idType === "number" ? 41 : "ZZTEST-R1");
function body(e: CatalogEntry): Row {
  const lines = new Set((e.keepLines ?? []).map((k) => k.body));
  const out: Row = {};
  for (const k of e.body.keys) if (!lines.has(k)) out[k] = `ZZTEST new ${k}`;
  for (const k of e.keepLines ?? []) if (k.required) out[k.body] = [];
  for (const k of Object.keys(e.ids ?? {})) if (k in out) out[k] = "ZZTEST-N1";
  for (const k of Object.values(e.readQuery ?? {})) out[k] = "ZZTEST-Q1";
  if (e.each) out[e.each.key] = [idFor(e)];
  if (e.preview && "flag" in e.preview) delete out[e.preview.flag];
  return out;
}

const put = (o: Row, dotted: string, v: unknown) => { const ks = dotted.split("."); let at = o; for (const k of ks.slice(0, -1)) at = at[k] = at[k] && typeof at[k] === "object" ? at[k] : {}; at[ks.at(-1)!] = v; };

function app(e: CatalogEntry) {
  const db = memoryDb();
  const st = { now: Date.parse("2026-12-26T02:00:00Z"), may: true, gone: false, moved: false, reply: null as null | { status: number; value: unknown }, writes: [] as Row[], audits: [] as WriteAuditRow[], record: {} as Row, on: new Set<string>([MAIN_SWITCH, HIGH_SWITCH, moduleSwitch(e.module)]) };
  const t = target(e), changes = body(e);
  const keys = Object.values(t);
  const record = (): Row => {
    const r: Row = { ...Object.fromEntries(Object.keys(changes).map((k) => [k, `old ${k}`])), ...(e.replaceAll ? {} : { status: "DRAFT" }), updated_at: "t0", ...st.record };
    for (const k of e.keepLines ?? []) r[k.before] = [];
    if (e.deleteOnlyWhen) put(r, e.deleteOnlyWhen.field, e.deleteOnlyWhen.is ? e.deleteOnlyWhen.is[0] : "ZZTEST open");
    if (st.moved) { if (!e.replaceAll) r.status = "ZZTEST moved"; r.updated_at = "t9"; }
    if (e.replaceAll?.in) return { [e.replaceAll.in]: r };
    return r;
  };
  const inList = (pick: { field: string; param?: number; in?: string }, want: unknown) => ({ [pick.in ?? "rows"]: [{ ...record(), [pick.field]: "ZZTEST-other" }, { ...record(), [pick.field]: want }] });
  const ad: WriteAdapter<WritePerson> = {
    systemName: "ZZTEST ERP", approvalPlace: "ZZTEST ERP > AI actions", catalog: WRITE_CATALOG, modules: WRITE_MODULES, wrappers: [], db,
    switchesOn: async (ks) => new Set(ks.filter((k) => st.on.has(k))),
    personMay: () => st.may,
    async readAs(_p, path) {
      const f = Object.values(e.ids ?? {}).find((x) => x.from.split("{id}")[0] === path || (x.from.includes("{id}") && path.startsWith(x.from.split("{id}")[0])));
      if (f && !st.gone) return { ok: true, status: 200, value: { rows: [{ id: "ZZTEST-N1", ...Object.fromEntries(f.name.map((k) => [k, "ZZTEST Name"])) }] } };
      if (st.gone) return { ok: false, status: 404, message: "not_found" };
      if (e.each?.readPick) return { ok: true, status: 200, value: inList(e.each.readPick, idFor(e)) };
      if (e.readPick && !e.each) return { ok: true, status: 200, value: inList(e.readPick, keys.at(e.readPick.param ?? -1)) };
      return { ok: true, status: 200, value: record() };
    },
    async invoke(p, call) {
      const sent = call.body ? JSON.parse(call.body) : undefined;
      const decision = writePermitDecision({ method: call.method, path: call.path, innerOk: true, permit: takeWritePermit(call.permitId), userId: p.id, bodyHash: await sha256Hex(call.body ?? ""), now: st.now, catalog: WRITE_CATALOG, offered, body: sent });
      if (decision !== "write") return { status: 403, value: { error: "not confirmed" } };
      if (e.preview && ("flag" in e.preview ? sent?.[e.preview.flag] === true : call.path !== fill(e))) return st.gone ? { status: 404, value: { error: "not_found" } } : { status: 200, value: { would: st.moved ? 9 : 3 } };
      if (st.reply) return st.reply;
      st.writes.push({ ...call, body: sent });
      return { status: 200, value: { ok: true } };
    },
    audit: async (r) => void st.audits.push(r),
    now: () => st.now,
  };
  const me = { person: ALICE, tokenId: "tok_zz", clientId: "cl_zz", appName: "Claude" };
  return {
    st, target: t, changes,
    rows: () => (db.raw.prepare("select count(*) n from mcp_pending_actions").get() as Row).n as number,
    propose: (over: Row = {}) => proposeChange(ad, me, { action_id: e.id, target: t, changes, ...over }),
    confirm: (id: string, who = me) => confirmAction(ad, who, { confirmationId: id }),
    cancel: (id: string) => cancelAction(ad, me, { confirmationId: id }),
    approve: (id: string, who = ALICE) => approveInApp(ad, who, id),
    reject: (id: string) => rejectInApp(ad, ALICE, id),
    async finish(id: string) { const r = await confirmAction(ad, me, { confirmationId: id }); return r.value.awaitingApproval ? approveInApp(ad, ALICE, id) : r; },
  };
}
const fill = (e: CatalogEntry) => { const t = target(e); return e.path.replace(/:([A-Za-z0-9_]+)(\{[^/]+\})?/g, (_m, n) => encodeURIComponent(t[n])); };
const say = (r: { value: Row }) => String(r.value.refused ?? r.value.done ?? JSON.stringify(r.value));
async function ready(e: CatalogEntry) { const w = app(e); const p = await w.propose(); if (!p.ok) throw new Error(`propose: ${say(p)}`); return { ...w, p, id: String(p.value.confirmationId) }; }
const check = (ok: unknown, why: string) => { if (!ok) throw new Error(why); };
const recordRead = (e: CatalogEntry) => !!(e.read || e.each || e.preview);
const none = (w: { st: { writes: Row[] } }) => check(w.st.writes.length === 0, "something was written");

/* ---------- the situations ---------- */
const SITUATIONS: Record<string, { when?: (e: CatalogEntry) => boolean; run: (e: CatalogEntry) => Promise<void> }> = {
  "it works: one write, exactly what was shown": { run: async (e) => {
    const w = await ready(e); none(w);
    const shown = JSON.stringify(w.p.value.changes);
    for (const k of Object.keys(w.changes)) check(shown.includes(k), `the card leaves out ${k}`);
    const r = await w.finish(w.id);
    check(r.ok, say(r)); check(w.st.writes.length === 1, `${w.st.writes.length} writes`);
    check(w.st.writes[0].method === e.method && w.st.writes[0].path === fill(e), `went to ${w.st.writes[0].path}`);
    expect(w.st.writes[0].body ?? {}).toEqual(w.changes);
    check(w.st.audits.some((a) => a.event === "write" && a.ok), "it is not in the change history");
  } },
  "a high-risk one is never done from the chat": { when: (e) => e.tier === "high", run: async (e) => { const w = await ready(e); for (let i = 0; i < 2; i++) { const r = await w.confirm(w.id); check(r.value.awaitingApproval && r.value.nothingChangedYet, say(r)); } none(w); } },
  "rejected in the app": { when: (e) => e.tier === "high", run: async (e) => { const w = await ready(e); await w.confirm(w.id); await w.reject(w.id); check(!(await w.approve(w.id)).ok, "approved after a reject"); none(w); } },
  "someone else tries to approve it": { when: (e) => e.tier === "high", run: async (e) => { const w = await ready(e); await w.confirm(w.id); check(!(await w.approve(w.id, BOB)).ok, "another person approved it"); none(w); } },
  "another connection tries to confirm it": { run: async (e) => { const w = await ready(e); const r = await w.confirm(w.id, { person: ALICE, tokenId: "tok_other", clientId: "cl", appName: "Claude" }); check(!r.ok && /not open/.test(say(r)), say(r)); none(w); } },
  "the person's role may not do it": { run: async (e) => { const w = app(e); w.st.may = false; const p = await w.propose(); check(p.status === 403 && /may not do this/.test(say(p)), say(p)); check(w.rows() === 0, "stored"); } },
  "the part is switched off before the proposal": { run: async (e) => { const w = app(e); w.st.on.delete(moduleSwitch(e.module)); check((await w.propose()).status === 403, "proposed"); check(w.rows() === 0, "stored"); } },
  "the part is switched off after the proposal": { run: async (e) => { const w = await ready(e); w.st.on.delete(moduleSwitch(e.module)); check(!(await w.finish(w.id)).ok, "done"); none(w); } },
  "high-risk changes are switched off": { when: (e) => e.tier === "high", run: async (e) => { const w = app(e); w.st.on.delete(HIGH_SWITCH); check(!(await w.propose()).ok, "proposed"); check(w.rows() === 0, "stored"); } },
  "the record does not exist, or belongs to another company": { when: recordRead, run: async (e) => { const w = app(e); w.st.gone = true; const p = await w.propose(); check(!p.ok && /nothing was proposed/.test(say(p)), say(p)); check(w.rows() === 0, "stored"); } },
  "someone changes the record before the yes or the Approve": { when: recordRead, run: async (e) => { const w = await ready(e); if (e.tier === "high") await w.confirm(w.id); w.st.moved = true; const r = e.tier === "high" ? await w.approve(w.id) : await w.confirm(w.id); check(r.status === 409 && /Nothing was changed/.test(say(r)), say(r)); none(w); } },
  "the record is gone by then": { when: recordRead, run: async (e) => { const w = await ready(e); w.st.gone = true; const r = await w.finish(w.id); check(r.status === 409, say(r)); none(w); } },
  "yes or Approve pressed twice: done once": { run: async (e) => { const w = await ready(e); await w.finish(w.id); const again = e.tier === "high" ? await w.approve(w.id) : await w.confirm(w.id); check(w.st.writes.length === 1, "written twice"); if (e.tier !== "high") check(again.value.alreadyConfirmed, say(again)); } },
  "cancelled, then confirmed": { run: async (e) => { const w = await ready(e); await w.cancel(w.id); check(!(await w.confirm(w.id)).ok, "done"); none(w); } },
  "the yes comes too late": { run: async (e) => { const w = await ready(e); w.st.now += PROPOSAL_TTL_MS + 1000; const r = await w.confirm(w.id); check(r.status === 410, say(r)); none(w); } },
  "the Approve comes after 24 hours": { when: (e) => e.tier === "high", run: async (e) => { const w = await ready(e); await w.confirm(w.id); w.st.now += APPROVAL_TTL_MS + 1000; check(!(await w.approve(w.id)).ok, "done"); none(w); } },
  "the ERP refuses (a closed month, a wrong state)": { run: async (e) => { const w = await ready(e); w.st.reply = { status: 409, value: { error: "ZZTEST November is closed." } }; const r = await w.finish(w.id); check(!r.ok && /did not make the change/.test(say(r)) && /ZZTEST November is closed/.test(say(r)), say(r)); check(!w.st.audits.some((a) => a.event === "write" && a.ok), "the change history says it was done"); } },
  "the ERP breaks half-way: unknown, never 'nothing changed'": { run: async (e) => { const w = await ready(e); w.st.reply = { status: 500, value: { error: 'relation "zztest" does not exist' } }; const r = await w.finish(w.id); check(!r.ok && /not known/.test(say(r)) && !/relation|Nothing was changed|did not make/.test(say(r)), say(r)); } },
  "no record is named": { when: (e) => params(e.path).length > 0, run: async (e) => { const w = app(e); check((await w.propose({ target: {} })).status === 400, "proposed"); check(w.rows() === 0, "stored"); } },
  "the record reference is an address": { when: (e) => params(e.path).length > 0, run: async (e) => { const w = app(e); check(!(await w.propose({ target: Object.fromEntries(Object.keys(w.target).map((k) => [k, "../users"])) })).ok, "proposed"); check(w.rows() === 0, "stored"); } },
  "a field the action does not take": { when: (e) => e.body.strict, run: async (e) => { const w = app(e); const p = await w.propose({ changes: { ...w.changes, zztestUnknown: 1 } }); check(p.status === 400 && /takes only/.test(say(p)), say(p)); } },
  "a field the catalogue does not know, where the route decides: it is on the card": { when: (e) => !e.body.strict && !e.each, run: async (e) => { const w = app(e); const p = await w.propose({ changes: { ...w.changes, zztestUnknown: "ZZTEST odd" } }); check(!p.ok || JSON.stringify(p.value.changes).includes("ZZTEST odd"), "sent but not shown"); } },
  "a password or token inside the change": { run: async (e) => { const w = app(e); check(!(await w.propose({ changes: { ...w.changes, extra: [{ password: "ZZTEST" }] } })).ok, "proposed"); check(w.rows() === 0, "stored"); } },
  "an id that names nobody": { when: (e) => !!e.ids, run: async (e) => { for (const k of Object.keys(e.ids!)) { if (!e.body.keys.includes(k)) continue; const w = app(e); const p = await w.propose({ changes: { ...w.changes, [k]: "ZZTEST-nobody" } }); check(p.status === 400 && /nothing was proposed/.test(say(p)), `${k}: ${say(p)}`); } } },
};

describe("Dream Crafter drill", () => {
  let cases = 0;
  for (const [name, s] of Object.entries(SITUATIONS)) {
    test(name, async () => {
      const wrong: string[] = [];
      for (const e of OPEN) {
        if (s.when && !s.when(e)) continue;
        cases += 1;
        try { await s.run(e); } catch (err) { wrong.push(`${e.id}: ${String((err as Error).message).split("\n")[0].slice(0, 260)}`); }
      }
      expect(wrong).toEqual([]);
    }, 120_000);
  }
  test("a closed action is refused before anything is read", async () => {
    for (const e of WRITE_CATALOG.filter((x) => !offered(x))) {
      cases += 1;
      const w = app(e);
      expect((await w.propose()).ok, e.id).toBe(false);
      expect(w.rows(), e.id).toBe(0);
    }
  }, 120_000);
  test("an address a closed action shares is refused at the proposal, not after the person approved it", async () => {
    for (const id of SHARED) {
      cases += 1;
      const w = app(WRITE_CATALOG.find((x) => x.id === id)!);
      const p = await w.propose();
      expect(say(p)).toMatch(/shared with an action that is closed.*Nothing was proposed/);
      expect(w.rows()).toBe(0);
    }
  });
  test("how many cases ran", () => {
    console.log(JSON.stringify({ openActions: OPEN.length, situations: Object.keys(SITUATIONS).length + 1, cases }));
    expect(cases).toBeGreaterThan(5000);
  });
});
