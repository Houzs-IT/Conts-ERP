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
import { WRITE_CATALOG } from "../src/conts/mcp/write-conts/catalog.generated";
import { WRITE_MODULES } from "../src/conts/mcp/write-conts/modules";
import { CONTS_TIER_RULES } from "../src/conts/mcp/write-conts/rules";
import { CONTS_WRAPPERS } from "../src/conts/mcp/write-conts/wrappers";
import { ENGINE_SCREENS } from "../src/conts/mcp/help/screens";
import { GUIDES, explainScreen, howTo, showMe, whereIs, type HelpDeps } from "../src/conts/mcp/help/help";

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
    expect(decisive(buildCatalog(app.routes, auth))).toEqual(decisive(WRITE_CATALOG));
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

  test("deletes, money, access and outside sends are high (or excluded)", () => {
    for (const e of WRITE_CATALOG) {
      if (e.tier === "excluded") continue;
      if (e.method === "DELETE" || ["accounting", "access", "hr", "announcements"].includes(e.module)) expect(e.tier, e.id).toBe("high");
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
