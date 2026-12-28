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
  String.raw`/(?:invite|reset|survey|cpo|magic-link|magic|verify-email)/+${TOK}` +
    String.raw`|(?<!/api)/+portal/+(?:case|supplier)/+${TOK}` +
    String.raw`|/api/+public/+(?:do-scan|contractor-calendar|brand-calendar|beta-client)/+(?!batch(?:[/?#]|$))${TOK}` +
    String.raw`|[?&#](?:[a-z0-9_.-]*token|sig|signature|x-amz-signature|x-amz-credential|otp|magic|invite|code_verifier)=`,
  "i",
);

/** A site address written without a scheme (review of #1721): an IPv4 address, localhost, a bracketed IPv6 address,
 *  or a name of labels ("_" allowed) ending in any top-level domain or punycode (xn--), in any case ("Erp.houzs.Com"
 *  from a phone) and maybe ending in a dot; then an optional port. Unknown domains count (fail closed): a one-letter
 *  link after one still needs a token shaped like a real one, so "window.innerWidth/d/2" is not withheld. */
const HOST_SRC = String.raw`(?:\d{1,3}(?:\.\d{1,3}){3}|[Ll][Oo][Cc][Aa][Ll][Hh][Oo][Ss][Tt]|\[[0-9A-Fa-f:.]{2,45}\]|(?:[A-Za-z0-9_-]{1,63}\.)+(?:[Xx][Nn]--[A-Za-z0-9-]{1,59}|[A-Za-z]{2,63})\.?)(?::\d{1,5})?`;

/** The one-letter public links (/d/<t> a delivery order's or run's driver scan code, 10 or 64 characters; /c/<t> a
 *  contractor's calendar; /b/<t> a brand's calendar) and the case tracker (/track/...). They sit at the site's root,
 *  so they are matched only at the start of a link (after the site address, or as a path of their own), never in the
 *  middle of one ("/api/x/d/1", "Lot 3/B/2" are not links). */
export const ROOT_PUBLIC_LINK = new RegExp(String.raw`^(?:https?://[^/\s"'<>]+|//${HOST_SRC})?/+(?:(?:d|c|b)/+${TOK}|track/+${TOK})`, "i");

/** A site address with no scheme right before a root link ("erp.houzscentury.com/d/...", "//x.com/d/...",
 *  "192.168.1.10:8080/d/..."): the link is the site's (review of #1721). */
const HOST_RELATIVE = new RegExp(String.raw`^//${HOST_SRC}/`);
const BARE_HOST = new RegExp(String.raw`(?:^|[^A-Za-z0-9.\-_$])${HOST_SRC}$`);

/** A one-letter link without "http(s)://host" (a path of its own, or after a bare site address) needs a token shaped
 *  like a real one: 10 or more letters, digits, "_" or "-" (/d/ is 10 Crockford characters, /c/ and /b/ 32). "Unit
 *  /d/12A", "Jalan /B/2", "Lot /c/ABCDEFGH" are addresses and "/\d/.test(value)" a regular expression (review of
 *  #1721). After "http(s)://host" any token counts. */
const ROOT_PATH_TOKEN = /^\/+[dcb]\//i;
const ROOT_TOKEN_SHAPE = /^\/+[dcb]\/+[A-Za-z0-9_-]{10}/i;

/** The sign-in pages themselves (/accept-invite, /reset-password, /forgot-password, /magic-link, /verify-email): a
 *  link to one is withheld too. An engine route path (/api/...) of the same name is a route, not a link. */
export const SIGNIN_PAGE = /\/(?:accept-invite|accept-invitation|reset-password|forgot-password|password-reset|magic-link|verify-email)(?![a-z0-9_-])/i;

/** One URL-shaped run in text: an http(s) address or a path (a slash, or a query, up to the next space, quote,
 *  bracket or backslash). It starts at "http" or a slash, never inside a JSON escape such as \n. */
