// Conts only (Dream Crafter AI Connector, text files found by content, 14 Dec 2026, review of #1718): which file
// bytes are text, and their sign-in-capable links withheld in the file's own encoding.
//
// - A file is text when its type or name says so, or when its first 8 KB is: no NUL and mostly printable, strict
//   UTF-8, or UTF-16 (a byte-order mark, or every other byte NUL). ZIP, PNG, JPEG, OLE (old Office), gzip and PDF are
//   never text, whatever they are called.
// - Text is read and written back in its own encoding: UTF-8, UTF-16 LE/BE, or one byte per character (Latin-1 and
//   any other single-byte text), so a file that is not UTF-8 is not mangled.
// - Mail (.eml, message/*): quoted-printable and base64 bodies are decoded and checked, and come back decoded; a part
//   that will not decode is withheld. Encoded header words (=?utf-8?B?...?=) are checked too.
// - Calendars and contact cards (.ics, .vcf): folded lines are unfolded before they are checked; a value encoded in
//   quoted-printable or base64 is decoded to be checked.
// Every step is one pass over the bytes (no step reads the input more than a fixed number of times; MIME nesting is
// capped), so a 2 MB file stays within a Worker's memory and time (tests/mcpTextFiles.test.ts).
import { LINK_WITHHELD, withholdSigninLinks } from "./access";

/** The largest text file whose links are checked; a larger one is refused (./file-parts.ts). */
export const TEXT_SCRUB_MAX_BYTES = 2 * 1024 * 1024;

/** How much of a file is looked at to tell whether it is text. */
const SNIFF_BYTES = 8 * 1024;

/** How deep mail parts may nest (a message in a message in a multipart...). A deeper one is withheld. */
const MAX_MIME_DEPTH = 8;

const TEXT_MIME =
  /^text\/|^message\/|^application\/(?:json|xml|xhtml\+xml|csv|x-csv|ld\+json|rtf|x-rtf|yaml|x-yaml|javascript|x-javascript|ecmascript|ics|mbox)(?:[;\s]|$)|^image\/svg\+xml/i;
const TEXT_NAME = /\.(?:html?|xhtml|txt|text|csv|tsv|json|xml|md|markdown|svg|log|eml|mht|mhtml|mbox|ics|ifb|vcs|vcf|vcard|rtf|ya?ml|js|mjs|cjs|css)$/i;
const MAIL_MIME = /^message\//i;
const MAIL_NAME = /\.(?:eml|mht|mhtml|mbox)$/i;
const CARD_MIME = /^text\/(?:calendar|vcard|x-vcard|directory)|^application\/ics/i;
const CARD_NAME = /\.(?:ics|ifb|vcs|vcf|vcard)$/i;

/** A file whose type or name says it is text a person or the AI app reads as such. */
export function isTextLike(mimeType: string, fileName: string): boolean {
  return TEXT_MIME.test(mimeType) || TEXT_NAME.test(fileName);
}

type View = "utf8" | "utf16le" | "utf16be" | "latin1";

const startsWith = (b: Uint8Array, sig: readonly number[]): boolean => b.length >= sig.length && sig.every((x, i) => b[i] === x);

/** ZIP (and so docx/xlsx), PNG, JPEG, OLE (doc/xls/msg), gzip, PDF, and the other signatures that are not plain
 *  ASCII (Matroska, TIFF, 7z, RAR, xz, zstd, SQLite): binary unless the type or name says text. */
function binaryMagic(b: Uint8Array): boolean {
  return (
    startsWith(b, [0x1a, 0x45, 0xdf, 0xa3]) ||
    startsWith(b, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWith(b, [0x4d, 0x4d, 0x00, 0x2a]) ||
    startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]) ||
    startsWith(b, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]) ||
    startsWith(b, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]) ||
    startsWith(b, [0x28, 0xb5, 0x2f, 0xfd]) ||
    startsWith(b, [0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00]) ||
    startsWith(b, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWith(b, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWith(b, [0x50, 0x4b, 0x07, 0x08]) ||
    startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ||
    startsWith(b, [0xff, 0xd8, 0xff]) ||
    startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) ||
    startsWith(b, [0x1f, 0x8b]) ||
    startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])
  );
}

/** Signatures spelled in plain ASCII (GIF, RIFF/WebP/WAV/AVI, ISO media mp4/mov/heic, Ogg, FLAC, MP3 with ID3, PSD):
 *  text can start the same way, so they count only with bytes that are not text after them. */
function asciiMagic(b: Uint8Array): boolean {
  const at = (off: number, sig: string): boolean => b.length >= off + sig.length && [...sig].every((ch, i) => b[off + i] === ch.charCodeAt(0));
  return at(0, "GIF8") || at(0, "RIFF") || at(4, "ftyp") || at(0, "OggS") || at(0, "fLaC") || at(0, "ID3") || at(0, "8BPS");
}

/** A control character that text does not hold (tab, line feed, form feed, carriage return and escape it does). */
const badControl = (c: number): boolean => (c < 0x20 && c !== 9 && c !== 10 && c !== 12 && c !== 13 && c !== 27) || c === 0x7f;

function strictUtf8(b: Uint8Array, partial: boolean): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b, { stream: partial });
    return true;
  } catch {
    return false;
  }
}

