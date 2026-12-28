/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
type Ctx = any;

export const listUnitsHandler = async (c: Ctx): Promise<Response> => {
  const { data, error } = await c.get('supabase').schema('public').from('conts_units').select('id, building, unit_number, unit_code').limit(5000);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const units = ((data ?? []) as Array<{ id: string; building: string | null; unit_number: string | null; unit_code?: string | null }>)
    .map((u) => ({ id: String(u.id), building: String(u.building ?? ''), unitNumber: String(u.unit_code || u.unit_number || '') }))
    .sort((a, b) => a.building.localeCompare(b.building) || a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
  return c.json({ units });
};
