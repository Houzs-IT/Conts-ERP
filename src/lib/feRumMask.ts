// What front-end telemetry (lib/fe-rum.ts) may say about an address or an error. Pure: the browser applies it before
// sending and the ingest (functions/api/fe-rum/event.ts) applies it again, so an old tab cannot store a raw code.

/** Fixed segments of our own routes that contain a digit. */
const KEEP = new Set(['3pl', 'login-2fa']);

/** A record id, a link code, a token or an email address rather than the name of a screen. */
function isSecretSegment(segment: string): boolean {
  if (KEEP.has(segment)) return false;
  return /[\d%@=.]/.test(segment) || segment.length >= 32 || (segment.length >= 12 && /[a-z]/.test(segment) && /[A-Z]/.test(segment));
}

/** Everything after these is a guest's private link code, whatever it looks like. */
const CODE_AFTER = /^(\/book|\/api\/public\/meetings)\/.+$/i;

/** A path with no query, and every secret or record segment as "~". */
export function maskPath(path: string): string {
  const clean = String(path || '/').split(/[?#]/)[0].replace(/\/{2,}/g, '/') || '/';
  const coded = CODE_AFTER.exec(clean);
  if (coded) return `${coded[1].toLowerCase()}/~`;
  return clean.split('/').map(s => (isSecretSegment(s) ? '~' : s)).join('/');
}

/** An error message or stack line without link codes, query strings, tokens, ids or email addresses. */
export function scrubText(text: string): string {
  return String(text ?? '')
    .replace(/(\/(?:book|public\/meetings)\/)[^\s"'`?#):]+/gi, '$1~')
    .replace(/[?#][^\s"'`):]*=[^\s"'`):]*/g, '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '~')
    .replace(/\beyJ[\w-]+\.[\w.-]+|\bctmcp_[\w-]+|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '~')
    .replace(/\b(?=[\w-]*\d)[\w-]{32,}\b/g, '~');
}
