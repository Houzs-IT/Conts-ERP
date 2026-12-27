import { tellConnect } from '../../_lib/connectNotify';
import { clearTries } from '../../_lib/tries';
import { type Env, one, run, json, fail, nowIso, audit, transaction } from '../../_lib/db';
import { endEngineAccess } from '../../_lib/engineAccessEnd';
import { signSession, cookie, hashPassword, sessionLimits, securitySettings, revokeSessions, startSession, cancelResetLinks } from '../../_lib/auth';
import { logLogin, signChallenge, twoFactorAvailable, twoFactorTables } from '../../_lib/twoFactor';
import { doorFor, doorRefusal, homeFor } from '../../_lib/door';
import { accountDetails } from '../../_lib/signIn';
import { placeOf } from '../../_lib/userSide';
import { notify } from '../../_lib/notify';
import { employeeIdOfUser, secretProblem } from '../../_lib/fieldPin';
import { clearPinRequest } from '../../_lib/pinRequests';

async function hashToken(token: string) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))]
    .map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Shared by GET (check only) and POST (check + consume): one generic answer
 *  whether the token is unknown, already used, or expired — never tells a
 *  caller which case it is. Returns the user row when the token is genuinely
 *  usable, or a ready-to-return Response when it is not. */
async function lookupValid(env: Env, request: Request, hash: string) {
  const invalid = () => fail('INVALID_TOKEN', 'This reset link is invalid or has expired. Request a new one.', 400);

  const row = await one<{ token_hash: string; user_id: string; expires_at: string; used_at: string | null }>(
    env, 'SELECT * FROM password_reset_tokens WHERE token_hash = ?', hash);
  if (!row) return { response: invalid() };

  const [user, employeeId] = await Promise.all([
    one<{ id: string; email: string; full_name: string; role: string; locale: string | null; is_active: number }>(
      env, 'SELECT id, email, full_name, role, locale, is_active FROM users WHERE id = ?', row.user_id),
    employeeIdOfUser(env, row.user_id),
  ]);
  if (row.used_at || new Date(row.expires_at) < new Date()) {
    return { response: employeeId ? fail('PIN_LINK_EXPIRED', 'Links work once, for 60 minutes. Ask for a new one and use the newest email.', 400) : invalid() };
  }
  if (!user || !user.is_active) return { response: invalid() };

  // Same rule as signing in: an owner's link only opens the owner door, and so
  // on — checked here too (not only on submit) so a page load already tells the
  // visitor to use the right address, rather than only failing after they type
  // a new password.
  const refusal = doorRefusal(doorFor(request), user.role);
  if (refusal) return { response: fail('WRONG_DOOR', refusal, 403) };

  return { user, employeeId };
}

