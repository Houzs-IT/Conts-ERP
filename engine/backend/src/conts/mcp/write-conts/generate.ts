// Conts only (Dream Crafter AI Connector writes): builds the write catalog from the assembled app's route list. Used by
// scripts/gen-mcp-write-catalog.ts (which writes catalog.generated.ts and the CSV) and by the ratchet test (which
// rebuilds it at test time and compares). Pure: it reads only `app.routes`, the gate tags and handler source text.
import { gateTagOf } from "../../../lib/gate-tags";
import { classifyPath, PERSONAL_ID_KEY } from "../access";
import { ROWS_DELETE_REASON, classifyRoute, deleteScanVerdict } from "../write/classify";
import { catalogCounts, parsePattern, writeRoutesOf, type PatternSeg } from "../write/catalog";
import type { CatalogEntry, DeleteScan, Gate, WriteMethod } from "../write/types";
import { DELETE_PLACE_ALLOW, DELETE_ROUTE_ALLOW } from "./delete-overrides";
import { moduleOf, WRITE_MODULES } from "./modules";
import { CONTS_BODY_DROP, CONTS_BODY_FIELDS, CONTS_CREATES, CONTS_EACH, CONTS_PREVIEWS, CONTS_READ_OVERRIDES, CONTS_READ_PICKS, CONTS_READ_QUERY, CONTS_REPLACE_ALL, CONTS_TIER_RULES } from "./rules";
import { WRAPPER_BODIES } from "./wrappers";

type RouteRow = { method: string; path: string; handler: unknown };

/** "/api/scm/grns/:id/hold" PATCH -> "scm_grns_id_hold_patch". */
export function entryId(method: string, path: string): string {
  const base = path
    .replace(/^\/api\//, "")
    .replace(/:([A-Za-z0-9_]+)(\{[^}]*\})?/g, "$1")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return `${base || "root"}_${method.toLowerCase()}`;
}

/** Middleware path ("/api/scm/*", "/api/renovation/:id/*") covers a route path, segment by segment. */
export function middlewareCovers(mwPath: string, routePath: string): boolean {
  if (mwPath === "*" || mwPath === "/*") return true;
  const wild = mwPath.endsWith("/*");
  const m = (wild ? mwPath.slice(0, -2) : mwPath).split("/").filter(Boolean);
  const r = routePath.split("/").filter(Boolean);
  if (wild ? r.length < m.length : r.length !== m.length) return false;
  return m.every((s, i) => s.startsWith(":") || s === r[i]);
}

const fnText = (h: unknown): string => {
  try {
    return typeof h === "function" ? Function.prototype.toString.call(h) : "";
  } catch {
    return "";
  }
};

const NOT_KEYS = new Set(["json", "text", "trim", "length", "toString", "map", "filter", "some", "every", "slice", "includes", "keys", "values", "entries", "then", "catch"]);

/** Body keys a handler reads, from its source text. A hint: the route's own validation decides. */
export function bodyKeysOf(sources: readonly string[]): string[] {
  const keys = new Set<string>();
  for (const src of sources) {
    for (const m of src.matchAll(/\b(?:body|b|payload|input|data)\??\.([A-Za-z_][A-Za-z0-9_]*)/g)) keys.add(m[1]);
    for (const m of src.matchAll(/const\s*\{([^}]{1,400})\}\s*=\s*(?:await\s+)?(?:c\.req\.json|body\b|await\s+body)/g)) {
      for (const part of m[1].split(",")) {
        const k = part.trim().split(/[:=\s]/)[0];
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) keys.add(k);
      }
    }
  }
  return [...keys].filter((k) => !NOT_KEYS.has(k)).sort().slice(0, 40);
}

