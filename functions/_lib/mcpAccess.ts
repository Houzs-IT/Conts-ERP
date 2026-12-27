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
  '/api/payouts/export', // the payouts bank upload file: owners' full bank account numbers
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
  '/api/health', // the IT Hub's database check, not business data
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

/** A field or query key as lower-case words: "mainDoorPasscode2" -> main, door, passcode; "x_sig" -> x, sig;
 *  "SSOToken" -> sso, token. Matching words, never substrings, keeps nightsSold, accessories, isSofa,
 *  businessOutcome, assignee, keyword, author, barcode and postcode out of it (re-review of #1714). */
export function keyWords(k: string): string[] {
  return String(k ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])(?=[A-Z][a-z])/g, '$1 ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map(w => w.replace(/\d+$/, ''))
    .filter(Boolean);
}

/** Words that make a field a credential on their own. */
const SECRET_WORDS = new Set([
  'password', 'passwords', 'passwd', 'passcode', 'passcodes', 'pwd', 'passphrase', 'secret', 'secrets', 'token',
  'totp', 'otp', 'sso', 'webhook', 'webhooks', 'apikey', 'privatekey', 'signingkey', 'sessionid', 'backupcode', 'backupcodes',
  'pin', 'pins', 'pincode', 'doorcode', 'gatecode', 'lockcode', 'accesscode', 'wifipass', 'wifipassword', 'pw',
  'entrycode', 'keycode', 'wifikey', 'networkkey',
]);
/** One word that is a credential by how it is built (re-review of #1714): accesstoken, clientsecret, passwordhash,
 *  pinhash, doorpasscode, secretkey, apikey... but never the plural "tokens" (token counters) or "secretary". */
const SECRET_WORD_SHAPE = /(?:token|secret|password|passcode|apikey)$|(?:pass|pw|pin|password|passcode)hash$|(?:secret|private|api|access|signing)key$|^(?:password|passcode)|^secret(?!ar)/;
/** Two words in a row that make one: api key, private key, session id, backup code... */
const SECRET_PAIRS: [Set<string>, Set<string>][] = [
  [new Set(['api', 'private', 'signing', 'secret', 'access', 'encryption']), new Set(['key', 'keys'])],
  [new Set(['session']), new Set(['id'])],
  [new Set(['backup', 'recovery']), new Set(['code', 'codes'])],
  // door, gate, mailbox, lockbox, smart-lock, keypad, alarm, Wi-Fi and access codes and PINs (security review, S1)
  [new Set(['door', 'gate', 'lock', 'unlock', 'mailbox', 'lockbox', 'keybox', 'smartlock', 'keypad', 'alarm', 'wifi', 'access', 'entry', 'key']),
    new Set(['code', 'codes', 'pin', 'pass', 'password'])],
  [new Set(['wifi', 'network']), new Set(['key', 'keys'])],
  [new Set(['pass', 'pw', 'pin', 'password', 'passcode']), new Set(['hash'])],
];

/** Whether a field name is credential-shaped: by its words (keyWords), never by a substring. */
/** More shapes (scrub-limits review), on one word and on the name's words run together (doorPin, door_pin, doorpin):
 *  door / gate / lock / mailbox / keypad / alarm / entry / access / Wi-Fi codes, PINs and passwords; auth, master, HMAC,
 *  private and encryption keys (not "pass key": in The Conts that is a building's access-card job, reservations/:id
 *  passKey, needs_pass_key); verification, reset, SMS, OTP, login and recovery codes. */
const SECRET_JOINED_SHAPE = /^(?:door|gate|lock|lockbox|mailbox|keybox|smartlock|keypad|alarm|unlock|entry|access|wifi)(?:code|pin|pass(?:word|code)?)s?$|^(?:auth|master|hmac|priv|private|encryption)keys?$|^(?:verification|reset|sms|otp|login|recovery)codes?$/;
/** Words that are credentials on their own: JWTs, bearer tokens, Authorization headers, cookies, credentials. */
const SECRET_HEADER_WORDS = new Set(['jwt', 'jwts', 'bearer', 'authorization', 'cookie', 'cookies', 'credential', 'credentials', 'cvv', 'cvc', 'cvv2', 'ssn']);
/** A pin on a map, not a PIN: mapPin, pinLat, pinLng, pinLocation, dropPin, pinCount, pinColor. */
const MAP_PIN_NEIGHBOURS = new Set(['map', 'lat', 'lng', 'lon', 'long', 'latitude', 'longitude', 'location', 'drop', 'count', 'color', 'colour']);

/** Longer than any SECRET_JOINED_SHAPE match ("smartlockpasswords", "verificationcodes"). */
const JOINED_MAX = 24;

/** Names that may be ABOUT a credential rather than the credential (passwordPolicy, tokenCount, tokenExpiresAt,
 *  hasPassword, isPinRequired): kept only when the value is a yes/no, a number, null or a date (aboutValueHarmless);
 *  with any other value (passcodeSet: ["..."], secretType: "...") they are withheld like any credential. */
const ABOUT_LAST_WORDS = new Set(['policy', 'policies', 'count', 'counts', 'expires', 'expiry', 'expiration', 'expired', 'updated', 'changed', 'strength', 'length', 'rule', 'rules', 'required', 'enabled', 'type', 'at', 'date', 'time']);
const FLAG_FIRST_WORDS = new Set(['has', 'is', 'needs', 'requires', 'can']);
const aboutWords = (w: string[]) => w.length > 1 && (ABOUT_LAST_WORDS.has(w[w.length - 1]) || FLAG_FIRST_WORDS.has(w[0]));
export function isAboutSecretName(k: string): boolean {
  return secretVerdict(k) === 4;
}
/** 0: not a credential; 1: a credential; 4: a name about one (kept with a harmless value). Words split once. */
export function secretVerdict(k: string): 0 | 1 | 4 {
  const w = keyWords(k);
  return !secretWords(w) ? 0 : aboutWords(w) ? 4 : 1;
}
/** An ISO date (1900-2099, a real month and day), with an optional hh:mm[:ss[.fff]] time and zone. The time is
 *  only that shape, so "2024-12-15 4455" and "4455-12-15" are not dates. */
const DATE_LIKE = /^(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
/** A written date in a label's value: "12 Dec", "12 December 2024", "Dec 12, 2024". */
const WRITTEN_DATE = /^(?:(?:[1-9]|[12]\d|3[01])[ -](?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]{0,6}\.?(?:[ -](?:19|20)\d\d)?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]{0,6}\.? (?:[1-9]|[12]\d|3[01])(?:,? (?:19|20)\d\d)?)$/i;
/** A value an about-name may keep: true/false, a number, null, a date. */
export function aboutValueHarmless(v: unknown): boolean {
  return v === null || typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && DATE_LIKE.test(v));
}
/** The same for a scalar written in JSON text. */
function aboutJsonHarmless(raw: string): boolean {
  if (raw === 'null' || raw === 'true' || raw === 'false' || /^-?\d/.test(raw)) return true;
  if (raw.charCodeAt(0) !== 34 || raw.length > 40) return false;
  return DATE_LIKE.test(raw.slice(1, -1));
}