/** UTF-16 code units of a sample: mostly printable, surrogates paired. */
function plausibleUtf16(b: Uint8Array, le: boolean): boolean {
  const n = b.length >> 1;
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const u = le ? b[2 * i] | (b[2 * i + 1] << 8) : (b[2 * i] << 8) | b[2 * i + 1];
    if (u >= 0xd800 && u <= 0xdbff) {
      const v = i + 1 < n ? (le ? b[2 * i + 2] | (b[2 * i + 3] << 8) : (b[2 * i + 2] << 8) | b[2 * i + 3]) : 0xdc00;
      if (v < 0xdc00 || v > 0xdfff) bad++;
      else i++;
    } else if ((u >= 0xdc00 && u <= 0xdfff) || badControl(u) || u === 0xfffe || u === 0xffff) bad++;
  }
  return bad <= n * 0.05;
}

/** How the file's bytes read as text, from its first SNIFF_BYTES; null when they are not text. */
function sniffView(b: Uint8Array): View | null {
  if (binaryMagic(b)) return null;
  if (startsWith(b, [0xef, 0xbb, 0xbf])) return "utf8";
  // UTF-32 (FF FE 00 00 / 00 00 FE FF) before UTF-16, whose mark it starts with: no view; its links show once the NULs
  // are taken out (scrubFileBytes), review of #1721.
  if (startsWith(b, [0xff, 0xfe, 0x00, 0x00]) || startsWith(b, [0x00, 0x00, 0xfe, 0xff])) return null;
  if (startsWith(b, [0xff, 0xfe])) return "utf16le";
  if (startsWith(b, [0xfe, 0xff])) return "utf16be";
  const sample = b.subarray(0, SNIFF_BYTES);
  const pairs = sample.length >> 1;
  let zEven = 0;
  let zOdd = 0;
  let bad = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample[i];
    if (c === 0) {
      if (i % 2 === 0) zEven++;
      else zOdd++;
    } else if (badControl(c)) bad++;
  }
  if (pairs >= 2 && zOdd >= pairs * 0.3 && zEven <= pairs * 0.05 && plausibleUtf16(sample, true)) return "utf16le";
  if (pairs >= 2 && zEven >= pairs * 0.3 && zOdd <= pairs * 0.05 && plausibleUtf16(sample, false)) return "utf16be";
  if (zEven + zOdd > 0) return null;
  if (strictUtf8(sample, sample.length < b.length)) return "utf8";
  return bad <= sample.length * 0.05 ? "latin1" : null;
}

/** One character per byte (Latin-1 read as is; every byte kept exactly). */
export function latin1(b: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < b.length; i += 0x2000) parts.push(String.fromCharCode(...b.subarray(i, i + 0x2000)));
  return parts.join("");
}

/** Back to bytes, one per character (every character here is 0..255: the input's own bytes and ASCII inserted). */
export function latin1Bytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function decodeView(b: Uint8Array, view: View): string {
  if (view === "utf8") return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(b);
  if (view === "latin1") return latin1(b);
  const le = view === "utf16le";
  const n = b.length >> 1;
  const parts: string[] = [];
  const units = new Uint16Array(Math.min(n, 0x2000));
  for (let i = 0; i < n; i += units.length) {
    const m = Math.min(units.length, n - i);
    for (let j = 0; j < m; j++) {
      const k = 2 * (i + j);
      units[j] = le ? b[k] | (b[k + 1] << 8) : (b[k] << 8) | b[k + 1];
    }
    parts.push(String.fromCharCode(...units.subarray(0, m)));
  }
  // An odd last byte is kept as it was (see encodeView).
  return parts.join("");
}

function encodeView(s: string, view: View, original: Uint8Array): Uint8Array {
  if (view === "utf8") return new TextEncoder().encode(s);
  if (view === "latin1") return latin1Bytes(s);
  const le = view === "utf16le";
  const odd = original.length % 2;
  const out = new Uint8Array(s.length * 2 + odd);
  for (let i = 0; i < s.length; i++) {
    const u = s.charCodeAt(i);
    out[2 * i] = le ? u & 0xff : u >> 8;
    out[2 * i + 1] = le ? u >> 8 : u & 0xff;
  }
  if (odd) out[out.length - 1] = original[original.length - 1];
  return out;
}

/** The view a declared charset asks for; "withhold" for UTF-7 (whose "+AC8-" hides a slash). */
function charsetView(charset: string, b: Uint8Array): View | "withhold" | null {
  const c = charset.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!c) return null;
  if (c === "utf7" || c === "unicode11utf7") return "withhold";
  if (c === "utf16le") return "utf16le";
  if (c === "utf16be") return "utf16be";
  if (c === "utf16" || c === "ucs2" || c === "unicode") return startsWith(b, [0xff, 0xfe]) ? "utf16le" : "utf16be";
  if (c === "utf8") return strictUtf8(b, false) ? "utf8" : "latin1";
  return "latin1";
}

/** Whether `n` bytes in a row are all non-NUL. */
function hasNonNulRun(b: Uint8Array, n: number): boolean {
  let run = 0;
  for (const x of b) {
    run = x === 0 ? 0 : run + 1;
    if (run >= n) return true;
  }
  return false;
}

