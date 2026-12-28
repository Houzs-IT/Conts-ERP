import { type Env, json, fail, audit, all } from '../../../_lib/db';
import { requireSession } from '../../../_lib/auth';
import { demoAllowed } from '../../../_lib/demo';
import { createSampleOwner, listSampleOwners, type NewSampleOwner } from '../../../_lib/demoOwners';

const NOT_ALLOWED = 'The sample owner portal is for management and sales staff.';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!(await demoAllowed(env, session))) return fail('FORBIDDEN', NOT_ALLOWED, 403);
  let rows = await listSampleOwners(env);
  if (!rows.some(o => o.units > 0)) try {
    const busiest = await all<{ id: string }>(env, `
      SELECT u.id FROM units u
      LEFT JOIN reservations r ON r.unit_id = u.id AND r.check_in >= to_char(now() - interval '90 days', 'YYYY-MM-DD')
        AND r.state NOT IN ('cancelled', 'no_show') AND r.channel NOT IN ('maintenance_block', 'owner_stay')
      GROUP BY u.id ORDER BY count(r.id) DESC, u.id LIMIT 3`);
    if (busiest.length) {
      const made = await createSampleOwner(env, { name: 'Sample Owner', unitIds: busiest.map(u => u.id), fill: true }, 'System');
      if (!(made instanceof Response)) {
        await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'demo.owner.create', entityTable: 'demo.owners', entityId: made.id, after: { name: 'Sample Owner', default: true, ...made } });
        rows = await listSampleOwners(env);
      }
    }
  } catch (e) {
    console.error('[demo owners] default sample owner not made:', e instanceof Error ? e.message : e);
  }
  return json({ sample: true, data: rows.map(o => ({ id: o.id, name: o.display_name, sharePct: o.default_management_fee_pct ?? 25, units: o.units, reservations: o.reservations, createdAt: o.created_at })) });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!(await demoAllowed(env, session))) return fail('FORBIDDEN', NOT_ALLOWED, 403);
  const body = (await request.json().catch(() => null) ?? {}) as NewSampleOwner;
  const made = await createSampleOwner(env, body, session.fullName);
  if (made instanceof Response) return made;
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'demo.owner.create', entityTable: 'demo.owners', entityId: made.id, after: { name: body.name, ...made } });
  return json({ sample: true, ...made }, 201);
};
