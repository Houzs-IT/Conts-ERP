import { type Env, all, json } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { phoneOutcomesReady, phoneKinds } from '../../_lib/maintenance';

/** GET /api/field/repair-options — what the phone's repair screens offer (stage 5 of the task flow, migration 0465):
 *  - ready: whether the phone shows Report a problem as "I'll do it" / "Hand to the office", Done / Need outsource, and
 *    the kind and the helper at Done. Before 0465 the phone works as it did.
 *  - kinds: the kinds from Maintenance > Job list a technician may name: never their prices (chew, 9 Dec 2026: only the
 *    office sees the pay).
 *  - helpers: the in-house technicians who may help on a "Big item + helper" job, the caller left out. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!(await phoneOutcomesReady(env))) return json({ ready: false, kinds: [], helpers: [] });
  const [kinds, helpers] = await Promise.all([
    phoneKinds(env),
    all<{ id: string; full_name: string }>(env, `
      SELECT id, full_name FROM technicians
      WHERE is_active = 1 AND employment_type = 'internal' AND user_id IS DISTINCT FROM ?
      ORDER BY lower(full_name)`, session.userId),
  ]);
  return json({ ready: true, kinds, helpers: helpers.map(h => ({ id: h.id, name: h.full_name })) });
};
