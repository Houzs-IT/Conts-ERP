// The AI Connector write catalog's ratchet (owner, 13 Dec 2026): every non-GET route the assembled engine registers is
// in the catalog (normal / high / excluded), read from app.routes AT TEST TIME, and the committed catalog is exactly
// what the generator builds from them. A new write route without an entry fails here: run
// `npm run gen:mcp-write-catalog`, review its tier in src/conts/mcp/write-conts/rules.ts, and commit both.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { app } from "../src/index";
import { auth } from "../src/middleware/auth";
import { MCP_TOOLS } from "../src/conts/mcp/routes";
import { MCP_INNER_HEADER, mcpInnerSecret } from "../src/conts/mcp/inner";
import { catalogDrift, writeRoutesOf } from "../src/conts/mcp/write/catalog";
import { buildCatalog } from "../src/conts/mcp/write-conts/generate";
import { deletesIn, scanDeletes } from "../scripts/mcp-delete-scan";
import { DELETE_PLACE_ALLOW, DELETE_ROUTE_ALLOW } from "../src/conts/mcp/write-conts/delete-overrides";
import { NO_DELETE_REASON, ROWS_DELETE_REASON, classifyRoute, deleteScanVerdict, isDeleteAction, isDeleteRoute, keepLinesRefusal } from "../src/conts/mcp/write/classify";
import { offered } from "../src/conts/mcp/write/flow";
import { writePermitDecision } from "../src/conts/mcp/write/permit";
import { entriesMatching } from "../src/conts/mcp/write/catalog";
import { WRITE_CATALOG } from "../src/conts/mcp/write-conts/catalog.generated";
import { WRITE_MODULES } from "../src/conts/mcp/write-conts/modules";
import { CONTS_CREATES, CONTS_EACH, CONTS_PREVIEWS, CONTS_READ_PICKS, CONTS_REPLACE_ALL, CONTS_TIER_RULES } from "../src/conts/mcp/write-conts/rules";
import { CONTS_WRAPPERS } from "../src/conts/mcp/write-conts/wrappers";
import { ENGINE_SCREENS } from "../src/conts/mcp/help/screens";
import { SCREENS_NOT_LISTED } from "./mcpScreensNotListed";
import { GUIDES, explainScreen, howTo, showMe, whereIs, type HelpDeps } from "../src/conts/mcp/help/help";

const SCAN = scanDeletes(app.routes);

