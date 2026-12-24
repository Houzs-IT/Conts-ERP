import { Hono } from 'hono';
import { z } from 'zod';
import { supabaseAuth } from '../middleware/auth';
import { canWriteScmConfig } from '../lib/houzs-perms';
import { activeCompanyId, scopeToCompany } from '../lib/companyScope';
import { LEAD_CATEGORIES, type LeadCategory } from '../lib/lead-time';
import type { Env, Variables } from '../env';

export const mrpSupplierLeadTimes = new Hono<{ Bindings: Env; Variables: Variables }>();
mrpSupplierLeadTimes.use('*', supabaseAuth);

const CATEGORIES = LEAD_CATEGORIES;
type Category = LeadCategory;

const putSchema = z.object({
  supplierId: z.string().uuid(),
  category: z.enum(CATEGORIES),
  leadDays: z.number().int().min(0),
});
const deleteSchema = z.object({
  supplierId: z.string().uuid(),
  category: z.enum(CATEGORIES),
});

type DbRow = { supplier_id: string; category: string; lead_days: number };

mrpSupplierLeadTimes.get('/', async (c) => {
  const supplierId = c.req.query('supplierId');
  if (!supplierId) return c.json({ error: 'supplier_id_required' }, 400);

  const sb = c.get('supabase');
  const { data, error } = await scopeToCompany(
    sb
      .from('mrp_supplier_category_lead_times')
      .select('supplier_id, category, lead_days')
      .eq('supplier_id', supplierId),
    c,
  );
  if (error) return c.json({ error: 'fetch_failed', reason: error.message }, 500);

  const leadTimes: Record<Category, number | null> = {
    sofa: null, bedframe: null, mattress: null, accessory: null, service: null,
  };
  for (const r of (data ?? []) as DbRow[]) {
    if ((CATEGORIES as readonly string[]).includes(r.category)) {
      leadTimes[r.category as Category] = r.lead_days ?? 0;
    }
  }
  return c.json({ leadTimes });
});

mrpSupplierLeadTimes.put('/', async (c) => {
  if (!canWriteScmConfig(c)) {
    return c.json({ error: 'forbidden', reason: 'missing_scm_config_write' }, 403);
  }
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);

  const sb = c.get('supabase');
  const { error } = await sb
    .from('mrp_supplier_category_lead_times')
    .upsert(
      {
        company_id: activeCompanyId(c),
        supplier_id: parsed.data.supplierId,
        category: parsed.data.category,
        lead_days: parsed.data.leadDays,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'company_id,supplier_id,category' },
    );
  if (error) return c.json({ error: 'save_failed', reason: error.message }, 500);
  return c.json({ ok: true, ...parsed.data });
});

mrpSupplierLeadTimes.delete('/', async (c) => {
  if (!canWriteScmConfig(c)) {
    return c.json({ error: 'forbidden', reason: 'missing_scm_config_write' }, 403);
  }
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = deleteSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', issues: parsed.error.issues }, 400);

  const sb = c.get('supabase');
  const { error } = await sb
    .from('mrp_supplier_category_lead_times')
    .delete()
    .eq('company_id', activeCompanyId(c))
    .eq('supplier_id', parsed.data.supplierId)
    .eq('category', parsed.data.category);
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  return c.json({ ok: true, ...parsed.data });
});