/** Why a file is not sent: it cannot be checked ("unreadable"), it is a mailbox of several messages ("mailbox"), or
 *  its bytes are not text yet hold a link (rewriting them would corrupt the file: "binary-link"). */
export type WithheldWhy = "unreadable" | "mailbox" | "binary-link" | "too-many-parts";

/** The most MIME entities one file may hold: each withheld or rewritten part adds text, so a file of tiny nested
 *  parts could grow many times over (review of #1721: 2 MB of "--b7" lines made 74 MB). Past it the file is refused. */
export const MAX_MAIL_PARTS = 1000;
type Budget = { parts: number };
class TooManyParts extends Error {}
export type Scrubbed = { kind: "binary" } | { kind: "text"; bytes: Uint8Array } | { kind: "withheld"; why: WithheldWhy };

/** Whether the first 8 KB reads as text (not only by its stated type). */
export const readsAsText = (bytes: Uint8Array): boolean => sniffView(bytes) !== null;

/** An mbox file: a "From " separator line, then mail headers. */
const MBOX_START = /^From [^\r\n]*\r?\n[A-Za-z][A-Za-z0-9-]*[ \t]*:/;

/** A stored type that says nothing about the bytes. */
const UNKNOWN_MIME = /^(?:application\/(?:octet-stream|x-binary|binary|unknown|x-unknown|download|force-download|x-download)|binary\/octet-stream)?\s*(?:;|$)/i;

/** A name whose extension is a binary format: under a type that says nothing, its bytes are judged as that format's
 *  are (by their first 8 KB), not read as text regardless. */
const BINARY_NAME =
  /\.(?:jpe?g|png|gif|webp|hei[cf]|avif|bmp|tiff?|ico|psd|mp4|m4v|mov|avi|mkv|webm|wmv|flv|3gp|mp3|m4a|wav|aac|ogg|oga|opus|flac|wma|pdf|zip|rar|7z|gz|tgz|bz2|xz|zst|tar|docx?|xlsx?|xlsm|pptx?|odt|ods|odp|pages|numbers|key|dwg|skp|3dm|rvt|msg|exe|dmg|apk|iso|woff2?|ttf|otf|sqlite|db)$/i;

/**
 * Whether these bytes are a text file the scrub must see (review of #1721): always when the type or name says text
 * (even if it starts like a PDF or gzip); for a type that says nothing (octet-stream, none) and a name that is not a
 * binary format's, unless the bytes carry a real binary signature (read one byte per character when they hold NULs);
 * for any other type or name, when its first 8 KB reads as text.
 */
export function isTextFile(bytes: Uint8Array, mimeType: string, fileName: string): boolean {
  if (isTextLike(mimeType, fileName)) return true;
  if (binaryMagic(bytes)) return false;
  const view = sniffView(bytes);
  if (asciiMagic(bytes) && view === null) return false;
  return (UNKNOWN_MIME.test(mimeType.trim()) && !BINARY_NAME.test(fileName)) || view !== null;
}

/**
 * The bytes with every sign-in-capable link withheld, in their own encoding; the same Uint8Array when nothing changed.
 * "binary" when they are not text (left as they are), "withheld" when they cannot be checked (a UTF-7 part, mail
 * nested too deep).
 */
export function scrubFileBytes(bytes: Uint8Array, mimeType: string, fileName: string, charset = "", depth = 0, budget: Budget = { parts: 0 }): Scrubbed {
  if (!isTextFile(bytes, mimeType, fileName)) return { kind: "binary" };
  if (depth > MAX_MIME_DEPTH) return { kind: "withheld", why: "unreadable" };
  try {
    const head = latin1(bytes.subarray(0, 256));
    if (/^application\/mbox/i.test(mimeType) || /\.mbox$/i.test(fileName) || MBOX_START.test(head)) return mailbox(bytes, depth, budget);
    const wide = utf16Mail(bytes, mimeType, fileName);
    const declared = MAIL_MIME.test(mimeType) || MAIL_NAME.test(fileName);
    if (wide) return wide.mail(asMail(wide.utf8, depth, budget, declared));
    if (declared || looksLikeMail(bytes)) return asMail(bytes, depth, budget, declared);
    return scrubText(bytes, mimeType, fileName, charset, depth, budget);
  } catch (e) {
    if (e instanceof TooManyParts) return { kind: "withheld", why: "too-many-parts" };
    throw e;
  }
}

/** Mail: a UTF-8 mark and blank lines before the headers are kept as they are; the rest is read as one message. */
function asMail(bytes: Uint8Array, depth: number, budget: Budget, declared: boolean): Scrubbed {
  const raw = latin1(bytes);
  const lead = MAIL_LEAD.exec(raw)?.[0] ?? "";
  const rest = lead ? raw.slice(lead.length) : raw;
  // Mail headers with no blank line in the first MAIL_HEAD_MAX cannot be told from the body: withheld. So is a file
  // declared as mail, and one with a MIME header or an encoded body anywhere. Only other text ("Key: value" logs) is
  // read as text (review of #1721).
  if (rest.length > MAIL_HEAD_MAX && !HEADER_END.test(rest.slice(0, MAIL_HEAD_MAX))) {
    if (declared || mailBeyondHead(rest)) return { kind: "withheld", why: "unreadable" };
    return scrubText(bytes, "text/plain", "", "", depth, budget);
  }
  const out = lead + mailEntity(rest, depth, "text/plain", [], budget);
  if (out.length > raw.length * 2 + 65536) throw new TooManyParts();
  return { kind: "text", bytes: out === raw ? bytes : latin1Bytes(out) };
}