describe("write catalog ratchet", () => {
  test("every registered write route is in the catalog, and no entry outlives its route", () => {
    const { missing, stale } = catalogDrift(WRITE_CATALOG, app.routes);
    expect(missing, `Write routes with no catalog entry (run npm run gen:mcp-write-catalog): ${missing.join("; ")}`).toEqual([]);
    expect(stale, `Catalog entries whose route is gone (regenerate): ${stale.join("; ")}`).toEqual([]);
    expect(WRITE_CATALOG.length).toBe(writeRoutesOf(app.routes).length);
  });

  test("the committed catalog is exactly what the generator builds (tiers, gates, read routes)", () => {
    // A non-strict entry's body keys are a hint read off the handler's compiled source text, which differs a little
    // between the script's compiler (tsx) and the test runner's; everything that decides anything is compared.
    const decisive = (es: readonly unknown[]) => JSON.parse(JSON.stringify(es)).map((e: { body: { keys: string[]; strict: boolean } }) => ({ ...e, body: e.body.strict ? e.body : { strict: false } }));
    expect(decisive(buildCatalog(app.routes, auth, SCAN))).toEqual(decisive(WRITE_CATALOG));
  });

  test("entries are well formed", () => {
    const ids = new Set<string>();
    for (const e of WRITE_CATALOG) {
      expect(ids.has(e.id), e.id).toBe(false);
      ids.add(e.id);
      expect(Object.keys(WRITE_MODULES), `${e.id} module`).toContain(e.module);
      expect(["normal", "high", "excluded"]).toContain(e.tier);
      if (e.tier === "excluded") expect(e.reason, `${e.id} needs a reason`).toBeTruthy();
      expect(e.summary.length).toBeGreaterThan(3);
    }
  });

  test("the rules' per-route overrides all name a real route", () => {
    const live = new Set(writeRoutesOf(app.routes).map((r) => `${r.method} ${r.path}`));
    for (const k of Object.keys(CONTS_TIER_RULES.overrides)) expect(live.has(k), k).toBe(true);
  });

  test("the owner's never-through-MCP classes are excluded", () => {
    const tierOf = (prefix: string) => WRITE_CATALOG.filter((e) => e.path === prefix || e.path.startsWith(prefix + "/")).map((e) => e.tier);
    for (const p of ["/api/auth", "/api/mcp", "/api/totp", "/api/sync", "/api/conts-sso", "/api/mail-center", "/api/settings/ai-connector", "/api/public", "/api/portal"]) {
      for (const t of tierOf(p)) expect(t, p).toBe("excluded");
    }
  });

  test("gap brief (16 Dec 2026): each reviewed create is a real POST that names no record, high or normal, offered", () => {
    for (const k of CONTS_CREATES) {
      const e = WRITE_CATALOG.find((x) => `${x.method} ${x.path}` === k);
      expect(e, k).toBeTruthy();
      expect(e!.method, k).toBe("POST");
      expect(e!.path.includes(":"), k).toBe(false);
      expect(e!.create, k).toBe(true);
      expect(offered(e!), k).toBe(true);
    }
    // Only listed routes are creates: a generic POST is never one by itself.
    for (const e of WRITE_CATALOG) if (e.create) expect(CONTS_CREATES.has(`${e.method} ${e.path}`), e.id).toBe(true);
  });

  test("gap brief: every list read names a real, readable GET and a field; a high entry offered has a read or is a create", () => {
    const gets = new Set(app.routes.filter((r) => r.method === "GET").map((r) => r.path));
    const live = new Set(writeRoutesOf(app.routes).map((r) => `${r.method} ${r.path}`));
    for (const [k, v] of Object.entries(CONTS_READ_PICKS)) {
      expect(live.has(k), k).toBe(true);
      if (v) expect(gets.has(v.read), `${k} -> ${v.read}`).toBe(true);
    }
    for (const e of WRITE_CATALOG) {
      if (e.readPick) {
        expect(e.read && gets.has(e.read), e.id).toBe(true);
        expect(e.readPick.field.length, e.id).toBeGreaterThan(0);
      }
      if (offered(e) && e.tier === "high") expect(!!e.read || e.create === true || !!e.each || !!e.preview, e.id).toBe(true);
    }
  });

  test("gap brief follow-up: bulk reads are real GETs of one record; dry runs are POSTs whose preview route is never offered alone", () => {
    const gets = new Set(app.routes.filter((r) => r.method === "GET").map((r) => r.path));
    const live = new Set(writeRoutesOf(app.routes).map((r) => `${r.method} ${r.path}`));
    for (const [k, v] of Object.entries(CONTS_EACH)) {
      expect(live.has(k), k).toBe(true);
      expect(gets.has(v.read), `${k} -> ${v.read}`).toBe(true);
      expect((v.read.match(/:/g) ?? []).length, k).toBe(1);
      const e = WRITE_CATALOG.find((x) => `${x.method} ${x.path}` === k)!;
      expect(e.each, k).toEqual(v);
      expect(offered(e), k).toBe(true);
      expect(e.tier, k).toBe("high");
    }
    for (const [k, v] of Object.entries(CONTS_PREVIEWS)) {
      const e = WRITE_CATALOG.find((x) => `${x.method} ${x.path}` === k)!;
      expect(e.method, k).toBe("POST");
      expect(e.preview, k).toEqual(v);
      expect(e.tier, k).toBe("high");
      if ("path" in v) {
        const p = WRITE_CATALOG.find((x) => x.method === "POST" && x.path === v.path);
        expect(p, v.path).toBeTruthy();
        expect(offered(p!), v.path).toBe(false);
      }
    }
    for (const [k, v] of Object.entries(CONTS_REPLACE_ALL)) {
      const e = WRITE_CATALOG.find((x) => `${x.method} ${x.path}` === k)!;
      expect(e.replaceAll, k).toEqual(v);
      expect(e.read, k).toBeTruthy();
    }
    // Only the listed routes carry them.
    for (const e of WRITE_CATALOG) {
      const k = `${e.method} ${e.path}`;
      if (e.each) expect(k in CONTS_EACH, e.id).toBe(true);
      if (e.preview) expect(k in CONTS_PREVIEWS, e.id).toBe(true);
      if (e.replaceAll) expect(k in CONTS_REPLACE_ALL, e.id).toBe(true);
    }
  });

  test("gap brief follow-up: a service case's outside links are closed (owner decision); only the person's own layouts open", () => {
    for (const e of WRITE_CATALOG) {
      if (/^\/api\/assr\/:id\/(track-link|survey-token|supplier-link|sales-link)$/.test(e.path)) {
        expect(e.tier, e.id).toBe("excluded");
        expect(e.reason, e.id).toMatch(/leaves the company|never deletes|delete/i);
      }
      if (e.path.startsWith("/api/table-layouts")) {
        const own = /^\/api\/table-layouts\/:tableKey\/layouts(\/:id)?$/.test(e.path) && e.method !== "DELETE";
        expect(e.tier, e.id).toBe(own ? "normal" : "excluded");
      }
    }
  });

  test("gap brief: nothing new leaves the company (outside portals, share links) - closed on purpose, with the reason", () => {
    for (const e of WRITE_CATALOG) {
      if (/^\/api\/(scm\/venture-portal-feed|brand-share)(\/|$)/.test(e.path) || /\/(client-link|share-link)$/.test(e.path) && /^\/api\/(beta|projects)\//.test(e.path)) {
        expect(e.tier, e.id).toBe("excluded");
        expect(e.reason, e.id).toMatch(/leaves the company|never deletes|delete/i);
      }
    }
  });

  test("money, access and outside sends are high (or excluded)", () => {
    for (const e of WRITE_CATALOG) {
      if (e.tier === "excluded") continue;
      if (["accounting", "access", "hr", "announcements"].includes(e.module)) expect(e.tier, e.id).toBe("high");
    }
  });

  test("each quick action points at an offered entry whose body is strict", () => {
    for (const w of CONTS_WRAPPERS) {
      const e = WRITE_CATALOG.find((x) => x.id === w.actionId);
      expect(e, w.name).toBeTruthy();
      expect(e!.tier).not.toBe("excluded");
      expect(e!.body.strict).toBe(true);
      const names = (e!.path.match(/:([A-Za-z0-9_]+)/g) ?? []).map((x) => x.slice(1));
      for (const p of Object.values(w.params)) if (p.pathParam) expect(names, w.name).toContain(p.pathParam);
    }
  });
});

