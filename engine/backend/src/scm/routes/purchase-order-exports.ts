import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { readPoListFilters } from '../lib/po-list-read';
import { buildPoExportRows } from '../lib/po-line-export';
import { buildPoFacets } from '../lib/po-list-facets';
import { VALID_STATUSES } from './mfg-purchase-orders';
import { withSoRefPoIds } from '../lib/so-ref-search';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

export async function poExportRowsHandler(c: Ctx) {
  const filters = await withSoRefPoIds(c.get('supabase'), c, readPoListFilters((k) => c.req.query(k)));
  const out = await buildPoExportRows(c.get('supabase'), c, filters, VALID_STATUSES);
  if (out.error !== null) return c.json({ error: 'export_failed', reason: out.error }, 500);
  return c.json(out);
}

export async function poFacetsHandler(c: Ctx) {
  const filters = await withSoRefPoIds(c.get('supabase'), c, readPoListFilters((k) => c.req.query(k)));
  const out = await buildPoFacets(c.get('supabase'), c, filters, VALID_STATUSES);
  if (out.error !== null) return c.json({ error: 'facets_failed', reason: out.error }, 500);
  return c.json(out);
}

export const purchaseOrderExports = new Hono<{ Bindings: Env; Variables: Variables }>();
purchaseOrderExports.use('*', supabaseAuth);
purchaseOrderExports.get('/export/rows', poExportRowsHandler);
purchaseOrderExports.get('/facets', poFacetsHandler);