/** Ordinary text (and calendars and cards) in its own encoding. */
function scrubText(bytes: Uint8Array, mimeType: string, fileName: string, charset: string, depth: number, budget: Budget): Scrubbed {
  const sniffed = sniffView(bytes);
  const asked = sniffed === "utf16le" || sniffed === "utf16be" ? null : charsetView(charset, bytes);
  if (asked === "withhold") return { kind: "withheld", why: "unreadable" };
  let view: View = asked ?? sniffed ?? "latin1";
  if (view === "utf8" && !strictUtf8(bytes, false)) view = "latin1";
  const text = decodeView(bytes, view);
  const isCard = CARD_MIME.test(mimeType) || CARD_NAME.test(fileName) || /(?:^|\n)\uFEFF?BEGIN:(?:VCALENDAR|VCARD)/i.test(text.slice(0, SNIFF_BYTES));
  let cleaned = isCard ? cardText(text, depth, budget) : withholdSigninLinks(text);
  // Folded lines (a line break and a space) in text that is not a card: a link folded across them shows once they
  // are joined. Only then does the text come back joined (review of #1721).
  if (!isCard && FOLD.test(cleaned)) {
    const joined = cleaned.replace(FOLD_ALL, "");
    const again = withholdSigninLinks(joined);
    if (again !== joined) cleaned = again;
  }
  const textual = isTextLike(mimeType, fileName);
  // Bytes that are not text (no view found) under a type that does not say text: rewriting them would corrupt the
  // file, so one that holds a link is not sent at all (review of #1721).
  if (cleaned !== text && sniffed === null && !textual) return { kind: "withheld", why: "binary-link" };
  const out = cleaned === text ? bytes : encodeView(cleaned, view, bytes);
  // NULs anywhere, whatever the view: text in a wider encoding (UTF-32, UTF-16 without a mark, UTF-16 after 8 KB of
  // ASCII, ASCII called UTF-16) shows its links once the NULs are taken out. One that does cannot be rewritten in
  // place, so it is not sent (review of #1721).
  if (out.includes(0)) {
    const squeezed = latin1(withoutNuls(out));
    if (withholdSigninLinks(squeezed) !== squeezed) return { kind: "withheld", why: textual ? "unreadable" : "binary-link" };
  }
  return { kind: "text", bytes: out };
}

const FOLD = /\r?\n[ \t]/;
const FOLD_ALL = /\r?\n[ \t]/g;

/** The bytes without their NULs. */
function withoutNuls(b: Uint8Array): Uint8Array {
  let n = 0;
  for (const x of b) if (x !== 0) n++;
  const out = new Uint8Array(n);
  let o = 0;
  for (const x of b) if (x !== 0) out[o++] = x;
  return out;
}

/** An mbox: one message (its "From " line kept) is read as mail; several are refused, since a body line starting
 *  "From " cannot be told from the next message (review of #1721). */
function mailbox(bytes: Uint8Array, depth: number, budget: Budget): Scrubbed {
  const raw = latin1(bytes);
  const nl = raw.indexOf("\n");
  if (nl < 0 || /\nFrom /.test(raw.slice(nl))) return { kind: "withheld", why: "mailbox" };
  const first = raw.slice(0, nl + 1);
  const rest = raw.slice(nl + 1);
  const out = withholdSigninLinks(first) + mailEntity(rest, depth, "text/plain", [], budget);
  return { kind: "text", bytes: out === raw ? bytes : latin1Bytes(out) };
}

// ── Mail (RFC 2045/2046/2047) ────────────────────────────────────────────────────────────────────────────────────

/** Mail headers at the top of a file that does not say it is mail: a "Name:" first line and a MIME header. */
function looksLikeMail(b: Uint8Array): boolean {
  // A UTF-8 mark and blank lines may come first; the headers may run long (Office 365 sends 20 KB and more), so they
  // are read to the first blank line, up to MAIL_HEAD_MAX (review of #1721).
  const head = latin1(b.subarray(0, MAIL_HEAD_MAX)).replace(MAIL_LEAD, "");
  if (!/^[A-Za-z][A-Za-z0-9-]*[ \t]*:/.test(head)) return false;
  const end = HEADER_END.exec(head);
  // Mail headers running past MAIL_HEAD_MAX hide what is declared after them: read as mail (and refused there).
  if (!end && b.length > MAIL_HEAD_MAX) return mailBeyondHead(latin1(b).replace(MAIL_LEAD, ""));
  const block = end ? head.slice(0, end.index) : head;
  return MIME_HEADER.test(block);
}

/** How far mail headers are looked for. */
const MAIL_HEAD_MAX = 256 * 1024;
/** What may come before mail headers: a UTF-8 mark, then empty lines or lines of spaces and tabs (review of #1721). */
/** The end of mail headers: an empty line or a line of only spaces and tabs, read the same way when finding mail,
 *  refusing it and reading it (review of #1721). */
