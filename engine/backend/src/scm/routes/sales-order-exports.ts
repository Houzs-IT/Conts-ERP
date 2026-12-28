import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { prepareSoListRead, readSoListParams } from '../lib/so-list-read';
import { buildSoExportRows } from '../lib/so-list-lines';
import { readExportWindow } from '../lib/document-line-export';
import { resolveSalesScopeIds } from '../lib/salesScope';
import { canViewAllSales } from '../lib/houzs-perms';
import { SO_LIST_COLS } from './mfg-sales-orders';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

export async function soExportRowsHandler(c: Ctx) {
  const sb = c.get('supabase');
  const scopeIds = await resolveSalesScopeIds(sb, c.env, c.get('houzsUser')?.id, canViewAllSales(c));
  const params = readSoListParams((k) => c.req.query(k), (k) => c.req.queries(k));
  const read = await prepareSoListRead(sb, c, params, scopeIds, c.get('houzsUser')?.id ?? null, new Date());
  if (!read.ok) return c.json(read.body, read.status);
  const out = await buildSoExportRows(sb, c, read, params.sort, SO_LIST_COLS, readExportWindow((k) => c.req.query(k)));
  if (out.error !== null) return c.json({ error: 'export_failed', reason: out.error }, 500);
  return c.json(out);
}

export const salesOrderExports = new Hono<{ Bindings: Env; Variables: Variables }>();
salesOrderExports.use('*', supabaseAuth);
salesOrderExports.get('/export/rows', soExportRowsHandler);