/** Permission strings a handler checks inline (hasPermission(user, "x")), for the words only. */
export function inlinePermsOf(sources: readonly string[]): string[] {
  const out = new Set<string>();
  for (const src of sources) for (const m of src.matchAll(/(?:hasPermission|requirePerm|requireHouzsPerm)\([^)]*?["'`]([a-z_*][\w.*:-]{1,60})["'`]/g)) out.add(m[1]);
  return [...out].sort();
}

function gateWords(g: Gate): string {
  if (g.kind === "perm") return g.any.length === 1 ? g.any[0] : `any of ${g.any.join(", ")}`;
  if (g.kind === "page") return `page ${g.key} at ${g.level}`;
  if (g.kind === "area") return `supply chain area ${g.key} at ${g.writeLevel}`;
  return "supply chain access";
}

const segsCompatible = (read: PatternSeg[], write: PatternSeg[]): boolean =>
  read.length <= write.length && read.every((s, i) => (s.kind === "param" ? write[i].kind === "param" : write[i].kind === "static" && write[i].text === s.text));

/** The GET that reads the record a write acts on: the longest authed, connector-readable GET whose segments line up
 *  with the write's and that ends in a parameter (one record, not a list). */
export function readRouteFor(writePath: string, gets: readonly string[]): string | null {
  const w = parsePattern(writePath);
  let best: string | null = null;
  let bestLen = -1;
  for (const g of gets) {
    const r = parsePattern(g);
    if (!r.length || r[r.length - 1].kind !== "param" || !segsCompatible(r, w)) continue;
    if (!classifyPath(g.replace(/:[^/]+/g, "x")).ok) continue;
    if (r.length > bestLen) {
      best = g;
      bestLen = r.length;
    }
  }
  return best;
}

/** For a write inside one record ("PUT /api/x/:id/items/reorder") that no GET reads alone: the GET of the record's
 *  own list at the same address ("/api/x/:id/items"), every write parameter in it. The whole list is the "before". */
export function subListReadFor(writePath: string, gets: readonly string[]): string | null {
  const w = parsePattern(writePath);
  const n = w.filter((s) => s.kind === "param").length;
  if (!n) return null;
  let best: string | null = null;
  for (const g of gets) {
    const r = parsePattern(g);
    if (!r.length || r[r.length - 1].kind !== "static" || r.filter((s) => s.kind === "param").length !== n || !segsCompatible(r, w)) continue;
    if (!classifyPath(g.replace(/:[^/]+/g, "x")).ok) continue;
    if (!best || r.length > parsePattern(best).length) best = g;
  }
  return best;
}

/** The record field a list item names itself by, for a write's one parameter (the list read, below). Only these
 *  plain names are inferred; any other is listed by hand in ./rules.ts CONTS_READ_PICKS after its list was checked. */
const PICK_FIELD: Readonly<Record<string, string>> = { id: "id", code: "code", key: "key" };

/** For a write on one record that no GET reads alone ("/api/x/:id/approve" with only "/api/x"): the list GET at the
 *  write's address up to its one parameter, and the field the record is found by in it. The flow then shows the one
 *  item as the "before" and refuses when the list (read as the person) does not hold it. */
export function listReadFor(writePath: string, gets: readonly string[]): { read: string; readPick: { field: string } } | null {
  const w = parsePattern(writePath);
  const names = w.flatMap((s) => (s.kind === "param" ? [s.name] : []));
  if (names.length !== 1) return null;
  const field = PICK_FIELD[names[0]];
  if (!field) return null;
  const at = w.findIndex((s) => s.kind === "param");
  const list = "/" + w.slice(0, at).map((s) => (s as { text: string }).text).join("/");
  if (!gets.includes(list) || !classifyPath(list).ok) return null;
  return { read: list, readPick: { field } };
}

const ALIAS: Record<string, string> = {
  assr: "service case",
  renovation: "renovation project",
  beta: "renovation record",
  projects: "project",
  "mfg-sales-orders": "sales order",
  "mfg-purchase-orders": "purchase order",
  "delivery-orders-mfg": "delivery order",
  grns: "goods received note",
  "so-amendments": "sales order amendment",
  "po-amendments": "purchase order amendment",
  "purchase-invoices": "purchase invoice",
  "sales-invoices": "sales invoice",
  "ap-invoices": "AP invoice",
  "payment-vouchers": "payment voucher",
  "credit-notes": "credit note",
  "deposit-invoices": "deposit invoice",
  users: "user",
  roles: "role",
  positions: "position",
};
const VERB_WORD = /^(approve|reject|cancel|void|reverse|archive|unarchive|restore|close|reopen|complete|start|skip|unskip|hold|confirm|transition|withdraw|submit|post|unpost|send|remind|reset|revoke|publish|assign|clear|resolve|merge|duplicate|copy|convert|apply|preview|validate|generate|link|unlink|lock|unlock|activate|deactivate|ack|snooze|override|refund|pay|allocate|settle|mark|move|rename|reorder|split|recalc|recompute|retry|requeue|dismiss|accept|decline|sign)/i;
const human = (s: string) => s.replace(/[-_]+/g, " ").trim();
const singular = (s: string) => (ALIAS[s] ? ALIAS[s] : human(s).replace(/ies$/, "y").replace(/sses$/, "ss").replace(/([^s])s$/, "$1"));

/** One line of plain English from the method and path. */
export function summaryFor(method: WriteMethod, path: string): string {
  const segs = parsePattern(path).filter((s) => !(s.kind === "static" && (s.text === "api" || s.text === "scm")));
  const firstParam = segs.findIndex((s) => s.kind === "param");
  const statics = (from: number, to?: number) => segs.slice(from, to).filter((s) => s.kind === "static").map((s) => (s as { text: string }).text);
  if (firstParam < 0) {
    const all = statics(0);
    const noun = singular(all[0] ?? "record");
    const rest = all.slice(1).map(human).join(" ");
    const last = all[all.length - 1] ?? "";
    if (all.length > 1 && VERB_WORD.test(last)) return `${cap(human(last))} ${noun}${all.length > 2 ? ` (${all.slice(1, -1).map(human).join(" ")})` : ""}`;
    const verb = method === "POST" ? "Create" : method === "DELETE" ? "Delete" : method === "PUT" ? "Set" : "Update";
    return `${verb} ${rest ? `${noun} ${rest}` : noun}`;
  }
  const owner = singular(statics(0, firstParam).pop() ?? "record");
  const tail = statics(firstParam);
  const last = tail[tail.length - 1] ?? "";
  const lastIsParam = segs[segs.length - 1].kind === "param";
  if (!tail.length || (lastIsParam && tail.length === 0)) {
    const verb = method === "DELETE" ? "Delete" : method === "PUT" ? "Replace" : method === "POST" ? "Act on" : "Update";
    return `${verb} a ${owner}`;
  }
  const thing = lastIsParam ? singular(last) : tail.map(human).join(" ");
  if (!lastIsParam && VERB_WORD.test(last)) {
    const before = tail.slice(0, -1).map(singular).join(" ");
    return `${cap(human(last))} ${before ? `a ${before} of ` : ""}a ${owner}`;
  }
  const verb = method === "DELETE" ? "Delete" : method === "PUT" ? "Set" : method === "POST" ? "Add" : "Update";
  return `${verb} ${lastIsParam ? `a ${thing}` : thing} on a ${owner}`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The catalog, sorted by path then method. `gate` is the auth middleware (its index splits pre-auth from authed).
 *  `deletes` is the delete scan (scripts/mcp-delete-scan.ts): a route that deletes rows is excluded unless every place
 *  it deletes is allowed in ./delete-overrides.ts (owner rule, 15 Dec 2026: the AI connector never deletes anything). */
export function buildCatalog(routes: readonly RouteRow[], gate: unknown, deletes: Readonly<Record<string, DeleteScan>>): CatalogEntry[] {
  const gateIndex = routes.findIndex((r) => r.handler === gate);
  if (gateIndex < 0) throw new Error("auth gate not found in app.routes");
  const gets = [...new Set(routes.filter((r, i) => i > gateIndex && r.method === "GET").map((r) => r.path))];
  const ids = new Set<string>();
  const out: CatalogEntry[] = [];
  for (const w of writeRoutesOf(routes)) {
    const idxs = routes.map((r, i) => ({ r, i })).filter(({ r }) => r.method.toUpperCase() === w.method && r.path === w.path);
    const firstIdx = idxs[0]?.i ?? 0;
    const preAuth = firstIdx < gateIndex;
    const own = idxs.map(({ r }) => r.handler);
    const mws = routes.filter((r, i) => i < firstIdx && r.method === "ALL" && middlewareCovers(r.path, w.path)).map((r) => r.handler);
    const gates: Gate[] = [];
    const seen = new Set<string>();
    for (const h of [...mws, ...own]) {
      const t = gateTagOf(h);
      if (!t) continue;
      const k = JSON.stringify(t);
      if (seen.has(k)) continue;
      seen.add(k);
      gates.push(t as Gate);
    }
    const sources = own.map(fnText);
    const inline = inlinePermsOf(sources);
    const words = [...gates.map(gateWords), ...(inline.length ? [`checked in the route: ${inline.join(", ")}`] : [])];
    const module = moduleOf(w.path);
    let { tier, reason } = classifyRoute({ method: w.method, path: w.path, module, preAuth }, CONTS_TIER_RULES);
    const scan = deletes[`${w.method} ${w.path}`] as DeleteScan | undefined;
    const verdict = scan ? deleteScanVerdict(`${w.method} ${w.path}`, scan, DELETE_PLACE_ALLOW, DELETE_ROUTE_ALLOW) : null;
    if (verdict && !verdict.allowed && tier !== "excluded") {
      tier = "excluded";
      reason = ROWS_DELETE_REASON;
    }
    // A route allowance's line checks travel with the entry; they need the record read before, and make it high.
    const routeAllow = verdict?.allowed ? DELETE_ROUTE_ALLOW[`${w.method} ${w.path}`] : undefined;
    const keep = routeAllow?.keepLines?.length || routeAllow?.onlyWhen ? routeAllow : undefined;
    let id = entryId(w.method, w.path);
    for (let n = 2; ids.has(id); n++) id = `${entryId(w.method, w.path)}_${n}`;
    ids.add(id);
    const fields = CONTS_BODY_FIELDS[`${w.method} ${w.path}`] as (typeof CONTS_BODY_FIELDS)[string] | undefined;
    const strict = (WRAPPER_BODIES[id] as readonly string[] | undefined) ?? fields?.keys;
    out.push({
      id,
      method: w.method,
      path: w.path,
      module,
      tier,
      summary: summaryFor(w.method, w.path),
      permission: preAuth ? "none (outside the staff sign-in)" : words.length ? words.join(" + ") : "signed-in staff (the route checks the rest)",
      gates: preAuth ? [] : gates,
      // Fields an AI app may never send are not advertised either (the adapter refuses them: independent review of #1776).
      body: strict ? { keys: [...strict].sort(), strict: true } : { keys: bodyKeysOf(sources).filter((x) => !PERSONAL_ID_KEY.test(x) && !(CONTS_BODY_DROP[`${w.method} ${w.path}`] ?? []).includes(x)), strict: false },
      ...(fields?.ids ? { ids: fields.ids } : {}),
      read: preAuth ? null : (CONTS_READ_OVERRIDES[`${w.method} ${w.path}`] ?? readRouteFor(w.path, gets)),
      ...(!preAuth && CONTS_CREATES.has(`${w.method} ${w.path}`) ? { create: true } : {}),
      ...(!preAuth && `${w.method} ${w.path}` in CONTS_READ_QUERY ? { readQuery: CONTS_READ_QUERY[`${w.method} ${w.path}`] } : {}),
      ...(reason ? { reason } : tier === "excluded" ? { reason: "excluded" } : {}),
      ...(scan ? { deletesRows: { tables: scan.tables, soft: scan.soft, ...(verdict?.allowed ? { allowed: verdict.why } : {}) } } : {}),
      ...(keep?.keepLines?.length ? { keepLines: keep.keepLines } : {}),
      ...(keep?.onlyWhen ? { deleteOnlyWhen: keep.onlyWhen } : {}),
    });
    const made = out[out.length - 1];
    // A high-tier write on one record with no GET of its own: its list, and the item in it (never for a create).
    // (A normal entry gets one too when rules.ts names it: its approval card then shows the record as it is.)
    const k = `${w.method} ${w.path}`;
    if (!preAuth && made.tier !== "excluded" && !made.read && !made.create && (made.tier === "high" || k in CONTS_READ_PICKS)) {
      // A whole-setting write with no parameter ("PUT /api/scm/mrp-lead-times"): the GET at the same address reads the
      // whole thing it replaces.
      const same = w.method !== "POST" && !w.path.includes(":") && gets.includes(w.path) && classifyPath(w.path).ok ? w.path : null;
      const sub = same ?? subListReadFor(w.path, gets);
      const pick = k in CONTS_READ_PICKS ? CONTS_READ_PICKS[k] : sub ? { read: sub } : listReadFor(w.path, gets);
      if (pick && classifyPath(pick.read.replace(/:[^/]+/g, "x")).ok) {
        made.read = pick.read;
        if ("readPick" in pick) made.readPick = pick.readPick;
      }
    }
    // Bulk actions read each record they name; whole-run actions show the route's own dry run; whole-set replaces must
    // send every field (rules.ts, reviewed one by one).
    if (!preAuth && made.tier !== "excluded") {
      if (k in CONTS_EACH) made.each = CONTS_EACH[k];
      if (k in CONTS_PREVIEWS) made.preview = CONTS_PREVIEWS[k];
      if (k in CONTS_REPLACE_ALL) made.replaceAll = CONTS_REPLACE_ALL[k];
    }
    if (keep && made.tier !== "excluded") {
      if (!made.read) {
        made.tier = "excluded";
        made.reason = `${ROWS_DELETE_REASON}; its lines cannot be checked without a read route`;
      } else if (made.tier === "normal") made.tier = "high";
    }
  }
  return out.sort((a, b) => (a.path === b.path ? a.method.localeCompare(b.method) : a.path < b.path ? -1 : 1));
}

export function renderCatalogTs(catalog: readonly CatalogEntry[]): string {
  const lines = catalog.map((e) => `  ${JSON.stringify(e)},`);
  return [
    "// GENERATED by scripts/gen-mcp-write-catalog.ts from the engine's own route registrations. Do not edit by hand:",
    "// change src/conts/mcp/write-conts/rules.ts (tiers), modules.ts (modules) or wrappers.ts (strict bodies), then run",
    "// `npm run gen:mcp-write-catalog`. The ratchet test fails when a write route is missing here.",
    'import type { CatalogEntry } from "../write/types";',
    "",
    "export const WRITE_CATALOG: readonly CatalogEntry[] = [",
    ...lines,
    "];",
    "",
  ].join("\n");
}

const csvCell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function catalogCsv(catalog: readonly CatalogEntry[]): string {
  const head = ["id", "method", "path", "module", "tier", "summary", "permission", "body_keys", "read_route", "reason"];
  const rows = catalog.map((e) => [e.id, e.method, e.path, e.module, e.tier, e.summary, e.permission, e.body.keys.join(" "), e.read ?? "", e.reason ?? ""].map(csvCell).join(","));
  return [head.join(","), ...rows].join("\n") + "\n";
}

export function countsMarkdown(catalog: readonly CatalogEntry[]): string {
  const c = catalogCounts(catalog);
  const row = (label: string, m: { total: number; normal: number; high: number; excluded: number }) => `| ${label} | ${m.total} | ${m.normal} | ${m.high} | ${m.excluded} |`;
  return [
    "| Module | Total | Normal | High | Excluded |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...c.modules.map((m) => row(`${WRITE_MODULES[m.module] ?? m.module} (\`${m.module}\`)`, m)),
    row("**All**", c.total),
  ].join("\n");
}
