/**
 * AI Connector: what it may read (functions/_lib/mcpServer.ts). Pure, so it is unit-tested (src/lib/mcpAccess.test.mjs).
 *
 * The boundary is the ERP itself: every tool call re-enters the API in-process as a GET carrying the person's own
 * identity, so the session middleware and each handler's own checks decide, exactly as for that person's browser.
 * This file adds three things on top:
 *   1. paths the connector never reads: sign-in, the person's own security settings, door and lock credentials,
 *      machine-to-machine webhooks and sync, the public pages, and the connector itself;
 *   2. credential-shaped fields removed from every reply, whoever asks;
 *   3. the module list (from the API's own GET routes) for list_modules, and the leak check's helpers.
 */

/** Never readable through the connector, whatever the person's access. */
export const MCP_BLOCKED_PREFIXES = [
  '/api/auth', // sign-in, sessions, password reset, the staging account switcher
  '/api/account', // the person's own password, two-step sign-in and devices
  '/api/access-credentials', // door codes, lock and Wi-Fi passwords
  '/api/connect', // Houzs Connect checking a login, server to server
  '/api/public', // pages for guests who are not signed in
  '/api/mcp', // the connector itself
  '/api/ai-connector', // the connector's admin page
  '/api/demo', // Demo mode switch and its store
  '/api/supply-chain/engine-session', // issues a sign-in for the supply chain engine
  '/api/integrations/channex-webhook', // Channex calling us, and its webhook settings
  '/api/integrations/channex-webhook-setup',
  '/api/integrations/hostplatform-webhook',
  '/api/import', // pulls from HostPlatform
  '/api/system/health/hub-report', // the cron worker's report to the IT Hub
  '/api/table-layouts', // a person's own column layouts, not business data
];

export type PathDecision = { ok: true; path: string } | { ok: false; reason: string };

/** Normalises and gates one endpoint path (no query string).
 *  Security review (14 Dec 2026): a path is taken only in the one spelling a URL parser, the Pages router and an
 *  in-process Request all agree on, so the blocklist below is checked on the address the request really lands on. So:
 *  no "%" at all (no encoded letter such as /api/%61uth), no "." or ".." segment (/api/./auth, /api/x/.), no "//",
 *  no "\", ";", whitespace or control characters, and the path must come back unchanged from `new URL`. The dispatcher
 *  (mcpDispatch.ts) and the session middleware check the final pathname with this again. */
export function classifyPath(raw: string): PathDecision {
  const p = String(raw ?? '').trim().split('?')[0].split('#')[0];
  if (!p.startsWith('/api/')) return { ok: false, reason: 'Paths start with /api/. Use list_modules and list_endpoints to find one.' };
  if (!pathIsCanonical(p)) return { ok: false, reason: 'Invalid path.' };
  const path = p.replace(/\/+$/, '');
  const lower = path.toLowerCase();
  // A full bank account number is shown only to a person who presses Reveal on the screen (owners/:id/reveal,
  // owners/:id/accounts/:accountId/reveal); the connector never asks for one.
  if (MCP_BLOCKED_PREFIXES.some(b => lower === b || lower.startsWith(`${b}/`)) || /\/reveal$/.test(lower)) {
    return { ok: false, reason: 'That part of the ERP is not available through the AI Connector (sign-in, security settings, door codes and system connections are never shared).' };
  }
  return { ok: true, path };
}

/** Whether a path (no query) has exactly one spelling: see classifyPath. */
export function pathIsCanonical(p: string): boolean {
  if (p.length > 300 || /[%\\;\s\x00-\x1f\x7f-\x9f]|\/\//.test(p)) return false;
  if (p.split('/').some(s => s === '.' || s === '..')) return false;
  try {
    return new URL(p, 'http://x').pathname === p;
  } catch {
    return false;
  }
}

/** Field names removed from every reply: credentials and secrets, never needed to answer a question. */
export const SECRET_KEY = /(password|passwd|secret|token|api_?key|pin_?hash|pin_?code|totp|otp_|backup_?code|private_?key|signing_?key|webhook|session_?id|sso)/i;

/** Removes credential-shaped fields at any depth. Returns the cleaned value and the field names removed. */
export function redactSecrets(v: unknown): { value: unknown; removed: Set<string> } {
  const removed = new Set<string>();
  const walk = (x: unknown, depth: number): unknown => {
    if (depth > 40) return null;
    if (Array.isArray(x)) return x.map(y => walk(y, depth + 1));
    if (x && typeof x === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(x as Record<string, unknown>)) {
        if (SECRET_KEY.test(k)) { removed.add(k); continue; }
        out[k] = walk(val, depth + 1);
      }
      return out;
    }
    return x;
  };
  return { value: walk(v, 0), removed };
}