/**
 * GET /api/auth/reset-password?token=...
 *
 * Checked the moment the page loads, before the visitor types anything. Without
 * this, an already-used or expired link renders an identical "set a new
 * password" form and only reveals the problem after a submit — confusing for
 * anyone who, reasonably, tries the same email link twice.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const token = new URL(request.url).searchParams.get('token');
  if (!token) return fail('VALIDATION', 'This reset link is missing its token.', 422);
  const { response, employeeId } = await lookupValid(env, request, await hashToken(token));
  return response ?? json({ ok: true, employeeId });
};

/**
 * POST /api/auth/reset-password { token, password }
 *
 * The other half of forgot-password.ts: verifies the emailed token, sets the new
 * password, and signs the person straight in (same as login.ts) so the link takes
 * them into the app rather than back to a plain sign-in form.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const body = await request.json<{ token?: unknown; password?: unknown }>().catch(() => null);
  const token = typeof body?.token === 'string' ? body.token : '';
  if (!token) return fail('VALIDATION', 'This reset link is missing its token.', 422);

  const hash = await hashToken(token);
  const { response, user, employeeId } = await lookupValid(env, request, hash);
  if (response) return response;

  const isPinAccount = !!employeeId;
  const password = typeof body?.password === 'string' ? body.password : '';
  const problem = secretProblem(password, isPinAccount);
  if (problem) return fail('VALIDATION', isPinAccount ? 'The PIN does not meet the rules.' : 'Password does not meet the requirements.', 422, { password: problem });

  const newHash = await hashPassword(password);
  // The link is marked used in the same step that checks it is not, before the password changes: opened twice at once,
  // it works once. Marked rather than deleted, so a repeat click gets the same clear answer, not a confusing 404.
  const isMine = await transaction(env, async tx => {
    const claimed = await one(tx, 'UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL RETURNING token_hash', nowIso(), hash);
    if (!claimed) return false;
    await run(tx,
      'UPDATE users SET password_hash = ?, must_change_password = 0, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
      newHash, nowIso(), user.id);
    await cancelResetLinks(tx, user.id);
    return true;
  });
  if (!isMine) return fail('INVALID_TOKEN', 'This reset link is invalid or has expired. Request a new one.', 400);
  tellConnect({ env, request, waitUntil }, user);
  // Every session from before the reset ends; the one issued below is newer, so it is kept.
  await revokeSessions(env, user.id);
  // And the supply chain engine's (DC-02): the reset may be someone locking out whoever had the old password.
  await endEngineAccess(env, user.id);
  await clearPinRequest(env, user.id);
  await clearTries(env, user.id);

  await audit(env, {
    actorId: user.id, actorLabel: user.full_name, action: 'account.password_reset_completed',
    entityTable: 'users', entityId: user.id, source: 'password_reset',
  });
  await notify(env, {
    template: 'account.password_changed',
    recipient: user.email,
    channel: 'email',
    subject: isPinAccount ? 'Your PIN was changed' : 'Your password was changed',
    body: isPinAccount
      ? 'Your PIN for The Conts app was changed just now. If this was not you, call the office.'
      : 'Your Conts ERP password was just reset. If this was not you, contact your administrator immediately.',
    // Keyed by the token (see forgot-password.ts): keeps this from colliding
    // with change-password.ts's own same-template notify() if both fire for the
    // same user within the same clock hour.
    entityTable: 'password_reset_tokens', entityId: hash,
    urgent: true,
  });

  // A reset link proves the email inbox, not the second step: someone with two-step sign-in on still enters a
  // code before they are signed in, through the same step as a normal sign-in.
  const twoStep = await twoFactorTables(env)
    && !!(await one<{ enabled: boolean }>(env, 'SELECT totp_enabled_at IS NOT NULL AS enabled FROM users WHERE id = ?', user.id))?.enabled;
  if (twoStep) {
    return json({ twoStep: true, challenge: await signChallenge(env, user.id), backupOnly: !twoFactorAvailable(env) }, 200, { 'cache-control': 'no-store' });
  }
  await logLogin(env, request, { userId: user.id, email: user.email, result: 'success', method: 'reset_link' });
  const settings = await securitySettings(env);
  const { ttlHours, absoluteDays } = sessionLimits(settings, user.role);
  const [sid, place] = await Promise.all([startSession(env, request, user.id, absoluteDays), placeOf(env, user.id)]);
  const { side, departmentId, positionId, kind } = place;
  // A reset link has no "Keep me signed in" tick, so this sign-in is a short one.
  const sessionToken = await signSession(env.SESSION_SECRET, {
    userId: user.id, email: user.email, role: user.role, side, departmentId, positionId, kind, fullName: user.full_name, sid, short: true,
  }, ttlHours, absoluteDays);

  return json({
    // Two-step sign-in is off here (it answered with a challenge above), and the reset cleared must_change_password.
    user: await accountDetails(env, request, { ...user, must_change_password: 0, totp_enabled_at: null }, place, settings),
    home: homeFor({ role: user.role, kind, side, department: place.department }, request),
  }, 200, { 'set-cookie': cookie(request, sessionToken, ttlHours * 3600) });
};