export function isSecretKeyName(k: string): boolean {
  return secretWords(keyWords(k));
}
function secretWords(w: string[]): boolean {
  const mapPin = (i: number) => MAP_PIN_NEIGHBOURS.has(w[i - 1] ?? '') || MAP_PIN_NEIGHBOURS.has(w[i + 1] ?? '');
  for (let i = 0; i < w.length; i++) {
    if ((w[i] === 'pin' || w[i] === 'pins') && mapPin(i)) continue;
    if (SECRET_WORDS.has(w[i]) || SECRET_HEADER_WORDS.has(w[i]) || SECRET_WORD_SHAPE.test(w[i]) || SECRET_JOINED_SHAPE.test(w[i])) return true;
    if (i + 1 < w.length && SECRET_PAIRS.some(([a, b]) => a.has(w[i]) && b.has(w[i + 1]))) return true;
  }
  // The words run together, ending in one of the shapes: door_pin -> doorpin, authKey -> authkey, smsCode -> smscode.
  // Only the last words, up to JOINED_MAX characters (the longest shape is 18): linear in the name, however long.
  let tail = w[w.length - 1] ?? '';
  for (let i = w.length - 2; i >= 0 && tail.length + w[i].length <= JOINED_MAX; i--) {
    tail = w[i] + tail;
    if (SECRET_JOINED_SHAPE.test(tail)) return true;
  }
  return false;
}
/** The same rule as a RegExp-shaped object, for callers that test field names with `.test(k)`. */
export const SECRET_KEY = { test: (k: string): boolean => isSecretKeyName(k) };

/** An access item (door, gate, mailbox, lockbox, smart lock, keypad, alarm, Wi-Fi): its plain `code` and `masked`
 *  code are dropped. The housekeeping job (housekeeping/tasks/:id access[]) and the field repair (field/repairs/:id
 *  access[]) carry the code in a field named just "code", which on its own also names a bank, a contract type or a
 *  payment method (a card's `code` survives: cards are not access kinds here). */
const ACCESS_KIND = /(door|gate|mailbox|lockbox|key_?box|smart_?lock|keypad|alarm|wifi|_pin$)/i;
const accessKind = (o: Record<string, unknown>) => typeof o.kind === 'string' && ACCESS_KIND.test(o.kind);
const accessItem = (o: Record<string, unknown>): boolean =>
  'hasCode' in o || ('code' in o && 'instruction' in o) || (accessKind(o) && ('code' in o || 'masked' in o));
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
        const sv = secretVerdict(k);
        const secret = sv === 1 || (sv === 4 && !aboutValueHarmless(val));
        if (secret || (access && ACCESS_CODE_KEYS.has(k))) { removed.add(k); hits++; continue; }
        out[k] = walk(val, depth + 1);
      }
      return out;
    }
    // JSON written into a string ({"data":"{\"password\":...}"}): read, scrubbed and written back, three levels at
    // most; a large one by the text rules.
    if (typeof x === 'string' && /^\s*[{[]/.test(x)) {
      if (strings >= 3) { removed.add('(embedded JSON)'); hits++; return JSON_TEXT_WITHHELD; } // past three levels
      if (x.length > MAX_JSON_PARSE_CHARS) {
        const clean = scrubJsonText(x);
        if (clean === null) { removed.add('(embedded JSON)'); hits++; return JSON_TEXT_WITHHELD; }
        if (clean !== x) { removed.add('(embedded JSON)'); hits++; }
        return clean;
      }
      let inner: unknown;
      try { inner = JSON.parse(x); } catch {
        // Not strict JSON (cut short, a trailing comma): by the text rules, withheld when they cannot tell.
        const clean = scrubJsonText(x);
        if (clean === x) return x;
        removed.add('(embedded JSON)'); hits++;
        return clean === null ? JSON_TEXT_WITHHELD : clean;
      }
      if (!inner || typeof inner !== 'object') return x;
      const before = hits;
      strings++;
      const clean = walk(inner, depth + 1);
      strings--;
      // Nothing removed from the parsed copy: the string as it came, but only when the text rules agree (a key
      // written twice keeps its LAST copy in JSON.parse; the first may hold the credential).
      if (hits === before && scrubJsonText(x) === x) return x;
      if (hits === before) { removed.add('(embedded JSON)'); hits++; }
      return JSON.stringify(clean);
    }
    // Text with JSON members in it ("request body {\"password\":...}", "Size 5\" ... {\"apiKey\":...}"): the text rules.
    if (typeof x === 'string' && x.includes('":')) {
      const clean = scrubJsonText(x);
      if (clean === x) return x;
      removed.add('(embedded JSON)'); hits++;
      return clean === null ? JSON_TEXT_WITHHELD : clean;
    }
    // "Password: hunter2" in a note: the value of a credential line.
    if (typeof x === 'string') {
      const clean = withholdKeyValueLines(x);
      if (clean === x) return x;
      removed.add('(credential line)'); hits++;
      return clean === null ? JSON_TEXT_WITHHELD : clean;
    }
    return x;
  };
  let strings = 0, hits = 0;
  return { value: walk(v, 0), removed };
}

/* ---------- sign-in links ----------
 * Security review (14 Dec 2026): a link that signs someone in or sets their password (a reset link, an invitation, a
 * magic or one-time link, anything carrying ?token=) never goes to an AI app, even inside text it reads (an email
 * snippet in Mail Center, a guest message). A field named for one loses its value; any such link in any text is
 * replaced. Ordinary ERP links (/finance/statements/:id, ?open=..., ?assignee=...) are kept. */
export const LINK_WITHHELD = '(link withheld)';

const LINK_WORDS = new Set(['link', 'links', 'url', 'urls', 'href', 'uri']);
const SIGNIN_LINK_WORDS = new Set(['reset', 'invite', 'invitation', 'magic', 'login', 'signin', 'signon', 'sso', 'setup', 'activation',
  'activate', 'onboard', 'onboarding', 'verify', 'verification', 'otp', 'unsubscribe', 'passwordless', 'onetime']);
/** Field names that hold a sign-in link: resetLink, invite_url, magicLink, loginUrl, signInUrl, unsubscribeUrl... */
export function isSignInLinkKey(k: string): boolean {
  const w = keyWords(k);
  if (w.length < 2 || !LINK_WORDS.has(w[w.length - 1])) return false;
  const head = w.slice(0, -1);
  if (head.some(x => SIGNIN_LINK_WORDS.has(x))) return true;
  const joined = head.join(' ');
  return /\b(sign in|log in|sign on|one time)\b/.test(joined);
}
export const SIGNIN_LINK_KEY = { test: (k: string): boolean => isSignInLinkKey(k) };

/** Query key words that make a link a credential on its own (token, otp, oob, invite, magic, reset, ticket and
 *  session ones, signatures, API and access keys, auth codes and tokens). */
const SIGNIN_QUERY_WORDS = new Set(['token', 'tokens', 'otp', 'oob', 'oobcode', 'ticket', 'session', 'sessionid', 'invite', 'invitation',
  'magic', 'reset', 'signature', 'sig', 'jwt', 'apikey', 'accesskey', 'authcode', 'authtoken', 'oauth', 'totp', 'nonce',
  'secret', 'jsessionid', 'phpsessid', 'sessid', 'samlresponse', 'samlrequest', 'pin', 'idtoken', 'logintoken', 'usertoken']);
const CODE_PARTNERS = new Set(['oob', 'auth', 'verify', 'verification', 'reset', 'otp', 'login', 'access']);
/** Whether one query key is a credential: by its words, never a substring (assignee, keyword, author, barcode,
 *  designation and postcode are not). */
export function isSignInQueryKey(k: string): boolean {
  const raw = String(k ?? '').trim().toLowerCase();
  if (['t', 'tk', 'sid', 'code', 'key', 'auth', 'token'].includes(raw)) return true;
  const w = keyWords(k);
  if (!w.length) return false;
  if (w.some(x => SIGNIN_QUERY_WORDS.has(x)) || SIGNIN_QUERY_WORDS.has(raw.replace(/[^a-z0-9]/g, ''))) return true;
  // the same single-word shapes as a credential field: idtoken, clientsecret, passwordhash, apikey...
  if (isSecretKeyName(k)) return true;
  // ..._key / ...Key: api_key, access_key, x-api-key; not keyword, keys of a list, or key_id
  if (w.length > 1 && w[w.length - 1] === 'key') return true;
  // a code only next to what makes it a sign-in code: oob_code, auth_code, verify_code, reset_code, otp_code, login_code
  if (w.includes('code') && w.some(x => CODE_PARTNERS.has(x))) return true;
  if (w.includes('auth') && w.some(x => x === 'code' || x === 'token')) return true;
  return false;
}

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

