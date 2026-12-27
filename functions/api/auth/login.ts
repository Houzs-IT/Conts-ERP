import { TEMP_PASSWORD_OVER, tempPasswordOver } from '../../_lib/tempPassword';
import { type Env, one, json, fail } from '../../_lib/db';
import { upgradeHash, verifyPassword, securitySettings } from '../../_lib/auth';
import { doorFor, doorRefusal } from '../../_lib/door';
import { ADDRESS_FAILURE_LIMIT, addressRefusal, takeAddressTry, logLogin, signChallenge, twoFactorAvailable, twoFactorTables } from '../../_lib/twoFactor';
import { completeSignIn, takeTry, tryFailed, tryReleased, type SignInUser } from '../../_lib/signIn';
import { PIN_ROLES } from '../../_lib/fieldPin';
import { isReviewEmail } from '../../_lib/reviewSide';
import { reviewUnavailable } from '../../_lib/review';

/**
 * POST /api/auth/login { email, password }
 * Someone with two-step sign-in on gets { twoStep: true, challenge } instead of a session, and finishes at
 * POST /api/auth/login-2fa with a code. Every attempt is recorded in login_events.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const busy = await addressRefusal(env, request);
  if (busy) return fail('TOO_MANY_ATTEMPTS', busy, 429);
  const settings = await securitySettings(env);

  const { email, password, remember } = await request.json<{ email: string; password: string; remember?: unknown }>();
  if (!email || !password) return fail('VALIDATION', 'Enter your email and password.', 422);
  const address = email.toLowerCase().trim();
  // The store reviewer's sign-in is never looked up in the real database (functions/_lib/review.ts routes it away).
  if (!env.REVIEW && isReviewEmail(address)) return reviewUnavailable();

  const totp = await twoFactorTables(env);
  const user = await one<SignInUser & { password_hash: string; failed_attempts: number; locked_until: string | null; is_active: number }>(env,
    `SELECT id, email, full_name, password_hash, role, must_change_password, locale, failed_attempts, locked_until, is_active${totp ? ', totp_enabled_at' : ''}
     FROM users WHERE email = ? LIMIT 1`, address);

  const held = await takeAddressTry(env, request, ADDRESS_FAILURE_LIMIT);
  if (held.refusal) return fail('TOO_MANY_ATTEMPTS', held.refusal, 429);
  const turn = user ? await takeTry(env, request, settings, user) : null;
  // The same answer and the same work whether or not the account exists: verifyPassword does its rounds for null too.
  const ok = await verifyPassword(password, user?.password_hash);

  if (user && turn?.refusal) {
    await held.giveBack();
    await logLogin(env, request, { userId: user.id, email: address, result: 'locked', method: 'password' });
    return fail('ACCOUNT_LOCKED', turn.refusal, 423);
  }

  if (user && ok) await held.giveBack();

  // The PIN sits in password_hash, so without this a field worker's real email plus their PIN would open this door too.
  if (user && ok && PIN_ROLES.includes(user.role)) {
    await tryReleased(env, user.id, turn!);
    await logLogin(env, request, { userId: user.id, email: address, result: 'wrong_password', method: 'password' });
    return fail('PIN_SIGN_IN', 'This account signs in with an employee ID and PIN. Open /portal on your phone to sign in.', 403);
  }

  if (!user || !ok) {
    if (user && turn) await tryFailed(env, settings, user.id, turn);
    await logLogin(env, request, { userId: user?.id ?? null, email: address, result: 'wrong_password', method: 'password' });
    return fail('INVALID_CREDENTIALS', `Invalid email or password. ${settings.maxAttempts} failed attempts lock the account for ${settings.lockoutMinutes} minutes.`, 401);
  }

  if (!user.is_active) {
    await tryReleased(env, user.id, turn!);
    await logLogin(env, request, { userId: user.id, email: address, result: 'inactive', method: 'password' });
    return fail('ACCOUNT_INACTIVE', 'This account is inactive. Ask an administrator to reactivate it.', 403);
  }

  if (await tempPasswordOver(env, user)) {
    await tryReleased(env, user.id, turn!);
    return fail('PASSWORD_EXPIRED', TEMP_PASSWORD_OVER, 403);
  }

  await upgradeHash(env, user.id, password, user.password_hash);

  // Checked after the password, so a wrong door never reveals which accounts exist.
  const refusal = doorRefusal(doorFor(request), user.role);
  if (refusal) {
    await tryReleased(env, user.id, turn!);
    return fail('WRONG_DOOR', refusal, 403);
  }

  // Failed attempts are not cleared here: the code step counts towards the same lock, so a known password
  // does not buy unlimited guesses at the code.
  if (user.totp_enabled_at) {
    await tryReleased(env, user.id, turn!);
    return json({
      twoStep: true,
      challenge: await signChallenge(env, user.id),
      // Without the server key only backup codes can be checked (they are hashed, not encrypted).
      backupOnly: !twoFactorAvailable(env),
    }, 200, { 'cache-control': 'no-store' });
  }

  return completeSignIn(env, request, user, settings, 'password', remember === true);
};
