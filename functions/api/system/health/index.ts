import { type Env, json, fail } from '../../../_lib/db';
import { requireSession } from '../../../_lib/auth';
import { measureHealth } from '../../../_lib/systemHealth';

/** GET /api/system/health: the live state of every moving part (see measureHealth). No screen reads it since System health
 *  moved to IT Support (1 Jan 2027); the AI Connector and the nightly API checks still do. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'System health is visible to management, finance and operations managers.', 403);
  return json(await measureHealth(env, new URL(request.url).origin, 'message'));
};
