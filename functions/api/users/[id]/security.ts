import { tellConnect } from '../../../_lib/connectNotify';
import { startTempPassword } from '../../../_lib/tempPassword';
import { type Env, one, run, json, fail, audit, nowIso } from '../../../_lib/db';
import { requireSession, revokeSessions, sendPasswordReset, hashPassword, cancelResetLinks } from '../../../_lib/auth';
import { accountOrigin } from '../../../_lib/door';
import { twoFactorTables } from '../../../_lib/twoFactor';
import { signsInWithPin, tempPin } from '../../../_lib/fieldPin';
import { endEngineAccess } from '../../../_lib/engineAccessEnd';
import { clearPinRequest } from '../../../_lib/pinRequests';
import { clearTries } from '../../../_lib/tries';

const ACTIONS = ['reset_email', 'temp_password', 'revoke_sessions', 'unlock', 'reset_2fa'] as const;
type Action = typeof ACTIONS[number];

/**
 * POST /api/users/:id/security { action } — management only. Passwords stay hashed.
 *   reset_email      email a one-hour reset link (same as Forgot password)
 *   temp_password    replace their password with a temporary one, returned once so management can pass it on;
 *                    signs them out everywhere, and they must choose their own at the next sign-in
 *   revoke_sessions  sign them out on every device (a lost phone, a shared laptop)
 *   unlock           clear the lock from too many wrong passwords
 *   reset_2fa        turn off their two-step sign-in and delete their backup codes (a lost phone); they set it up
 *                    again at their next sign-in if their role requires it
 * Switching an account off for a while is the existing Active checkbox (PATCH /api/users/:id): the password is kept.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (session.role !== 'management') return fail('FORBIDDEN', 'Only management can change sign-in security.', 403);

  const id = String(params.id);
  const action = (await request.json<{ action?: Action }>().catch(() => null))?.action;
  if (!action || !ACTIONS.includes(action)) return fail('VALIDATION', 'Unknown action.', 422);
  if (id === session.userId && (action === 'temp_password' || action === 'revoke_sessions' || action === 'reset_2fa')) {
    return fail('SELF_LOCKOUT', 'Use Change password on your own account instead.', 422);
  }

  const user = await one<{ id: string; email: string; full_name: string; role: string; is_active: number }>(
    env, 'SELECT id, email, full_name, role, is_active FROM users WHERE id = ?', id);
  if (!user) return fail('NOT_FOUND', 'That account no longer exists.', 404);
  // A temporary password is a way into the account, so management never sets one for another management account, as with
  // a reset link (reset-link.ts; owner, 24 Nov 2026). The emailed link goes to the person themselves.
  if (action === 'temp_password' && user.role === 'management') {
    return fail('FORBIDDEN', 'You cannot reset the password of another management account. Email them a reset link instead.', 403);
  }
  if (!user.is_active && action !== 'revoke_sessions') return fail('VALIDATION', 'Reactivate the account first.', 422);

  let result: Record<string, unknown> = { ok: true };
  if (action === 'reset_email') {
    const delivery = await sendPasswordReset(env, accountOrigin(request, user.role), user);
    result = { delivery: delivery.state, reason: delivery.reason };
  } else if (action === 'temp_password') {
    // Only its hash is stored; the plain text is in this one response and nowhere else (not the audit entry).
    // A phone sign-in account types a PIN on a number pad, so it gets a temporary PIN.
    const temp = (await signsInWithPin(env, id)) ? tempPin() : tempPassword();
    await run(env, 'UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?',
      await hashPassword(temp), nowIso(), id);
    await startTempPassword(env, id);
    tellConnect({ env, request, waitUntil }, user);
    await cancelResetLinks(env, id);
    await clearPinRequest(env, id);
    await clearTries(env, id);
    const revoked = await revokeSessions(env, id);
    result = { tempPassword: temp, signedOut: revoked };
  } else if (action === 'revoke_sessions') {
    if (!(await revokeSessions(env, id))) return fail('NOT_MIGRATED', 'Sign out everywhere needs a system update from IT.', 503);
  } else if (action === 'reset_2fa') {
    if (!(await twoFactorTables(env))) return fail('NOT_MIGRATED', 'Two-step sign-in needs a system update from IT.', 503);
    await run(env, 'UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL, updated_at = ? WHERE id = ?', nowIso(), id);
    await run(env, 'DELETE FROM user_backup_codes WHERE user_id = ?', id);
  } else {
    await run(env, 'UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?', nowIso(), id);
    await clearTries(env, id);
  }

  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: `user.${action}`, entityTable: 'users', entityId: id, after: { email: user.email } });
  // Signed out everywhere here means signed out of the supply chain engine too (DC-02).
  if (action === 'temp_password' || action === 'revoke_sessions') await endEngineAccess(env, id, { email: user.email, role: user.role });
  return json(result, 200, { 'cache-control': 'no-store' });
};

/** Read aloud or typed from a message, so no look-alike characters (0/O, 1/l/I). Three groups of four, about 69 bits. */
function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const s = [...bytes].map(b => chars[b % chars.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
