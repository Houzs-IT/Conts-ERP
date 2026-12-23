import { type Env, json, fail } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { can } from '../../_lib/access';
import { waitingPinRequests } from '../../_lib/pinRequests';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response;
  if (!can(session, 'operations', 'full')) return fail('FORBIDDEN', 'Only management and operations managers can see PIN requests.', 403);
  return json({ data: await waitingPinRequests(env) }, 200, { 'cache-control': 'no-store' });
};
