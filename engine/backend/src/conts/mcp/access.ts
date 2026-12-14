// Conts only (Dream Crafter AI Connector, ported from the Carres engine's carres/mcp/access.ts): what the connector may
// read, and what it strips.
//
// The connector reads the engine as the person through the engine's own GET routes (./inner.ts, ./routes.ts), so a
// route's own permission, page access and company scope decide what comes back. This file adds the three things
// a route cannot know: the paths no AI app may read whatever the role (sign-in, private mail, sync, outside-party
// portals, the connector itself), the credential-shaped keys removed from every reply, and the cost / profit keys
// removed from a person outside the engine's own finance and product-cost cohorts.

/** Never readable through the connector, whatever the person's role. */
export const MCP_BLOCKED_PREFIXES = [
  "/api/auth",
  "/api/totp",
  "/api/field-pin",
  "/api/push",
  "/api/mcp",
  "/api/ai-actions",
  "/api/mail-center",
  "/api/mail-personal",
  "/api/mail-access-log",
  "/api/mail-acks",
  "/api/mail-claim",
  "/api/inbox",
  "/api/sync",
  "/api/client-errors",
  "/api/chat-callback",
  "/api/agents",
  "/api/assistant",
  "/api/pos-device",
  "/api/survey",
  "/api/track",
  "/api/portal",
  "/api/supplier-portal",
  "/api/public",
  "/api/assr-form-intake",
  "/api/delivery-sheet",
  // Conts: Property OS's server-to-server doors (sign-on, search, mail count, cron, forwarded staff claims).
  "/api/conts-sso",
  "/api/conts-cron",
  "/api/conts-search",
  "/api/conts-mail-waiting",
  "/api/claims-forward",
];

export type PathDecision = { ok: true; path: string } | { ok: false; reason: string };

/** Normalise and gate one endpoint path (no query string). */
export function classifyPath(raw: string): PathDecision {
  const p = raw.trim().split("?")[0].split("#")[0];
  if (!p.startsWith("/api/")) return { ok: false, reason: "Paths start with /api/. Use list_endpoints to find one." };
  // Security review 1 (13 Dec 2026): no percent sign at all. Hono decodes %XX before routing (/api/%6dail-personal
  // reaches /api/mail-personal), so any escape could slip past the prefix checks below; no connector path needs one.
  if (p.includes("%")) return { ok: false, reason: "Invalid path: percent-encoded characters are not accepted." };
  if (p.length > 300 || /\.\.|\/\/|\\/.test(p)) return { ok: false, reason: "Invalid path." };
  if (MCP_BLOCKED_PREFIXES.some((b) => p === b || p.startsWith(b + "/"))) {
    return { ok: false, reason: "That part of Dream Crafter ERP is not available through the AI connector (sign-in, private mail and system sync are never shared)." };
  }
  return { ok: true, path: p.replace(/\/+$/, "") || p };
}

/** Field names removed from every reply: credentials and secrets, never needed to answer a question. */
export const SECRET_KEY = /(password|passwd|secret|token|api_?key|pin_hash|pin_code|totp|otp_|session_pass|private_key|signing_key|r2_key|webhook)/i;

function stripKeys(v: unknown, hidden: (key: string) => boolean): { value: unknown; removed: Set<string> } {
  const removed = new Set<string>();
  const walk = (x: unknown, depth: number): unknown => {
    if (depth > 40) return null;
    if (Array.isArray(x)) return x.map((y) => walk(y, depth + 1));
    if (x && typeof x === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(x as Record<string, unknown>)) {
        if (hidden(k)) {
          removed.add(k);
          continue;
        }
        out[k] = walk(val, depth + 1);
      }
      return out;
    }
    return x;
  };
  return { value: walk(v, 0), removed };
}

/** Strip credential-shaped fields (any depth). Returns the cleaned value and the names removed. */
export function redactSecrets(v: unknown): { value: unknown; removed: Set<string> } {
  return stripKeys(v, (k) => SECRET_KEY.test(k));
}

export const PROFIT_KEY = /(margin|profit|gross_?pct|gp_?pct|markup)/i;
export const PRODUCT_COST_KEY = /(unit_?cost|cost_?price|landed_?cost|avg_?cost|average_?cost|cost_?per_?unit)/i;
export const ANY_COST_KEY = /cost/i;

export type MoneySight = { finance: boolean; productCost: boolean };

/** Which money keys this person may NOT see: profit and cost families by the engine's own cohorts. */
export function moneyKeyHidden(key: string, sight: MoneySight): boolean {
  if (PROFIT_KEY.test(key)) return !sight.finance;
  if (PRODUCT_COST_KEY.test(key)) return !(sight.productCost || sight.finance);
  if (ANY_COST_KEY.test(key)) return !sight.finance;
  return false;
}

/** Strip the money keys this person may not see (any depth). Nobody sees more than both cohorts together. */
export function redactMoney(v: unknown, sight: MoneySight): { value: unknown; removed: Set<string> } {
  if (sight.finance && sight.productCost) return { value: v, removed: new Set() };
  return stripKeys(v, (k) => moneyKeyHidden(k, sight));
}

export type RouteInfo = { method: string; path: string };

/** Readable GET endpoints (no wildcards, not blocked), sorted. */
export function readablePaths(routes: readonly RouteInfo[], prefix: string | null): string[] {
  const set = new Set<string>();
  for (const r of routes) {
    if (r.method !== "GET") continue;
    if (!r.path.startsWith("/api/") || r.path.includes("*")) continue;
    if (prefix && !(r.path === prefix || r.path.startsWith(prefix + "/"))) continue;
    if (!classifyPath(r.path.replace(/:[^/]+/g, "x")).ok) continue;
    set.add(r.path);
  }
  return [...set].sort();
}

/** One module per first path segment (/api/scm/* one level deeper: it is most of the engine). */
export function moduleCatalog(routes: readonly RouteInfo[]): { prefix: string; endpoints: number }[] {
  const counts = new Map<string, number>();
  for (const p of readablePaths(routes, null)) {
    const seg = p.split("/").filter(Boolean);
    const prefix = seg[1] === "scm" && seg[2] && !seg[2].startsWith(":") ? `/api/scm/${seg[2]}` : `/api/${seg[1]}`;
    counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  return [...counts.entries()].map(([prefix, endpoints]) => ({ prefix, endpoints })).sort((a, b) => a.prefix.localeCompare(b.prefix));
}
