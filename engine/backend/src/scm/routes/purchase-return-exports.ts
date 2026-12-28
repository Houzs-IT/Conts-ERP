import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { buildPurchaseReturnExportRows, readPurchaseReturnListFilters } from '../lib/purchase-return-list-read';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

export async function purchaseReturnExportRowsHandler(c: Ctx) {
  const filters = readPurchaseReturnListFilters((k) => c.req.query(k));
  const out = await buildPurchaseReturnExportRows(c.get('supabase'), c, filters);
  if (out.error !== null) return c.json({ error: 'export_failed', reason: out.error }, 500);
  return c.json(out);
}

export const purchaseReturnExports = new Hono<{ Bindings: Env; Variables: Variables }>();
purchaseReturnExports.use('*', supabaseAuth);
purchaseReturnExports.get('/export/rows', purchaseReturnExportRowsHandler);
