/* eslint-disable @typescript-eslint/no-explicit-any -- the untyped supabase-js client and Hono context this SCM tree passes around (see companyScope.ts header). */
import { Hono } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { scopeToCompany } from '../lib/companyScope';
import { attachPiAssignedSos, pickPiListMrpEnrichment } from '../lib/pi-assigned-sos';
import { attachGrnLineFacts, piPoPriceSummaryByInvoice, type PiPoPriceSummary } from '../lib/pi-po-price';

export const purchaseInvoicesListEnrichment = new Hono<{ Bindings: Env; Variables: Variables }>();
purchaseInvoicesListEnrichment.use('*', supabaseAuth);

const MAX_IDS = 200;

purchaseInvoicesListEnrichment.get('/list-mrp-enrichment', async (c) => {
  const sb = c.get('supabase') as any;

  const raw = (c.req.query('piIds') ?? '').trim();
  const piIds = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, MAX_IDS);
  if (piIds.length === 0) return c.json({ enrichment: {} });

  const { data, error } = await scopeToCompany(
    sb.from('purchase_invoices').select('id, grn_id'), c,
  ).in('id', piIds);
  if (error) return c.json({ error: 'enrichment_failed', reason: error.message }, 500);

  const rows = (data ?? []) as Array<{ id: string; grn_id: string | null }>;
  if (rows.length === 0) return c.json({ enrichment: {} });

  const enriched = await attachPiAssignedSos(sb, c, rows);

  const enrichment: Record<string, Record<string, unknown>> = {};
  for (const r of enriched) {
    const id = r.id as string;
    if (id) enrichment[id] = pickPiListMrpEnrichment(r);
  }
  return c.json({ enrichment });
});

purchaseInvoicesListEnrichment.get('/list-po-price', async (c) => {
  const sb = c.get('supabase') as any;
  const raw = (c.req.query('piIds') ?? '').trim();
  const piIds = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, MAX_IDS);
  if (piIds.length === 0) return c.json({ summary: {} });

  const { data: heads, error: hErr } = await scopeToCompany(sb.from('purchase_invoices').select('id'), c).in('id', piIds);
  if (hErr) return c.json({ error: 'enrichment_failed', reason: hErr.message }, 500);
  const ids = ((heads ?? []) as Array<{ id: string }>).map((h) => h.id);
  if (ids.length === 0) return c.json({ summary: {} });

  const { data: lines, error: lErr } = await sb.from('purchase_invoice_items')
    .select('id, purchase_invoice_id, grn_item_id, qty, unit_price_sen, po_unit_price_sen')
    .in('purchase_invoice_id', ids);
  if (lErr) return c.json({ error: 'enrichment_failed', reason: lErr.message }, 500);
  const items = (lines ?? []) as Array<Record<string, unknown> & { id: string; purchase_invoice_id: string; grn_item_id?: string | null }>;
  await attachGrnLineFacts(sb, items);

  const summary: Record<string, PiPoPriceSummary> = {};
  for (const [id, s] of piPoPriceSummaryByInvoice(items)) summary[id] = s;
  return c.json({ summary });
});
