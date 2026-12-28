import { type Env, one, json, fail } from '../../_lib/db';
import { readSession, readCookie, securitySettings } from '../../_lib/auth';
import { twoFactorTables } from '../../_lib/twoFactor';
import { accountDetails, type SignInUser } from '../../_lib/signIn';
import { placeOf } from '../../_lib/userSide';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const s = await readSession(env.SESSION_SECRET, readCookie(request));
  if (!s) return fail('UNAUTHENTICATED', 'Your session expired. Sign in to continue.', 401);

  const totp = await twoFactorTables(env);
  const user = await one<SignInUser>(
    env, `SELECT id, full_name, email, role, must_change_password, locale${totp ? ', totp_enabled_at' : ''} FROM users WHERE id = ? AND is_active = 1`, s.userId);
  if (!user) return fail('UNAUTHENTICATED', 'Your session expired. Sign in to continue.', 401);

  // Read live, like the middleware does, so a move to another department shows on the next screen load.
  const place = await placeOf(env, user.id);
  return json({ user: await accountDetails(env, request, user, place, await securitySettings(env)) });
};