const LINK_RUN = /(?:https?:\/\/[^\s"'<>`\\/]*)?[/?&][^\s"'<>`\\]*/gi;

/**
 * Cheap prefilter (link scrub memory fix, 14 Dec 2026): a run can only be a sign-in-capable link if it names one of
 * these, or holds a one-letter root link (/d/ /c/ /b/). Everything else is skipped without running the link patterns.
 */
const LINK_WORDS = /invite|reset|survey|cpo|magic|verify|portal|public|token|sig|otp|x-amz|code_verifier|accept|forgot|password|track/i;
const ROOT_LETTER = /\/[dcb]\//i;
const mayBeLink = (text: string): boolean => LINK_WORDS.test(text) || ROOT_LETTER.test(text);

/** Whether a run found at `at` in `text` is a sign-in-capable link. */
function runWithheld(run: string, at: number, text: string): boolean {
  if (!mayBeLink(run)) return false;
  if (SIGNIN_TOKEN_LINK.test(run)) return true;
  if (SIGNIN_PAGE.test(run) && !run.startsWith("/api/")) return true;
  // A root link starts a link: after "http(s)://host", or a path not glued to a word before it. A JSON or calendar
  // escape for a line break or tab ("\n", "\N", "\r", "\t" written out) before it is a line start too (review of #1721).
  if (!ROOT_PUBLIC_LINK.test(run)) return false;
  if (/^https?:/i.test(run) || HOST_RELATIVE.test(run)) return true;
  if (ROOT_PATH_TOKEN.test(run) && !ROOT_TOKEN_SHAPE.test(run)) return false;
  if (at > 0 && BARE_HOST.test(text.slice(Math.max(0, at - 260), at))) return true;
  // "+" glues too: base64 data ("...+/d/...") is not a link; a query's "+" (a space) is read by hidesLink.
  if (at === 0 || !/[A-Za-z0-9._~+-]/.test(text[at - 1])) return true;
  // \n \r \t \f \v \b written out (JSON, calendar text) end a line or word too.
  return at >= 2 && /[nrtfvb]/i.test(text[at - 1]) && text[at - 2] === "\\";
}

/** Whether this text, as it stands, holds a sign-in-capable link. */
function holdsLink(text: string): boolean {
  if (!mayBeLink(text)) return false;
  const re = new RegExp(LINK_RUN.source, "gi");
  for (let m = re.exec(text); m; m = re.exec(text)) if (runWithheld(m[0], m.index, text)) return true;
  return false;
}

const hexVal = (c: number): number => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

/** %XX (and the old %uXXXX) decoded in one pass (never throws on a malformed escape), and "+" after a "?" read as a
 *  space as a query does. Returns the same string when there is nothing to decode. */
function percentDecoded(s: string): string {
  const parts: string[] = [];
  let last = 0;
  // "+" is a space only in a query (after "?"): base64 data ("...+/d/...") is not a query (review of #1721).
  const query = s.indexOf("?");
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 43 && query >= 0 && i > query) {
      parts.push(s.slice(last, i), " ");
      last = i + 1;
    } else if (c === 37 && (s[i + 1] === "u" || s[i + 1] === "U") && /^[0-9a-f]{4}$/i.test(s.slice(i + 2, i + 6))) {
      parts.push(s.slice(last, i), String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16)));
      i += 5;
      last = i + 1;
    } else if (c === 37 && i + 2 < s.length && hexVal(s.charCodeAt(i + 1)) >= 0 && hexVal(s.charCodeAt(i + 2)) >= 0) {
      parts.push(s.slice(last, i), String.fromCharCode(hexVal(s.charCodeAt(i + 1)) * 16 + hexVal(s.charCodeAt(i + 2))));
      i += 2;
      last = i + 1;
    }
  }
  if (last === 0) return s;
  parts.push(s.slice(last));
  return parts.join("");
}

/** Named HTML entities a link can be spelled with (the rest of a link is letters and digits). */
const NAMED_ENTITY: Record<string, string> = {
  sol: "/", colon: ":", shy: "", quest: "?", equals: "=", num: "#", percnt: "%", period: ".", amp: "&", semi: ";", lowbar: "_",
  hyphen: "-", dash: "-", plus: "+", commat: "@", tilde: "~", excl: "!", newline: "\n", tab: "\t", nbsp: " ", quot: '"', apos: "'", lt: "<", gt: ">",
};

