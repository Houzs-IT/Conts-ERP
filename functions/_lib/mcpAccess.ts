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
  '/api/units/export', // the Units export: door, mailbox and lockbox codes, Wi-Fi passwords, utility account numbers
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
  // Any route under or after a reveal step (owners/:id/reveal, guests/:id/reveal.json, .../reveal/x) is refused.
  if (MCP_BLOCKED_PREFIXES.some(b => lower === b || lower.startsWith(`${b}/`)) || /\/reveal(\.|\/|$)/.test(lower)) {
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

/** Field names removed from every reply: credentials and secrets, never needed to answer a question. Door, gate,
 *  mailbox, lockbox and smart-lock codes too (security review, 14 Dec 2026: the Units export's mainDoorPasscode). */
export const SECRET_KEY = /(password|passwd|pass_?code|secret|token|api_?key|pin_?hash|pin_?code|pin_?no|pin_?number|totp|otp_|backup_?code|private_?key|signing_?key|webhook|session_?id|sso|(door|gate|lock|mailbox|lockbox|key_?box|smart_?lock|keypad|access|alarm|wifi)_?(code|pin)|wifi_?pass|lockbox|keypad)/i;
/** A PIN by name: pin, door_pin, mailboxPin, PIN. Case matters, so "spin", "shipping" and "pinned" are not. */
const PIN_KEY = /(?:^|[_-])pin$|^pin[_-]|[a-z0-9]Pin(?:[A-Z_]|$)|(?:^|_)PIN(?:_|$)/;

/** Whether a field name is credential-shaped (SECRET_KEY or a PIN). */
export const isSecretKeyName = (k: string): boolean => SECRET_KEY.test(k) || PIN_KEY.test(k);

/** An access item (door, mailbox, lockbox, smart lock, Wi-Fi, card): its plain `code` and `masked` code are dropped.
 *  The housekeeping job (housekeeping/tasks/:id access[]) and the field repair (field/repairs/:id access[]) carry
 *  the code in a field named just "code", which on its own also names a bank or a contract type. */
const ACCESS_KIND = /(pin|lock|key|wifi|door|gate|mailbox|lockbox|card|guard)/i;
const accessItem = (o: Record<string, unknown>): boolean =>
  'hasCode' in o || ('masked' in o && ('kind' in o || 'label' in o)) ||
  ('code' in o && ('instruction' in o || (typeof o.kind === 'string' && ACCESS_KIND.test(o.kind))));
const ACCESS_CODE_KEYS = new Set(['code', 'masked', 'pin']);

/** Removes credential-shaped fields at any depth. Returns the cleaned value and the field names removed. */
export function redactSecrets(v: unknown): { value: unknown; removed: Set<string> } {
  const removed = new Set<string>();
  const walk = (x: unknown, depth: number): unknown => {
    if (depth > 40) return null;
    if (Array.isArray(x)) return x.map(y => walk(y, depth + 1));
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      const access = accessItem(o);
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(o)) {
        if (isSecretKeyName(k) || (access && ACCESS_CODE_KEYS.has(k))) { removed.add(k); continue; }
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

/** Query keys that make a link a credential on its own: these words anywhere in the key (access_token, oobCode,
 *  sig, authuser...), or exactly t / tk / jwt. */
const SIGNIN_QUERY = /(token|otp|oob|code|key|sig|auth|ticket|session|invite|invitation|magic|reset)|^(t|tk|jwt|sid|login)$/i;
/** Query keys that carry a meeting's or a file's password: taken out of the link, the link kept (Zoom ?pwd=). */
const PASSCODE_QUERY = /^(pwd|pw|pass|passcode|password|tk)$/i;
/** Path words of a sign-in or password page. */
const SIGNIN_PATH = /(^|[/_-])(reset|forgot|invite|invitation|accept-invite|magic|sign-?in|signin|login|log-?in|verify|activate|set-?password|passwordless|one-?time|otp|unsubscribe)([/_.-]|$)/i;
const LINK_CHARS = `[^\\s"'<>\`)\\]]`;
/** A URL in text: absolute (http/https/www.), a bare host.tld/path, or a site-relative path with a query. */
const URL_IN_TEXT = new RegExp(
  `(?:\\bhttps?:\\/\\/|\\bwww\\.)${LINK_CHARS}+` +
  `|(?<![\\w@./-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,24}(?::\\d{1,5})?\\/${LINK_CHARS}*` +
  `|(?<![\\w/.])\\/[A-Za-z0-9._~/-]+\\?${LINK_CHARS}+`, 'gi');

/** Text with the escapes a link hides behind undone: HTML entities for "/", ":", "?", "=", "&", "#" and JSON's "\/". */
export function unescapeLinkText(s: string): string {
  const named: Record<string, string> = { sol: '/', colon: ':', quest: '?', equals: '=', amp: '&', num: '#', period: '.', percnt: '%' };
  let out = s.replace(/\\\//g, '/');
  for (let i = 0; i < 3; i++) {
    const next = out
      .replace(/&#x([0-9a-f]{1,6});?/gi, (m, h) => { const c = parseInt(h, 16); return c < 0x110000 ? String.fromCodePoint(c) : m; })
      .replace(/&#(\d{1,7});?/g, (m, d) => { const c = Number(d); return c < 0x110000 ? String.fromCodePoint(c) : m; })
      .replace(/&(sol|colon|quest|equals|amp|num|period|percnt);/gi, (m, n: string) => named[n.toLowerCase()] ?? m);
    if (next === out) break;
    out = next;
  }
  return out;
}

const decodeRounds = (v: string): string[] => {
  const seen = [v];
  let cur = v;
  for (let i = 0; i < 3; i++) {
    let next: string;
    try { next = decodeURIComponent(cur.replace(/\+/g, ' ')); } catch { break; }
    if (next === cur) break;
    seen.push(next);
    cur = next;
  }
  return seen;
};

/** Whether one link (absolute, www., bare host.tld/path, or site-relative) can sign someone in or set a password.
 *  Query values are decoded (up to 3 rounds) and checked again, so a tracking wrapper (?u=https%3A%2F%2F...) does not
 *  hide the link inside it. */
export function isSignInLink(link: string, depth = 0): boolean {
  const raw = unescapeLinkText(link);
  let u: URL;
  try {
    const abs = /^https?:\/\//i.test(raw) || raw.startsWith('/') ? raw : `https://${raw}`;
    u = new URL(abs, 'http://x');
  } catch {
    return /[?&#][^=&#]*(token|otp|oob|code|key|sig|auth|ticket|session|invite|magic|reset|t|tk)=/i.test(raw);
  }
  for (const [k, val] of u.searchParams) {
    if (SIGNIN_QUERY.test(k)) return true;
    if (depth < 3) {
      for (const d of decodeRounds(val)) {
        if (/(?:https?:\/\/|www\.|^\/|[a-z0-9-]\.[a-z]{2,}\/)/i.test(d) && withholdLinksInText(d, depth + 1).hit) return true;
        if (/[?&](token|otp|oob|code|key|sig|auth|ticket|session|invite|magic|reset|t|tk)[^=&]*=/i.test(d)) return true;
      }
    }
  }
  if (u.hash && /(^|[#&?])[^=&#]*(token|otp|oob|code|key|sig|auth|ticket|session)[^=&#]*=/i.test(u.hash)) return true;
  for (const path of decodeRounds(u.pathname)) if (SIGNIN_PATH.test(path)) return true;
  return false;
}

/** A link without its password query keys (PASSCODE_QUERY), or the link itself when it has none. */
function withoutPasscode(link: string): string {
  const q = link.indexOf('?');
  if (q < 0) return link;
  const hashAt = link.indexOf('#', q);
  const query = link.slice(q + 1, hashAt < 0 ? undefined : hashAt);
  const kept = query.split('&').filter(kv => !PASSCODE_QUERY.test(decodeRounds(kv.split('=')[0]).pop() ?? ''));
  if (kept.length === query.split('&').length) return link;
  return link.slice(0, q) + (kept.length ? `?${kept.join('&')}` : '') + (hashAt < 0 ? '' : link.slice(hashAt));
}

/** One text with every sign-in link replaced by LINK_WITHHELD and every link's password keys taken out. When the text
 *  hid a link behind entities or "\/", the result is the unescaped text. */
export function withholdLinksInText(s: string, depth = 0): { text: string; hit: boolean } {
  const plain = unescapeLinkText(s);
  let hit = false;
  const text = plain.replace(URL_IN_TEXT, m => {
    // A sentence's full stop or comma is not part of the link.
    const trail = /[.,;:!?]+$/.exec(m)?.[0] ?? '';
    const link = trail ? m.slice(0, -trail.length) : m;
    // A meeting's password keys go first (Zoom ?pwd=, Webex &passcode=): the rest of the link is then judged.
    const kept = withoutPasscode(link);
    if (isSignInLink(kept, depth)) { hit = true; return LINK_WITHHELD + trail; }
    if (kept !== link) { hit = true; return kept + trail; }
    return m;
  });
  return hit ? { text, hit } : { text: s, hit };
}

/** Withholds sign-in links at any depth: a SIGNIN_LINK_KEY field's value, and any sign-in link in any text.
 *  `withheld`: the field names whose value was withheld, plus "text" when a link inside text was. */
export function withholdSignInLinks(v: unknown): { value: unknown; withheld: Set<string> } {
  const withheld = new Set<string>();
  const walk = (x: unknown, depth: number): unknown => {
    if (depth > 40) return null;
    if (typeof x === 'string') {
      if (!/[/&\\]|www\./i.test(x)) return x;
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

/** Both scrubs (credential fields, sign-in links) on one JSON value. */
export function scrubValue(v: unknown): unknown {
  return withholdSignInLinks(redactSecrets(v).value).value;
}

/** Both scrubs on one tool text (security review, 14 Dec 2026): whole JSON, notes lines before JSON (erp_get), or
 *  plain text (errors, "The ERP says ...", Mail Center's answers), whichever it is. */
export function scrubText(t: string): string {
  const trimmed = t.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.stringify(scrubValue(JSON.parse(trimmed))); } catch { /* not JSON: scanned as text below */ }
  }
  const nl = t.search(/\n[{[]/);
  if (nl > 0) {
    try { return `${withholdLinksInText(t.slice(0, nl)).text}\n${JSON.stringify(scrubValue(JSON.parse(t.slice(nl + 1))))}`; } catch { /* as text */ }
  }
  return withholdLinksInText(t).text;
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
  return { path, outcome: 'opened', status, hidden: removed, sensitive: keys.filter(k => SENSITIVE_KEY.test(k) && !isSecretKeyName(k)).sort() };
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