describe("connector tools", () => {
  test("every tool has readOnlyHint and destructiveHint, and names are unique", () => {
    const names = new Set<string>();
    for (const t of MCP_TOOLS) {
      expect(names.has(t.name), t.name).toBe(false);
      names.add(t.name);
      const a = t.annotations as Record<string, unknown>;
      expect(typeof a.readOnlyHint, t.name).toBe("boolean");
      expect(typeof a.destructiveHint, t.name).toBe("boolean");
    }
    for (const n of ["list_modules", "how_to", "where_is", "explain_screen", "show_me", "list_write_actions", "propose_change", "confirm_action"]) expect(names.has(n), n).toBe(true);
  });
});

describe("help tools work against the engine's own screens", () => {
  const manifest = fs.readFileSync(path.resolve(__dirname, "../../frontend/src/routing/routeManifest.ts"), "utf8");
  const d: HelpDeps = { link: (p) => `https://zztest.invalid/?engine=${encodeURIComponent(p)}`, may: (id) => (WRITE_CATALOG.some((e) => e.id === id) ? { canDo: true } : null) };

  test("every screen is a real engine route, and every action it names is in the catalog", () => {
    for (const s of ENGINE_SCREENS) {
      expect(manifest.includes(`"${s.engine}"`), s.engine).toBe(true);
      expect(Object.keys(WRITE_MODULES)).toContain(s.module);
      for (const a of s.actions) if (a.actionId) expect(WRITE_CATALOG.some((e) => e.id === a.actionId), a.actionId).toBe(true);
      for (const a of s.actions) if (a.tool) expect(CONTS_WRAPPERS.some((w) => w.name === a.tool), a.tool).toBe(true);
    }
    for (const g of GUIDES) {
      for (const st of g.steps) expect(ENGINE_SCREENS.some((s) => s.engine === st.screen), `${g.id} ${st.screen}`).toBe(true);
      if (g.via) expect(WRITE_CATALOG.some((e) => e.id === g.via!.actionId), g.id).toBe(true);
    }
  });

  test("every staff page has a screen entry, or a line saying why not", () => {
    const list = /STAFF_ROUTE_PATTERNS = \[([\s\S]*?)\] as const/.exec(manifest)?.[1] ?? "";
    const pages = [...list.matchAll(/^\s*"([^"]+)"/gm)].map((m) => m[1]);
    expect(pages.length).toBeGreaterThan(150);
    const described = new Set(ENGINE_SCREENS.map((s) => s.engine));
    const missing = pages.filter((p) => !described.has(p) && !SCREENS_NOT_LISTED[p]);
    expect(missing, `The AI Connector's help does not know these pages: ${missing.join(", ")}. Add an entry for each in engine/backend/src/conts/mcp/help/screens.ts (engine route, menu, sidebar, title, module, purpose, keywords, actions: []). If staff should not be sent there, add the route and the reason to engine/backend/tests/mcpScreensNotListed.ts.`).toEqual([]);
    const spare = Object.keys(SCREENS_NOT_LISTED).filter((p) => described.has(p) || !pages.includes(p));
    expect(spare, `No longer needed, delete from engine/backend/tests/mcpScreensNotListed.ts: ${spare.join(", ")}`).toEqual([]);
  });

  test("how_to, where_is, explain_screen and show_me answer", () => {
    expect(howTo({ question: "how do I put a sales order on hold" }, d).matched).toBe(true);
    expect((whereIs({ thing: "purchase orders" }, d).places as { screen: string }[])[0].screen).toBe("/scm/purchase-orders");
    expect((explainScreen({ path: "https://erp.example.invalid/sales/orders?engine=%2Fscm%2Fsales-orders%2FSO-2612-011" }, d).screen as { title: string }).title).toBe("Sales orders");
    expect((explainScreen({ visible_text: ["Defects", "Add defect", "Close"] }, d).screen as { title: string }).title).toBe("Defects");
    expect(showMe({ guide_id: "sales-order-hold", step: 2 }, d).press).toBe("Hold");
  });
});

