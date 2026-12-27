import { type Env, one, run, json, fail, nowIso } from '../../_lib/db';
import { securitySettings, timingSafeEqualStr, upgradeHash, verifyPassword } from '../../_lib/auth';
import { ADDRESS_FAILURE_LIMIT, CONNECT_FAILURE_LIMIT, addressRefusal, takeAddressTry, decryptSecret, logLogin, matchTotp, readChallenge, signChallenge, twoFactorTables, useBackupCode } from '../../_lib/twoFactor';
import { takeTry, tryFailed, tryReleased } from '../../_lib/signIn';
import { PIN_ROLES } from '../../_lib/fieldPin';
import { isReviewEmail } from '../../_lib/reviewSide';
import { reviewUnavailable } from '../../_lib/review';

/**
 * POST /api/connect/verify-login — Houzs Connect (the company chat) checks a Conts account here, so Conts staff
 * sign in to Connect with their Conts email and password. Called by Connect's server, never a browser: the
 * caller proves itself with CONNECT_LOGIN_KEY as a Bearer token. Unset, every call is refused.
 *
 *   { email, password }   → { ok: true, user } or { twoStep: true, challenge }
 *   { challenge, code }   → { ok: true, user }   (the authenticator code or a backup code)
 *
 * The same rules as signing in here: wrong passwords and codes count towards the same lock, a locked or inactive
 * account is refused, two-step sign-in is asked for, and every attempt is in login_events. No Conts session is
 * made; Connect keeps its own. Office staff only: an owner is a customer, a field worker signs in with a PIN, and a
 * temporary password is changed here first (notForConnect).
 *
 * Connect may say where the person is signing in from (header x-client-ip). Wrong tries are then counted and
 * recorded against that network; without it, against Connect's own server, with the higher limit.
 */
type Account = {
  id: string; email: string; full_name: string; password_hash: string; role: string;
  failed_attempts: number; locked_until: string | null; is_active: number; must_change_password: number;
  totp_enabled_at?: string | null; totp_secret?: string | null; totp_last_step?: number | null;
};

const person = (u: Account) => ({ ok: true, user: { email: u.email, name: u.full_name, role: u.role } });

/** The request as if it came from the person's own network, when a caller that has proved itself names one. */
function fromPerson(request: Request): Request | null {
  const ip = (request.headers.get('x-client-ip') ?? '').trim();
  if (!/^(\d{1,3}(\.\d{1,3}){3}|[0-9a-fA-F]{0,4}(:[0-9a-fA-F]{0,4}){2,7}(\.\d{1,3}){0,3})$/.test(ip)) return null;
  const headers = new Headers(request.headers);
  headers.set('cf-connecting-ip', ip);
  return new Request(request.url, { method: request.method, headers });
}

