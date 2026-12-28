import { tellConnect } from '../../_lib/connectNotify';
import { type Env, one, run, json, fail, nowIso, audit } from '../../_lib/db';
import { requireSession, hashPassword, keepOnlyThisSession, cancelResetLinks, verifyPassword } from '../../_lib/auth';
import { endEngineAccess } from '../../_lib/engineAccessEnd';
import { notify } from '../../_lib/notify';
import { secretProblem, signsInWithPin } from '../../_lib/fieldPin';

/**
 * POST /api/auth/change-password { password, current? } — the first password of an account still on a temporary one, and
 * nothing else without `current`: a signed-in browser left open must not be enough to take the account over. My account
 * has its own form for the everyday change (POST /api/account/password).
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;

  const { password, current } = await request.json<{ password: string; current?: unknown }>();
  const user = await one<{ password_hash: string; must_change_password: number }>(env, 'SELECT password_hash, must_change_password FROM users WHERE id = ?', session.userId);
  if (!user) return fail('NOT_FOUND', 'That account no longer exists.', 404);
  if (!user.must_change_password && !(await verifyPassword(typeof current === 'string' ? current : '', user.password_hash))) {
    return fail('VALIDATION', 'Your current password is not right.', 422, { current: 'Not your current password' });
  }

  // Enforced server-side as well as in the UI — the client checklist is convenience. A phone sign-in account picks a PIN.
  const pin = await signsInWithPin(env, session.userId);
  const problem = secretProblem(typeof password === 'string' ? password : '', pin);
  if (problem) return fail('VALIDATION', pin ? 'The PIN does not meet the rules.' : 'Password does not meet the requirements.', 422, { password: problem });

  if (await verifyPassword(password, user.password_hash)) {
    const same = pin ? 'Choose a PIN different from the one you were given.' : 'Choose a password different from the one you have now.';
    return fail('VALIDATION', same, 422, { password: same });
  }

  const hash = await hashPassword(password);
  await run(env, 'UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?', hash, nowIso(), session.userId);
  tellConnect({ env, request, waitUntil }, session);
  // Anyone else still signed in with the old one is out, connected AI apps included; this browser carries on.
  await cancelResetLinks(env, session.userId);
  const kept = await keepOnlyThisSession(env, request, session);
  await endEngineAccess(env, session.userId);
  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: 'account.password_changed',
    entityTable: 'users', entityId: session.userId,
  });
  await notify(env, {
    template: 'account.password_changed',
    recipient: session.email,
    channel: 'email',
    subject: 'Your password was changed',
    body: `Your Conts ERP password was changed just now. If this was not you, contact your administrator immediately.`,
    entityTable: 'users', entityId: session.userId,
    urgent: true, idempotencyKey: crypto.randomUUID(),
  });
  return json({ ok: true }, 200, kept ? { 'set-cookie': kept } : undefined);
};
