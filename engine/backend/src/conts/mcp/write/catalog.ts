// The write catalog's pure helpers: route patterns, filling a pattern with the person's target, and the ratchet that
// holds the catalog to the routes the app really registers. No system-specific code (see ./types.ts).
import type { CatalogEntry, WriteMethod } from "./types";
import { WRITE_METHODS } from "./types";
import { fieldLabel } from "./words";

export type PatternSeg = { kind: "static"; text: string } | { kind: "param"; name: string; re: RegExp | null };

/** "/api/x/:id{[0-9]+}/y" -> segments. A param's {regex} is kept and anchored. */
export function parsePattern(pattern: string): PatternSeg[] {
  return pattern
    .split("/")
    .filter(Boolean)
    .map((s) => {
      if (!s.startsWith(":")) return { kind: "static", text: s } as const;
      const m = /^:([A-Za-z0-9_]+)(?:\{(.+)\})?$/.exec(s);
      const name = m?.[1] ?? s.slice(1);
      let re: RegExp | null = null;
      if (m?.[2]) {
        try {
          re = new RegExp(`^(?:${m[2]})$`);
        } catch {
          re = null;
        }
      }
      return { kind: "param", name, re } as const;
    });
}

export const paramNames = (pattern: string): string[] =>
  parsePattern(pattern).flatMap((s) => (s.kind === "param" ? [s.name] : []));

/** One path value the person gives: no slash, no "..", no control or query characters, at most 120 characters. */
/** A path value that needs no percent-encoding (security review 1: a filled path never carries a '%', so the write
 *  fence compares exactly the path the router runs). Document numbers, ids, uuids and stage keys all fit. */
const SAFE_VALUE = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,119}$/;

export type FillResult = { ok: true; path: string; params: string[] } | { ok: false; error: string };

/**
 * The real path for a pattern and the person's target: a string or number for a one-parameter route, or an object
 * naming each parameter. Values are checked against the route's own {regex} and URL-encoded.
 */
export function fillPattern(pattern: string, target: unknown): FillResult {
  const segs = parsePattern(pattern);
  const names = segs.flatMap((s) => (s.kind === "param" ? [s.name] : []));
  let byName: Record<string, unknown> = {};
  if (Array.isArray(target)) names.forEach((n, i) => (byName[n] = (target as unknown[])[i]));
  else if (target && typeof target === "object") byName = target as Record<string, unknown>;
  else if (target !== undefined && target !== null && target !== "" && names.length === 1) byName = { [names[0]]: target };
  const out: string[] = [];
  const params: string[] = [];
  for (const s of segs) {
    if (s.kind === "static") {
      out.push(s.text);
      continue;
    }
    const raw = byName[s.name];
    const v = typeof raw === "number" && Number.isFinite(raw) ? String(raw) : typeof raw === "string" ? raw.trim() : "";
    if (!v) return { ok: false, error: `Say which record this is for: ${names.map(fieldLabel).join(", ")}.` };
    if (!SAFE_VALUE.test(v) || v === "." || v === "..") return { ok: false, error: `${fieldLabel(s.name)}: that is not a record this can use. Look the record up and try again.` };
    if (s.re && !s.re.test(v)) return { ok: false, error: `${fieldLabel(s.name)}: that is not a record this can use. Look the record up and try again.` };
    out.push(encodeURIComponent(v));
    params.push(v);
  }
  return { ok: true, path: "/" + out.join("/"), params };
}

/** The read pattern filled with the write's parameter values, by position (the generator keeps them in order). */
export function fillByPosition(pattern: string, values: readonly string[]): string | null {
  const names = paramNames(pattern);
  if (names.length > values.length) return null;
  const r = fillPattern(pattern, values.slice(0, names.length));
  return r.ok ? r.path : null;
}

export const routeKey = (method: string, path: string): string => `${method.toUpperCase()} ${path}`;

/** The non-GET routes of an app's route list, de-duplicated (Hono lists a route once per handler). */
export function writeRoutesOf(routes: readonly { method: string; path: string }[]): { method: WriteMethod; path: string }[] {
  const seen = new Set<string>();
  const out: { method: WriteMethod; path: string }[] = [];
  for (const r of routes) {
    const m = r.method.toUpperCase() as WriteMethod;
    if (!WRITE_METHODS.includes(m)) continue;
    const k = routeKey(m, r.path);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ method: m, path: r.path });
  }
  return out;
}

