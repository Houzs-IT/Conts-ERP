import { type Env, all, json, one, run, nowIso } from './db';
import { levelsFor } from './access';
import { signSession, cookie, sessionLimits, startSession, twoStepRequired, type SecuritySettings } from './auth';
import { hasViewAsHere, homeFor } from './door';
import { placeOf, type Place } from './userSide';
import { demoAllowed, demoAsked } from './demo';
import { clientIp, logLogin, twoFactorAvailable, twoFactorTables, type LoginMethod } from './twoFactor';
import { PIN_ROLES, employeeIdOfUser } from './fieldPin';
import { clearPinRequest } from './pinRequests';
import { ACCOUNT_LOCK_FACTOR, networkOf, pinRefusal } from './pinLock';
import { clearTries, countersReady, giveBack, takeCount } from './tries';
import { deviceCookie, knownDevice } from './knownDevice';

export interface SignInUser { id: string; email: string; full_name: string; role: string; must_change_password: number; locale?: string | null; totp_enabled_at?: string | null }

/** True when management requires two-step sign-in for this person's department, they have not set it up yet, and it
 *  can be set up here (the server has its key and the database has migration 0098). Without the key nobody is
 *  held at the set-up screen, because they could never get past it. */
export async function twoStepSetupDue(env: Env, settings: SecuritySettings, who: { role: string; departmentId?: string | null; extraDepartmentIds?: readonly string[] }, enabled: boolean) {
  return !enabled && twoStepRequired(settings, who) && twoFactorAvailable(env) && await twoFactorTables(env);
}

/** The person signed in, as every screen reads them: GET /api/auth/session and every sign-in answer (password, PIN,
 *  code, reset link) are built here, so the first screen after signing in is the screen a reload shows (walk W8-36,
 *  26 Dec 2026: the sign-in answer had no Demo switch and no department, so the Demo button was missing and the role
 *  label wrong until a reload). */
export async function accountDetails(env: Env, request: Request, user: SignInUser, place: Place, settings: SecuritySettings) {
  const { side, departmentId, positionId, kind } = place;
  // Demo mode (demo.ts): whether the person may use the switch, and whether it is on in this browser.
  const demoMay = await demoAllowed(env, { role: user.role, departmentId });
  return {
    id: user.id, fullName: user.full_name, email: user.email, role: user.role, side,
    departmentId, department: place.department, positionId, kind,
    mustChangePassword: !!user.must_change_password, locale: user.locale ?? 'en-MY', employeeId: await employeeIdOfUser(env, user.id),
    twoStepSetupRequired: await twoStepSetupDue(env, settings, { role: user.role, departmentId, extraDepartmentIds: place.extraDepartmentIds }, !!user.totp_enabled_at),
    demo: { allowed: demoMay, on: demoMay && demoAsked(request) },
    ...(hasViewAsHere(env, request) && { hasViewAs: true }),
    ...(env.REVIEW && { review: true }),
    access: await levelsFor(env, { userId: user.id, role: user.role, side, departmentId, positionId, kind }),
  };
}

/** The last step of every successful sign-in (password only, or password then code): clears failed attempts,
 *  records it, and issues the session cookie. */
export async function completeSignIn(env: Env, request: Request, user: SignInUser, settings: SecuritySettings, method: LoginMethod, remember: boolean) {
  await run(env, 'UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', nowIso(), user.id);
  const isPin = PIN_ROLES.includes(user.role);
  if (isPin) await Promise.all([clearPinRequest(env, user.id), clearTries(env, user.id)]);
  await logLogin(env, request, { userId: user.id, email: user.email, result: 'success', method });

  const { ttlHours, absoluteDays } = sessionLimits(settings, user.role);
  const [sid, place] = await Promise.all([startSession(env, request, user.id, absoluteDays), placeOf(env, user.id)]);
  const { side, departmentId, positionId, kind } = place;
  const token = await signSession(env.SESSION_SECRET, {
    userId: user.id, email: user.email, role: user.role, side, departmentId, positionId, kind, fullName: user.full_name, sid, ...(remember ? {} : { short: true }),
  }, ttlHours, absoluteDays);

  const signedIn = json({
    user: await accountDetails(env, request, user, place, settings),
    home: user.must_change_password ? '/change-password' : homeFor({ role: user.role, kind, side, department: place.department }, request),
  }, 200, { 'set-cookie': cookie(request, token, ttlHours * 3600) });
  if (isPin && env.SESSION_SECRET && await countersReady(env)) signedIn.headers.append('set-cookie', await deviceCookie(env, request, user.id));
  return signedIn;
}

type Lockable = { id: string; role: string; failed_attempts: number; locked_until: string | null };

/** Why this account cannot be signed in to right now, else null. Asked by every door that takes a password or a PIN,
 *  before the answer to a wrong one. An account with a password is locked as a whole; one with a PIN by the
 *  connection the wrong PINs came from first (pinLock.ts). */
export async function lockRefusal(env: Env, request: Request, settings: SecuritySettings, user: Lockable, device: string | null): Promise<string | null> {
  // A device the worker has signed in on has its own count (takeTry).
  if (device) return null;
  const isLocked = !!user.locked_until && new Date(user.locked_until) > new Date();
  const whole = () => lockedMessage(settings, user.locked_until!);
  if (!PIN_ROLES.includes(user.role)) return isLocked ? whole() : null;
  if (!isLocked && user.failed_attempts < settings.maxAttempts) return null;
  const refusal = pinRefusal({ ip: clientIp(request), ...await pinTries(env, settings, user.id), failedAttempts: user.failed_attempts, accountLocked: isLocked, maxAttempts: settings.maxAttempts });
  if (refusal === 'connection') return connectionMessage(settings);
  return refusal === 'account' ? whole() : null;
}