const codePoint = (n: number): string => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");

/** Backslash escapes (JSON and JavaScript \/ \uXXXX \u{X..} \xXX \n \r \t \\, calendar \N, CSS \2f and \00002f,
 *  octal \57), HTML character references (&#47; &#x2F; &#00000047; &sol; &colon; ..., the trailing ";" optional for
 *  numeric ones and &amp) and fullwidth ASCII (／ ：) decoded in one pass; anything else kept as it is. Returns the
 *  same string when there is nothing to decode. */
function escapesDecoded(s: string, octalFirst = false): string {
  if (!/[\\&\uff01-\uff5e]/.test(s)) return s;
  const parts: string[] = [];
  let last = 0;
  const put = (i: number, len: number, value: string): number => {
    parts.push(s.slice(last, i), value);
    last = i + len;
    return last - 1;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 92 && i + 1 < s.length) {
      const e = s[i + 1];
      const ahead = s.slice(i + 2, i + 12);
      let m: RegExpExecArray | null;
      if (e === "/" || e === "\\") i = put(i, 2, e);
      else if (e === "n" || e === "N") i = put(i, 2, "\n");
      else if (e === "r" || e === "R") i = put(i, 2, "\r");
      else if (e === "t" || e === "T") i = put(i, 2, "\t");
      else if (e === "v" || e === "V") i = put(i, 2, "\v");
      else if ((e === "u" || e === "U") && (m = /^\{([0-9a-f]{1,6})\}/i.exec(ahead))) i = put(i, 2 + m[0].length, codePoint(parseInt(m[1], 16)));
      else if ((e === "u" || e === "U") && /^[0-9a-f]{4}/i.test(ahead)) i = put(i, 6, codePoint(parseInt(ahead.slice(0, 4), 16)));
      else if ((e === "x" || e === "X") && /^[0-9a-f]{2}/i.test(ahead)) i = put(i, 4, codePoint(parseInt(ahead.slice(0, 2), 16)));
      else if ((m = (octalFirst ? /^[0-7]{2,3}/ : /^[0-7]{2,3}(?![0-9a-f])/i).exec(s.slice(i + 1, i + 6)))) i = put(i, 1 + m[0].length, codePoint(parseInt(m[0], 8)));
      else if ((m = /^([0-9a-f]{1,6})[ \t]?/i.exec(s.slice(i + 1, i + 9)))) i = put(i, 1 + m[0].length, codePoint(parseInt(m[1], 16)));
    } else if (c === 38) {
      const ref = /^&(?:#(\d{1,10});?|#x([0-9a-f]{1,8});?|(amp)(?![a-z0-9]);?|([a-z]{1,10});)/i.exec(s.slice(i, i + 24));
      if (!ref) continue;
      const named: string | undefined = ref[4] ? NAMED_ENTITY[ref[4].toLowerCase()] : undefined;
      const value = ref[1] ? codePoint(parseInt(ref[1], 10)) : ref[2] ? codePoint(parseInt(ref[2], 16)) : ref[3] ? "&" : named;
      if (value !== undefined) i = put(i, ref[0].length, value);
    } else if (c >= 0xff01 && c <= 0xff5e) {
      i = put(i, 1, String.fromCharCode(c - 0xfee0));
    }
  }
  if (last === 0) return s;
  parts.push(s.slice(last));
  return parts.join("");
}

/** The longest word that is decoded to look for a hidden link. A longer word that is escaped or encoded at all is
 *  withheld whole (fail closed): decoding it three times would cost more memory than a Worker has. */
export const DECODE_WORD_MAX = 8 * 1024;
/** A long word is withheld whole only for an escape that spells ASCII (a link is ASCII): \u00XX below 0x80, \xXX,
 *  &# below 128, %XX below 0x80, \/, named references of link characters, a text data: URI. Escapes of other
 *  characters (Python's ensure_ascii Chinese \u6211, RTF \'e9, &#25105;) are text, not hiding (review of #1721). */
