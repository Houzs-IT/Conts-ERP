/* eslint-disable @typescript-eslint/no-explicit-any -- the untyped supabase-js client and Hono context this SCM tree passes around (see companyScope.ts header). */
import { Hono } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { scopeToCompany } from '../lib/companyScope';
import { resolvePoSoCoverageForPos, resolveDeliveredDosForPos } from './po-so-coverage';
import { createStepTimer, serverTimingHeader } from '../lib/step-timer';
export { LIST_MRP_ENRICHMENT_KEYS } from '../lib/list-mrp-enrichment-keys';

export const mfgPurchaseOrdersListEnrichment = new Hono<{ Bindings: Env; Variables: Variables }>();
mfgPurchaseOrdersListEnrichment.use('*', supabaseAuth);

const MAX_IDS = 200;

mfgPurchaseOrdersListEnrichment.get('/list-mrp-enrichment', async (c) => {
  const sb = c.get('supabase') as any;

  const raw = (c.req.query('poIds') ?? '').trim();
  const poIds = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, MAX_IDS);
  if (poIds.length === 0) return c.json({ enrichment: {} });

  const routeTimer = createStepTimer('route');
  const mrpTimer = createStepTimer('mrp');
  const { data, error } = await scopeToCompany(
    sb.from('purchase_orders').select('id'), c,
  ).in('id', poIds);
  routeTimer.lap('po-ids');
  if (error) return c.json({ error: 'enrichment_failed', reason: error.message }, 500);

  const ids = ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
  if (ids.length === 0) return c.json({ enrichment: {} });

  const [assignedByPo, deliveredByPo] = await Promise.all([
    routeTimer.measure('assigned', resolvePoSoCoverageForPos(sb, c, ids, mrpTimer)),
    routeTimer.measure('delivered', resolveDeliveredDosForPos(sb, c, ids)),
  ]);

  const enrichment: Record<string, Record<string, unknown>> = {};
  for (const id of ids) {
    enrichment[id] = {
      assigned_sos: assignedByPo.get(id)?.assignedSos ?? [],
      assigned_so_linked: assignedByPo.get(id)?.sourceLinked ?? false,
      assigned_so_provenance: assignedByPo.get(id)?.provenanceSos ?? [],
      delivered_dos: deliveredByPo.get(id)?.deliveredDos ?? [],
    };
  }
  c.header('Server-Timing', serverTimingHeader(routeTimer, mrpTimer));
  return c.json({ enrichment });
});
