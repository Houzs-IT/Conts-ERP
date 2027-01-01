// What is kept of an error report, used by the browser (errorReporter.ts) and again by the server
// (functions/api/client-errors.ts), which does not trust what it is sent.

export const ERROR_KINDS = ['crash', 'unhandled', '5xx', 'slow', 'timeout', 'retried'] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];
export const MESSAGE_MAX = 300;
export const ADDRESS_MAX = 200;

/** Query strings and email addresses carry what was searched for, who it was and sign-in links: none is kept. */
export function cleanMessage(text: string): string {
  return text.slice(0, MESSAGE_MAX * 4)
    // A "?" joined to what is before it starts a query; "a?.b" and a question's own "?" are left alone.
    .replace(/([^\s?])[?#](?=[^\s?.#])[^\s"'<>()]*=[^\s"'<>()]*/g, '$1')
    .replace(/[^\s"'<>()/:=,]+(@|%40)[^\s"'<>()/:=,]+\.[a-z]{2,}/gi, '[email]')
    .replace(/\s+/g, ' ').trim().slice(0, MESSAGE_MAX);
}

/** An address without its query, with record ids and link codes as ":id", so one screen is counted once and a code
 *  that opens something is not stored. */
export function cleanAddress(path: string): string {
  return path.split(/[?#]/)[0].split('/')
    .map(part => (/^\d+$/.test(part) || /@|%40/.test(part) || (part.length >= 12 && /\d/.test(part)) || part.length >= 32 ? ':id' : part))
    .join('/').slice(0, ADDRESS_MAX);
}
