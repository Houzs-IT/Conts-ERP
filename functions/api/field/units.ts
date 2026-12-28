import { type Env, all, json, fail } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (session.role === 'owner') return fail('FORBIDDEN', 'This is not available on the owner portal.', 403);
  const rows = await all<{ id: string; unit_number: string; property_id: string; property_name: string }>(env, `
    SELECT u.id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.id AS property_id, p.name AS property_name FROM units u JOIN properties p ON p.id = u.property_id
    ORDER BY p.name, u.unit_number`);
  return json({ data: rows.map(r => ({ id: r.id, unitNumber: r.unit_number, propertyId: r.property_id, propertyName: r.property_name })) });
};