/** Where this account's wrong PINs (inside the lock's window) and good sign-ins (30 days) came from. */
async function pinTries(env: Env, settings: SecuritySettings, userId: string): Promise<{ wrongFrom: (string | null)[] | null; goodFrom: (string | null)[] }> {
  try {
    if (!(await twoFactorTables(env))) return { wrongFrom: null, goodFrom: [] };
    const since = (ms: number) => new Date(Date.now() - ms).toISOString();
    const [wrong, good] = await Promise.all([
      all<{ ip: string | null }>(env, "SELECT ip FROM login_events WHERE user_id = ? AND at > ? AND result = 'wrong_password'", userId, since(settings.lockoutMinutes * 60_000)),
      all<{ ip: string | null }>(env, "SELECT DISTINCT ip FROM login_events WHERE user_id = ? AND at > ? AND result = 'success'", userId, since(30 * 86400_000)),
    ]);
    return { wrongFrom: wrong.map(x => x.ip), goodFrom: good.map(x => x.ip) };
  } catch { return { wrongFrom: null, goodFrom: [] }; }
}

/** One try at a password, PIN or code, counted before it is checked. */
export interface Try { refusal: string | null; count: number; limit: number; held: string[] }

/** Counts a try on the account and says whether it may go ahead. Asked before the secret is looked at, and added up by
 *  the database, so tries sent together are each counted. A lock that has run out starts the count again. Follow it
 *  with tryFailed (a wrong secret), tryReleased (a right one that did not sign them in) or completeSignIn. */
export async function takeTry(env: Env, request: Request, settings: SecuritySettings, user: Lockable): Promise<Try> {
  // A PIN account's own lock takes more tries, when the sign-in record can tell which connection they came from.
  const isByConnection = PIN_ROLES.includes(user.role) && !!clientIp(request) && await twoFactorTables(env);
  const limit = isByConnection ? settings.maxAttempts * ACCOUNT_LOCK_FACTOR : settings.maxAttempts;
  const isPin = PIN_ROLES.includes(user.role);
  let device = isPin ? await knownDevice(env, request, user.id) : null;
  const already = await lockRefusal(env, request, settings, user, device);
  if (already) return { refusal: already, count: user.failed_attempts, limit, held: [] };
  // A PIN's own tries from this device or network, counted first, so tries sent together stop there and not at the account.
  const network = networkOf(clientIp(request));
  const key = device ? `device:${user.id}:${device}` : isPin && network ? `pin:${user.id}:${network}` : null;
  const n = key ? await takeCount(env, key, settings.lockoutMinutes * 60_000) : null;
  const held = key && n !== null ? [key] : [];
  if (n !== null && n > settings.maxAttempts) {
    await giveBack(env, held);
    return { refusal: connectionMessage(settings), count: user.failed_attempts, limit, held: [] };
  }
  if (device && n === null) {
    device = null;
    const locked = await lockRefusal(env, request, settings, user, device);
    if (locked) return { refusal: locked, count: user.failed_attempts, limit, held };
  }
  const now = nowIso();
  const row = await one<{ failed_attempts: number; locked_until: string | null }>(env, `
    UPDATE users SET
      failed_attempts = CASE WHEN locked_until <= ? THEN 1 ELSE failed_attempts + 1 END,
      locked_until = CASE WHEN locked_until <= ? THEN NULL
        WHEN locked_until IS NULL AND failed_attempts >= ? THEN ? ELSE locked_until END
    WHERE id = ? RETURNING failed_attempts, locked_until`, now, now, limit, lockUntil(settings), user.id);
  const count = Number(row?.failed_attempts ?? user.failed_attempts + 1);
  if (count <= limit && !row?.locked_until) return { refusal: null, count, limit, held };
  const refusal = await lockRefusal(env, request, settings, { ...user, failed_attempts: count, locked_until: row?.locked_until ?? null }, device);
  if (refusal) await giveBack(env, held);
  return { refusal, count, limit, held: refusal ? [] : held };
}

/** The secret was wrong. The try is already counted; the last one allowed locks the account. True when it did. */
export async function tryFailed(env: Env, settings: SecuritySettings, userId: string, t: Try): Promise<boolean> {
  if (t.count < t.limit) return false;
  await run(env, 'UPDATE users SET locked_until = ? WHERE id = ?', lockUntil(settings), userId);
  return true;
}

/** The secret was right but nobody is signed in yet (a code is asked for next, or the account may not use this door):
 *  the try is given back. Earlier wrong ones stay counted. */
export async function tryReleased(env: Env, userId: string, t: Try): Promise<void> {
  await giveBack(env, t.held);
  await run(env, 'UPDATE users SET failed_attempts = GREATEST(failed_attempts - 1, 0) WHERE id = ?', userId);
}

const connectionMessage = (settings: SecuritySettings) => `Too many wrong tries from this connection. Wait ${settings.lockoutMinutes} minutes, or ask the office for a new PIN.`;

const lockUntil = (settings: SecuritySettings) => new Date(Date.now() + settings.lockoutMinutes * 60000).toISOString();

export function lockedMessage(settings: SecuritySettings, lockedUntil: string) {
  return `Account locked for ${settings.lockoutMinutes} minutes after ${settings.maxAttempts} failed attempts. Try again at ${new Date(lockedUntil).toLocaleTimeString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit', hour12: false })} or ask an administrator to reset it.`;
}
