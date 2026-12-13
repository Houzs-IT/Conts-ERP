// What a permission middleware checks, readable after the app is assembled (owner, 13 Dec 2026: the AI Connector's
// write catalog names, for every write route, the permission the route itself checks). A middleware is a closure, so
// its permission key cannot be read back from the function; the factories below record it here as they build it.
// Nothing at request time reads this: it only describes, it never decides.
//
// Used by: middleware/auth.ts (requirePermission and friends), scm/middleware/area-guard.ts (scmAreaGuard), and
// scripts/gen-mcp-write-catalog.ts, which walks app.routes and copies each route's tags into the catalog.

export type GateTag =
  | { kind: "perm"; any: string[] }
  | { kind: "page"; key: string; level: string }
  | { kind: "area"; key: string; writeLevel: string }
  | { kind: "scm" };

const tags = new WeakMap<object, GateTag>();

/** Record what `fn` checks and hand `fn` back unchanged. */
export function tagGate<T extends object>(fn: T, tag: GateTag): T {
  tags.set(fn, tag);
  return fn;
}

/** What a middleware checks, when its factory recorded it. */
export function gateTagOf(fn: unknown): GateTag | null {
  return fn && (typeof fn === "function" || typeof fn === "object") ? tags.get(fn as object) ?? null : null;
}
