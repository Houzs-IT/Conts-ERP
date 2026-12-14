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
  // Read hardening (14 Dec 2026): the pending invitations list carries each invitation's live sign-up link
  // (invite_url = /invite/<token>). Nothing in it is needed to answer a question that the users list does not answer.
  "/api/users/invitations",
];

/** Never readable through the connector either: GET routes that MINT a one-time token or a signed link as they answer
 *  (a delivery order's or a run's public scan token, a line photo's signed storage URL). The connector returns files
 *  themselves, never links, so nothing here is ever needed. Matched on the path with its :params filled. */
export const MCP_BLOCKED_PATTERNS: readonly RegExp[] = [/\/scan-token$/, /\/photos\/[^/]+\/signed$/];

export type PathDecision = { ok: true; path: string } | { ok: false; reason: string };

/** Normalise and gate one endpoint path (no query string). */
export function classifyPath(raw: string): PathDecision {
  const p = raw.trim().split("?")[0].split("#")[0];
  if (!p.startsWith("/api/")) return { ok: false, reason: "Paths start with /api/. Use list_endpoints to find one." };
  // Security review 1 (13 Dec 2026): no percent sign at all. Hono decodes %XX before routing (/api/%6dail-personal
  // reaches /api/mail-personal), so any escape could slip past the prefix checks below; no connector path needs one.
  if (p.includes("%")) return { ok: false, reason: "Invalid path: percent-encoded characters are not accepted." };
  if (p.length > 300 || /\.\.|\/\/|\\/.test(p)) return { ok: false, reason: "Invalid path." };
  if (MCP_BLOCKED_PREFIXES.some((b) => p === b || p.startsWith(b + "/")) || MCP_BLOCKED_PATTERNS.some((re) => re.test(p.replace(/\/+$/, "")))) {
    return { ok: false, reason: "That part of Dream Crafter ERP is not available through the AI connector (sign-in, private mail and system sync are never shared)." };
  }
  return { ok: true, path: p.replace(/\/+$/, "") || p };
}

/** Field names removed from every reply: credentials and secrets, never needed to answer a question. */
export const SECRET_KEY = /(password|passwd|secret|token|api_?key|pin_hash|pin_code|totp|otp_|session_pass|private_key|signing_key|r2_key|webhook)/i;

/**
 * Field names of links that sign someone in, create an account or open a portal without signing in (read hardening,
 * 14 Dec 2026): invite_url, invitation_link, reset_url, magic_link, verify_url, accept_url, signup_link, login_url,
 * activation_link, portal_url, signed_url... Removed from every reply like a credential: such a link IS one.
 */
export const LINK_KEY = /(invit(e|ation)s?|reset|magic|verif(y|ication)|accept|sign_?up|log_?in|sign_?in|activat(e|ion)|onboard(ing)?|portal|signed|scan|share|survey)_?(url|link|href|uri)s?$/i;

/** What a sign-in-capable link becomes wherever it appears in a reply's text. */
export const LINK_WITHHELD = "(link withheld)";

/**
 * A URL or path that lets whoever holds it in: an invitation (/invite/<token>), a password reset (/reset/<token>), a
 * magic or verify-email link, a customer or supplier portal (/portal/case/<token>, /portal/supplier/<token>), a
 * satisfaction survey (/survey/<token>), or any link carrying a token, signature or one-time code in its query
 * (?token=, &invite_token=, X-Amz-Signature=, ?sig=, ?otp=). A path token is 16 characters or more (the engine's are
 * 43), so a record id in an engine path is not taken for one.
 */
export const SIGNIN_TOKEN_LINK =
  /\/(?:invite|survey|reset|magic-link|magic|verify-email|portal\/(?:case|supplier))\/[^/?#\s"'<>`\\]{16,}|[?&#](?:[a-z0-9_.-]*token|sig|signature|x-amz-signature|x-amz-credential|otp|magic|invite|code_verifier)=/i;

/** The sign-in pages themselves (/accept-invite, /reset-password, /forgot-password, /magic-link, /verify-email): a
 *  link to one is withheld too. An engine route path (/api/...) of the same name is a route, not a link. */
export const SIGNIN_PAGE = /\/(?:accept-invite|accept-invitation|reset-password|forgot-password|password-reset|magic-link|verify-email)(?![a-z0-9_-])/i;

/** Whether this text holds a sign-in-capable link (see SIGNIN_TOKEN_LINK and SIGNIN_PAGE). */
export const SIGNIN_LINK = { test: (s: string): boolean => SIGNIN_TOKEN_LINK.test(s) || SIGNIN_PAGE.test(s) };

/** One URL-shaped run in text: an http(s) address or a path (a slash, or a query, up to the next space, quote,
 *  bracket or backslash). It starts at "http" or a slash, never inside a JSON escape such as \n. */
const LINK_RUN = /(?:https?:\/\/[^\s"'<>`\\/]*)?[/?&][^\s"'<>`\\]*/gi;

const withheldRun = (run: string): boolean => SIGNIN_TOKEN_LINK.test(run) || (SIGNIN_PAGE.test(run) && !run.startsWith("/api/"));

/** Replaces every sign-in-capable link in a string with LINK_WITHHELD; the rest of the text is kept as it was. */
export function withholdSigninLinks(s: string): string {
  if (!SIGNIN_LINK.test(s)) return s;
  return s.replace(LINK_RUN, (run) => (withheldRun(run) ? LINK_WITHHELD : run));
}

function stripKeys(v: unknown, hidden: (key: string) => boolean, mapString?: (s: string) => string): { value: unknown; removed: Set<string> } {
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
    if (typeof x === "string" && mapString) return mapString(x);
    return x;
  };
  return { value: walk(v, 0), removed };
}

/** Strip credential-shaped and sign-in-link fields (any depth), and withhold any sign-in-capable link left inside
 *  another field's text (a note, a message, a link field by another name). Returns the cleaned value and the names
 *  removed. */
export function redactSecrets(v: unknown): { value: unknown; removed: Set<string> } {
  return stripKeys(v, (k) => SECRET_KEY.test(k) || LINK_KEY.test(k), withholdSigninLinks);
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
