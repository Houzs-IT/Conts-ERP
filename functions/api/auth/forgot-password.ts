import { type Env, one, json, fail } from '../../_lib/db';
import { hasReachedResetLinkLimit, sendPasswordReset } from '../../_lib/auth';
import { takeResetRequest, logLogin } from '../../_lib/twoFactor';
import { PIN_ROLES, signsInWithPin } from '../../_lib/fieldPin';
import { accountOrigin } from '../../_lib/door';
import { isReviewEmail } from '../../_lib/reviewSide';
import { reviewUnavailable } from '../../_lib/review';

/** Tells the person what happened: no account, account switched off, too many requests, the email could not be
 *  sent, or sent. The owner chose this over a silent "always sent" reply (10 Oct 2026): an internal staff tool
 *  where a reset that silently did nothing cost more than revealing which emails have accounts. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { email } = await request.json<{ email: string }>();
  const address = (email ?? '').toLowerCase().trim();
  if (!address) return fail('VALIDATION', 'Enter the email you sign in with.', 422);
  if (isReviewEmail(address)) return reviewUnavailable();
  // Shared with a worker's request for a PIN (forgot-pin.ts). Every request is on the sign-in record, so it is counted.
  if (await takeResetRequest(env, request)) return fail('TOO_MANY', 'Too many reset requests from this connection. Wait 15 minutes, or ask a manager.', 429);
  const user = await one<{ id: string; email: string; is_active: number; role: string }>(env, 'SELECT id, email, is_active, role FROM users WHERE lower(email) = ?', address);
  await logLogin(env, request, { userId: user?.id ?? null, email: address, result: 'pin_requested', method: 'reset_link' });
  if (!user) return fail('NO_ACCOUNT', 'No account uses this email. Check the spelling, or ask a manager to add you in Users and roles.', 404);
  const isWorkerWithoutEmployeeId = PIN_ROLES.includes(user.role) && !(await signsInWithPin(env, user.id));
  if (isWorkerWithoutEmployeeId) return fail('PIN_SIGN_IN', 'This account signs in with an employee ID and PIN. Ask your manager for them.', 403);
  if (!user.is_active) return fail('INACTIVE', 'This account is switched off. Ask a manager to turn it back on in Users and roles.', 403);
  if (await hasReachedResetLinkLimit(env, user.id)) return fail('TOO_MANY', 'Three reset links were sent in the last 15 minutes. Use the newest one, or try again later.', 429);

  const sent = await sendPasswordReset(env, accountOrigin(request, user.role), { id: user.id, email: address });
  if (sent.state === 'failed') {
    // The reason is for the server log, not the sign-in screen (walk W8-39: it showed the mail provider's words).
    console.warn('[forgot-password] reset email not sent:', sent.reason ?? 'unknown error');
    return fail('EMAIL_NOT_SENT', 'We could not send the email just now. Ask a manager to reset your password in Users and roles.', 502);
  }
  return json({ ok: true, sent: true });
};