/** The catalog entries whose pattern a real path fits (method and every segment; a param's {regex} when it has one). */
export function entriesMatching(catalog: readonly CatalogEntry[], method: string, path: string): CatalogEntry[] {
  const m = method.toUpperCase();
  const segs = path.split("?")[0].split("/").filter(Boolean);
  return catalog.filter((e) => {
    if (e.method !== m) return false;
    const p = parsePattern(e.path);
    return p.length === segs.length && p.every((s, i) => (s.kind === "static" ? s.text === segs[i] : !s.re || s.re.test(segs[i])));
  });
}

/** The ratchet: registered write routes missing from the catalog, and catalog entries no route backs any more. */
export function catalogDrift(catalog: readonly CatalogEntry[], routes: readonly { method: string; path: string }[]): { missing: string[]; stale: string[] } {
  const have = new Set(catalog.map((e) => routeKey(e.method, e.path)));
  const live = new Set(writeRoutesOf(routes).map((r) => routeKey(r.method, r.path)));
  return { missing: [...live].filter((k) => !have.has(k)).sort(), stale: [...have].filter((k) => !live.has(k)).sort() };
}

export type ModuleCount = { module: string; total: number; normal: number; high: number; excluded: number };

/** Counts per module and in total (the PR body and list_write_actions without a module). */
export function catalogCounts(catalog: readonly CatalogEntry[]): { total: ModuleCount; modules: ModuleCount[] } {
  const by = new Map<string, ModuleCount>();
  const total: ModuleCount = { module: "all", total: 0, normal: 0, high: 0, excluded: 0 };
  for (const e of catalog) {
    const m = by.get(e.module) ?? { module: e.module, total: 0, normal: 0, high: 0, excluded: 0 };
    for (const c of [m, total]) {
      c.total += 1;
      c[e.tier] += 1;
    }
    by.set(e.module, m);
  }
  return { total, modules: [...by.values()].sort((a, b) => a.module.localeCompare(b.module)) };
}

/** Plain body checks every write gets: a JSON object, not too big, no credential-shaped key, and (strict entries)
 *  only the keys the route reads. */
export const FORBIDDEN_BODY_KEY = /(password|passwd|secret|token|api_?key|pin_?hash|pin_?code|totp|otp|private_?key)/i;
export const MAX_BODY_CHARS = 20_000;

/** The first credential-shaped key anywhere in the body, nested objects and arrays included (independent review of
 *  8cbe2dde: a password one level down was not seen). */
export function forbiddenKeyIn(v: unknown, depth = 0): string | null {
  if (depth > 20 || v === null || typeof v !== "object") return null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const k = forbiddenKeyIn(x, depth + 1);
      if (k) return k;
    }
    return null;
  }
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (FORBIDDEN_BODY_KEY.test(k)) return k;
    const inner = forbiddenKeyIn(x, depth + 1);
    if (inner) return inner;
  }
  return null;
}

export function checkBody(entry: CatalogEntry, changes: unknown): { ok: true; body: Record<string, unknown> | null } | { ok: false; error: string } {
  if (changes === undefined || changes === null) return { ok: true, body: entry.method === "DELETE" ? null : {} };
  if (typeof changes !== "object" || Array.isArray(changes)) return { ok: false, error: "Say what to change and its new value." };
  const body = changes as Record<string, unknown>;
  const keys = Object.keys(body);
  if (entry.method === "DELETE" && keys.length === 0) return { ok: true, body: null };
  const bad = forbiddenKeyIn(body);
  if (bad) return { ok: false, error: `${fieldLabel(bad)} cannot be set through the AI. Change it in the app.` };
  if (entry.body.strict) {
    const extra = keys.filter((k) => !entry.body.keys.includes(k));
    if (extra.length) return { ok: false, error: `This change only takes: ${entry.body.keys.map(fieldLabel).join(", ") || "nothing"}. It cannot take: ${extra.map(fieldLabel).join(", ")}.` };
  }
  if (JSON.stringify(body).length > MAX_BODY_CHARS) return { ok: false, error: `That is too much to change at once. Split it into smaller changes.` };
  return { ok: true, body };
}