const NAMED_ENTITY: Record<string, string> = { sol: '/', colon: ':', quest: '?', equals: '=', amp: '&', num: '#', period: '.', percnt: '%' };

/** The longest text a scrub reads (re-review of #1714, M1): a string or a text file over this is withheld whole, never
 *  passed on unchecked. */
export const MAX_SCRUB_CHARS = 5_000_000;
export const TOO_LONG_WITHHELD = '(withheld: too long to check for links)';
/** Large JSON text whose credential value never closes (malformed), so it cannot be scrubbed: withheld whole. */
export const JSON_TEXT_WITHHELD = '(withheld: too large and malformed to check for credentials)';
/** A single link longer than this is withheld without being parsed (scrub-limits review: one 5 MB "?a=b&..." link cost
 *  80 MB through URL.searchParams and the decode rounds). Real links, sign-in ones included, are far shorter. */
export const MAX_LINK_CHARS = 8192;
/** Above this, JSON text is scrubbed as text (scrubJsonText), not parsed into objects and written back: 1.6M "{}"
 *  cost 150 MB as objects. */
export const MAX_JSON_PARSE_CHARS = 1_000_000;

const ESCAPE_ANY = /\\\/|&#x([0-9a-f]{1,6});?|&#(\d{1,7});?|&(sol|colon|quest|equals|amp|num|period|percnt);/gi;

/** One round of undoing the escapes a link hides behind (HTML entities for "/", ":", "?", "=", "&", "#", "." and "%",
 *  and JSON's "\/"). `src[k]`: where output unit k starts in the input (one Int32 per unit). Null when nothing changed. */
function unescapeRound(s: string): { text: string; src: Int32Array } | null {
  if (s.indexOf('\\') < 0 && s.indexOf('&') < 0) return null;
  const parts: string[] = [];
  const src = new Int32Array(s.length);
  let n = 0, last = 0, changed = false;
  const copy = (a: number, b: number) => { if (b <= a) return; parts.push(s.slice(a, b)); for (let i = a; i < b; i++) src[n++] = i; };
  ESCAPE_ANY.lastIndex = 0;
  for (let m = ESCAPE_ANY.exec(s); m; m = ESCAPE_ANY.exec(s)) {
    let ch: string | null = null;
    if (m[0] === '\\/') ch = '/';
    else if (m[1] !== undefined) { const c = parseInt(m[1], 16); ch = c < 0x110000 ? String.fromCodePoint(c) : null; }
    else if (m[2] !== undefined) { const c = Number(m[2]); ch = c < 0x110000 ? String.fromCodePoint(c) : null; }
    else if (m[3] !== undefined) ch = NAMED_ENTITY[m[3].toLowerCase()] ?? null;
    if (ch === null) continue;
    copy(last, m.index);
    parts.push(ch);
    for (let j = 0; j < ch.length; j++) src[n++] = m.index;
    last = m.index + m[0].length;
    changed = true;
  }
  if (!changed) return null;
  copy(last, s.length);
  return { text: parts.join(''), src: src.subarray(0, n) };
}

/** Up to three rounds of unescapeRound (&amp;#x2F; is "/"). `src` maps each output unit to where it starts in the
 *  ORIGINAL text; null when the text had nothing to undo (the identity: no per-character memory at all). */
function unescapeMapped(s: string): { text: string; src: Int32Array | null } {
  let text = s;
  let src: Int32Array | null = null;
  for (let r = 0; r < 3; r++) {
    const next = unescapeRound(text);
    if (!next) break;
    if (src) { const prev = src; for (let k = 0; k < next.src.length; k++) next.src[k] = prev[next.src[k]]; }
    text = next.text;
    src = next.src;
  }
  return { text, src };
}

/** The original span [a, b) of output units [start, end) of unescapeMapped. */
function originalSpan(src: Int32Array | null, total: number, start: number, end: number): [number, number] {
  if (!src) return [start, end];
  const a = src[start];
  const lastSrc = src[end - 1];
  let b = total;
  for (let k = end; k < src.length; k++) if (src[k] !== lastSrc) { b = src[k]; break; }
  return [a, b];
}

