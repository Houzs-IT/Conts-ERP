import { type Env, audit } from '../../_lib/db';
import { clearCookie, endSession, readCookie, readSession } from '../../_lib/auth';

/** POST /api/auth/logout, recorded on the audit trail (auth.sign_out). Clearing the cookie only empties this browser; ending its user_sessions row (migration
 *  0106) also stops a copy of the cookie from working anywhere else. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const s = await readSession(env.SESSION_SECRET, readCookie(request));
  if (s) {
    await endSession(env, s.sid, s.userId);
    await audit(env, { actorId: s.userId, actorLabel: s.fullName || s.email, action: 'auth.sign_out', entityTable: 'users', entityId: s.userId, source: 'sign_in' });
  }
  return new Response(null, { status: 204, headers: { 'set-cookie': clearCookie(request) } });
};