const HEADER_END = /\r?\n[ \t]*\r?\n|\r[ \t]*\r/;
/** Headers mail starts with (a "Key: value" log does not; X- headers count, fail closed). */
const MAIL_HEADER_START = /^(?:from|received|return-path|delivered-to|message-id|mime-version|content-type|content-transfer-encoding|date|dkim-signature|arc-[a-z-]+|authentication-results|subject|to|cc|reply-to|sender|in-reply-to|references|x-[a-z0-9-]+)[ \t]*:/i;
/** Text with no blank line in its first MAIL_HEAD_MAX that is mail after all: it starts with a mail header, holds a
 *  MIME header in that span, or a MIME-Version or base64 / quoted-printable encoding line anywhere (one linear scan
 *  each; review of #1721). */
function mailBeyondHead(text: string): boolean {
  return MAIL_HEADER_START.test(text) || MIME_HEADER.test(text.slice(0, MAIL_HEAD_MAX)) || /^mime-version[ \t]*:/im.test(text) || ENCODED_BODY.test(text);
}

/** A MIME header anywhere in the headers: read as mail, whatever header comes first ("Thread-Topic:"). */
const MIME_HEADER = /^(?:mime-version|content-type|content-transfer-encoding)[ \t]*:/im;
/** An encoded body is declared: what follows cannot be read as text. */
const ENCODED_BODY = /^content-transfer-encoding[ \t]*:[ \t]*(?:base64|quoted-printable)/im;
const MAIL_LEAD = /^(?:\xef\xbb\xbf)?(?:[ \t]*(?:\r\n|\r|\n))*/;

/** Mail written in UTF-16 (a byte-order mark first): read as UTF-8, and the result written back in UTF-16 with its
 *  mark (review of #1721). Null when the bytes are not UTF-16 mail. */
function utf16Mail(b: Uint8Array, mimeType: string, fileName: string): { utf8: Uint8Array; mail: (r: Scrubbed) => Scrubbed } | null {
  const big = b[0] === 0xfe && b[1] === 0xff;
  if (!big && !(b[0] === 0xff && b[1] === 0xfe)) return null;
  if (b[2] === 0 && b[3] === 0) return null; // UTF-32 LE
  const text = new TextDecoder(big ? "utf-16be" : "utf-16le", { fatal: false, ignoreBOM: true }).decode(b.subarray(2));
  const utf8 = new TextEncoder().encode(text);
  if (!MAIL_MIME.test(mimeType) && !MAIL_NAME.test(fileName) && !looksLikeMail(utf8)) return null;
  return {
    utf8,
    mail: (r) => {
      if (r.kind !== "text") return r;
      if (r.bytes === utf8) return { kind: "text", bytes: b };
      const out = new TextDecoder("utf-8").decode(r.bytes);
      const wide = new Uint8Array(2 + out.length * 2);
      wide[0] = big ? 0xfe : 0xff;
      wide[1] = big ? 0xff : 0xfe;
      for (let i = 0; i < out.length; i++) {
        const c = out.charCodeAt(i);
        wide[2 + i * 2 + (big ? 1 : 0)] = c & 0xff;
        wide[2 + i * 2 + (big ? 0 : 1)] = c >> 8;
      }
      return { kind: "text", bytes: wide };
    },
  };
}

const B64: Int16Array = (() => {
  const t = new Int16Array(256).fill(-1);
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < 64; i++) t[abc.charCodeAt(i)] = i;
  t[45] = 62; // "-" (URL-safe)
  t[95] = 63; // "_" (URL-safe)
  return t;
})();

/**
 * Base64 as RFC 2045 asks a reader to be lenient: characters outside the alphabet are skipped, the URL-safe "-" and
 * "_" are read, and "=" ends a group wherever it falls (pieces joined end to end decode as each piece would). Null when
 * a group is left with one character, which is no byte at all: such a body does not decode.
 */
export function base64Decode(s: string): string | null {
  const out = new Uint8Array(Math.ceil((s.length * 3) / 4) + 3);
  let n = 0;
  let acc = 0;
  let have = 0;
  const flush = (): boolean => {
    if (have === 1) return false;
    if (have === 2) out[n++] = (acc >> 4) & 0xff;
    if (have === 3) {
      out[n++] = (acc >> 10) & 0xff;
      out[n++] = (acc >> 2) & 0xff;
    }
    acc = 0;
    have = 0;
    return true;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 61) {
      if (!flush()) return null;
      continue;
    }
    const v = c < 256 ? B64[c] : -1;
    if (v < 0) continue;
    acc = (acc << 6) | v;
    if (++have === 4) {
      out[n++] = (acc >> 16) & 0xff;
      out[n++] = (acc >> 8) & 0xff;
      out[n++] = acc & 0xff;
      acc = 0;
      have = 0;
    }
  }
  if (!flush()) return null;
  return latin1(out.subarray(0, n));
}

const hex = (c: number): number => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

/** Quoted-printable, leniently: soft breaks ("=" at a line's end, spaces allowed before the break) removed, =XX
 *  decoded in either case, any other "=" kept as it is. `underscoreSpace` for an encoded header word (RFC 2047 "Q"). */
