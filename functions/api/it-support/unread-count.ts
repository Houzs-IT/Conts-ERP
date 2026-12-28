import { type Env } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { hubFor, relay } from '../../_lib/itHub';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const { hub, refusal } = hubFor(env, session);
  if (!hub) return refusal;
  return relay(hub, '/tickets/unread-count');
};