const ENCODED =
  /%[0-7][0-9a-f]|%u00[0-7][0-9a-f]|\\\/|\\u00[0-7][0-9a-f]|\\u\{0*[0-7]?[0-9a-f]\}|\\x[0-7][0-9a-f]|\\[0-1]?[0-7]{2}|\\0{0,4}[2-7][0-9a-f](?![0-9a-f])|&#0*(?:[0-9]{1,2}|1[01][0-9]|12[0-7])(?![0-9])|&#x0*[0-7]?[0-9a-f](?![0-9a-f])|&(?:sol|colon|quest|equals|num|percnt|period|lowbar|commat|tilde);|\?[^?\s]*?\+(?:https?:|\/[dcb]\/)|data:(?:text|application|message)\/[^,\s]{0,60};base64,/i;

/** What is still encoded after the rounds: percent, a backslash escape or an HTML character reference. */
const STILL_ENCODED = /%[0-9a-f]{2}|%u[0-9a-f]{4}|\\u[0-9a-f]{4}|\\u\{|\\x[0-9a-f]{2}|&#x?[0-9a-f]|&(?:sol|colon|quest|equals|percnt|period|amp);/i;

/** A text data: URI's base64 payload, decoded (leniently) to be checked; null when there is none. */
function dataUriText(t: string): string | null {
  const m = /data:[^,\s]{0,80};base64,([A-Za-z0-9+/=_-]+)/i.exec(t);
  if (!m) return null;
  const clean = m[1].replace(/[^A-Za-z0-9+/]/g, "");
  try {
    return atob(clean.slice(0, clean.length - (clean.length % 4)));
  } catch {
    return null;
  }
}

/** A view of decoded text holds a link: as it is, with backslashes read as slashes ("\reset\<t>"), or inside a
 *  text data: URI. */
function viewHoldsLink(t: string): boolean {
  if (holdsLink(t)) return true;
  if (t.includes("base64,")) {
    const inner = dataUriText(t);
    if (inner !== null && (holdsLink(inner) || holdsLink(percentDecoded(inner)))) return true;
  }
  return false;
}

/** Whether a word hides a sign-in-capable link behind backslash escapes (https:\/\/..., \u002F, \57, \2f, \n),
 *  HTML character references (&#47; &sol;), fullwidth characters, backslashes for slashes, a text data: URI, or up
 *  to three rounds of percent-encoding (each round also undoes the escapes), or is still encoded after them, which no
 *  real text is. Only for words up to DECODE_WORD_MAX; the caller decides longer ones. */
function hidesLink(word: string): boolean {
  if (word.includes("\\") && holdsLink(word.split("\\").join("/"))) return true;
  // "\57a" is octal "/" then "a", or CSS U+057A: both readings are judged (review of #1721).
  return hidesIn(word, false) || (/\\[0-7]{2}/.test(word) && hidesIn(word, true));
}

function hidesIn(word: string, octalFirst: boolean): boolean {
  let cur = word;
  for (let i = 0; i < 3; i++) {
    const unescaped = escapesDecoded(cur, octalFirst);
    if (unescaped !== cur && viewHoldsLink(unescaped)) return true;
    const next = percentDecoded(unescaped);
    if (next === cur) return viewHoldsLink(cur) || STILL_ENCODED.test(cur);
    if (next !== unescaped && viewHoldsLink(next)) return true;
    cur = next;
  }
  const last = escapesDecoded(cur, octalFirst);
  if (last !== cur && viewHoldsLink(last)) return true;
  // Still encoded after three rounds: encoded four times or more. Withheld (fail closed).
  return STILL_ENCODED.test(last);
}

/** What replaces a word withheld whole: keep a trailing backslash that escapes the quote after it, so JSON stays JSON. */
function withheldWord(word: string): string {
  let n = 0;
  while (n < word.length && word.charCodeAt(word.length - 1 - n) === 92) n++;
  return LINK_WITHHELD + (n % 2 === 1 ? "\\" : "");
}

/** Whether a string holds a sign-in-capable link in any of its forms (plain, JSON-escaped, percent-encoded). A long
 *  escaped or encoded word counts as one (fail closed, as withholdSigninLinks treats it). */
export const SIGNIN_LINK = { test: (s: string): boolean => withholdSigninLinks(s) !== s };

const SLICES_PER_CHUNK = 4096;

/** A word that may be escaped or encoded: decoded before it is judged. */
const ESCAPED = /[%\\+&\uff01-\uff5e]|base64,/;

/** A word over DECODE_WORD_MAX: withheld whole when it holds an escape that spells ASCII (ENCODED), or when, read with
 *  fullwidth characters as ASCII, it holds a link (one copy of the word; Japanese text runs long without spaces). */
function longHides(word: string): boolean {
  if (ENCODED.test(word)) return true;
  if (!/[\uff01-\uff5e]/.test(word)) return false;
  return holdsLink(escapesDecoded(word.replace(/[\\&]/g, " ")));
}

/**
 * Replaces every sign-in-capable link in a string with LINK_WITHHELD; the rest of the text is kept as it was, byte for
 * byte. A plain link is replaced alone; one hidden by escaping, encoding or invisible characters takes the word it is
 * in with it, and only that word; a word over DECODE_WORD_MAX that is escaped or encoded at all is withheld whole. One
 * scan with exec / lastIndex: only the changed slices are collected and joined once, and the same string comes back
 * when nothing changed (link scrub memory fix).
 */
export function withholdSigninLinks(s: string): string {
  if (!/[/?&%\\！-～]/.test(s)) return s;
  const hidden = INVISIBLE.test(s);
  // Changed slices, flattened every SLICES_PER_CHUNK so text dense with links never holds a million small slices.
  const chunks: string[] = [];
  let out: string[] = [];
  let kept = 0; // s[0..kept) is already in chunks / out
  const words = new RegExp(WORD.source, "g");
  for (let w = words.exec(s); w; w = words.exec(s)) {
    const end = wordEnd(s, w.index + w[0].length);
    words.lastIndex = end;
    const word = end === w.index + w[0].length ? w[0] : s.slice(w.index, end);
    const scrubbed = wordScrubbed(word, hidden);
    if (scrubbed === word) continue;
    out.push(s.slice(kept, w.index), scrubbed);
    kept = end;
    if (out.length >= SLICES_PER_CHUNK) {
      chunks.push(out.join(""));
      out = [];
    }
  }
  if (kept === 0) return s;
  out.push(s.slice(kept));
  chunks.push(out.join(""));
  return chunks.join("");
}

/**
 * One word with its sign-in-capable links withheld; the same string when it holds none. Invisible characters are
 * looked through ("re<wbr>set", "in&shy;vite", U+200B) and a CSS escape's space ("\2f invite") does not end the word,
 * but only a word that hides a link changes: an emoji's joiner or a right-to-left mark elsewhere stays (review of
 * #1721). When a part of a CSS-joined word hides a link alone, only that part goes ("x\57invite\57abc rest" keeps
 * "rest").
 */
function wordScrubbed(word: string, hidden: boolean): string {
  const seen = hidden ? visible(word) : word;
  const scrubbed = linksWithheld(seen);
  if (scrubbed === seen) return word;
  if (word.length > DECODE_WORD_MAX || !CSS_JOIN.test(word)) return scrubbed;
  const parts = word.split(CSS_JOIN_SPLIT); // separators (the space or tab) at odd places
  let changed = false;
  for (let i = 0; i < parts.length; i += 2) {
    const part = hidden ? visible(parts[i]) : parts[i];
    const done = linksWithheld(part);
    if (done !== part) {
      parts[i] = done;
      changed = true;
    }
  }
  return changed ? parts.join("") : scrubbed;
}

/** One word (invisible characters already out) with its sign-in-capable links withheld. */
function linksWithheld(word: string): string {
  // "+" is a space in a query: "?text=Hi+https://site/d/<t>" hides a root link behind it.
  const escaped = ESCAPED.test(word);
  const maybe = mayBeLink(word);
  if (!escaped && !maybe) return word;
  // Plain links are withheld alone; if what is left of an escaped word still hides one once decoded, the whole word
  // goes.
  let plain = word;
  if (maybe) {
    const chunks: string[] = [];
    let pieces: string[] = [];
    let from = 0;
    const runs = new RegExp(LINK_RUN.source, "gi");
    for (let m = runs.exec(word); m; m = runs.exec(word)) {
      if (!runWithheld(m[0], m.index, word)) continue;
      pieces.push(word.slice(from, m.index), LINK_WITHHELD);
      from = m.index + m[0].length;
      if (pieces.length >= SLICES_PER_CHUNK) {
        chunks.push(pieces.join(""));
        pieces = [];
      }
    }
    if (from > 0) {
      pieces.push(word.slice(from));
      chunks.push(pieces.join(""));
      plain = chunks.join("");
    }
  }
  if (!escaped) return plain;
  if (word.length > DECODE_WORD_MAX ? longHides(plain) : hidesLink(plain)) return withheldWord(word);
  return plain;
}

/** s.replace(re, fn) in one exec / lastIndex pass with the pieces flattened every SLICES_PER_CHUNK: V8's own replace
 *  keeps every match alive at once (2 MB of "\2f " is half a million escapes; review of #1721, round 4). */
function replacedAll(s: string, re: RegExp, fn: (m: RegExpExecArray) => string): string {
  re.lastIndex = 0;
  const chunks: string[] = [];
  let out: string[] = [];
  let last = 0;
  let changed = false;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const to = fn(m);
    if (m[0].length === 0) re.lastIndex++;
    if (to === m[0]) continue;
    out.push(s.slice(last, m.index), to);
    last = m.index + m[0].length;
    changed = true;
    if (out.length >= SLICES_PER_CHUNK) {
      chunks.push(out.join(""));
      out = [];
    }
  }
  if (!changed) return s;
  out.push(s.slice(last));
  chunks.push(out.join(""));
  return chunks.join("");
}