/** Why this account does not open the company chat, though its password is right. */
function notForConnect(u: Account): Response | null {
  if (u.role === 'owner') return fail('FORBIDDEN', 'An owner portal account cannot sign in to Houzs Connect.', 403);
  if (PIN_ROLES.includes(u.role)) return fail('PIN_SIGN_IN', 'This Conts account signs in with an employee ID and PIN, and cannot be used here.', 403);
  if (u.must_change_password) return fail('PASSWORD_CHANGE_REQUIRED', 'Sign in to Conts ERP first and choose your own password. Then sign in here with it.', 403);
  return null;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  // The key is checked before anything about an account is said.
  const key = (env.CONNECT_LOGIN_KEY ?? '').trim();
  const given = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!key || !given || !timingSafeEqualStr(given, key)) return fail('UNAUTHENTICATED', 'Not allowed.', 401);

  // Every count and record below is made against this, never against the request as it arrived.
  const own = fromPerson(request);
  const from = own ?? request;
  const limit = own ? ADDRESS_FAILURE_LIMIT : CONNECT_FAILURE_LIMIT;
  const busy = await addressRefusal(env, from, limit);
  if (busy) return fail('TOO_MANY_ATTEMPTS', busy, 429);
  const body = await request.json<{ email?: string; password?: string; challenge?: string; code?: string }>().catch(() => null);
  if (isReviewEmail(body?.email)) return reviewUnavailable();
  const settings = await securitySettings(env);
  const totp = await twoFactorTables(env);
  const columns = `id, email, full_name, password_hash, role, failed_attempts, locked_until, is_active, must_change_password${totp ? ', totp_enabled_at, totp_secret, totp_last_step' : ''}`;

  const passed = async (u: Account, method: 'password' | 'totp' | 'backup_code') => {
    await run(env, 'UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', nowIso(), u.id);
    await logLogin(env, from, { userId: u.id, email: u.email, result: 'success', method });
    return json(person(u), 200, { 'cache-control': 'no-store' });
  };

  // Second step: the code.
  if (body?.challenge) {
    const userId = await readChallenge(env, body.challenge);
    const u = userId && totp ? await one<Account>(env, `SELECT ${columns} FROM users WHERE id = ?`, userId) : null;
    if (!u || !u.is_active || !u.totp_enabled_at) return fail('CHALLENGE_EXPIRED', 'This sign-in took too long. Enter your email and password again.', 401);
    const refusedHere = notForConnect(u);
    if (refusedHere) return refusedHere;
    const code = String(body.code ?? '').trim();
    if (!code) return fail('VALIDATION', 'Enter the code from your authenticator app, or a backup code.', 422);
    const held = await takeAddressTry(env, from, limit);
    if (held.refusal) return fail('TOO_MANY_ATTEMPTS', held.refusal, 429);
    const turn = await takeTry(env, from, settings, u);
    if (turn.refusal) {
      await held.giveBack();
      return fail('ACCOUNT_LOCKED', turn.refusal, 423);
    }
    const digits = code.replace(/\s+/g, '');
    if (/^\d{6}$/.test(digits)) {
      const secret = await decryptSecret(env, u.totp_secret ?? null);
      const step = secret ? await matchTotp(secret, digits, u.totp_last_step == null ? null : Number(u.totp_last_step)) : null;
      if (step !== null) {
        await held.giveBack();
        await run(env, 'UPDATE users SET totp_last_step = ? WHERE id = ?', step, u.id);
        return passed(u, 'totp');
      }
    } else if (await useBackupCode(env, u.id, code)) {
      await held.giveBack();
      return passed(u, 'backup_code');
    }
    const locked = await tryFailed(env, settings, u.id, turn);
    await logLogin(env, from, { userId: u.id, email: u.email, result: locked ? 'locked' : '2fa_failed', method: /^\d{6}$/.test(digits) ? 'totp' : 'backup_code' });
    return fail('INVALID_CODE', 'That code is not right. Enter the one showing now in your authenticator app, or a backup code.', 401);
  }

  // First step: email and password.
  const address = String(body?.email ?? '').toLowerCase().trim();
  const password = String(body?.password ?? '');
  if (!address || !password) return fail('VALIDATION', 'Enter your email and password.', 422);
  const u = await one<Account>(env, `SELECT ${columns} FROM users WHERE email = ? LIMIT 1`, address);
  const held = await takeAddressTry(env, from, limit);
  if (held.refusal) return fail('TOO_MANY_ATTEMPTS', held.refusal, 429);
  const turn = u ? await takeTry(env, from, settings, u) : null;
  const ok = await verifyPassword(password, u?.password_hash); // the same work with no such account
  if (u && turn?.refusal) {
    await held.giveBack();
    await logLogin(env, from, { userId: u.id, email: address, result: 'locked', method: 'password' });
    return fail('ACCOUNT_LOCKED', turn.refusal, 423);
  }
  if (!u || !ok) {
    if (u && turn) await tryFailed(env, settings, u.id, turn);
    await logLogin(env, from, { userId: u?.id ?? null, email: address, result: 'wrong_password', method: 'password' });
    return fail('INVALID_CREDENTIALS', 'Wrong email or password.', 401);
  }
  await held.giveBack();
  if (!u.is_active) {
    await tryReleased(env, u.id, turn!);
    await logLogin(env, from, { userId: u.id, email: address, result: 'inactive', method: 'password' });
    return fail('ACCOUNT_INACTIVE', 'This Conts account is inactive.', 403);
  }
  await upgradeHash(env, u.id, password, u.password_hash);
  const refusedHere = notForConnect(u);
  if (refusedHere || u.totp_enabled_at) await tryReleased(env, u.id, turn!);
  if (refusedHere) return refusedHere;
  if (u.totp_enabled_at) return json({ twoStep: true, challenge: await signChallenge(env, u.id) }, 200, { 'cache-control': 'no-store' });
  return passed(u, 'password');
};
