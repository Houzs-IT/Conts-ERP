import { Hono } from 'hono';
import { z } from 'zod';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';

export const deliveryPlanningRowOrder = new Hono<{ Bindings: Env; Variables: Variables }>();
deliveryPlanningRowOrder.use('*', supabaseAuth);

const SCOPE = 'board';

deliveryPlanningRowOrder.get('/', async (c) => {
  const sb = c.get('supabase');
  const { data, error } = await sb.from('delivery_planning_row_order')
    .select('ordered_keys').eq('scope', SCOPE).maybeSingle();
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  const raw = (data as { ordered_keys?: unknown } | null)?.ordered_keys;
  const orderedKeys = Array.isArray(raw) ? (raw.filter((k): k is string => typeof k === 'string')) : [];
  return c.json({ orderedKeys });
});

const setSchema = z.object({
  orderedKeys: z.array(z.string().trim().min(1).max(120)).max(5000),
});

deliveryPlanningRowOrder.put('/', async (c) => {
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = setSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);

  const user = c.get('user');
  const sb = c.get('supabase');
  const { error } = await sb.from('delivery_planning_row_order').upsert({
    scope: SCOPE,
    ordered_keys: parsed.data.orderedKeys,
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'scope' });
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});
