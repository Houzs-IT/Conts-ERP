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

/** The characters a connector path may hold: letters, digits and - . _ ~ / @ + , = : (no space, no ; & % \ or
 *  anything a URL parser would rewrite). */
const PATH_CHARS = /^[A-Za-z0-9\-._~/@+,=:]+$/;

/**
 * Whether a path is exactly the path a Request built from it would carry (review of #1712, 14 Dec 2026): no "." or
 * ".." segment, no "//", nothing the URL parser rewrites. `new Request(origin + "/api/./mail-center/x")` asks for
 * /api/mail-center/x, so a path checked before that rewrite is not the path the router sees.
 */
export function isCanonicalPath(p: string): boolean {
  if (!p.startsWith("/") || !PATH_CHARS.test(p) || p.includes("//")) return false;
  if (p.split("/").some((seg) => seg === "." || seg === "..")) return false;
  try {
    return new URL(p, "http://x.invalid").pathname === p;
  } catch {
    return false;
  }
}

/** Normalise and gate one endpoint path (no query string). Also run on the path a connector call actually lands on
 *  (./fence.ts), so the router enforces the same list. */
export function classifyPath(raw: string): PathDecision {
  const p = raw.trim().split("?")[0].split("#")[0];
  if (!p.startsWith("/api/")) return { ok: false, reason: "Paths start with /api/. Use list_endpoints to find one." };
  // Security review 1 (13 Dec 2026): no percent sign at all. Hono decodes %XX before routing (/api/%6dail-personal
  // reaches /api/mail-personal), so any escape could slip past the prefix checks below; no connector path needs one.
  if (p.includes("%")) return { ok: false, reason: "Invalid path: percent-encoded characters are not accepted." };
  if (p.length > 300 || /\.\.|\/\/|\\/.test(p) || !isCanonicalPath(p)) return { ok: false, reason: "Invalid path." };
  // Compared without case: a route that matched regardless of case must not slip past the list.
  const low = p.toLowerCase().replace(/\/+$/, "");
  if (MCP_BLOCKED_PREFIXES.some((b) => low === b || low.startsWith(b + "/")) || MCP_BLOCKED_PATTERNS.some((re) => re.test(low))) {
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

/** One path segment that is a value, not a route pattern (":token" in a route is a parameter name, not a token). */
const TOK = String.raw`(?!:)[^/?#\s"'<>` + "`" + String.raw`\\]+`;

/**
 * Public links that let whoever holds them in, matched wherever they appear (review of #1712: every public token
 * route the engine and its screens serve, from engine/frontend/src/routing/appSurface.ts, portal/PortalApp.tsx,
 * main.tsx and the backend's public mounts in index.ts; no minimum token length):
 *   screens  /invite/<t>  /reset/<t>  /survey/<t>  /cpo/<t> (client PO)  /portal/case/<t>  /portal/case/<ref>/<t>
 *            /portal/supplier/<t>
 *   API      /api/auth/invite/<t>  /api/auth/reset/<t>  /api/survey/<t>  /api/public/do-scan/<t>
 *            /api/public/contractor-calendar/<t>  /api/public/brand-calendar/<t>  /api/public/beta-client/<t>
 *            (/api/public/do-scan/batch/... is the pile scanner's route, not a token: not matched;
 *             /api/portal/... is the portal's own API, its token in a header, not a link: not matched)
 *   queries  any token=, sig=, signature=, X-Amz-Signature=, X-Amz-Credential=, otp=, magic=, invite=, code_verifier=
 */
export const SIGNIN_TOKEN_LINK = new RegExp(
  String.raw`/(?:invite|reset|survey|cpo|magic-link|magic|verify-email)/${TOK}` +
    String.raw`|(?<!/api)/portal/(?:case|supplier)/${TOK}` +
    String.raw`|/api/public/(?:do-scan|contractor-calendar|brand-calendar|beta-client)/(?!batch(?:[/?#]|$))${TOK}` +
    String.raw`|[?&#](?:[a-z0-9_.-]*token|sig|signature|x-amz-signature|x-amz-credential|otp|magic|invite|code_verifier)=`,
  "i",
);

/** The one-letter public links (/d/<t> a delivery order's or run's driver scan code, 10 or 64 characters; /c/<t> a
 *  contractor's calendar; /b/<t> a brand's calendar) and the case tracker (/track/...). They sit at the site's root,
 *  so they are matched only at the start of a link (after the site address, or as a path of their own), never in the
 *  middle of one ("/api/x/d/1", "Lot 3/B/2" are not links). */
export const ROOT_PUBLIC_LINK = new RegExp(String.raw`^(?:https?://[^/\s"'<>]+)?/(?:(?:d|c|b)/${TOK}|track/${TOK})`, "i");

/** The sign-in pages themselves (/accept-invite, /reset-password, /forgot-password, /magic-link, /verify-email): a
 *  link to one is withheld too. An engine route path (/api/...) of the same name is a route, not a link. */
export const SIGNIN_PAGE = /\/(?:accept-invite|accept-invitation|reset-password|forgot-password|password-reset|magic-link|verify-email)(?![a-z0-9_-])/i;

/** One URL-shaped run in text: an http(s) address or a path (a slash, or a query, up to the next space, quote,
 *  bracket or backslash). It starts at "http" or a slash, never inside a JSON escape such as \n. */
const LINK_RUN = /(?:https?:\/\/[^\s"'<>`\\/]*)?[/?&][^\s"'<>`\\]*/gi;

/** One whitespace- or quote-delimited word, where an encoded link hides as a whole (wa.me/...?text=...%2Fportal...). */
const WORD = /[^\s"'<>`]+/g;

/** Whether a run found at `at` in `text` is a sign-in-capable link. */
function runWithheld(run: string, at: number, text: string): boolean {
  if (SIGNIN_TOKEN_LINK.test(run)) return true;
  if (SIGNIN_PAGE.test(run) && !run.startsWith("/api/")) return true;
  // A root link starts a link: after "http(s)://host", or a path not glued to a word before it.
  return ROOT_PUBLIC_LINK.test(run) && (run.startsWith("http") || at === 0 || !/[A-Za-z0-9._~-]/.test(text[at - 1]));
}

/** Whether this text, as it stands, holds a sign-in-capable link. */
function holdsLink(text: string): boolean {
  for (const m of text.matchAll(LINK_RUN)) if (runWithheld(m[0], m.index, text)) return true;
  return false;
}

/** %XX decoded byte by byte (never throws on a malformed escape), and "+" read as a space as a query does. */
const percentDecoded = (s: string): string => s.replace(/\+/g, " ").replace(/%([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

/** The forms a link may hide in: JSON-escaped slashes (https:\/\/...), and up to three rounds of percent-encoding. */
function decodedForms(word: string): string[] {
  const out: string[] = [];
  let cur = word.replace(/\\\//g, "/");
  if (cur !== word) out.push(cur);
  for (let i = 0; i < 3; i++) {
    const next = percentDecoded(cur);
    if (next === cur) break;
    out.push(next);
    cur = next.replace(/\\\//g, "/");
  }
  return out;
}

/** Whether a string holds a sign-in-capable link in any of its forms (plain, JSON-escaped, percent-encoded). */
export const SIGNIN_LINK = { test: (s: string): boolean => holdsLink(s) || decodedForms(s).some(holdsLink) };

/** Replaces every sign-in-capable link in a string with LINK_WITHHELD; the rest of the text is kept as it was. A plain
 *  link is replaced alone; one hidden by escaping or encoding takes the whole word it is in with it. */
export function withholdSigninLinks(s: string): string {
  if (!/[/?&%]/.test(s) || !SIGNIN_LINK.test(s)) return s;
  const plain = s.replace(LINK_RUN, (run: string, at: number) => (runWithheld(run, at, s) ? LINK_WITHHELD : run));
  return plain.replace(WORD, (word) => {
    if (!decodedForms(word).some(holdsLink)) return word;
    // Keep a trailing backslash that escapes the quote after the word, so JSON text stays JSON.
    const tail = /\\+$/.exec(word)?.[0] ?? "";
    return LINK_WITHHELD + (tail.length % 2 === 1 ? "\\" : "");
  });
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