/* ---------- sign-in links ----------
 * Security review (14 Dec 2026): a link that signs someone in or sets their password (a reset link, an invitation, a
 * magic or one-time link, anything carrying ?token=) never goes to an AI app, even inside text it reads (an email
 * snippet in Mail Center, a guest message). A field named for one loses its value; any such link in any text is
 * replaced. Ordinary ERP links (/finance/statements/:id, ?open=...) are kept. */
export const LINK_WITHHELD = '(link withheld)';

/** Field names that hold a sign-in link: resetLink, invite_url, magicLink, loginUrl, unsubscribeUrl... */
export const SIGNIN_LINK_KEY = /(reset|invite|invitation|magic|login|log_?in|sign_?in|signon|sso|setup|activat|onboard|verif|one_?time|otp|unsubscribe|passwordless)[\w-]*(link|url|href|uri)$|^(link|url|href)_?(token|signin|login)$/i;

/** Query keys that make a link a credential on its own. */
const SIGNIN_QUERY = /^(token|t|tk|otp|code|key|sig|signature|auth|access_?token|id_?token|refresh_?token|jwt|ticket|session|sid|reset|invite|magic|login_?token)$/i;
/** Path words of a sign-in or password page. */
const SIGNIN_PATH = /(^|[/_-])(reset|forgot|invite|invitation|accept-invite|magic|sign-?in|signin|login|log-?in|verify|activate|set-?password|passwordless|one-?time|otp|unsubscribe)([/_.-]|$)/i;
/** A URL in text: absolute (http/https/www.) or a site-relative path with a query. */
const URL_IN_TEXT = /(?:\bhttps?:\/\/|\bwww\.)[^\s"'<>`)\]]+|(?<![\w/.])\/[A-Za-z0-9._~/-]+\?[^\s"'<>`)\]]+/gi;

/** Whether one link (absolute or site-relative) can sign someone in or set a password. */
export function isSignInLink(link: string): boolean {
  let u: URL;
  try {
    u = new URL(/^www\./i.test(link) ? `https://${link}` : link, 'http://x');
  } catch {
    return /[?&](token|t|otp|code|key|sig)=/i.test(link);
  }
  for (const k of u.searchParams.keys()) if (SIGNIN_QUERY.test(k)) return true;
  if (u.hash && /(^|[#&?])(token|access_token|id_token|otp|code)=/i.test(u.hash)) return true;
  let path = u.pathname;
  try { path = decodeURIComponent(path); } catch { /* keep the raw path */ }
  return SIGNIN_PATH.test(path);
}

/** One text with every sign-in link replaced by LINK_WITHHELD. */
export function withholdLinksInText(s: string): { text: string; hit: boolean } {
  let hit = false;
  const text = s.replace(URL_IN_TEXT, m => {
    // A sentence's full stop or comma is not part of the link.
    const trail = /[.,;:!?]+$/.exec(m)?.[0] ?? '';
    const link = trail ? m.slice(0, -trail.length) : m;
    if (!isSignInLink(link)) return m;
    hit = true;
    return LINK_WITHHELD + trail;
  });
  return { text, hit };
}

/** Withholds sign-in links at any depth: a SIGNIN_LINK_KEY field's value, and any sign-in link in any text.
 *  `withheld`: the field names whose value was withheld, plus "text" when a link inside text was. */
export function withholdSignInLinks(v: unknown): { value: unknown; withheld: Set<string> } {
  const withheld = new Set<string>();
  const walk = (x: unknown, depth: number): unknown => {
    if (depth > 40) return null;
    if (typeof x === 'string') {
      if (!x.includes('/') && !/www\./i.test(x)) return x;
      const r = withholdLinksInText(x);
      if (r.hit) withheld.add('text');
      return r.text;
    }
    if (Array.isArray(x)) return x.map(y => walk(y, depth + 1));
    if (x && typeof x === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(x as Record<string, unknown>)) {
        if (SIGNIN_LINK_KEY.test(k) && typeof val === 'string' && val) { withheld.add(k); out[k] = LINK_WITHHELD; continue; }
        out[k] = walk(val, depth + 1);
      }
      return out;
    }
    return x;
  };
  return { value: walk(v, 0), withheld };
}

/** Money and people field names: the leak check reports where these reach a staff account (names only, never values). */
export const SENSITIVE_KEY = /(cost|salary|wage|payroll|margin|profit|commission|ic_?no|ic_?num|nric|passport|bank_?acc|account_?no|basic_?pay|allowance|epf|socso|pcb)/i;

export interface RouteInfo { method: string; path: string }

/** Readable GET endpoints (no catch-alls, not blocked), sorted. `prefix` limits them to one module. */
export function readablePaths(routes: RouteInfo[], prefix: string | null): string[] {
  const set = new Set<string>();
  for (const r of routes) {
    if (r.method !== 'GET' && r.method !== '') continue;
    if (!r.path.startsWith('/api/') || r.path.includes('*')) continue;
    if (prefix && !(r.path === prefix || r.path.startsWith(`${prefix}/`))) continue;
    if (!classifyPath(r.path.replace(/:[^/]+/g, 'x')).ok) continue;
    set.add(r.path);
  }
  return [...set].sort();
}

/** One module per first path segment under /api, with how many readable endpoints it has. */
export function moduleCatalog(routes: RouteInfo[]): { prefix: string; endpoints: number }[] {
  const counts = new Map<string, number>();
  for (const p of readablePaths(routes, null)) {
    const prefix = `/api/${p.split('/')[2]}`;
    counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  return [...counts.entries()].map(([prefix, endpoints]) => ({ prefix, endpoints })).sort((a, b) => a.prefix.localeCompare(b.prefix));
}

/** The endpoints the leak check opens: parameter-free GETs. */
export function leakCheckPaths(routes: RouteInfo[]): string[] {
  return readablePaths(routes, null).filter(p => !p.includes(':'));
}

/** Every key name in a JSON value (any depth, capped). */
export function jsonKeys(v: unknown, out: Set<string> = new Set(), depth = 0): Set<string> {
  if (depth > 12 || out.size > 2000) return out;
  if (Array.isArray(v)) {
    for (const x of v.slice(0, 20)) jsonKeys(x, out, depth + 1);
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) { out.add(k); jsonKeys(x, out, depth + 1); }
  }
  return out;
}

export interface LeakRow { path: string; outcome: 'opened' | 'refused' | 'error'; status: number; hidden: string[]; sensitive: string[] }

/** One leak check result: refused, an error, or opened with the money / people field names the reply carried. */
export function analyseBody(path: string, status: number, isError: boolean, body: unknown, removed: string[]): LeakRow {
  if (status === 401 || status === 403) return { path, outcome: 'refused', status, hidden: [], sensitive: [] };
  if (isError) return { path, outcome: 'error', status, hidden: [], sensitive: [] };
  const keys = [...jsonKeys(body)];
  return { path, outcome: 'opened', status, hidden: removed, sensitive: keys.filter(k => SENSITIVE_KEY.test(k) && !SECRET_KEY.test(k)).sort() };
}

/** A friendly app name for the admin page, from the name the AI app registered with. */
/** The AI apps whose return addresses the connector accepts (security review, 14 Dec 2026), by host: what each real
 *  client registers. Claude (claude.ai and Claude Desktop): https://claude.ai/api/mcp/auth_callback, and the same path on
 *  claude.com; ChatGPT: https://chatgpt.com/connector_platform_oauth_redirect. https only, the bare host, no port. */
export const REDIRECT_HOSTS: Record<string, string> = { 'claude.ai': 'Claude', 'claude.com': 'Claude', 'chatgpt.com': 'ChatGPT' };

/** The app a return address belongs to: 'Claude' or 'ChatGPT', or null for any other. This, never the name an app
 *  registered with, is what the consent screen names. */
export function appForRedirect(u: string): string | null {
  try {
    const url = new URL(u);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return null;
    return REDIRECT_HOSTS[url.hostname.toLowerCase()] ?? null;
  } catch {
    return null;
  }
}

/** The app's name for the ERP's own screens (independent review of 4ec5f9a7, item 8): from the return address the
 *  sign-in actually used (`used`, kept on the token since 0475), else from the address(es) it registered when they all
 *  name one app; never the name it gave itself. Special clients of the ERP's own (the morning brief) are named here. */
export function appNameFor(used: string | null | undefined, registered: readonly string[], clientId = ''): string {
  if (clientId === 'mcpc_morning_brief') return 'Morning brief (the ERP itself)';
  const name = (u: string) => appForRedirect(u) ?? (isLoopbackRedirect(u) ? LOCAL_APP_LABEL : null);
  if (used) return name(used) ?? 'An unknown app (unverified)';
  const names = new Set(registered.map(u => name(u) ?? 'An unknown app (unverified)'));
  return names.size === 1 ? [...names][0] : 'An unknown app (unverified)';
}
/** registered redirect_uris as stored (a JSON list). */
export const redirectList = (raw: string | null | undefined): string[] => { try { const v = JSON.parse(raw ?? ''); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };

/** The name an app gave itself, kept only as an unverified label (anyone can register under any name). */
export function appLabel(clientName: string): string {
  const n = (clientName || '').toLowerCase();
  if (n.includes('claude')) return 'Claude';
  if (n.includes('chatgpt') || n.includes('openai')) return 'ChatGPT';
  if (n.includes('gemini') || n.includes('google')) return 'Gemini';
  return clientName || 'AI app';
}

/** What the consent screen calls an app that returns to this computer (never the name it gave itself). */
export const LOCAL_APP_LABEL = 'Local app on your computer (e.g. Claude Code), unverified';

/** A loopback return address for an app on the person's own computer (RFC 8252 section 7.3; owner decision,
 *  14 Dec 2026): exactly http, host exactly "localhost" or "127.0.0.1", any port or none, any path. No other name,
 *  no [::1], no other 127.x, no userinfo, no fragment. Checked on the raw text, so a URL parser's normalising
 *  (http://127.1, http://LOCALHOST., backslashes) cannot widen it. */
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1)(?::(\d{1,5}))?(?:[/?][^#\s\\]*)?$/;
export function isLoopbackRedirect(u: string): boolean {
  const m = LOOPBACK.exec(u);
  if (!m || (m[2] !== undefined && Number(m[2]) > 65535)) return false;
  try {
    const url = new URL(u);
    return url.protocol === 'http:' && url.hostname === m[1] && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

/** A redirect URI an AI app may register: https on claude.ai, claude.com or chatgpt.com (REDIRECT_HOSTS), or a
 *  loopback address on the person's own computer (isLoopbackRedirect). Nothing else. */
export function validRedirectUri(u: string): boolean {
  return appForRedirect(u) !== null || isLoopbackRedirect(u);
}

/** /register throttles: per address (hashed) and for everyone, per hour. */
export const REGISTER_PER_IP_PER_HOUR = 10;
export const REGISTER_PER_HOUR = 200;
/** Null when a registration may go ahead, else the refusal. Unknown counts refuse (fail closed). */
export function registerVerdict(c: { ip: number; all: number } | null): string | null {
  if (!c) return 'Registration is not available just now. Try again later.';
  if (c.ip >= REGISTER_PER_IP_PER_HOUR) return `Too many registrations from this address: at most ${REGISTER_PER_IP_PER_HOUR} an hour.`;
  if (c.all >= REGISTER_PER_HOUR) return 'Too many registrations right now. Try again later.';
  return null;
}

/** PKCE S256 (RFC 7636): BASE64URL(SHA-256(verifier)). */
export async function pkceS256(verifier: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
