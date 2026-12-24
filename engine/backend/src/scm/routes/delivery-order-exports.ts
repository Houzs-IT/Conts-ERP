import { Hono, type Context } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { readDoListParams } from '../lib/do-list-read';
import { buildDoExportRows } from '../lib/do-list-lines';
import { readExportWindow } from '../lib/document-line-export';
import { resolveSalesScopeIds } from '../lib/salesScope';
import { canViewAllSales } from '../lib/houzs-perms';
import { DO_LIST_HEADER, DO_LIST_ROW_DEPS } from './delivery-orders-mfg';
import { withSoRefDocNos } from '../lib/so-ref-search';

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

export async function doExportRowsHandler(c: Ctx) {
  const sb = c.get('supabase');
  /* The same row-level visibility as the list (GET /delivery-orders-mfg), and
     the same refusal when there is no Houzs identity to scope by. */
  const canViewAll = canViewAllSales(c);
  const houzsUserId = c.get('houzsUser')?.id;
  if (!canViewAll && houzsUserId == null) {
    return c.json({ error: 'Your account is not linked to a Houzs user, so delivery orders cannot be shown — please contact IT.' }, 403);
  }
  const scopeIds = await resolveSalesScopeIds(sb, c.env, houzsUserId, canViewAll);
  const out = await buildDoExportRows(sb, c, await withSoRefDocNos(sb, c, readDoListParams((k) => c.req.query(k))), scopeIds, DO_LIST_HEADER, DO_LIST_ROW_DEPS, readExportWindow((k) => c.req.query(k)));
  if (out.error !== null) return c.json({ error: 'export_failed', reason: out.error }, 500);
  return c.json(out);
}

export const deliveryOrderExports = new Hono<{ Bindings: Env; Variables: Variables }>();
deliveryOrderExports.use('*', supabaseAuth);
deliveryOrderExports.get('/export/rows', doExportRowsHandler);