describe("security review 1: a percent-encoded path never passes the connector's door", () => {
  test("the sign-in gate refuses a connector token on any '%' path, before the route runs", async () => {
    for (const p of ["/api/%6dail-personal/1", "/api/%75sers", "/api/%256dail-personal/1", "/api/%4Dail-personal/1", "/api/scm/%6Dfg-sales-orders"]) {
      const res = await app.fetch(new Request(`https://zztest.invalid${p}`, { headers: { authorization: "Bearer dcmcp_zztest", [MCP_INNER_HEADER]: mcpInnerSecret() } }), {} as never);
      expect(res.status, p).toBe(400);
    }
  });
});

describe("write fence in the sign-in gate", () => {
  test("a connector token cannot write without the inner door and a permit", async () => {
    const res = await app.fetch(new Request("https://zztest.invalid/api/assr/1/notes", { method: "POST", headers: { authorization: "Bearer dcmcp_zztest", "content-type": "application/json" }, body: '{"note":"x"}' }), {} as never);
    expect(res.status).toBe(403);
  });
});

describe("no delete, ever (owner rule, 15 Dec 2026)", () => {
  test("every delete-type route is never (excluded) and never offered", () => {
    const deleteTypes = WRITE_CATALOG.filter((e) => isDeleteRoute(e.method, e.path));
    expect(deleteTypes.length).toBeGreaterThan(100);
    const bad = deleteTypes.filter((e) => e.tier !== "excluded" || offered(e)).map((e) => `${e.method} ${e.path} (${e.tier})`);
    expect(bad, "delete-type routes the AI connector could still run").toEqual([]);
    for (const e of WRITE_CATALOG.filter((x) => x.method === "DELETE")) expect(e.reason, e.id).toBe(NO_DELETE_REASON);
    // The words, and what is not a delete (cancel, void, reverse, deactivate keep the record).
    for (const p of ["/api/x/:id/delete", "/api/x/remove-line", "/api/x/destroy", "/api/x/purge", "/api/x/:id/trash", "/api/x/:id/hide", "/api/x/:id/archive", "/api/x/bulk/archive"]) expect(isDeleteRoute("POST", p), p).toBe(true);
    for (const p of ["/api/x/:id/cancel", "/api/x/:id/void", "/api/x/:id/reverse", "/api/x/:id/deactivate", "/api/x/:id"]) expect(isDeleteRoute("PATCH", p), p).toBe(false);
  });

  test("a per-route override can never lift it", () => {
    const rules = { ...CONTS_TIER_RULES, overrides: { "DELETE /api/zz/:id": { tier: "normal" as const }, "POST /api/zz/:id/archive": { tier: "high" as const } } };
    expect(classifyRoute({ method: "DELETE", path: "/api/zz/:id", module: "projects", preAuth: false }, rules).tier).toBe("excluded");
    expect(classifyRoute({ method: "POST", path: "/api/zz/:id/archive", module: "projects", preAuth: false }, rules).tier).toBe("excluded");
    // A delete allowance never names a delete-type route.
    for (const k of Object.keys(DELETE_ROUTE_ALLOW)) expect(isDeleteRoute(k.split(" ")[0], k.split(" ")[1]), k).toBe(false);
  });

  test("every handler that deletes rows (DELETE FROM, .delete(), a stored file, a soft delete) is never, or every place is allowed with a reason", () => {
    expect(Object.keys(SCAN).length).toBeGreaterThan(50);
    const bad: string[] = [];
    for (const e of WRITE_CATALOG) {
      const key = `${e.method} ${e.path}`;
      const scan = SCAN[key];
      if (!scan) {
        expect(e.deletesRows, `${key}: the committed catalog says it deletes rows, the scan does not (regenerate)`).toBeUndefined();
        continue;
      }
      const v = deleteScanVerdict(key, scan, DELETE_PLACE_ALLOW, DELETE_ROUTE_ALLOW);
      if (!v.allowed && (e.tier !== "excluded" || offered(e))) bad.push(`${key}: deletes ${scan.tables.join(", ")}${scan.soft ? " (soft)" : ""} with no allowance`);
      if (!v.allowed && offered(e)) bad.push(`${key}: offered`);
      if (v.allowed) expect(e.deletesRows?.allowed, key).toBeTruthy();
    }
    expect(bad).toEqual([]);
    // Every allowance carries a reason of one of the two kinds, and names a place the scan really finds.
    const places = new Set(Object.values(SCAN).flatMap((s) => s.hits.map((h) => h.where)));
    for (const [k, a] of Object.entries({ ...DELETE_PLACE_ALLOW, ...DELETE_ROUTE_ALLOW })) {
      expect(["own lines", "internal recompute"], k).toContain(a.why);
      expect(a.reason.trim().length, k).toBeGreaterThanOrEqual(20);
    }
    for (const k of Object.keys(DELETE_PLACE_ALLOW)) expect(places.has(k), `${k}: no route reaches it (stale)`).toBe(true);
    for (const k of Object.keys(DELETE_ROUTE_ALLOW)) expect(SCAN[k], `${k}: that route deletes nothing (stale)`).toBeTruthy();
    // Spot checks: a route whose handler deletes rows itself, with no allowance, is never.
    const pick = Object.entries(SCAN).find(([k, s]) => s.hits.some((h) => h.where === "" && h.tables.length) && !deleteScanVerdict(k, s, DELETE_PLACE_ALLOW, DELETE_ROUTE_ALLOW).allowed);
    expect(pick).toBeTruthy();
    const e = WRITE_CATALOG.find((x) => `${x.method} ${x.path}` === pick![0])!;
    expect(e.tier).toBe("excluded");
  });

  test("the door refuses at run time, whatever the catalog says", () => {
    const base = { innerOk: true, userId: 1, now: 0, bodyHash: "h", catalog: WRITE_CATALOG, offered };
    const permit = (method: string, path: string) => ({ userId: 1, method, path, bodyHash: "h", exp: 10 });
    const fill = (p: string) => p.replace(/:[A-Za-z0-9_]+(\{[^}]*\})?/g, "1");
    const normalE = WRITE_CATALOG.find((e) => offered(e) && e.method === "PATCH" && entriesMatching(WRITE_CATALOG, "PATCH", fill(e.path)).every(offered))!;
    expect(normalE).toBeTruthy();
    const normal = { path: fill(normalE.path) };
    expect(writePermitDecision({ ...base, method: "PATCH", path: normal.path, permit: permit("PATCH", normal.path) })).toBe("write");
    // A DELETE or a delete word, even with a matching permit.
    const del = WRITE_CATALOG.find((e) => e.method === "DELETE" && !e.path.includes(":"))!;
    expect(writePermitDecision({ ...base, method: "DELETE", path: del.path, permit: permit("DELETE", del.path) })).toBe("refuse");
    const arch = WRITE_CATALOG.find((e) => e.method === "POST" && /\/archive$/.test(e.path) && !e.path.includes(":"))!;
    expect(writePermitDecision({ ...base, method: "POST", path: arch.path, permit: permit("POST", arch.path) })).toBe("refuse");
    // A route that deletes rows without an allowance.
    const rows = WRITE_CATALOG.find((e) => e.deletesRows && !e.deletesRows.allowed && !e.path.includes(":") && !isDeleteRoute(e.method, e.path))!;
    expect(writePermitDecision({ ...base, method: rows.method, path: rows.path, permit: permit(rows.method, rows.path) })).toBe("refuse");
    // An address the catalog does not know.
    expect(writePermitDecision({ ...base, method: "POST", path: "/api/zz-not-a-route", permit: permit("POST", "/api/zz-not-a-route") })).toBe("refuse");
    // A delete action word in the body.
    expect(writePermitDecision({ ...base, method: "PATCH", path: normal.path, permit: permit("PATCH", normal.path), body: { action: "delete" } })).toBe("refuse");
    expect(isDeleteAction({ action: "archive" })).toBe(true);
    expect(isDeleteAction({ action: "cancel" })).toBe(false);
  });

  test("the reasons say why", () => {
    expect(ROWS_DELETE_REASON).toMatch(/never deletes/);
    expect(NO_DELETE_REASON).toMatch(/never deletes/);
  });
});