/** Text with the escapes a link hides behind undone (for matching only). */
export function unescapeLinkText(s: string): string {
  return unescapeMapped(s).text;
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

/** The keys of a query-like string ("a=1&b=2", "#access_token=x", "/x?y=1"). */
const queryKeys = (q: string): string[] => [...q.matchAll(/(?:^|[?&#;])([^=&#?;]{1,80})=/g)].map(m => m[1]);

/** Whether one link (absolute, www., bare host.tld/path, or site-relative) can sign someone in or set a password.
 *  Query values are decoded (up to 3 rounds) and checked again, so a tracking wrapper (?u=https%3A%2F%2F...) does not
 *  hide the link inside it. */
export function isSignInLink(link: string, depth = 0): boolean {
  // Too long to be an ordinary link, and too costly to parse (URL, its query, three rounds of decoding): withheld.
  if (link.length > MAX_LINK_CHARS) return true;
  const raw = unescapeLinkText(link);
  let u: URL;
  try {
    const abs = /^https?:\/\//i.test(raw) || raw.startsWith('/') ? raw : `https://${raw}`;
    u = new URL(abs, 'http://x');
  } catch {
    return queryKeys(raw).some(k => decodeRounds(k).some(isSignInQueryKey));
  }
  for (const [k, val] of u.searchParams) {
    if (decodeRounds(k).some(isSignInQueryKey)) return true;
    if (depth < 3) {
      for (const d of decodeRounds(val)) {
        if (/(?:https?:\/\/|www\.|^\/|[a-z0-9-]\.[a-z]{2,}\/)/i.test(d) && withholdLinksInText(d, depth + 1).text.includes(LINK_WITHHELD)) return true;
        if (/[?&#]/.test(d) && queryKeys(d).some(isSignInQueryKey)) return true;
      }
    }
  }
  if (u.hash && queryKeys(u.hash).some(isSignInQueryKey)) return true;
  // A page's path names a sign-in step; an API address of OUR app (/api/owners/:id/invite, relative or on a Conts
  // host) does not sign anyone in by itself, its query does (checked above). Any other host's /api/ is judged too.
  // ;name=value path parameters (/app;jsessionid=...) are keys too.
  if (u.pathname.includes(';') && decodeRounds(u.pathname).some(p => queryKeys(p).some(isSignInQueryKey))) return true;
  const own = !/^https?:\/\//i.test(raw) && raw.startsWith('/') ? true : isOwnHost(u.hostname);
  for (const path of decodeRounds(u.pathname)) if (!(own && /^\/api\//i.test(path)) && SIGNIN_PATH.test(path)) return true;
  return false;
}

/** The Conts app's own hosts: an /api/ address there is not judged by its path words (re-review of #1714, S3). */
/** The Cloudflare Pages projects that serve The Conts (wrangler.toml `theconts-os`; the engine's `theconts-scm` and
 *  `theconts-scm-live`, see the deploy workflows). Their preview deployments are <branch-or-hash>.<project>.pages.dev. */
export const OWN_PAGES_PROJECTS = ['theconts-os', 'theconts-scm', 'theconts-scm-live'];
export function isOwnHost(host: string): boolean {
  const h = String(host ?? '').toLowerCase().replace(/\.$/, '');
  if (h === 'theconts.com' || h.endsWith('.theconts.com')) return true;
  return OWN_PAGES_PROJECTS.some(p => h === `${p}.pages.dev` || (h.endsWith(`.${p}.pages.dev`) && /^[a-z0-9-]+$/.test(h.slice(0, -`.${p}.pages.dev`.length))));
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

/** Hosts of video meetings: text that names one loses a "Passcode: 123456" / "Password: ..." / "PIN: ..." beside it. */
const MEETING_HOST = /\b(zoom\.us|zoom\.com|zoomgov\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|meet\.google\.com|gotomeet(ing)?\.com|whereby\.com|bluejeans\.com|meet\.jit\.si|chime\.aws|lark(suite)?\.com|larkoffice\.com|feishu\.cn|tencentmeeting\.com|voovmeeting\.com)\b/i;
/** A passcode, password or PIN written out: "Passcode: 998877", "Passcode 998877", "PIN 1234", "密码: 7788", or the
 *  value on the next line. The value must look like a code (it has a digit), never a plain word. */
const MEETING_SECRET = /(?<![A-Za-z])((?:meeting\s+)?(?:passcode|password|pass\s*code|pwd|pin|access\s+code)|会议密码|會議密碼|入会密码|密码|密碼)(?![A-Za-z])([ \t]*(?:[:=：][ \t]*)?(?:\r?\n[ \t]*)?)((?=[^\s,;<>"'，。；]*\d)[^\s,;<>"'，。；]{3,32})/gi;
export const CODE_WITHHELD = '(withheld)';

/** One text with every sign-in link replaced by LINK_WITHHELD and every link's password keys taken out, and, in text
 *  that names a video meeting, a passcode, password or PIN written beside it withheld. Escapes (HTML entities, "\/")
 *  are undone only to find links: what is replaced is the original span, so the rest of the text keeps its encoding
 *  (an HTML file's &lt;script&gt; stays text). */
export function withholdLinksInText(s: string, depth = 0): { text: string; hit: boolean } {
  if (s.length > MAX_SCRUB_CHARS) return { text: TOO_LONG_WITHHELD, hit: true };
  const { text: plain, src } = unescapeMapped(s);
  const edits: { a: number; b: number; with: string }[] = [];
  for (const m of plain.matchAll(URL_IN_TEXT)) {
    const whole = m[0];
    // A sentence's full stop or comma is not part of the link.
    const trail = /[.,;:!?]+$/.exec(whole)?.[0] ?? '';
    const link = trail ? whole.slice(0, -trail.length) : whole;
    if (!link) continue;
    if (link.length > MAX_LINK_CHARS) {
      const [a, b] = originalSpan(src, s.length, m.index!, m.index! + link.length);
      edits.push({ a, b, with: LINK_WITHHELD });
      continue;
    }
    // A meeting's password keys go first (Zoom ?pwd=, Webex &passcode=): the rest of the link is then judged.
    const kept = withoutPasscode(link);
    const replacement = isSignInLink(kept, depth) ? LINK_WITHHELD : kept !== link ? kept : null;
    if (replacement === null) continue;
    const start = m.index!;
    const end = start + link.length;
    const [a, b] = originalSpan(src, s.length, start, end);
    edits.push({ a, b, with: replacement });
  }
  let out = s;
  if (edits.length) {
    const pieces: string[] = [];
    let at = 0;
    for (const e of edits.sort((x, y) => x.a - y.a)) { if (e.a < at) continue; pieces.push(s.slice(at, e.a), e.with); at = e.b; }
    pieces.push(s.slice(at));
    out = pieces.join('');
  }
  let hit = edits.length > 0;
  if (MEETING_HOST.test(plain)) {
    const next = out.replace(MEETING_SECRET, (_m, label: string, sep: string) => `${label}${sep}${CODE_WITHHELD}`);
    if (next !== out) { hit = true; out = next; }
  }
  return { text: hit ? out : s, hit };
}

/** Withholds sign-in links at any depth: a SIGNIN_LINK_KEY field's value, and any sign-in link in any text.
 *  `withheld`: the field names whose value was withheld, plus "text" when a link inside text was. */
export function withholdSignInLinks(v: unknown): { value: unknown; withheld: Set<string> } {
  const withheld = new Set<string>();
  const walk = (x: unknown, depth: number): unknown => {
    if (depth > 40) return null;
    if (typeof x === 'string') {
      if (x.length > MAX_SCRUB_CHARS) { withheld.add('text'); return TOO_LONG_WITHHELD; }
      if (!/[/&\\]|www\./i.test(x)) return x;
      const r = withholdLinksInText(x);
      if (r.hit) withheld.add('text');
      return r.text;
    }
    if (Array.isArray(x)) return x.map(y => walk(y, depth + 1));
    if (x && typeof x === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(x as Record<string, unknown>)) {
        if (isSignInLinkKey(k) && typeof val === 'string' && val) { withheld.add(k); out[k] = LINK_WITHHELD; continue; }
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
  if (t.length > MAX_SCRUB_CHARS) return TOO_LONG_WITHHELD;
  // Large text: never parsed into objects; credential fields by name and sign-in links found in the text itself.
  if (t.length > MAX_JSON_PARSE_CHARS) {
    const named = scrubJsonText(t);
    return named === null ? JSON_TEXT_WITHHELD : withholdLinksInText(named).text;
  }
  // Parsed JSON written back, or the text as it came when nothing was removed (its own formatting kept).
  const asJson = (s: string): string => {
    const parsed = JSON.parse(s);
    const clean = JSON.stringify(scrubValue(parsed));
    // As it came only when the text rules agree too: JSON.parse keeps the LAST copy of a key written twice.
    if (clean === JSON.stringify(parsed) && scrubJsonText(s) === s && !withholdLinksInText(s).hit) return s;
    return clean + (/\s*$/.exec(s)?.[0] ?? '');
  };
  const trimmed = t.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { const out = asJson(trimmed); return out === trimmed ? t : out; } catch { /* not JSON: scanned as text below */ }
  }
  const nl = t.search(/\n[{[]/);
  if (nl > 0) {
    let tail: string | null = null;
    try { tail = asJson(t.slice(nl + 1)); } catch { /* as text below */ }
    if (tail !== null) {
      // The lines before the JSON (notes, or the first NDJSON line) by the text rules too.
      const head = scrubJsonText(t.slice(0, nl));
      return head === null ? JSON_TEXT_WITHHELD : `${withholdLinksInText(head).text}\n${tail}`;
    }
  }
  // Not strict JSON (NDJSON, a trailing comma, comments) or not JSON at all: credential members by name as text too.
  const named = scrubJsonText(t);
  return named === null ? JSON_TEXT_WITHHELD : withholdLinksInText(named).text;
}

/** A JSON member's name in text, up to the start of its value. */
/** What nextJsonToken found: a member name (then its value starts at valueStart), a string that holds JSON written
 *  as text ("{\"password\":...}"), or a backslash-quote outside any string (escaped JSON in the text itself). */
const TOK_NAME = 0, TOK_EMBEDDED = 1, TOK_STRAY_ESCAPE = 2;

/** The next token at or after `from`, which is OUTSIDE any string (the start of the text, or just past a value or a
 *  string). A JSON lexer: every quote outside a string opens one, the string runs to its closing quote (escapes
 *  skipped), and the scan goes on past it, so a closing quote never opens a name and string items in a list are
 *  skipped like any value ("[\"a\", \":\", ...]"). A raw line break, which no JSON string holds, ends a string that
 *  never closed (prose with a lone quote): the scan goes on from there, outside. Linear: each character once.
 *  Returns [start, end, valueStart, kind]: for a name, start..end is the name inside its quotes; for an embedded
 *  string, the string with its quotes. Single-quoted and unquoted names (JSON5, YAML) are out of scope. */
/** The string between the quotes at `open` and `close` is worth decoding and checking by the text rules: JSON in it
 *  (opensJson), a member written in it (\":), or a line that may be "label: value". The parsed path does the same
 *  (redactSecrets), so both modes agree. */
const STRING_KV_START = /(?:^|\\[nr]|[,\/|;])(?:[ \t\u3000*>\u2022-]|\d+[.)]|<\/?(?:b|strong|p)>|\[[ xX]?\])*(?:(?:Re|Fwd?|FW)[ \t]*:[ \t\u3000]*)*(?:[\w\u00c0-\u024f\u4e00-\u9fff(`][^:=\uFF1A\\"]{0,200}?[:=\uFF1A])|(?:pass(?:code|word)?|pin|pwd)[ \t]+(?:is[ \t]+)?\S*\d/i;
function stringNeedsCheck(t: string, open: number, close: number): boolean {
  if (opensJson(t, open, close)) return true;
  const raw = t.slice(open + 1, close);
  if (raw.includes('\\":')) return true;
  return STRING_KV_START.test(raw);
}

/** The string between the quotes at `open` and `close` holds JSON as text: "{...", "[...", after spaces or escaped
 *  line breaks and tabs (" {", "\\n[").  */
function opensJson(t: string, open: number, close: number): boolean {
  for (let j = open + 1; j < close; j++) {
    const c = t.charCodeAt(j);
    if (c === 123 || c === 91) return true;
    if (c === 32 || c === 9) continue;
    if (c === 92 && /[ntr]/.test(t[j + 1] ?? '')) { j++; continue; }
    return false;
  }
  return false;
}

function nextJsonToken(t: string, from: number): [number, number, number, number] | null {
  let i = from;
  for (;;) {
    i = t.indexOf('"', i);
    if (i < 0) return null;
    if (i > from && t.charCodeAt(i - 1) === 92) return [i - 1, i + 1, i + 1, TOK_STRAY_ESCAPE];
    let q = i + 1;
    for (; q < t.length; q++) {
      const c = t.charCodeAt(q);
      if (c === 92) { q++; continue; }
      if (c === 34 || c === 10 || c === 13) break;
    }
    if (q >= t.length) return null;
    if (t.charCodeAt(q) !== 34) { i = q + 1; continue; } // a line break: the lone quote was not a string
    let k = q + 1;
    while (k < t.length && /\s/.test(t[k])) k++;
    if (t.charCodeAt(k) === 58 && q > i + 1) {
      k++;
      while (k < t.length && /\s/.test(t[k])) k++;
      return [i + 1, q, k, TOK_NAME];
    }
    if (stringNeedsCheck(t, i, q)) return [i, q + 1, q + 1, TOK_EMBEDDED];
    i = q + 1; // past the string: outside again
  }
}
/** A scalar value right after the colon (sticky). */
const JSON_SCALAR = /"(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*|true|false|null/y;

/** The end of the JSON scalar at `at`, or -1. A number, true, false or null must end at a delimiter (0x1F2E and
 *  1SECRET are not numbers). */
function scalarEnd(t: string, at: number): number {
  JSON_SCALAR.lastIndex = at;
  if (!JSON_SCALAR.exec(t)) return -1;
  const end = JSON_SCALAR.lastIndex;
  if (t.charCodeAt(at) === 34 || end >= t.length) return end;
  return /[\s,}\]]/.test(t[end]) ? end : -1;
}

/** A value that is not JSON (SECRET1, 'x', `x`, +123): it runs to the next , } ] or line break, at most `max`
 *  characters; trailing spaces are not part of it. */
function bareValueEnd(t: string, at: number, max = Infinity): number {
  let e = at;
  const stop = Math.min(t.length, at + max);
  while (e < stop) {
    const c = t.charCodeAt(e);
    if (c === 44 || c === 125 || c === 93 || c === 10 || c === 13) break;
    e++;
  }
  while (e > at && /\s/.test(t[e - 1])) e--;
  return e;
}

/** Words, not a code: three or more words of letters only that read as a sentence. A verb or polite word (must, be,
 *  is, are, will, please, sent, sila, akan, perlu) with one more function word ("please collect at counter", "must be
 *  changed", "sent to customer phone"), or four words or more with such a verb, or a passive ("rotated by IT"). A
 *  word passphrase is not prose: "correct horse battery staple", "meet me at the pier", "love to travel", "welcome to
 *  sunflower", "rumah di pier". Only the first PROSE_MAX characters are looked at; a value that long is not prose. */
const PROSE_MAX = 200;
const PROSE_WORDS = /^[A-Za-z]+(?:[ \t]+[A-Za-z]+){2,}[.!]?$/;
const PROSE_VERBS = new Set(['must', 'be', 'is', 'are', 'will', 'please', 'sent', 'sila', 'akan', 'perlu']);
const PROSE_LINKS = new Set(['at', 'to', 'the', 'by', 'for', 'of', 'with', 'di', 'untuk', 'dengan']);
function isProse(v: string): boolean {
  if (v.length >= PROSE_MAX) return false;
  const s = v.trim();
  if (!PROSE_WORDS.test(s)) return false;
  const w = s.toLowerCase().replace(/[.!]$/, '').split(/[ \t]+/);
  let verbs = 0, links = 0, passive = false;
  for (let i = 0; i < w.length; i++) {
    if (PROSE_VERBS.has(w[i])) verbs++;
    else if (PROSE_LINKS.has(w[i])) links++;
    if (w[i] === 'by' && i > 0 && w[i - 1].length > 3 && w[i - 1].endsWith('ed')) passive = true;
  }
  return passive || (verbs > 0 && (verbs + links >= 2 || w.length >= 4));
}

/** The end (exclusive) of the object or list that opens at `at`, skipping strings and their escapes; -1 when it never
 *  closes (malformed). */
function bracketEnd(t: string, at: number): number {
  let depth = 0;
  for (let i = at; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 34) { // a string: to its closing quote
      for (i++; i < t.length; i++) {
        const d = t.charCodeAt(i);
        if (d === 92) i++;
        else if (d === 34) break;
      }
      if (i >= t.length) return -1;
    } else if (c === 123 || c === 91) depth++;
    else if (c === 125 || c === 93) { if (--depth === 0) return i + 1; if (depth < 0) return -1; }
  }
  return -1;
}

/** A member name as JSON reads it: "password" is password. */
function jsonName(raw: string): string | null {
  if (!raw.includes('\\')) return raw;
  try { return JSON.parse(`"${raw}"`) as string; } catch { return null; }
}

/** Most edits text mode makes in one text: past this the text is withheld (each edit keeps a piece of the output). */
export const MAX_JSON_TEXT_EDITS = 100_000;

/** A quoted credential name followed by a colon anywhere in the text, quotes paired or not, escaped quotes
 *  included: what the lexer missed (a lone inch mark earlier on the line, JSON escaped into prose, JSON inside a member
 *  name) when its value is not null, and the caller withholds the whole text. Counted when a JSON value follows the
 *  colon, or, for a name in raw text, any value that is not prose (isProse): 'API "token": rotated by IT' and
 *  prose inside a JSON string ('field \\"password\\": required') are not. Colons written as &#58; or a fullwidth colon count too. Linear: a try runs to the next quote, and a quote
 *  stops it. Lookalike letters (Cyrillic "раssword") are not caught: a known limit. */
const ANY_QUOTED_NAME = /"([^"\r\n]+)"\s*(?::|\uFF1A|&#58;|&#x3[aA];)\s*/g;
function secretNameLeft(t: string, verdict: Map<string, 0 | 1 | 2 | 4>): boolean {
  if (!t.includes('"')) return false;
  const seen = new Map<string, 0 | 1 | 4>();
  ANY_QUOTED_NAME.lastIndex = 0;
  for (let m = ANY_QUOTED_NAME.exec(t); m; m = ANY_QUOTED_NAME.exec(t)) {
    const after = ANY_QUOTED_NAME.lastIndex;
    ANY_QUOTED_NAME.lastIndex = m.index + 1 + m[1].length; // the closing quote may open the next try
    if (t.startsWith('null', after)) continue;
    // A JSON value after the colon, or for a name not escaped (raw text, not inside a JSON string) any value that is
    // not prose ("password": SECRET1 after a lone inch mark).
    const c = t.charCodeAt(after);
    const json = c === 34 || c === 123 || c === 91 || c === 45 || (c >= 48 && c <= 57) || t.startsWith('true', after) || t.startsWith('false', after) || (c === 92 && t.charCodeAt(after + 1) === 34);
    if (!json) {
      if (t.charCodeAt(m.index - 1) === 92) continue; // an escaped name: prose inside a JSON string
      const e = bareValueEnd(t, after, 200);
      if (e === after || isProse(t.slice(after, e))) continue;
    }
    const raw = m[1].replace(/\\$/, '');
    const known = raw.includes('\\') ? undefined : verdict.get(raw);
    let v = known === undefined ? seen.get(raw) : known === 2 ? 0 : known;
    if (v === undefined) {
      v = secretVerdict(jsonName(raw) ?? raw);
      if (seen.size < 10_000) seen.set(raw, v);
    }
    if (!v) continue;
    if (v === 4) {
      const e = scalarEnd(t, after);
      if (e > after && aboutJsonHarmless(t.slice(after, e))) continue;
    }
    return true;
  }
  return false;
}

/** Credential fields in JSON TEXT, without parsing it (text over MAX_JSON_PARSE_CHARS):
 *  - a member whose name isSecretKeyName has its value replaced by null, an object or a list included;
 *  - a member isSignInLinkKey names, with a string value, gets LINK_WITHHELD;
 *  - the access-item rule (redactSecrets): when the text has a "hasCode" or "instruction" member, or a "kind" that is
 *    an access kind, EVERY "code", "masked" and "pin" member is replaced by null (text mode cannot tell which object
 *    a member belongs to, so it errs wide). Inside those values the scan goes on, for files where the rule does not
 *    apply ("error":{"code":{"token":...}}).
 *  Names are read as JSON reads them (escapes decoded). Returns null, and the caller withholds the whole text, when a
 *  credential's value never closes, a name's escape is invalid, or there are over MAX_JSON_TEXT_EDITS edits. */
export function scrubJsonText(t: string, depth = 0): string | null {
  // One verdict per name for both passes: a long name's words are split once.
  const verdict = new Map<string, 0 | 1 | 2 | 4>();
  const out = scrubJsonTokens(t, depth, verdict);
  if (out === null || secretNameLeft(out, verdict)) return null;
  // The whole text, which may be JSON: a value ends at the closing quote of its string.
  return withholdKeyValueLines(out, true);
}

/** A line "name: value" or "name=value" (YAML, .env, logs) whose name is a credential: the value is withheld, the
 *  line kept. The label starts the line (after "-", "*", ">", "•", "1.", "1)", <b>, <strong>, "**" or "Re:"), up to
 *  six words (labelVerdict), or holds 密码 / 密碼, or starts kata laluan / kod pintu; a closing ** or </b> after the
 *  colon stays. JSON lines (quoted names) are the lexer's. Prose values stay ("Password: must be changed"). */
/** No character can be both inside a label word and between words (no &, / or , in a word), and the prefix items
 *  start with different characters, so a failed try is linear (a&a&... was exponential).
 *  A label starts a line, or follows , / | ; or a written \\n (text escaped once more); it may hold letters with
 *  accents (contraseña) and CJK. The value runs to the end of the line (lineEnd); the regex stops at the
 *  separator, so a long line of labels is not read to its end once per label. */
const KEY_VALUE_LINE = /((?:^|[,\/|;]|\\[nr])(?:[ \t\u3000*>\u2022-]|\d+[.)]|<\/?(?:b|strong|p)>|\[[ xX]?\])*(?:(?:Re|Fwd?|FW)[ \t]*:[ \t\u3000]*)*)([\w\u00c0-\u024f\u4e00-\u9fff(`][\w\u00c0-\u024f\u4e00-\u9fff()'`.-]{0,63}(?:(?:[ \t\u3000]+|[ \t]*[\/&][ \t]*)[\w\u00c0-\u024f\u4e00-\u9fff(`][\w\u00c0-\u024f\u4e00-\u9fff()'`.-]{0,63}){0,9})((?:\*\*|<\/(?:b|strong|p)>)?[ \t\u3000]*[:=\uFF1A](?:[ \t\u3000]*(?:\*\*|<\/(?:b|strong|p)>))?[ \t\u3000]*)(?=[^\r\n])/gmi;
/** A credential label with no colon, then right after it a code (digits, or letters and digits, not an ordinal or a
 *  year before a word): "Passcode 4455", "PIN 1234", "Password is abc123". */
const NO_COLON_CODE = /(^|[\s,;(|\/])((?:pass(?:code|word)?|pin|pwd|door[ \t]+code|gate[ \t]+code|kod[ \t]+pintu|kata[ -]laluan)s?(?:[ \t]+is)?)([ \t\u3000]+)(?=[^\s,;]*\d)([^\s,;]{3,32})(?=$|[\s,;.)])/gim;
/** Labels in other languages: 密码 / 密碼 / PIN码 (anywhere: "WiFi 密码", "新密码", "房门PIN" has PIN), kata laluan,
 *  kod pintu / kod akses (Malay), contraseña (Spanish), senha (Portuguese), mot de passe (French). */
const LOCAL_SECRET_LABEL = /\u5bc6\u7801|\u5bc6\u78bc|PIN[\u7801\u78bc]|^kata[ -]?laluan|^kod[ -]?(?:pintu|akses)|contrase[\u00f1n]a|^senha|mot de passe/i;

/** A label is a credential's when any of its words, or two side by side, is one ("Password for Wi-Fi", "Here is the
 *  guest Wi-Fi password", "Door code is"), or it is just "Pass". Header words (credential, cookie, authorization) do
 *  not count here: "Credential fields removed:" is the note this file writes itself. A pin next to map/lat/... is a
 *  map pin. */
/** A credential word followed by one of these may name something else ("PIN pad", "password policy", "door code
 *  changed by"): its value is kept only when it cannot be the code (labelValueKept). */
const LABEL_OTHER_NOUN = new Set(['pad', 'pads', 'policy', 'policies', 'manager', 'strength', 'length', 'rule', 'rules', 'field', 'fields', 'protected', 'generator', 'hint', 'hints', 'holder', 'holders', 'expiry', 'form', 'page', 'screen', 'prompt', 'service', 'fee', 'fees', 'reader', 'keypad']);
const LABEL_EVENT = new Set(['reset', 'resets', 'change', 'changed', 'changes', 'update', 'updated', 'updates', 'request', 'requested', 'requests', 'expires', 'expired']);
/** Labels that only say which one: "Password changed, new: x". */
const LABEL_WHICH_WORDS = new Set(['new', 'old', 'current', 'temp', 'temporary', 'now', 'is', 'to', 'baru', 'lama']);
/** Labels whose bare number is a count, not a code: "PIN length: 6", "Password attempts: 3". */
const LABEL_COUNT_WORDS = new Set(['count', 'counts', 'length', 'min', 'max', 'minimum', 'maximum', 'attempts', 'tries', 'strength']);
/** Whether a credential label's value (`head`, trimmed) is kept. Prose is kept for any label. For a label that may name
 *  something else (sv 4: "Password changed", sv 5: "PIN pad", "Password reset") a date, true / false or an amount of
 *  money is kept too. A bare number is kept only after a count label, and never 4 to 8 digits; a single token with a
 *  digit is otherwise always withheld. */
function labelValueKept(label: string, sv: number, head: string): boolean {
  const words = keyWords(label);
  // A hint is a clue to the code, so it is withheld even as prose ("Password hint: name of my first dog").
  if (isProse(head) && !words.some((x) => x === 'hint' || x === 'hints')) return true;
  if (/^-?\d{1,3}$/.test(head) || /^-?\d+\.\d+$/.test(head) || /^\d{9,}$/.test(head)) {
    if (!/^\d{4,8}$/.test(head) && words.some((x) => LABEL_COUNT_WORDS.has(x))) return true;
  }
  if (sv === 1) return false;
  if (/^(true|false|yes|no)$/i.test(head) || DATE_LIKE.test(head) || WRITTEN_DATE.test(head)) return true;
  // Money, but not a bare 4 to 8 digit run behind a currency sign ("RM 4455" may be the code).
  const money = /^(?:RM|MYR|USD|SGD|S?\$)[ \t]?(\d[\d,]*(?:\.\d+)?)$/i.exec(head);
  return !!money && !/^\d{4,8}$/.test(money[1]);
}
function labelVerdict(label: string): 0 | 1 | 4 | 5 {
  if (LOCAL_SECRET_LABEL.test(label)) return 1;
  const w = keyWords(label);
  if (w.length === 1 && w[0] === 'pass') return 1;
  for (let i = 0; i < w.length; i++) {
    if (SECRET_HEADER_WORDS.has(w[i])) continue;
    if ((w[i] === 'pin' || w[i] === 'pins') && (MAP_PIN_NEIGHBOURS.has(w[i - 1] ?? '') || MAP_PIN_NEIGHBOURS.has(w[i + 1] ?? ''))) continue;
    let next = -1;
    if (secretWords([w[i]])) next = i + 1;
    else if (i + 1 < w.length && !SECRET_HEADER_WORDS.has(w[i + 1]) && secretWords([w[i], w[i + 1]])) next = i + 2;
    if (next < 0) continue;
    const after = w[next] ?? '';
    if (LABEL_OTHER_NOUN.has(after) || LABEL_EVENT.has(after)) return 5;
    return aboutWords(w) ? 4 : 1;
  }
  return 0;
}
/** Whether the quote at `e` can close a JSON string: } ] , : or the end of the text or line follow it. */
function closesJsonString(t: string, e: number): boolean {
  let a = e + 1;
  while (a < t.length && (t[a] === ' ' || t[a] === '\t')) a++;
  return a >= t.length || '}],:\n\r'.includes(t[a]);
}
/** The next label after , ; | or / and a space ("…, Checkout: 11am"): where a withheld value ends. Its words have no
 *  digits and a space follows its colon, so "a,b,c/hunter2: x" is one value. */
const NEXT_LABEL = /[,;|\/][ \t\u3000]+[A-Za-z\u00c0-\u024f\u4e00-\u9fff][A-Za-z\u00c0-\u024f\u4e00-\u9fff'.-]{0,40}(?:[ \t][A-Za-z\u00c0-\u024f\u4e00-\u9fff'.-]{1,40}){0,3}[ \t]*(?:[:=][ \t]|\uFF1A)/y;
/** Where a value from `at` ends: a line break, a written \n / \r, a separator before another label, or, in JSON
 *  text, the closing quote of the string the label sits in; `max` characters at most. */
function lineEnd(t: string, at: number, max = Infinity, json = false): number {
  const stop = Math.min(t.length, at + max);
  for (let e = at; e < stop; e++) {
    const c = t.charCodeAt(e);
    if (c === 10 || c === 13) return e;
    if (c === 92) {
      if (t[e + 1] === 'n' || t[e + 1] === 'r') return e;
      e++; // an escaped character (\" included)
      continue;
    }
    if (json && c === 34 && closesJsonString(t, e)) return e;
    // " | " is a column break: a value never runs through it ("Pin pad: 1 | RM 450.00").
    if (c === 124 && e > at && (t[e - 1] === ' ' || t[e - 1] === '\t') && (t[e + 1] === ' ' || t[e + 1] === '\t')) return e;
    if (c === 44 || c === 59 || c === 124 || c === 47) { NEXT_LABEL.lastIndex = e; if (NEXT_LABEL.test(t)) return e; }
  }
  return stop;
}

/** `json`: the text may be JSON, so a label inside a string ends its value at the string's closing quote. */
function withholdKeyValueLines(t: string, json = false): string | null {
  if (!/[:=\uFF1A]/.test(t)) return withholdNoColonCodes(t);
  const pieces: string[] = [];
  let at = 0, n = 0;
  // Whether t[q] is inside a JSON string: one that opens after { [ , : (or the start) and has no line break; q only
  // moves forward, so the whole scan reads t once. Quotes in prose ('60" long') open none.
  let q = 0, inString = false, opened = false;
  const stringAt = (to: number): boolean => {
    for (; q < to; q++) {
      const c = t.charCodeAt(q);
      if (c === 10 || c === 13) inString = false;
      else if (c === 34) {
        inString = !inString;
        if (inString) { let b = q - 1; while (b >= 0 && (t[b] === ' ' || t[b] === '\t')) b--; opened = b < 0 || '{[,:\n\r'.includes(t[b]); }
      } else if (c === 92 && inString) q++;
    }
    return inString && opened;
  };
  KEY_VALUE_LINE.lastIndex = 0;
  for (let m = KEY_VALUE_LINE.exec(t); m; m = KEY_VALUE_LINE.exec(t)) {
    const name = m[2];
    const valueAt = m.index + m[1].length + m[2].length + m[3].length;
    let sv = labelVerdict(name);
    // "Password changed, new: x": a label that only says which one (new, old, current) after a credential's
    // label in the same line is that credential's.
    if (!sv && name.length <= 9 && LABEL_WHICH_WORDS.has(name.toLowerCase()) && /^[,;|\/]/.test(m[1])) {
      let b = m.index - 1;
      while (b >= 0 && m.index - b <= 80 && !/[,;|\/\n\r:=\uFF1A]/.test(t[b])) b--;
      if (labelVerdict(t.slice(b + 1, m.index))) sv = 1;
    }
    // Not a credential's label (or a kept value): the scan goes on from its value, where "SSID: Villa, Password: x"
    // has another label.
    const next = () => { KEY_VALUE_LINE.lastIndex = valueAt; };
    if (!sv) { next(); continue; }
    const quoted = json && stringAt(m.index);
    // Only the first PROSE_MAX characters are read to judge the value; a withheld one runs to the end of its line.
    const head = t.slice(valueAt, lineEnd(t, valueAt, PROSE_MAX + 1, quoted)).trim();
    // Already withheld, unless a quote that ends no JSON string follows: there the lexer read a string in prose
    // ('Size 5" monitor, Password: ab"SECRET'), and the rest of the value is after the quote.
    const done = head.startsWith(CODE_WITHHELD) && (head[CODE_WITHHELD.length] !== '"' || quoted);
    if (head === '' || head === 'null' || done || head.startsWith('{') || head.startsWith('[') || labelValueKept(name, sv, head)) { next(); continue; }
    pieces.push(t.slice(at, valueAt), CODE_WITHHELD);
    at = lineEnd(t, valueAt, Infinity, quoted);
    // A value cut at a separator or a closing quote keeps the spaces before it ("x | Parking").
    if (at < t.length && t[at] !== '\n' && t[at] !== '\r' && t[at] !== '\\') while (at > valueAt && (t[at - 1] === ' ' || t[at - 1] === '\t')) at--;
    KEY_VALUE_LINE.lastIndex = Math.max(at, valueAt + 1);
    if (++n > MAX_JSON_TEXT_EDITS) return null;
  }
  pieces.push(t.slice(at));
  const out = n ? pieces.join('') : t;
  return withholdNoColonCodes(out);
}

function withholdNoColonCodes(t: string): string | null {
  if (!/\d/.test(t) || !/pass|pin|pwd|kod|kata/i.test(t)) return t;
  const pieces: string[] = [];
  let at = 0, n = 0;
  NO_COLON_CODE.lastIndex = 0;
  for (let m = NO_COLON_CODE.exec(t); m; m = NO_COLON_CODE.exec(t)) {
    if (m[4] === CODE_WITHHELD) continue;
    // Not a code: an ordinal ("pass 1st floor gate"), or a year followed by a word ("Kata laluan 2024 baharu").
    if (/^\d+(?:st|nd|rd|th)$/i.test(m[4])) continue;
    if (/^(?:19|20)\d\d$/.test(m[4]) && /^[ \t]+[A-Za-z]/.test(t.slice(NO_COLON_CODE.lastIndex, NO_COLON_CODE.lastIndex + 2))) continue;
    const a = m.index + m[1].length + m[2].length + m[3].length;
    pieces.push(t.slice(at, a), CODE_WITHHELD);
    at = a + m[4].length;
    if (++n > MAX_JSON_TEXT_EDITS) return null;
  }
  if (!n) return t;
  pieces.push(t.slice(at));
  return pieces.join('');
}

function scrubJsonTokens(t: string, depth: number, verdict: Map<string, 0 | 1 | 2 | 4>): string | null {
  if (!t.includes('"')) return t;
  const looksJson = /^\s*[{[]/.test(t);
  // Spans in Int32Arrays (start, end, what): no object per edit, and nothing built unless something changes.
  const grow = (a: Int32Array) => { const b = new Int32Array(a.length * 2); b.set(a); return b; };
  let edits = new Int32Array(3 * 64), ne = 0;      // secret and link edits
  let codes = new Int32Array(2 * 64), nc = 0;      // access-code spans, applied only in an access file
  let accessFile = false;
  let codeEnd = -1; // the end of the open code/masked/pin value the scan is inside, if any
  let from = 0;
  /** A string that holds JSON as text: decoded, scrubbed by the same rules (three levels at most), written back. */
  const embedded = (a: number, b: number): boolean => {
    let inner: string;
    try { inner = JSON.parse(t.slice(a, b)) as string; } catch {
      // Not a valid JSON string. Holding JSON or a member: withheld. Only a possible "label: value" line
      // ("Path: C:\temp\a.txt"): the credential-line rule on the raw text.
      if (opensJson(t, a, b - 1) || t.slice(a + 1, b - 1).includes('\\":')) return false;
      // Decoded leniently: an invalid escape (\x, \U) is a backslash and that character, a raw control character
      // stands as itself, and \n is still a line break ("Note: C:\x\nPassword: hunter2").
      const lenient = t.slice(a + 1, b - 1).replace(/\\(u[0-9a-fA-F]{4}|["\\/bfnrt])|\\|[\u0000-\u001f]/g, (m0, ok) =>
        ok ? m0 : m0 === '\\' ? '\\\\' : `\\u${m0.charCodeAt(0).toString(16).padStart(4, '0')}`);
      let loose: string;
      try { loose = JSON.parse(`"${lenient}"`) as string; } catch { return false; }
      const clean = withholdKeyValueLines(loose);
      if (clean === null) return false;
      if (clean !== loose) {
        if (ne + 3 > edits.length) edits = grow(edits);
        edits[ne++] = a; edits[ne++] = b; edits[ne++] = 3 + embeddedText.length;
        embeddedText.push(JSON.stringify(clean));
      }
      return true;
    }
    // Past three levels the string is withheld, not passed on unchecked.
    const clean = depth >= 3 ? JSON_TEXT_WITHHELD : scrubJsonText(inner, depth + 1);
    if (clean === null) return false;
    if (clean !== inner) {
      if (ne + 3 > edits.length) edits = grow(edits);
      edits[ne++] = a; edits[ne++] = b; edits[ne++] = 3 + embeddedText.length;
      embeddedText.push(JSON.stringify(clean));
    }
    return true;
  };
  const embeddedText: string[] = [];
  for (let m = nextJsonToken(t, 0); m; m = nextJsonToken(t, from)) {
    if (m[3] === TOK_STRAY_ESCAPE) {
      // \" outside any string: JSON written as text, unquoted ({\"password\":...}). In a JSON file that is malformed
      // (withheld); in other text the scan steps over it.
      if (looksJson) return null;
      from = m[1];
      continue;
    }
    if (m[3] === TOK_EMBEDDED) {
      if (!embedded(m[0], m[1])) return null;
      from = m[1];
      continue;
    }
    const name = jsonName(t.slice(m[0], m[1]));
    if (name === null) return null;
    const at = m[2];
    from = at; // by default the scan goes on from the value (inside an object or a list)
    let v = verdict.get(name);
    if (v === undefined) {
      v = secretVerdict(name) || (isSignInLinkKey(name) ? 2 : 0);
      if (verdict.size < 10_000) verdict.set(name, v);
    }
    const c0 = t.charCodeAt(at);
    const open = c0 === 123 || c0 === 91;
    let end = -1;
    if (!open) end = scalarEnd(t, at);
    if (v === 4) v = !open && end > at && aboutJsonHarmless(t.slice(at, end)) ? 0 : 1;
    if (name === 'hasCode' || name === 'instruction') accessFile = true;
    if (name === 'kind' && end > at && c0 === 34) { const k = jsonName(t.slice(at + 1, end - 1)); if (k !== null && ACCESS_KIND.test(k)) accessFile = true; }
    if (v === 1) {
      if (open) end = bracketEnd(t, at);
      else if (c0 === 34 && end < 0) return null; // a string that never closes
      if (end < 0 && open) return null;
      if (end < 0) {
        // Not a JSON value ({"password": SECRET1}, 'x', `x`, +123, correct horse battery staple): to the next
        // delimiter, always (no prose exemption after a quoted name).
        end = bareValueEnd(t, at);
        if (end === at) continue;
      }
      if (ne + 3 > edits.length) edits = grow(edits);
      edits[ne++] = at; edits[ne++] = end; edits[ne++] = 1;
      from = end; // nothing inside a withheld value is looked at again
    } else if (v === 2 && end > at && c0 === 34) {
      if (ne + 3 > edits.length) edits = grow(edits);
      edits[ne++] = at; edits[ne++] = end; edits[ne++] = 2;
      from = end;
    } else if (ACCESS_CODE_KEYS.has(name)) {
      // Inside an open code value already spanned: this one would be dropped in the merge, and measuring it again at
      // every level of nesting is quadratic.
      if (at < codeEnd) {
        if (!open && end > at) {
          if (c0 === 34 && stringNeedsCheck(t, at, end - 1) && !embedded(at, end)) return null;
          from = end;
        }
        continue;
      }
      if (open) end = bracketEnd(t, at);
      else if (c0 === 34 && end < 0) return null;
      if (end < 0 && !open) { end = bareValueEnd(t, at); if (end === at) continue; }
      if (end < 0) return null;
      if (!open) {
        if (c0 === 34 && stringNeedsCheck(t, at, end - 1) && !embedded(at, end)) return null;
        from = end;
      }
      if (nc + 2 > codes.length) codes = grow(codes);
      codes[nc++] = at; codes[nc++] = end;
      if (open) codeEnd = end;
      // the scan goes on INSIDE an open value: whether it is withheld is known only at the end
    } else if (!open && end > at) {
      if (c0 === 34 && stringNeedsCheck(t, at, end - 1) && !embedded(at, end)) return null;
      from = end; // past a scalar: no name is looked for inside a value
    }
    if (ne / 3 > MAX_JSON_TEXT_EDITS) return null;
  }
  if (!accessFile) nc = 0;
  if (!ne && !nc) return t;
  if (ne / 3 + nc / 2 > MAX_JSON_TEXT_EDITS) return null;
  // Both lists are in text order; merged, and an edit inside one already applied is dropped.
  const pieces: string[] = [];
  let at = 0, i = 0, j = 0;
  while (i < ne || j < nc) {
    const takeCode = j < nc && (i >= ne || codes[j] <= edits[i]);
    const a = takeCode ? codes[j] : edits[i], b = takeCode ? codes[j + 1] : edits[i + 1];
    const kind = takeCode ? 1 : edits[i + 2];
    const w = kind === 1 ? 'null' : kind === 2 ? `"${LINK_WITHHELD}"` : embeddedText[kind - 3];
    if (takeCode) j += 2; else i += 3;
    if (a < at) continue;
    pieces.push(t.slice(at, a), w);
    at = b;
  }
  pieces.push(t.slice(at));
  return pieces.join('');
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
