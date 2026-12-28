import { FIRST_PIN_OVER, tempPasswordOver } from '../../_lib/tempPassword';
import { type Env, one, json, fail } from '../../_lib/db';
import { upgradeHash, verifyPassword, securitySettings } from '../../_lib/auth';
import { doorFor, doorRefusal } from '../../_lib/door';
import { addressRefusal, takeAddressTry, logLogin, signChallenge, twoFactorAvailable, twoFactorTables } from '../../_lib/twoFactor';
import { completeSignIn, takeTry, tryFailed, tryReleased, type SignInUser } from '../../_lib/signIn';
import { PIN_ROLES, employeeIdOf, hasEmployeeIds } from '../../_lib/fieldPin';
import { isReviewEmployeeId } from '../../_lib/reviewSide';
import { reviewUnavailable } from '../../_lib/review';

/**
 * POST /api/auth/login-pin { employeeId, pin, remember } — the field app's sign-in for cleaners and technicians given app access
 * on HR > Employees. "1", "001" and "EMP-001" all mean EMP-001. Same records as POST /api/auth/login. Wrong
 * PINs stop the connection they came from, and only many more lock the account (functions/_lib/pinLock.ts), so six digits
 * are never open to unlimited guessing and a stranger cannot lock the workers out.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const busy = await addressRefusal(env, request);
  if (busy) return fail('TOO_MANY_ATTEMPTS', busy, 429);
  const settings = await securitySettings(env);

  const b = await request.json<{ employeeId?: unknown; pin?: unknown; remember?: unknown }>().catch(() => null);
  const pin = typeof b?.pin === 'string' ? b.pin.trim() : '';
  if (typeof b?.employeeId !== 'string' || !b.employeeId.trim() || !pin) return fail('VALIDATION', 'Enter your employee ID and PIN.', 422);
  const employeeId = employeeIdOf(b.employeeId);
  const tried = employeeId ?? b.employeeId.trim().slice(0, 20);
  if (!env.REVIEW && isReviewEmployeeId(employeeId)) return reviewUnavailable();

  const totp = await twoFactorTables(env);
  const user = employeeId && await hasEmployeeIds(env)
    ? await one<SignInUser & { password_hash: string; failed_attempts: number; locked_until: string | null; is_active: number }>(env,
      `SELECT id, email, full_name, password_hash, role, must_change_password, locale, failed_attempts, locked_until, is_active${totp ? ', totp_enabled_at' : ''}
       FROM users WHERE employee_id = ? AND role IN (${PIN_ROLES.map(() => '?').join(', ')}) LIMIT 1`, employeeId, ...PIN_ROLES)
    : null;

  const held = await takeAddressTry(env, request);
  if (held.refusal) return fail('TOO_MANY_ATTEMPTS', held.refusal, 429);
  const turn = user ? await takeTry(env, request, settings, user) : null;
  // The same answer and the same work whether or not the account exists: verifyPassword does its rounds for null too.
  const ok = await verifyPassword(pin, user?.password_hash);
  const wrong = `Wrong employee ID or PIN. ${settings.maxAttempts} wrong tries stop sign-in from this connection for ${settings.lockoutMinutes} minutes.`;

  if (user && turn?.refusal) {
    await held.giveBack();
    await logLogin(env, request, { userId: user.id, email: tried, result: 'locked', method: 'pin' });
    return fail('ACCOUNT_LOCKED', turn.refusal, 423);
  }

  if (!user || !ok) {
    if (user && turn) await tryFailed(env, settings, user.id, turn);
    await logLogin(env, request, { userId: user?.id ?? null, email: tried, result: 'wrong_password', method: 'pin' });
    return fail('INVALID_CREDENTIALS', wrong, 401);
  }

  await held.giveBack();

  if (!user.is_active) {
    await tryReleased(env, user.id, turn!);
    await logLogin(env, request, { userId: user.id, email: tried, result: 'inactive', method: 'pin' });
    return fail('ACCOUNT_INACTIVE', 'This account is switched off. Ask the office to switch it back on.', 403);
  }

  if (await tempPasswordOver(env, user)) {
    await tryReleased(env, user.id, turn!);
    return fail('PASSWORD_EXPIRED', FIRST_PIN_OVER, 403);
  }

  await upgradeHash(env, user.id, pin, user.password_hash);

  const refusal = doorRefusal(doorFor(request), user.role);
  if (refusal) {
    await tryReleased(env, user.id, turn!);
    return fail('WRONG_DOOR', refusal, 403);
  }

  if (user.totp_enabled_at) {
    await tryReleased(env, user.id, turn!);
    return json({ twoStep: true, challenge: await signChallenge(env, user.id), backupOnly: !twoFactorAvailable(env) },
      200, { 'cache-control': 'no-store' });
  }

  return completeSignIn(env, request, user, settings, 'pin', b.remember === true);
};