describe("no delete, ever: review of #1766 (15 Dec 2026)", () => {
  test("a body asks for a delete at any depth, in any case, by word or flag", () => {
    for (const b of [{ action: "delete" }, { op: "deleteAll" }, { Mode: "REMOVE" }, { lines: [{ op: "remove-line" }] }, { a: { b: { action: "Archive" } } }, { delete: true }, { items: [{ id: "x", remove: true }] }, { ops: ["update", "delete"] }]) {
      expect(isDeleteAction(b), JSON.stringify(b)).toBe(true);
    }
    for (const b of [{ action: "cancel" }, { op: "void" }, { mode: "reverse" }, { status: "deactivated" }, { delete: false }, { note: "please delete this later" }, null, [], "delete"]) {
      expect(isDeleteAction(b), JSON.stringify(b)).toBe(false);
    }
  });

  test("an address word is found inside camelCase too", () => {
    for (const p of ["/api/zz/:id/bulkDelete", "/api/zz/removeLine", "/api/zz/:id/archiveAll"]) expect(isDeleteRoute("POST", p), p).toBe(true);
    for (const p of ["/api/zz/:id/cancelBooking", "/api/zz/:id/deactivate"]) expect(isDeleteRoute("POST", p), p).toBe(false);
  });

  test("the scan sees a soft delete after a quoted value, a removing status, and an R2 or KV delete", () => {
    expect(deletesIn("async () => { await sb.rpc(\"x\"); const q = `UPDATE z SET status = 'x', deleted_at = now() WHERE id = $1`; }", null).soft).toBe(true);
    expect(deletesIn("async () => { const q = `UPDATE z SET status = 'archived' WHERE id = $1`; }", null).soft).toBe(true);
    expect(deletesIn("async () => { await sb.from('z').update({ status: 'deleted' }).eq('id', 1); }", null).soft).toBe(true);
    expect(deletesIn("async (c) => { await c.env.SESSION_CACHE.delete(key); }", null).tables).toEqual(["(stored file)"]);
    expect(deletesIn("async (c) => { await c.env.MEDIA?.delete(key); }", null).tables).toEqual(["(stored file)"]);
    expect(deletesIn("async () => { seen.delete(key); }", null).tables).toEqual([]);
    expect(deletesIn("async () => { const q = `UPDATE z SET status = 'cancelled' WHERE id = $1`; }", null).soft).toBe(false);
  });

  test("a whole-record edit keeps every line: by place, or by key", () => {
    const byPlace = { keepLines: [{ body: "lines", before: "lines", match: "position" as const }] };
    const before = { receipt: { id: "ZZTEST-R1" }, lines: [{ line_no: 1 }, { line_no: 2 }] };
    expect(keepLinesRefusal(byPlace, { lines: [{ amountSen: 1 }] }, before)).toMatch(/never drops a line/);
    expect(keepLinesRefusal(byPlace, { lines: [{}, {}] }, before)).toBeNull();
    expect(keepLinesRefusal(byPlace, { lines: [{}, {}, {}] }, before)).toBeNull();
    expect(keepLinesRefusal(byPlace, { notes: "ZZTEST" }, before)).toBeNull();
    expect(keepLinesRefusal(byPlace, { lines: [{}] }, null)).toMatch(/could not be read/);
    expect(keepLinesRefusal(byPlace, { lines: null }, before)).toMatch(/could not be read/);
    // Nested one level down (adjustment.lines).
    expect(keepLinesRefusal(byPlace, { lines: [] }, { adjustment: { lines: [{ id: "a" }] } })).toMatch(/never drops a line/);
    const byKey = { keepLines: [{ body: "targets", before: "allocations", match: "keys" as const, keys: ["id"], beforeKeys: ["docId"] }] };
    const was = { note: {}, allocations: [{ id: "al1", docId: "INV-1" }, { id: "al2", docId: "INV-2" }] };
    expect(keepLinesRefusal(byKey, { targets: [{ id: "INV-1" }, { id: "INV-3" }] }, was)).toMatch(/leaves out a line the record has now \(INV-2\)/);
    expect(keepLinesRefusal(byKey, { targets: [{ id: "INV-2" }, { id: "INV-1", amountSen: 0 }] }, was)).toBeNull();
    const draft = { keepLines: byPlace.keepLines, deleteOnlyWhen: { field: "journalEntry.posted", not: [true], why: "posted" } };
    expect(keepLinesRefusal(draft, { lines: [{}, {}] }, { journalEntry: { posted: true }, lines: [{}, {}] })).toBe("posted");
    expect(keepLinesRefusal(draft, { lines: [{}, {}] }, { journalEntry: { posted: false }, lines: [{}, {}] })).toBeNull();
    expect(keepLinesRefusal(draft, { lines: [{}, {}] }, { lines: [{}, {}] })).toBe("posted");
  });

  test("the re-enabled edits carry their line checks into the catalog, high, with a read", () => {
    const at = (k: string) => WRITE_CATALOG.find((e) => `${e.method} ${e.path}` === k)!;
    for (const k of Object.keys(DELETE_ROUTE_ALLOW)) {
      const e = at(k);
      expect(e, k).toBeTruthy();
      expect(e.deletesRows?.allowed, k).toBeTruthy();
      const a = DELETE_ROUTE_ALLOW[k];
      if (a.keepLines?.length || a.onlyWhen) {
        expect(e.read, k).toBeTruthy();
        expect(e.tier, k).toBe("high");
        expect(e.keepLines ?? [], k).toEqual(a.keepLines ?? []);
      }
    }
    expect(at("PUT /api/scm/accounting/journal-entries/:id").deleteOnlyWhen?.field).toBe("journalEntry.posted");
    // Left never for now.
    for (const k of ["PATCH /api/scm/so-amendments/:id/approve-so", "PATCH /api/scm/stock-takes/:id/post", "PATCH /api/scm/stock-takes/:id/reverse", "POST /api/scm/payment-vouchers/:id/cancel", "PATCH /api/scm/production-orders/:id/reopen", "POST /api/assr/:id/unarchive"]) {
      const e = at(k);
      if (e) expect(offered(e), k).toBe(false);
    }
  });
});

