import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { readPiListFilters } from '../lib/pi-list-read';
import { readPiExportRows } from '../lib/pi-export-rows';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

export async function piExportRowsHandler(c: Ctx) {
  const filters = readPiListFilters((k) => c.req.query(k));
  const out = await readPiExportRows(c.get('supabase'), c, filters);
  if (out.error !== null) return c.json({ error: 'export_failed', reason: out.error }, 500);
  return c.json({ purchaseInvoices: out.rows, total: out.rows.length, lineCount: out.lineCount, truncated: out.truncated });
}

export const purchaseInvoiceExports = new Hono<{ Bindings: Env; Variables: Variables }>();
purchaseInvoiceExports.use('*', supabaseAuth);
purchaseInvoiceExports.get('/export/rows', piExportRowsHandler);