export function qpDecode(s: string, underscoreSpace = false): string {
  const parts: string[] = [];
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 95 && underscoreSpace) {
      parts.push(s.slice(last, i), " ");
      last = i + 1;
      continue;
    }
    if (c !== 61) continue;
    let j = i + 1;
    while (j < s.length && (s.charCodeAt(j) === 32 || s.charCodeAt(j) === 9)) j++;
    if (j < s.length && (s.charCodeAt(j) === 10 || (s.charCodeAt(j) === 13 && s.charCodeAt(j + 1) === 10))) {
      parts.push(s.slice(last, i));
      last = j + (s.charCodeAt(j) === 13 ? 2 : 1);
      i = last - 1;
    } else if (j === s.length) {
      parts.push(s.slice(last, i));
      last = j;
      i = j;
    } else if (i + 2 < s.length && hex(s.charCodeAt(i + 1)) >= 0 && hex(s.charCodeAt(i + 2)) >= 0) {
      parts.push(s.slice(last, i), String.fromCharCode(hex(s.charCodeAt(i + 1)) * 16 + hex(s.charCodeAt(i + 2))));
      last = i + 3;
      i += 2;
    }
  }
  if (last === 0) return s;
  parts.push(s.slice(last));
  return parts.join("");
}

/** Base64 lines of 76, as mail carries them. */
function base64Lines(bin: string, eol: string): string {
  const b = btoa(bin);
  const lines: string[] = [];
  for (let i = 0; i < b.length; i += 76) lines.push(b.slice(i, i + 76));
  return lines.join(eol) + eol;
}

type Header = { raw: string; params: (name: string) => string; type: string; cte: string; twice: boolean };

function parseHeader(raw: string, defaultType: string): Header {
  const unfolded = raw.replace(/\r?\n[ \t]+/g, " ");
  // "Name :" (spaces before the colon, RFC 5322 obsolete syntax) is read as readers read it.
  const field = (name: string): string => new RegExp(`^${name}[ \\t]*:[ \\t]*(.*)$`, "im").exec(unfolded)?.[1] ?? "";
  const ctype = field("content-type");
  const disposition = field("content-disposition");
  const param = (value: string, name: string): string => {
    const m = new RegExp(`;\\s*${name}\\*?=\\s*(?:"([^"]*)"|([^;\\s]*))`, "i").exec(value);
    const got: (string | undefined)[] = m ? [...m] : [];
    return got[1] ?? got[2] ?? "";
  };
  // Two Content-Type or Content-Transfer-Encoding fields: a reader may take either, so the entity is withheld.
  const count = (re: RegExp): number => (unfolded.match(re) ?? []).length;
  // Two boundary parameters likewise (a reader may split on either).
  const twice =
    count(/^content-type[ \t]*:/gim) > 1 || count(/^content-transfer-encoding[ \t]*:/gim) > 1 || (ctype.match(/;\s*boundary\*?\s*=/gi) ?? []).length > 1;
  return {
    raw,
    twice,
    type: (/^\s*([^;\s]+)/.exec(ctype)?.[1] ?? defaultType).toLowerCase(),
    cte: field("content-transfer-encoding").trim().toLowerCase() || "7bit",
    params: (name) => (name === "filename" ? param(disposition, "filename") || param(ctype, "name") : param(ctype, name)),
  };
}

/** One header field at a time: plain links withheld; a field whose encoded words (=?cs?B|Q?...?=, adjacent ones
 *  joined as RFC 2047 reads them) hide a link, or that uses UTF-7, becomes "Name: (link withheld)". */
function scrubHeaderBlock(raw: string): string {
  if (!raw) return raw;
  const out: string[] = [];
  const fieldStart = /(?:^|\n)(?=[^ \t\r\n])/g;
  const starts: number[] = [];
  for (let m = fieldStart.exec(raw); m; m = fieldStart.exec(raw)) {
    starts.push(m.index + (raw.charCodeAt(m.index) === 10 ? 1 : 0));
    if (fieldStart.lastIndex === m.index) fieldStart.lastIndex++;
  }
  if (!starts.length || starts[0] !== 0) starts.unshift(0);
  for (let k = 0; k < starts.length; k++) {
    const field = raw.slice(starts[k], k + 1 < starts.length ? starts[k + 1] : raw.length);
    out.push(scrubHeaderField(field));
  }
  return out.join("");
}

const ENCODED_WORD = /=\?([^?\s]+)\?([bq])\?([^?\s]*)\?=/gi;

/** Charsets whose bytes do not spell ASCII as ASCII (UTF-7, UTF-16/32, UCS-2/4, EBCDIC): an encoded word in one is
 *  not read here, so its field is withheld (review of #1721). An optional RFC 2231 language ("utf-16le*en") counts. */
const NOT_ASCII_CHARSET = /^(?:utf-?7|unicode-1-1-utf-7|utf-?16|utf-?32|ucs-?2|ucs-?4|unicode|iso-10646|csunicode|ebcdic|cp0?37|ibm0?37|cp500|ibm500|cp875|cp1026|ibm1026|ibm1047|cp1140|ibm01140)/i;

