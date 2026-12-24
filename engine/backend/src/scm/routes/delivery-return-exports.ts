import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { resolveSalesScopeIds } from '../lib/salesScope';
import { canViewAllSales, canViewScmFinance } from '../lib/houzs-perms';
import { buildDeliveryReturnExportRows, readDeliveryReturnListFilters } from '../lib/delivery-return-list-read';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

export async function deliveryReturnExportRowsHandler(c: Ctx) {
  const sb = c.get('supabase');
  const scopeIds = await resolveSalesScopeIds(sb, c.env, c.get('houzsUser')?.id, canViewAllSales(c));
  const filters = readDeliveryReturnListFilters((k) => c.req.query(k));
  const out = await buildDeliveryReturnExportRows(sb, c, filters, scopeIds, canViewScmFinance(c));
  if (out.error !== null) return c.json({ error: 'export_failed', reason: out.error }, 500);
  return c.json(out);
}

export const deliveryReturnExports = new Hono<{ Bindings: Env; Variables: Variables }>();
deliveryReturnExports.use('*', supabaseAuth);
deliveryReturnExports.get('/export/rows', deliveryReturnExportRowsHandler);
