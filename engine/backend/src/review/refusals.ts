// Conts only: what the store review copy does not serve at all, and what it serves to look at only.

/** Addresses nobody reaches on the copy: connectors, point of sale, password and two-step sign-in (the only way in is
 *  the app's sign-on), public and portal pages, inbound mail and the routes other machines call. */
export const CLOSED = [
  "/.well-known",
  "/api/mcp",
  "/api/ai-actions",
  "/api/settings/ai-connector",
  "/api/pos",
  "/api/scm/pos-pools",
  "/api/scm/pos-cart",
  "/api/totp",
  "/api/auth/totp",
  "/api/auth/bootstrap",
  "/api/auth/login",
  "/api/auth/forgot-password",
  "/api/auth/reset",
  "/api/auth/invite",
  "/api/auth/accept-invite",
  "/api/public",
  "/api/portal",
  "/api/supplier-portal",
  "/api/assr/portal",
  "/api/track",
  "/api/survey",
  "/api/mail-center/inbound",
  "/api/mail-center/test-inject",
  "/api/sync",
  "/api/chat-callback",
  "/api/assr-form-intake",
  "/api/delivery-sheet",
  "/api/conts-cron",
  "/api/conts-ir-crm",
] as const;

export const isClosed = (path: string): boolean => CLOSED.some((p) => path === p || path.startsWith(`${p}/`));

/** Accounts, their rights and who owns a mailbox. One reviewer's change would be there for the next, so nobody changes
 *  them here; the sign-on writes its own (conts/sso.ts). */
const KEPT_AS_BUILT = [
  "/api/auth/me",
  "/api/users",
  "/api/roles",
  "/api/positions",
  "/api/position-capabilities",
  "/api/position-policy",
  "/api/departments",
  "/api/companies",
  "/api/mail-center/addresses",
  "/api/mail-center/access",
  "/api/mail-center/scope-level",
  "/api/mail-center/mail-host",
  "/api/mail-center/claim",
] as const;

export const changesAccounts = (method: string, path: string): boolean =>
  method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && KEPT_AS_BUILT.some((p) => path === p || path.startsWith(`${p}/`));