function scrubHeaderField(field: string): string {
  const plain = withholdSigninLinks(field);
  if (!field.includes("=?")) return plain;
  const decoded: string[] = [];
  let last = 0;
  let utf7 = false;
  const re = new RegExp(ENCODED_WORD.source, "gi");
  for (let m = re.exec(field); m; m = re.exec(field)) {
    const between = field.slice(last, m.index);
    // Whitespace between two encoded words is not part of the text (RFC 2047 section 6.2).
    decoded.push(last > 0 && /^\s*$/.test(between) ? "" : between);
    if (NOT_ASCII_CHARSET.test(m[1])) utf7 = true;
    decoded.push((m[2].toLowerCase() === "b" ? base64Decode(m[3]) : qpDecode(m[3], true)) ?? "");
    last = m.index + m[0].length;
  }
  decoded.push(field.slice(last));
  const joined = decoded.join("");
  if (!utf7 && withholdSigninLinks(joined) === joined) return plain;
  const colon = field.indexOf(":");
  const eol = /\r?\n$/.exec(field)?.[0] ?? "";
  return `${colon > 0 ? field.slice(0, colon) : "X-Withheld"}: ${LINK_WITHHELD}${eol}`;
}

/** Replace (or add) one header field in a raw header block. */
function setField(raw: string, name: string, value: string, eol: string): string {
  const kept = raw.replace(new RegExp(`^${name}[ \\t]*:[^\\n]*(?:\\n|$)(?:[ \\t][^\\n]*(?:\\n|$))*`, "gim"), "");
  const body = kept && !kept.endsWith("\n") ? kept + eol : kept;
  return `${body}${name}: ${value}`;
}

const WITHHELD_PART = "(This part of the message was withheld: it could not be decoded to check it for sign-in links.)";

/** One MIME entity (a whole message, or one part of one) as a latin1 string, scrubbed; parts come back decoded. */
function mailEntity(raw: string, depth: number, defaultType: string, bounds: readonly string[], budget: Budget): string {
  if (++budget.parts > MAX_MAIL_PARTS) throw new TooManyParts();
  // Line breaks of a lone CR (old Mac mail) are read as CRLF, so a header never runs into the body.
  const s = !raw.includes("\n") && raw.includes("\r") ? raw.replace(/\r/g, "\r\n") : raw;
  const eol = s.includes("\r\n") ? "\r\n" : "\n";
  const sep = HEADER_END.exec(s);
  let rawHeader: string;
  let gap: string;
  let body: string;
  if (/^[ \t]*\r?\n/.test(s)) {
    rawHeader = "";
    gap = /^[ \t]*\r?\n/.exec(s)?.[0] ?? "";
    body = s.slice(gap.length);
  } else if (sep) {
    rawHeader = s.slice(0, sep.index);
    gap = sep[0];
    body = s.slice(sep.index + sep[0].length);
  } else {
    rawHeader = s;
    gap = "";
    body = "";
  }
  const h = parseHeader(rawHeader, defaultType);
  const header = scrubHeaderBlock(rawHeader);
  const withheld = (): string =>
    `${setField(setField(header, "Content-Type", "text/plain; charset=us-ascii", eol), "Content-Transfer-Encoding", "7bit", eol)}${eol}${eol}${WITHHELD_PART}${eol}`;
  if (depth > MAX_MIME_DEPTH || h.twice) return withheld();
  const identity = h.cte === "7bit" || h.cte === "8bit" || h.cte === "binary";

  if (h.type.startsWith("multipart/")) {
    const boundary = h.params("boundary");
    if (!identity || !boundary) return withheld();
    return header + (gap || eol + eol) + multipartBody(body, boundary, depth + 1, h.type === "multipart/digest" ? "message/rfc822" : "text/plain", [...bounds, boundary], budget);
  }
  const decoded = identity ? body : h.cte === "quoted-printable" ? qpDecode(body) : h.cte === "base64" ? base64Decode(body) : null;
  if (decoded === null) return withheld();
  if (h.type.startsWith("message/") && h.type !== "message/delivery-status") {
    const inner = mailEntity(decoded, depth + 1, "text/plain", bounds, budget);
    if (identity && inner === decoded && header === rawHeader) return s;
    if (holdsBoundaryLine(inner, bounds)) return withheld();
    return `${setField(header, "Content-Transfer-Encoding", "8bit", eol)}${eol}${eol}${inner}`;
  }
  const bytes = latin1Bytes(decoded);
  const r = scrubFileBytes(bytes, h.type, h.params("filename"), h.params("charset"), depth + 1, budget);
  if (r.kind === "withheld" && r.why === "too-many-parts") throw new TooManyParts();
  if (r.kind === "withheld") return withheld();
  if (r.kind === "binary") {
    if (identity) return header === rawHeader ? s : header + gap + body;
    // A binary part goes out as base64 written here, of exactly the bytes checked above.
    return `${setField(header, "Content-Transfer-Encoding", "base64", eol)}${eol}${eol}${base64Lines(decoded, eol)}`;
  }
  const text = r.bytes === bytes ? decoded : latin1(r.bytes);
  if (identity) return header + gap + text;
  // Text that is not plainly text (NULs, UTF-16, an attachment of no stated type) goes out as base64 written here of
  // exactly the bytes checked; plain text goes out decoded (8bit), unless a line of it would start an enclosing
  // boundary and so open a part of its own in the reader (review of #1721): then it is withheld.
  if (text.includes("\0") || !isTextLike(h.type, h.params("filename"))) return `${setField(header, "Content-Transfer-Encoding", "base64", eol)}${eol}${eol}${base64Lines(text, eol)}`;
  if (holdsBoundaryLine(text, bounds)) return withheld();
  return `${setField(header, "Content-Transfer-Encoding", "8bit", eol)}${eol}${eol}${text}`;
}

