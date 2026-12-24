import { Hono } from 'hono';
import { z } from 'zod';
import { supabaseAuth } from '../middleware/auth';
import { canWriteScmConfig } from '../lib/houzs-perms';
import { activeCompanyId, scopeToCompany } from '../lib/companyScope';
import type { Env, Variables } from '../env';

export const mrpLeadTimes = new Hono<{ Bindings: Env; Variables: Variables }>();
mrpLeadTimes.use('*', supabaseAuth);

const CATEGORIES = ['sofa', 'bedframe', 'mattress', 'accessory', 'service'] as const;
type Category = (typeof CATEGORIES)[number];
const putSchema = z.object({
  warehouseId: z.string().uuid().nullable(),
  category: z.enum(CATEGORIES),
  leadDays: z.number().int().min(0),
});

type DbRow = { warehouse_id: string | null; category: string; lead_days: number };

const GLOBAL_KEY = 'null';
const emptyBucket = (): Record<Category, number> => ({
  sofa: 0, bedframe: 0, mattress: 0, accessory: 0, service: 0,
});

mrpLeadTimes.get('/', async (c) => {
  const sb = c.get('supabase');
  const { data, error } = await scopeToCompany(
    sb
      .from('mrp_category_lead_times')
      .select('warehouse_id, category, lead_days'),
    c,
  );
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);
  const leadTimes: Record<string, Record<Category, number>> = { [GLOBAL_KEY]: emptyBucket() };
  for (const r of (data ?? []) as DbRow[]) {
    if (!(CATEGORIES as readonly string[]).includes(r.category)) continue;
    const key = r.warehouse_id ?? GLOBAL_KEY;
    const bucket = (leadTimes[key] ??= emptyBucket());
    bucket[r.category as Category] = r.lead_days ?? 0;
  }
  return c.json({ leadTimes });
});

mrpLeadTimes.put('/', async (c) => {
  if (!canWriteScmConfig(c)) {
    return c.json({ error: 'forbidden', reason: 'missing_scm_config_write' }, 403);
  }
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);

  const sb = c.get('supabase');
  const { error } = await sb
    .from('mrp_category_lead_times')
    .upsert(
      {
        company_id: activeCompanyId(c),
        warehouse_id: parsed.data.warehouseId,
        category: parsed.data.category,
        lead_days: parsed.data.leadDays,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'company_id,warehouse_id,category' },
    );
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({
    ok: true,
    warehouseId: parsed.data.warehouseId,
    category: parsed.data.category,
    leadDays: parsed.data.leadDays,
  });
});
