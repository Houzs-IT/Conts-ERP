/** A phone or computer a worker has signed in on keeps a signed cookie, so wrong PINs typed elsewhere do not lock the
 *  worker out of it. It only counts where the database keeps that device's own tries (tries.ts): the PIN is still asked
 *  for, and wrong ones on the device stop it for the lock's window. */
import type { Env } from './db';
import { hmac, timingSafeEqualStr } from './auth';
import { countersReady } from './tries';

const DAYS = 180;
const nameFor = (userId: string) => `tc_dev_${userId.replace(/[^A-Za-z0-9_-]/g, '')}`;
const sign = (env: Env, userId: string, device: string) => hmac(env.SESSION_SECRET, `device|${userId}|${device}`);

/** This browser's device id for this account, or null. */
export async function knownDevice(env: Env, request: Request, userId: string): Promise<string | null> {
  const m = (request.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${nameFor(userId)}=([a-f0-9-]{36})\\.([A-Za-z0-9_-]+)`));
  if (!m || !env.SESSION_SECRET || !(await countersReady(env))) return null;
  return timingSafeEqualStr(await sign(env, userId, m[1]), m[2]) ? m[1] : null;
}

export async function deviceCookie(env: Env, request: Request, userId: string): Promise<string> {
  const device = await knownDevice(env, request, userId) ?? crypto.randomUUID();
  const secure = new URL(request.url).protocol === 'https:' ? ' Secure;' : '';
  return `${nameFor(userId)}=${device}.${await sign(env, userId, device)}; Path=/api/auth; HttpOnly;${secure} SameSite=Lax; Max-Age=${DAYS * 86400}`;
}