/** Characters and markup that split a word without showing (review of #1721): <wbr>, every default-ignorable code
 *  point (soft hyphen, zero-width characters, bidi marks and controls, variation selectors, tag characters, Hangul
 *  fillers, invisible operators, a byte-order mark...) and the interlinear annotation marks, as characters, named
 *  references (also "&shy" without its ";") or numeric references (judged by the code point they name). */
const INVISIBLE_SRC = String.raw`<wbr\s*\/?>|&(?:shy;?|zwnj;|zwj;|lrm;|rlm;|ZeroWidthSpace;|NegativeVeryThinSpace;|NegativeThinSpace;|NegativeMediumSpace;|NegativeThickSpace;|NoBreak;|af;|ApplyFunction;|it;|InvisibleTimes;|ic;|InvisibleComma;)|[\p{Default_Ignorable_Code_Point}￹-￻]`;
const NUMERIC_REF_SRC = String.raw`&#(?:0*\d{1,7}|[xX]0*[0-9a-fA-F]{1,6});?`;
const IGNORABLE = /^[\p{Default_Ignorable_Code_Point}￹-￻]$/u;
const INVISIBLE = new RegExp(`${INVISIBLE_SRC}|&#`, "iu");
const INVISIBLE_ALL = new RegExp(String.raw`(?:${INVISIBLE_SRC})+|&#(?:0*(\d{1,7})|[xX]0*([0-9a-fA-F]{1,6}));?`, "giu");
/** A CSS escape ends at one space or tab ("\2f invite"); invisible characters may come between. */
const CSS_JOIN_SRC = String.raw`\\[0-9a-f]{1,6}(?:${INVISIBLE_SRC}|${NUMERIC_REF_SRC})*[ \t]`;
const CSS_JOIN = new RegExp(CSS_JOIN_SRC, "iu");
const CSS_JOIN_SPLIT = new RegExp(String.raw`(?<=\\[0-9a-f]{1,6}(?:${INVISIBLE_SRC}|${NUMERIC_REF_SRC})*)([ \t])`, "iu");

