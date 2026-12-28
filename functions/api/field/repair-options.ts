import { type Env, all, json } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { phoneOutcomesReady, phoneKinds } from '../../_lib/maintenance';
import { notTestTechnician } from '../../_lib/hr';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!(await phoneOutcomesReady(env))) return json({ ready: false, kinds: [], helpers: [] });
  const [kinds, helpers] = await Promise.all([
    phoneKinds(env),
    all<{ id: string; full_name: string }>(env, `
      SELECT t.id, t.full_name FROM technicians t
      WHERE t.is_active = 1 AND t.employment_type = 'internal' AND t.user_id IS DISTINCT FROM ? AND ${notTestTechnician('t')}
      ORDER BY lower(t.full_name)`, session.userId),
  ]);
  return json({ ready: true, kinds, helpers: helpers.map(h => ({ id: h.id, name: h.full_name })) });
};
