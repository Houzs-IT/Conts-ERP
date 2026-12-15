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

/** The one-letter public links (/d/<t> a delivery order's or run's driver scan code, 10 or 64 characters; /c/<t> a
 *  contractor's calendar; /b/<t> a brand's calendar) and the case tracker (/track/...). They sit at the site's root,
 *  so they are matched only at the start of a link (after the site address, or as a path of their own), never in the
 *  middle of one ("/api/x/d/1", "Lot 3/B/2" are not links). */
export const ROOT_PUBLIC_LINK = new RegExp(String.raw`^(?:https?://[^/\s"'<>]+|//(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,24}(?::\d{1,5})?)?/+(?:(?:d|c|b)/+${TOK}|track/+${TOK})`, "i");

/** A bare site address ("erp.houzscentury.com", "x.com:8443") right before a root link: the link is the site's
 *  (review of #1721). */
const HOST_RELATIVE = /^\/\/(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,24}(?::\d{1,5})?\//;
const BARE_HOST = /(?:^|[^A-Za-z0-9.-])(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,24}(?::\d{1,5})?$/;

/** A path-only one-letter link's token: real ones are 10 or more characters (/d/ 10 Crockford characters, /c/ and /b/
 *  32) ("Unit /d/12A", "Jalan /B/2" are
 *  addresses, review of #1721). After a site address any length counts. */
