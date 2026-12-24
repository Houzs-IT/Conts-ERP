// The AI Connector never deletes anything (owner rule, 15 Dec 2026). This finds every write route whose handler, or a
// helper it calls (the same file and relative imports, 3 levels deep), deletes rows: SQL `DELETE FROM`, a Supabase-style
// `.from("t")...delete()`, a stored file deleted (`env.X.delete(...)`), or a soft delete (deleted_at / is_deleted /
// archived / archived_at / trashed / is_hidden set). src/conts/mcp/write-conts/generate.ts makes each such route never
// (excluded), unless src/conts/mcp/write-conts/delete-overrides.ts names its tables with a reason.
//
// It starts from the route's own handlers (their compiled text keeps the same SQL strings and helper names under every
// compiler, so the generator (tsx) and the ratchet test (vitest) find the same thing), finds each helper they call by
// name among the functions in src, and from there follows the source file by file. Same approach as
// Houzs-IT/hookka-erp-testing scripts/gen-mcp-write-catalog.mjs (deletesIn). Node only: never imported by the Worker.
import fs from "node:fs";
import path from "node:path";
import { writeRoutesOf } from "../src/conts/mcp/write/catalog";
import type { DeleteScan } from "../src/conts/mcp/write/types";

type RouteRow = { method: string; path: string; handler: unknown };

const SRC = path.resolve(__dirname, "../src");

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, out);
    else if (/\.ts$/.test(e.name) && !/\.(test|spec)\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(full);
  }
  return out;
}

/** Comments are not code: a DELETE FROM in a comment deletes nothing. */
export const stripComments = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

/** A named function: `function f`, `const f = (...) =>`, and (second review of #1776/#1779) `const f = guard(async
 *  (c) => ...)`, a handler made by a wrapper, whose body is the code inside the call. */