/* Second review of #1768 (15 Dec 2026): each case below passed on the head before this commit. */
describe("no delete, ever: review of #1768", () => {
  const route = (k: string) => DELETE_ROUTE_ALLOW[k]!;
  const asEntry = (k: string) => ({ keepLines: route(k).keepLines, deleteOnlyWhen: route(k).onlyWhen });
  test("credit-note allocations PUT: a body without targets is refused (the handler reads it as none and clears the plan)", () => {
    const e = asEntry("PUT /api/scm/credit-notes/:id/allocations");
    const before = { allocations: [{ docId: "ZZ-D1", amountSen: 100 }] };
    expect(keepLinesRefusal(e, {}, before)).toMatch(/must be sent/);
    expect(keepLinesRefusal(e, { targets: [{ id: "ZZ-D1", amountSen: 50 }] }, before)).toBeNull();
  });
  test("payment voucher lines PATCH: only a DRAFT voucher", () => {
    const e = asEntry("PATCH /api/scm/payment-vouchers/:id/lines");
    expect(keepLinesRefusal(e, { lines: [{ lineNo: 1, description: "x" }] }, { paymentVoucher: { status: "POSTED" } })).toMatch(/not a draft/);
    expect(keepLinesRefusal(e, { lines: [{ lineNo: 1, description: "x" }] }, { paymentVoucher: { status: "CANCELLED" } })).toMatch(/not a draft/);
    expect(keepLinesRefusal(e, { lines: [{ lineNo: 1, description: "x" }] }, { paymentVoucher: {} })).toMatch(/not a draft/);
    expect(keepLinesRefusal(e, { lines: [{ lineNo: 1, description: "x" }] }, { paymentVoucher: { status: "DRAFT" } })).toBeNull();
  });
  test("payment voucher PATCH: an allocation of 0 is refused (skipped by the handler), and lines keep their places", () => {
    const e = asEntry("PATCH /api/scm/payment-vouchers/:id");
    const before = { paymentVoucher: { status: "DRAFT" }, lines: [{ id: "ZZ-L1" }, { id: "ZZ-L2" }], allocations: [{ piId: "ZZ-PI1", apInvoiceId: null }] };
    const lines = [{ id: "ZZ-L1", amountSen: 1 }, { id: "ZZ-L2", amountSen: 1 }];
    expect(keepLinesRefusal(e, { lines, allocations: [{ piId: "ZZ-PI1", amountSen: 0 }] }, before)).toMatch(/no amountSen/);
    expect(keepLinesRefusal(e, { lines, allocations: [{ piId: "ZZ-PI1", amountSen: "0.00" }] }, before)).toMatch(/no amountSen/);
    expect(keepLinesRefusal(e, { lines, allocations: [{ piId: "ZZ-PI1", amountSen: 500 }] }, before)).toBeNull();
    // Reordered, or sent without naming the line: refused (the request / receipt links follow the line number).
    expect(keepLinesRefusal(e, { lines: [lines[1], lines[0]] }, before)).toMatch(/must be the record's line 1/);
    expect(keepLinesRefusal(e, { lines: [{ amountSen: 1 }, { amountSen: 1 }] }, before)).toMatch(/must be the record's line 1/);
    expect(keepLinesRefusal(e, { lines: [...lines, { amountSen: 3 }] }, before)).toBeNull();
  });
  test("isDeleteAction: too deep is refused; ALLCAPS, run-together words, status / actionType keys, Y flags and stamps", () => {
    let deep: unknown = { action: "update" };
    for (let i = 0; i < 12; i++) deep = { x: deep };
    expect(isDeleteAction(deep)).toBe(true);
    for (const b of [{ action: "DELETEALL" }, { op: "deleteall" }, { op: "bulkremove" }, { actionType: "delete" }, { action_type: "Remove" }, { status: "archived" }, { state: "deleted" }, { remove: "Y" }, { delete: "on" }, { deleted_at: "2026-12-15" }, { archivedAt: "now" }, { lines: [{ deletedAt: 1 }] }]) {
      expect(isDeleteAction(b), JSON.stringify(b)).toBe(true);
    }
    for (const b of [{ status: "CANCELLED" }, { status: "POSTED" }, { action: "unarchive" }, { remove: "N" }, { deleted_at: null }, { note: "DELETEALL later" }]) {
      expect(isDeleteAction(b), JSON.stringify(b)).toBe(false);
    }
    for (const p of ["/api/zz/:id/bulkDELETE", "/api/zz/DELETEAll", "/api/zz/:id/softdelete"]) expect(isDeleteRoute("POST", p), p).toBe(true);
    for (const p of ["/api/zz/:id/unarchive", "/api/zz/:id/cancel"]) expect(isDeleteRoute("POST", p), p).toBe(false);
  });
  test("the delete scan sees the rows a transactional replace deletes (source and compiled call forms)", () => {
    expect(deletesIn(`async function h(c) { await replaceRowsInOneTransaction(c, 'zz_lines', { id: 1 }, []); }`, null).hits[0]?.tables).toEqual(["zz_lines"]);
    expect(deletesIn(`async function h(c) { await (0, import_replace_rows.replaceRowsInOneTransaction)(c, "zz_lines", { id: 1 }, []); }`, null).hits[0]?.tables).toEqual(["zz_lines"]);
    for (const id of ["scm_credit_notes_id_patch", "scm_payment_vouchers_id_patch", "scm_stock_transfers_id_patch"]) {
      expect(WRITE_CATALOG.find((x) => x.id === id)?.deletesRows, id).toBeTruthy();
    }
    expect(WRITE_CATALOG.find((x) => x.id === "scm_stock_transfers_id_patch")?.deletesRows?.tables).toContain("stock_transfer_lines");
    expect(WRITE_CATALOG.find((x) => x.id === "scm_credit_notes_id_patch")?.deletesRows?.tables).toContain("acc_credit_note_lines");
  });
  test("reasons: the items POST routes are internal recompute; from-do names the delivery order", () => {
    expect(route("POST /api/scm/grns/:id/items").why).toBe("internal recompute");
    expect(route("POST /api/scm/sales-invoices/:id/items/from-do/:doId").reason).toMatch(/delivery order's lines/);
  });
});

describe("no delete, ever: undo words are a known list; action words inside a key (as Property OS)", () => {
  test("unitdelete / undoremove are deletes; unarchive / undo are not; statusCode and archival are read", () => {
    for (const p of ["/api/zz/:id/unitdelete", "/api/zz/:id/undoremove"]) expect(isDeleteRoute("POST", p), p).toBe(true);
    for (const p of ["/api/zz/:id/unarchive", "/api/zz/:id/unhide", "/api/zz/:id/undelete", "/api/zz/:id/undo", "/api/zz/:id/unremove"]) expect(isDeleteRoute("POST", p), p).toBe(false);
    for (const b of [{ statusCode: "deleted" }, { kind: "archival" }, { actionKind: "purge" }, { op: "unitdelete" }]) expect(isDeleteAction(b), JSON.stringify(b)).toBe(true);
    for (const b of [{ statusCode: "active" }, { kind: "arrival" }, { action: "undo" }]) expect(isDeleteAction(b), JSON.stringify(b)).toBe(false);
  });
});