/** One whitespace- or quote-delimited word, where an encoded link hides as a whole (wa.me/...?text=...%2Fportal...).
 *  A byte-order mark (whitespace to JavaScript) is not a space here. */
const WORD_CHARS = String.raw`[^\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000"'<>\x60]+`;
const WORD = new RegExp(WORD_CHARS);
const WORD_ON = new RegExp(WORD_CHARS, "y");
const WBR_ON = /<wbr\s*\/?>/iy;
const CSS_JOIN_END = new RegExp(String.raw`\\[0-9a-f]{1,6}(?:${INVISIBLE_SRC}|${NUMERIC_REF_SRC})*$`, "iu");

/** Where the word that runs to \`end\` really ends: a <wbr> and what follows it, and a CSS escape's ending space and
 *  what follows it, are inside the word (one step at a time: no regular expression backtracks over a long word). */
function wordEnd(s: string, end: number): number {
  for (;;) {
    let next = end;
    WBR_ON.lastIndex = end;
    if (WBR_ON.test(s)) next = WBR_ON.lastIndex;
    else if ((s[end] === " " || s[end] === "\t") && CSS_JOIN_END.test(s.slice(Math.max(0, end - 96), end))) next = end + 1;
    else return end;
    WORD_ON.lastIndex = next;
    if (WORD_ON.test(s)) next = WORD_ON.lastIndex;
    else if (s[next - 1] !== ">") return end; // a CSS space with no word after it is a space
    end = next;
  }
}

