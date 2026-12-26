/** Tells Houzs Connect that a Conts account's password changed, or the account was switched off or removed, so Connect
 *  can end that person's sign-in there. Sent with the key Connect itself uses on /api/connect/verify-login. Never waited
 *  for and never fails the action: an answer that is not OK is one log line. Nothing is sent from a local or test address. */
import type { Env } from './db';

const DEFAULT_BASE = 'https://chat.houzscentury.com';
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$|\.(localhost|test|example|invalid)$/i;

interface Ctx { env: Env; request: Request; waitUntil?: (p: Promise<unknown>) => void }

export function tellConnect({ env, request, waitUntil }: Ctx, who: { email: string | null; role: string | null }): void {
  const key = (env.CONNECT_LOGIN_KEY ?? '').trim();
  const email = (who.email ?? '').trim().toLowerCase();
  // Owners never sign in to Connect, and a placeholder address is not an account there.
  if (!key || !email || email.endsWith('.invalid') || who.role === 'owner' || LOCAL.test(new URL(request.url).hostname)) return;
  const base = (env.CONNECT_BASE_URL ?? '').trim() || DEFAULT_BASE;
  const sent = fetch(`${base.replace(/\/+$/, '')}/api/erp/password-changed`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
    signal: AbortSignal.timeout(5000),
  }).then(
    res => { if (!res.ok) console.warn(`[connect] password-changed was not accepted (${res.status})`); },
    e => console.warn('[connect] password-changed could not be sent:', e instanceof Error ? e.message : e),
  );
  waitUntil?.(sent);
}
