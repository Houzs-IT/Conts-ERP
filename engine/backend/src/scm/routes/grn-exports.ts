import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { readGrnListFilters } from '../lib/grn-list-read';
import { readGrnExportRows } from '../lib/grn-export-rows';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

export async function grnExportRowsHandler(c: Ctx) {
  const filters = readGrnListFilters((k) => c.req.query(k));
  const out = await readGrnExportRows(c.get('supabase'), c, filters);
  if (out.error !== null) return c.json({ error: 'export_failed', reason: out.error }, 500);
  return c.json({ grns: out.rows, total: out.rows.length, lineCount: out.lineCount, truncated: out.truncated });
}

export const grnExports = new Hono<{ Bindings: Env; Variables: Variables }>();
grnExports.use('*', supabaseAuth);
grnExports.get('/export/rows', grnExportRowsHandler);
