import { type Env, json } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { scmEngineConfigured, mayUseScmEngine } from '../../_lib/scmEngine';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const enabled = scmEngineConfigured(env) && mayUseScmEngine(session);
  return json({ enabled });
};
