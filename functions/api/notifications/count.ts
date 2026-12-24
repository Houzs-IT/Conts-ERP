import { type Env, json } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { unreadNotifications } from '../../_lib/unreadNotifications';

/** GET /api/notifications/count — the bell's badge: how many of the person's notices are unread. Polled. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  return json(await unreadNotifications(env, session.userId));
};