/** Whether a line of the text starts with "--" and one of the enclosing boundaries. */
function holdsBoundaryLine(text: string, bounds: readonly string[]): boolean {
  return bounds.some((b) => text.startsWith(`--${b}`) || text.includes(`\n--${b}`));
}

/** The parts between boundary lines, each scrubbed as an entity; preamble and epilogue as plain text. */
function multipartBody(body: string, boundary: string, depth: number, childType: string, bounds: readonly string[], budget: Budget): string {
  const delim = `--${boundary}`;
  const lines: number[] = [];
  for (let at = body.indexOf(delim); at >= 0; at = body.indexOf(delim, at + delim.length)) {
    if (at === 0 || body.charCodeAt(at - 1) === 10) lines.push(at);
  }
  if (!lines.length) return withholdSigninLinks(body);
  const out: string[] = [withholdSigninLinks(body.slice(0, lines[0]))];
  for (let k = 0; k < lines.length; k++) {
    const at = lines[k];
    const nl = body.indexOf("\n", at);
    const lineEnd = nl < 0 ? body.length : nl + 1;
    out.push(body.slice(at, lineEnd));
    if (body.startsWith(`${delim}--`, at)) {
      out.push(withholdSigninLinks(body.slice(lineEnd)));
      return out.join("");
    }
    const next = k + 1 < lines.length ? lines[k + 1] : body.length;
    // The line break before a boundary line belongs to the boundary (RFC 2046 section 5.1.1).
    let end = next;
    if (k + 1 < lines.length) end = body.charCodeAt(next - 2) === 13 ? next - 2 : next - 1;
    end = Math.max(end, lineEnd);
    out.push(mailEntity(body.slice(lineEnd, end), depth, childType, bounds, budget), body.slice(end, next));
  }
  return out.join("");
}

// ── Calendars and contact cards (RFC 5545, RFC 6350 / vCard 2.1) ────────────────────────────────────────────────

/** Where a card line's name and parameters end: the first colon outside a quoted parameter value
 *  (NOTE;X-A="a:b";ENCODING=b:...), -1 when there is none. */
function nameEnd(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charCodeAt(i);
    if (c === 34) quoted = !quoted;
    else if (c === 58 && !quoted) return i;
    else if (c === 10) return -1;
  }
  return -1;
}

/** A property encoded in quoted-printable or base64: "ENCODING=QUOTED-PRINTABLE", "ENCODING=B", or vCard 2.1's bare
 *  "QUOTED-PRINTABLE", "BASE64" or "B" parameter (review of #1721). */
const CARD_ENCODED = /;\s*(?:ENCODING=)?"?(?:QUOTED-PRINTABLE|BASE64|B)"?\s*[;:]/i;

/** Folded lines unfolded (a line break and one space or tab), then each value that is quoted-printable or base64
 *  decoded to be checked: one that hides a link becomes LINK_WITHHELD. The card comes back unfolded. */
function cardText(raw: string, depth: number, budget: Budget): string {
  // Lone-CR line breaks are read as CRLF, so folds and lines are found (review of #1721).
  const text = !raw.includes("\n") && raw.includes("\r") ? raw.replace(/\r/g, "\r\n") : raw;
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  if (!CARD_ENCODED.test(unfolded)) return withholdSigninLinks(unfolded);
  const out: string[] = [];
  let at = 0;
  while (at < unfolded.length) {
    const nl = unfolded.indexOf("\n", at);
    let end = nl < 0 ? unfolded.length : nl + 1;
    let line = unfolded.slice(at, end);
    const colon = nameEnd(line);
    const head = colon > 0 ? line.slice(0, colon) : "";
    const qp = /;\s*(?:ENCODING=)?"?QUOTED-PRINTABLE"?\s*(?:;|$)/i.test(head);
    const b64 = /;\s*(?:ENCODING=)?"?(?:B|BASE64)"?\s*(?:;|$)/i.test(head);
    if (qp) {
      // vCard 2.1: a quoted-printable value runs on while its line ends with "=".
      const softBreak = (e: number): boolean => unfolded.charCodeAt(e - 2) === 61 || (unfolded.charCodeAt(e - 2) === 13 && unfolded.charCodeAt(e - 3) === 61);
      while (end < unfolded.length && unfolded.charCodeAt(end - 1) === 10 && softBreak(end)) {
        const more = unfolded.indexOf("\n", end);
        end = more < 0 ? unfolded.length : more + 1;
      }
      line = unfolded.slice(at, end);
    }
    if (qp || b64) {
      const value = line.slice(colon + 1);
      const decoded = qp ? qpDecode(value) : base64Decode(value);
      const bytes = decoded === null ? null : latin1Bytes(decoded);
      const r = bytes ? scrubFileBytes(bytes, qp ? "text/plain" : "", "", "", depth + 1, budget) : ({ kind: "withheld", why: "unreadable" } as const);
      if (r.kind === "withheld" || (r.kind === "text" && r.bytes !== bytes)) line = `${head}:${LINK_WITHHELD}${/\r?\n$/.exec(line)?.[0] ?? ""}`;
    }
    out.push(line);
    at = end;
  }
  return withholdSigninLinks(out.join(""));
}