/** The word with its invisible characters taken out; the same string when it has none. */
function visible(word: string): string {
  return replacedAll(word, INVISIBLE_ALL, (m) => {
    const [, dec, hex] = m as (string | undefined)[];
    if (dec === undefined && hex === undefined) return "";
    const cp = dec !== undefined ? parseInt(dec, 10) : parseInt(hex ?? "", 16);
    return cp <= 0x10ffff && IGNORABLE.test(String.fromCodePoint(cp)) ? "" : m[0];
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

/**
 * Personal ID and bank numbers (independent review of #1776, MUST-FIX 2 and 7; second review, item 4): a bank account
 * number, an IBAN, an IC / NRIC / MyKad number, a passport number or another personal ID number. Removed from every
 * reply, the "before" kept on a proposal, and the audit copy; refused in every write body (./write-conts/adapter.ts).
 * No answer needs one. Any spelling: snake, camel, kebab, upper, and with a prefix (ownerIc, owner_ic,
 * ownerBankAccount, payee-account-no). Two checks: the key with _ and - taken out, lower-cased, for the long names that
 * cannot be part of another word; and the key's words, for the short ones ("ic" is a word in owner_ic, not in public).
 */
const ID_JOINED = /(accountno|accountnum|acctno|acctnum|bankaccount|bankacct|passport|nric|mykad|identityno|identitynum|identitycard)/;
const NUMBER_WORD = new Set(["no", "num", "number", "nbr"]);
export function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_\-.]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}
export function isPersonalIdKey(key: string): boolean {
  if (ID_JOINED.test(key.replace(/[_-]/g, "").toLowerCase())) return true;
  const w = keyWords(key);
  return w.some((x, i) => {
    const next = w.at(i + 1);
    if (x === "iban" || x === "accno" || x === "icno" || x === "idno") return true;
    // ic: the last word, or before a number word (owner_ic, icNumber, ic_no).
    if (x === "ic") return next === undefined || NUMBER_WORD.has(next);
    // account / acct / acc / id followed by a number word (account_no, acctNo, acc-no, id_number).
    if (x === "account" || x === "acct" || x === "acc" || x === "id") return next !== undefined && NUMBER_WORD.has(next);
    return false;
  });
}
/** isPersonalIdKey as a test, for callers that take one. */
export const PERSONAL_ID_KEY = { test: isPersonalIdKey } as const;

/** Strip credential-shaped, sign-in-link and personal ID fields (any depth), and withhold any sign-in-capable link
 *  left inside another field's text (a note, a message, a link field by another name). Returns the cleaned value and
 *  the names removed. */
export function redactSecrets(v: unknown): { value: unknown; removed: Set<string> } {
  return stripKeys(v, (k) => SECRET_KEY.test(k) || LINK_KEY.test(k) || PERSONAL_ID_KEY.test(k), withholdSigninLinks);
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