const ROOT_PATH_TOKEN = /^\/+[dcb]\/+([^/?#\s]*)/i;
const ROOT_PATH_TOKEN_MIN = 10;

/** The sign-in pages themselves (/accept-invite, /reset-password, /forgot-password, /magic-link, /verify-email): a
 *  link to one is withheld too. An engine route path (/api/...) of the same name is a route, not a link. */
export const SIGNIN_PAGE = /\/(?:accept-invite|accept-invitation|reset-password|forgot-password|password-reset|magic-link|verify-email)(?![a-z0-9_-])/i;

/** One URL-shaped run in text: an http(s) address or a path (a slash, or a query, up to the next space, quote,
 *  bracket or backslash). It starts at "http" or a slash, never inside a JSON escape such as \n. */
const LINK_RUN = /(?:https?:\/\/[^\s"'<>`\\/]*)?[/?&][^\s"'<>`\\]*/gi;

/** One whitespace- or quote-delimited word, where an encoded link hides as a whole (wa.me/...?text=...%2Fportal...). */
const WORD = /[^\s"'<>`]+/g;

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
  const letter = ROOT_PATH_TOKEN.exec(run);
  if (letter && letter[1].length < ROOT_PATH_TOKEN_MIN) return false;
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
  /%[0-7][0-9a-f]|%u00[0-7][0-9a-f]|\\\/|\\u00[0-7][0-9a-f]|\\u\{0*[0-7]?[0-9a-f]\}|\\x[0-7][0-9a-f]|\\[0-1]?[0-7]{2}|&#0*(?:[0-9]{1,2}|1[01][0-9]|12[0-7])(?![0-9])|&#x0*[0-7]?[0-9a-f](?![0-9a-f])|&(?:sol|colon|quest|equals|num|percnt|period|lowbar|commat|tilde);|\?[^?\s]*?\+(?:https?:|\/[dcb]\/)|data:(?:text|application|message)\/[^,\s]{0,60};base64,/i;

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
 * Replaces every sign-in-capable link in a string with LINK_WITHHELD; the rest of the text is kept as it was. A plain
 * link is replaced alone; one hidden by escaping or encoding takes the whole word it is in with it; a word over
 * DECODE_WORD_MAX that is escaped or encoded at all is withheld whole. One scan with exec / lastIndex: only the changed
 * slices are collected and joined once, and the same string comes back when nothing changed (link scrub memory fix).
 */
export function withholdSigninLinks(s: string): string {
  // Invisible breaks inside a link ("re<wbr>set", "re&shy;set", U+200B, U+00AD...) are taken out before matching
  // (review of #1721). Only when the text holds a link once they are out does it come back without them. A leading
  // byte-order mark stays.
  // A CSS escape ends at a space ("\2f invite"): written as six digits instead, the word holds together.
  if (INVISIBLE.test(s) || CSS_SPACED.test(s)) {
    const mark = s.startsWith("\uFEFF") ? "\uFEFF" : "";
    const joined = replacedAll(replacedAll(s.slice(mark.length), INVISIBLE_ALL, () => ""), CSS_SPACED_ALL, (m) => `\\${"000000".slice(m[1].length)}${m[1]}`);
    const scrubbed = scrubLinks(joined);
    if (scrubbed !== joined) return mark + scrubbed;
  }
  return scrubLinks(s);
}

/** s.replace(re, fn) in one exec / lastIndex pass with the pieces flattened every SLICES_PER_CHUNK: V8's own replace
 *  keeps every match alive at once (2 MB of "\2f " is half a million escapes; review of #1721, round 4). */
function replacedAll(s: string, re: RegExp, fn: (m: RegExpExecArray) => string): string {
  re.lastIndex = 0;
  const chunks: string[] = [];
  let out: string[] = [];
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    out.push(s.slice(last, m.index), fn(m));
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
    if (out.length >= SLICES_PER_CHUNK) {
      chunks.push(out.join(""));
      out = [];
    }
  }
  if (last === 0 && chunks.length === 0 && out.length === 0) return s;
  out.push(s.slice(last));
  chunks.push(out.join(""));
  return chunks.join("");
}

/** Characters and markup that split a word without showing: <wbr>, soft hyphen, zero-width space / non-joiner /
 *  joiner, LRM / RLM, word joiner and the invisible operators, Mongolian vowel separator, combining grapheme joiner,
 *  a byte-order mark inside text, as characters or references. */
const INVISIBLE_SRC = String.raw`<wbr\s*\/?>|&(?:shy|zwnj|zwj|ZeroWidthSpace|NoBreak|lrm|rlm);|&#0*(?:173|847|6158|820[3-7]|828[89]|829[0-2]|65279);?|&#x0*(?:ad|34f|180e|200[b-f]|206[0-4]|feff);?|[\u00ad\u034f\u180e\u200b-\u200f\u2060-\u2064\ufeff]`;
const INVISIBLE = new RegExp(INVISIBLE_SRC, "i");
const INVISIBLE_ALL = new RegExp(`(?:${INVISIBLE_SRC})+`, "gi");
const CSS_SPACED = /\\([0-9a-f]{1,6}) /i;
const CSS_SPACED_ALL = /\\([0-9a-f]{1,6}) /gi;

function scrubLinks(s: string): string {
  if (!/[/?&%\\\uff01-\uff5e]/.test(s)) return s;
  // Changed slices, flattened every SLICES_PER_CHUNK so text dense with links never holds a million small slices.
  const chunks: string[] = [];
  let out: string[] = [];
  let kept = 0; // s[0..kept) is already in chunks / out
  const keep = (upTo: number, replacement: string, next: number): void => {
    out.push(s.slice(kept, upTo), replacement);
    kept = next;
    if (out.length >= SLICES_PER_CHUNK) {
      chunks.push(out.join(""));
      out = [];
    }
  };
  const words = new RegExp(WORD.source, "g");
  for (let w = words.exec(s); w; w = words.exec(s)) {
    const word = w[0];
    const start = w.index;
    // "+" is a space in a query: "?text=Hi+https://site/d/<t>" hides a root link behind it.
    const escaped = ESCAPED.test(word);
    if (!escaped) {
      if (!mayBeLink(word)) continue;
      const runs = new RegExp(LINK_RUN.source, "gi");
      for (let m = runs.exec(word); m; m = runs.exec(word)) {
        if (runWithheld(m[0], m.index, word)) keep(start + m.index, LINK_WITHHELD, start + m.index + m[0].length);
      }
      continue;
    }
    // An escaped word: its plain links are withheld alone; if what is left still hides one once decoded, the whole
    // word goes.
    let plain = word;
    if (mayBeLink(word)) {
      const pieces: string[] = [];
      let from = 0;
      const runs = new RegExp(LINK_RUN.source, "gi");
      for (let m = runs.exec(word); m; m = runs.exec(word)) {
        if (!runWithheld(m[0], m.index, word)) continue;
        pieces.push(word.slice(from, m.index), LINK_WITHHELD);
        from = m.index + m[0].length;
      }
      if (from > 0) plain = pieces.join("") + word.slice(from);
    }
    if (word.length > DECODE_WORD_MAX ? longHides(plain) : hidesLink(plain)) keep(start, withheldWord(word), start + word.length);
    else if (plain !== word) keep(start, plain, start + word.length);
  }
  if (kept === 0) return s;
  out.push(s.slice(kept));
  chunks.push(out.join(""));
  return chunks.join("");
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