const DECL = /^(?:export\s+)?(?:async\s+)?function\s*\*?\s*(\w+)|^(?:export\s+)?const\s+(\w+)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=\n]+)?=>|^(?:export\s+)?const\s+(\w+)\s*(?::[^=\n]+)?=\s*(?:await\s+)?\w+(?:\.\w+)*\s*(?:<[^<>\n]*>)?\(/gm;
const TOP = /^(?:export |function |async |const |let |var |type |interface |class |enum |\w+\.(?:get|post|put|patch|delete|use|route|all|on)\()/gm;

interface FileInfo { src: string; fns: Map<string, string>; imports: Map<string, { file: string; name: string }> }
const files = new Map<string, FileInfo>();

function info(file: string): FileInfo {
  const hit = files.get(file);
  if (hit) return hit;
  const out: FileInfo = { src: "", fns: new Map(), imports: new Map() };
  files.set(file, out);
  if (!fs.existsSync(file)) return out;
  const src = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  out.src = src;
  const tops = [...src.matchAll(TOP)].map((m) => m.index!);
  for (const m of src.matchAll(DECL)) {
    const end = tops.find((t) => t > m.index!) ?? src.length;
    out.fns.set((m[1] ?? m[2] ?? m[3])!, src.slice(m.index!, end));
  }
  for (const m of src.matchAll(/^import\s+(?!type\s)([^;]+?)\s+from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)) {
    const base = path.join(path.dirname(file), m[2].replace(/\.(ts|js)$/, ""));
    const target = [`${base}.ts`, path.join(base, "index.ts")].find((x) => fs.existsSync(x));
    if (!target) continue;
    const named = m[1].match(/\{([^}]*)\}/);
    for (const part of named ? named[1].split(",") : []) {
      const [orig, alias] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (orig) out.imports.set((alias ?? orig).trim(), { file: target, name: orig.trim() });
    }
  }
  return out;
}

/** Pure caches and work queues that mirror other data, not records anyone keeps: clearing them is never a delete. */
const DERIVED_TABLE = /(_snapshot|_snapshots|_cache|_presence|_replying|_mirror_log|_recompute_queue)$/;
const DEL_SQL = /\bDELETE\s+FROM\s+["`]?([\w.]+)/gi;
const DEL_DYN = /\bDELETE\s+FROM\s+["`]?\$\{/i;
const SB_DEL = /\.delete\(\s*\)/g;
const SB_FROM = /(?:\.from|\bscopedFrom|\bfromScoped)\(\s*['"`]([\w.]+)['"`]/g;
/** scm/lib/replace-rows.ts: deletes the named table's matching rows, then inserts (one transaction). Its own
 *  .delete() names no table, so the table is read from the call (review of #1768). */
const REPLACE_ROWS = /\breplaceRowsInOneTransaction\)?\s*\(\s*\w+\s*,\s*['"`]([\w.]+)['"`]/g;
/** A stored file deleted (the R2 buckets; a KV cache entry is not a record). */
/** A stored file or key removed from R2 or KV: a named bucket, env.X.delete(...), c.env.X?.delete(...), bucket/kv.delete(...). */
const STORE_DEL = /(?:\b(?:POD_BUCKET|SO_ITEM_PHOTOS|PUBLIC_ASSETS|SLIPS)!?|\benv\.[A-Z][A-Z0-9_]*!?\??|\b\w*(?:bucket|Bucket|BUCKET|kv|KV|r2|R2)\w*!?\??)\.delete\(/;
/** A status set to a removing word, in SQL (status = 'archived') or an object ({ status: "deleted" }). */
const SOFT_STATUS = /\b(?:status|state)["'`]?\s*[=:]\s*['"`](archived|deleted|trashed|hidden|removed|purged)['"`]/i;
const SOFT_SQL = /\bSET\b[^;`]{0,300}?\b(deleted_?at|is_?deleted|archived_?at|is_?archived|archived|trashed(?:_?at)?|hidden_?at|is_?hidden)\s*=(?!\s*(?:NULL|null|false|FALSE|0|EXCLUDED\.)\b)/i;
const SOFT_OBJ = /\.update\(\s*\{[^}]{0,500}?\b(deleted_?at|is_?deleted|archived_?at|is_?archived|archived|trashed(?:_?at)?|hidden_?at|is_?hidden|deletedAt|isDeleted|archivedAt|isArchived|trashedAt|hiddenAt|isHidden)\s*:(?!\s*(?:null|false|0|undefined)\b)/;
/** Second review of #1779, item 3: a whole record switched off (is_active / active = false) is a soft delete, and so is a
 *  status set to void; a void counts only outside an explicit cancel or void route (owner rule: those keep the record
 *  and are high, not excluded). */
const ACTIVE_OFF_SQL = /\bSET\b[^;`]{0,300}?\b(is_?active|active)\s*=\s*(false|FALSE|0)\b/;
const ACTIVE_OFF_OBJ = /\.(?:update|upsert)\(\s*\{[^}]{0,500}?\b(is_?active|isActive|active)\s*:\s*(false|0)\b/;
const VOID_STATUS = /\b(?:status|state)["'`]?\s*[=:]\s*['"`](void|voided)['"`]/i;
/** An explicit cancel or void route: its own state change to void is the owner-allowed one. */
export const CANCEL_ROUTE = /\/(cancel|void)(-[\w-]+)?$/;

/** Where the text (and what it calls) deletes rows: one hit per place ("" = the handler itself, else "file#function"),
 *  with the tables it deletes from and whether it soft-deletes. */
export function deletesIn(text: string, file: string | null, opts: { voidAllowed?: boolean } = {}): DeleteScan {
  const hits = new Map<string, { tables: Set<string>; soft: boolean }>();
  const seen = new Set<string>();
  const walk = (t0: string, f: string | null, where: string, depth: number) => {
    const t = stripComments(t0);
    const tables = new Set<string>();
    let soft = false;
    const add = (x: string) => { const k = x.toLowerCase(); if (!DERIVED_TABLE.test(k)) tables.add(k); };
    for (const m of t.matchAll(DEL_SQL)) add(m[1]);
    if (DEL_DYN.test(t)) add("(dynamic)");
    for (const m of t.matchAll(SB_DEL)) {
      // The chain this .delete() ends: back to the statement before it.
      const back0 = t.slice(Math.max(0, m.index! - 1500), m.index!);
      const back = back0.slice(back0.lastIndexOf(";") + 1);
      const froms = [...back.matchAll(SB_FROM)];
      // A generic query wrapper (scopedFrom ...) holds .delete() for its callers: only a call that names its table counts there.
      if (froms.length) add(froms[froms.length - 1][1]);
      else if (depth === 0) add("(unknown table)");
    }
    for (const m of t.matchAll(REPLACE_ROWS)) add(m[1]);
    if (STORE_DEL.test(t)) add("(stored file)");
    if (SOFT_SQL.test(t) || SOFT_OBJ.test(t) || SOFT_STATUS.test(t) || ACTIVE_OFF_SQL.test(t) || ACTIVE_OFF_OBJ.test(t)) soft = true;
    if (!opts.voidAllowed && VOID_STATUS.test(t)) soft = true;
    if (tables.size || soft) hits.set(where, { tables, soft });
    if (depth >= 3) return;
    // Calls: name( and, in compiled text, (0, import_x.name)( .
    const names = new Set([...t.matchAll(/\b(\w+)\)?\s*(?:<[^<>()]*>)?\(/g)].map((m) => m[1]));
    // A function passed by name, not called here: guarded(soMoneyRefundHandler), app.post("/x", mw, handler) (second
    // review of #1776, item 1). Only in source, where the name is looked up in this file and its imports.
    if (f !== null) for (const m of t.matchAll(/[(,]\s*(\w+)\s*(?=[,)])/g)) names.add(m[1]);
    for (const name of names) {
      const targets: { file: string; name: string }[] = [];
      if (f === null) targets.push(...(GLOBAL.get(name) ?? []));
      else {
        const mod = info(f);
        if (mod.fns.has(name)) targets.push({ file: f, name });
        else if (mod.imports.has(name)) targets.push(mod.imports.get(name)!);
      }
      for (const target of targets) {
        const key = `${target.file}#${target.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const body = info(target.file).fns.get(target.name);
        if (body) walk(body, target.file, `${path.relative(SRC, target.file).split(path.sep).join("/")}#${target.name}`, depth + 1);
      }
    }
  };
  walk(text, file, "", 0);
  const list = [...hits].map(([where, h]) => ({ where, tables: [...h.tables].sort(), soft: h.soft })).sort((a, b) => (a.where < b.where ? -1 : 1));
  return { tables: [...new Set(list.flatMap((h) => h.tables))].sort(), soft: list.some((h) => h.soft), hits: list };
}

/** Every named function in src, by name (a compiled handler names its helpers but not their files). */
const GLOBAL = new Map<string, { file: string; name: string }[]>();

const fnText = (h: unknown): string => {
  try {
    return typeof h === "function" ? Function.prototype.toString.call(h) : "";
  } catch {
    return "";
  }
};
/**
 * The route's registration in the source (independent review of #1776, MUST-FIX 1): a handler wrapped in a helper
 * (`guarded(false, async (c) => ...)`, `handle(...)`) is, at run time, the wrapper's closure, so its compiled text is
 * the wrapper and not the code inside. The registration statement in the source holds that code, so it is read too.
 * Which statement: same method, the full path ends with its path text at a segment boundary, in a file mounted at the
 * prefix before it; the longest such text wins.
 */
const REG = /^[ \t]*\w+\.(get|post|put|patch|delete|all|on)\(\s*(['"`])([^'"`]*)\2/gm;
let REGS: { method: string; text: string; file: string; body: string }[] | null = null;
function registrations() {
  if (REGS) return REGS;
  REGS = [];
  for (const f of walkFiles(SRC)) {
    const src = info(f).src;
    const tops = [...src.matchAll(TOP)].map((m) => m.index!);
    const regs = [...src.matchAll(REG)];
    regs.forEach((m, i) => {
      const next = Math.min(regs[i + 1]?.index ?? src.length, tops.find((t) => t > m.index! + 1) ?? src.length);
      REGS!.push({ method: m[1].toUpperCase(), text: m[3], file: f, body: src.slice(m.index!, next) });
    });
  }
  return REGS;
}
const endsAtSegment = (full: string, text: string) => text !== "" && text !== "/" && full.endsWith(text) && (full.length === text.length || text.startsWith("/") || full[full.length - text.length - 1] === "/");
/** Where each router file is mounted: `.route("/grns", grns)` with grns imported from that file -> "/grns". */
let MOUNTS: Map<string, string[]> | null = null;
function mounts() {
  if (MOUNTS) return MOUNTS;
  const out = new Map<string, string[]>();
  for (const f of walkFiles(SRC)) {
    const mod = info(f);
    const defaults = new Map<string, string>();
    for (const m of mod.src.matchAll(/^import\s+(\w+)\s*(?:,\s*\{[^}]*\})?\s+from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)) {
      const base = path.join(path.dirname(f), m[2].replace(/\.(ts|js)$/, ""));
      const target = [`${base}.ts`, path.join(base, "index.ts")].find((x) => fs.existsSync(x));
      if (target) defaults.set(m[1], target);
    }
    for (const m of mod.src.matchAll(/\.route\(\s*['"`]([^'"`]*)['"`]\s*,\s*(\w+)\s*\)/g)) {
      const target = mod.imports.get(m[2])?.file ?? defaults.get(m[2]) ?? (mod.fns.has(m[2]) ? f : undefined);
      if (target) out.set(target, [...(out.get(target) ?? []), m[1].replace(/\/$/, "")]);
    }
  }
  MOUNTS = out;
  return out;
}
function registrationScan(method: string, full: string): DeleteScan {
  const none: DeleteScan = { tables: [], soft: false, hits: [] };
  const cands = registrations().filter((r) => r.method === method && endsAtSegment(full, r.text));
  // The file must be mounted where the path says (several routers register "/:id/items"); a file with no mount found
  // counts only when it is the one candidate.
  const placed = cands.filter((r) => (mounts().get(r.file) ?? []).some((p) => full.endsWith(p + (r.text.startsWith("/") ? r.text : `/${r.text}`))));
  const pick = placed.length ? placed : cands.length === 1 && !mounts().has(cands[0].file) ? cands : [];
  if (!pick.length) return none;
  const longest = Math.max(...pick.map((r) => r.text.length));
  return mergeAll(pick.filter((r) => r.text.length === longest).map((r) => deletesIn(r.body, r.file, { voidAllowed: CANCEL_ROUTE.test(full) })));
}
function mergeAll(list: DeleteScan[]): DeleteScan {
  const by = new Map<string, { tables: Set<string>; soft: boolean }>();
  for (const d of list) for (const h of d.hits) {
    const at = by.get(h.where) ?? { tables: new Set<string>(), soft: false };
    for (const t of h.tables) at.tables.add(t);
    at.soft ||= h.soft;
    by.set(h.where, at);
  }
  const hits = [...by].map(([where, h]) => ({ where, tables: [...h.tables].sort(), soft: h.soft })).sort((a, b) => (a.where < b.where ? -1 : 1));
  return { tables: [...new Set(hits.flatMap((h) => h.tables))].sort(), soft: hits.some((h) => h.soft), hits };
}
const merged = (a: DeleteScan, b: DeleteScan): DeleteScan => mergeAll([a, b]);

/** Every write route (not an HTTP DELETE: that is never by the rule) whose handler deletes rows, by "METHOD /path". */
export function scanDeletes(routes: readonly RouteRow[]): Record<string, DeleteScan> {
  if (!GLOBAL.size) {
    for (const f of walkFiles(SRC)) for (const name of info(f).fns.keys()) GLOBAL.set(name, [...(GLOBAL.get(name) ?? []), { file: f, name }]);
  }
  const out: Record<string, DeleteScan> = {};
  for (const w of writeRoutesOf(routes)) {
    if (w.method === "DELETE") continue;
    // The route's own handlers (compiled text: the same names and strings in every compiler), then their helpers in
    // the source files, followed file by file.
    const own = routes.filter((r) => r.method.toUpperCase() === w.method && r.path === w.path).map((r) => fnText(r.handler)).join("\n;\n");
    const d = merged(deletesIn(own, null, { voidAllowed: CANCEL_ROUTE.test(w.path) }), registrationScan(w.method, w.path));
    if (d.hits.length) out[`${w.method} ${w.path}`] = d;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}
