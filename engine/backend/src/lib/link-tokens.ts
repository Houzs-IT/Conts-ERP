// Some pages and API routes carry their key in the address itself: whoever has the address has the access. A log, a
// history row or an error report keeps the address without the key.

/** The routes whose next part is a key: pages (frontend/src/routing/appSurface.ts) and the API routes behind them. */
const KEYED_ROUTE =
  "invite|reset|survey|portal\\/supplier|portal\\/case(?:\\/[^/\\s?#]{1,80})?|c|b|cpo|contractor-calendar|brand-calendar|beta-client|push\\/devices";
/** Every key is 16 random bytes or more, so a shorter part ("/portal/case/comments") is a route name or a number. */
const IN_PATH = new RegExp(`(\\/(?:${KEYED_ROUTE})\\/)[A-Za-z0-9._~%-]{16,}`, "g");
const IN_QUERY = /([?&#](?:token|invite|reset|login-as|key|sig)=)[^\s&#"'<>)]+/gi;

export const HIDDEN_KEY = "[hidden]";

/** Any text (a path, a message, a stack) with the key taken out of every such address. */
export function withoutLinkKeys(text: string): string {
  return text.replace(IN_PATH, `$1${HIDDEN_KEY}`).replace(IN_QUERY, `$1${HIDDEN_KEY}`);
}
