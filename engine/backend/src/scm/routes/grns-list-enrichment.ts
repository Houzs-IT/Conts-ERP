/* eslint-disable @typescript-eslint/no-explicit-any -- the untyped supabase-js client and Hono context this SCM tree passes around (see companyScope.ts header). */
import { Hono } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { scopeToCompany } from '../lib/companyScope';
import { paginateAll } from '../lib/paginate-all';
import { resolvePoSoCoveragePerSkuForPos, resolveDeliveredByCodeForPos, summarizeOrigins, type DeliveredDo } from './po-so-coverage';
export { LIST_MRP_ENRICHMENT_KEYS } from '../lib/list-mrp-enrichment-keys';

export const grnsListEnrichment = new Hono<{ Bindings: Env; Variables: Variables }>();
grnsListEnrichment.use('*', supabaseAuth);

const MAX_IDS = 200;

grnsListEnrichment.get('/list-mrp-enrichment', async (c) => {
  const sb = c.get('supabase') as any;

  const raw = (c.req.query('grnIds') ?? '').trim();
  const grnIds = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, MAX_IDS);
  if (grnIds.length === 0) return c.json({ enrichment: {} });

  const { data: hdrs, error: hdrErr } = await scopeToCompany(
    sb.from('grns').select('id, purchase_order_id'), c,
  ).in('id', grnIds);
  if (hdrErr) return c.json({ error: 'enrichment_failed', reason: hdrErr.message }, 500);

  const rows = ((hdrs ?? []) as Array<{ id: string; purchase_order_id: string | null }>);
  if (rows.length === 0) return c.json({ enrichment: {} });
  const ids = rows.map((g) => g.id);
  const poByGrn = new Map<string, string | null>();
  for (const g of rows) poByGrn.set(g.id, g.purchase_order_id);

  const codesByGrn = new Map<string, Set<string>>();
  {
    const { data: lineRows, error: lineErr } = await paginateAll<{ grn_id: string; item_code: string | null }>((from, to) => sb
      .from('grn_items')
      .select('grn_id, item_code')
      .in('grn_id', ids)
      .order('id')
      .range(from, to));
    if (lineErr) return c.json({ error: 'enrichment_failed', reason: lineErr.message }, 500);
    for (const li of (lineRows ?? []) as Array<{ grn_id: string; item_code: string | null }>) {
      const code = (li.item_code ?? '').trim();
      if (!code) continue;
      const set = codesByGrn.get(li.grn_id) ?? new Set<string>();
      set.add(code);
      codesByGrn.set(li.grn_id, set);
    }
  }

  const poIds = rows.map((g) => g.purchase_order_id);
  const [originsByPo, deliveredByPoCode] = await Promise.all([
    resolvePoSoCoveragePerSkuForPos(sb, c, poIds),
    resolveDeliveredByCodeForPos(sb, c, poIds),
  ]);

  const enrichment: Record<string, Record<string, unknown>> = {};
  for (const g of rows) {
    const poId = poByGrn.get(g.id) ?? null;
    const grnCodes = codesByGrn.get(g.id) ?? new Set<string>();
    const origins = (poId ? originsByPo.get(poId) ?? [] : []).filter((o) => grnCodes.has(o.itemCode));
    const summary = summarizeOrigins(origins);
    const doAgg = new Map<string, DeliveredDo>();
    if (poId) {
      const byCode = deliveredByPoCode.get(poId);
      if (byCode) {
        for (const code of grnCodes) {
          for (const d of byCode.get(code) ?? []) {
            const prev = doAgg.get(d.doNo);
            if (prev) prev.qty += d.qty;
            else doAgg.set(d.doNo, { ...d });
          }
        }
      }
    }
    enrichment[g.id] = {
      assigned_sos: summary.assignedSos,
      assigned_so_linked: summary.sourceLinked,
      assigned_so_provenance: summary.provenanceSos,
      delivered_dos: [...doAgg.values()].sort((a, b) => a.doNo.localeCompare(b.doNo, undefined, { numeric: true })),
    };
  }
  return c.json({ enrichment });
});
