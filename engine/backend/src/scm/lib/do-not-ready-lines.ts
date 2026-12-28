import { isServiceLine } from '../shared';
import { SO_PROCESSING_DATE_COLUMN } from '../shared/so-processing-date';
import { effectiveLineStockStatus, type EffectiveStockStatus } from './so-line-effective-stock';
import { isHardBoundLine } from './so-stock-allocation';
import { loadNonSellingWarehouses, nonSellingWarehouseNotice, type NonSellingWarehouse } from './non-selling-warehouse';
import { chunkIn } from './paginate-all';
import type { SupabaseClient } from '@supabase/supabase-js';
import { scopeToCompanyIdOrOpen } from './companyScope';
import { customerGoodsCodes } from './renovation-flow-rules';

export const SITE_GROUPS = new Set(['WORKS', 'BUILTIN', 'SERVICE']);

export async function loadCategoryGroupByCode(
  sb: SupabaseClient,
  codes: string[],
  companyId: number | null | undefined,
): Promise<Map<string, string> | null> {
  const groupByCode = new Map<string, string>();
  if (codes.length === 0) return groupByCode;
  const { data: products, error } = await scopeToCompanyIdOrOpen(sb.from('mfg_products').select('code, category_group').in('code', codes), companyId);
  if (error) return null;
  for (const product of products as Array<{ code: string; category_group: string | null }>) {
    if (product.category_group) groupByCode.set(product.code, product.category_group);
  }
  return groupByCode;
}

export type NotReadyLine = {
  soItemId: string;
  docNo: string;
  itemCode: string;
  description: string | null;
  status: Exclude<EffectiveStockStatus, 'READY'>;
  reason: string;
};

export type SoLineReadinessRow = {
  id: string;
  doc_no: string;
  item_code: string | null;
  item_group: string | null;
  description: string | null;
  stock_status: string | null;
  warehouse_id: string | null;
};

export function notReadyLines(
  rows: SoLineReadinessRow[],
  processedDocs: ReadonlySet<string>,
  nonSelling: ReadonlyMap<string, NonSellingWarehouse>,
  catalogGroupOf: (itemCode: string | null) => string | null = () => null,
): NotReadyLine[] {
  const out: NotReadyLine[] = [];
  for (const r of rows) {
    if (isServiceLine({ itemGroup: r.item_group, itemCode: r.item_code })) continue;
    if (SITE_GROUPS.has(String(catalogGroupOf(r.item_code) ?? r.item_group ?? '').toUpperCase())) continue;
    const wh = nonSelling.get(String(r.warehouse_id ?? '')) ?? null;
    const processed = processedDocs.has(r.doc_no);
    const status = effectiveLineStockStatus(r.stock_status, null, {
      orderProcessed: processed,
      lineHardBound: isHardBoundLine(r.item_group, r.item_code),
      lineNonSellingWarehouse: wh !== null,
    });
    if (status === 'READY') continue;
    const reason = wh !== null
      ? nonSellingWarehouseNotice(wh)
      : !processed
        ? 'The order has no processing date, so no stock has been set aside for it yet.'
        : status === 'PARTIAL'
          ? 'Only part of this quantity has stock set aside.'
          : 'No stock has been set aside for this line yet (still waiting for goods, or the units on hand belong to earlier orders).';
    out.push({
      soItemId: r.id,
      docNo: r.doc_no,
      itemCode: r.item_code ?? '',
      description: r.description,
      status,
      reason,
    });
  }
  return out;
}

export async function findNotReadySoLines(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST client, untyped across scm
  sb: any,
  soItemIds: string[],
  companyId: number | null,
): Promise<NotReadyLine[]> {
  const ids = [...new Set(soItemIds.filter(Boolean))];
  if (ids.length === 0) return [];
  try {
    const { data: rows, error } = await chunkIn<SoLineReadinessRow>(ids, (batch, from, to) => scopeToCompanyIdOrOpen(sb
      .from('mfg_sales_order_items')
      .select('id, doc_no, item_code, item_group, description, stock_status, warehouse_id')
      .in('id', batch), companyId)
      .order('id')
      .range(from, to));
    if (error) throw new Error(error.message);
    if (rows.length === 0) return [];
    const docNos = [...new Set(rows.map((r) => r.doc_no))];
    const { data: heads, error: headErr } = await chunkIn<Record<string, unknown>>(docNos, (batch, from, to) => scopeToCompanyIdOrOpen(sb
      .from('mfg_sales_orders')
      .select(`doc_no, ${SO_PROCESSING_DATE_COLUMN}`)
      .in('doc_no', batch), companyId)
      .order('doc_no')
      .range(from, to));
    if (headErr) throw new Error(headErr.message);
    const processed = new Set(
      heads.filter((h) => !!h[SO_PROCESSING_DATE_COLUMN]).map((h) => String(h.doc_no)),
    );
    const codes = [...new Set(rows.map((r) => String(r.item_code ?? '').trim()).filter(Boolean))];
    const customerOwned = await customerGoodsCodes(sb, codes, companyId);
    const groupByCode = (await loadCategoryGroupByCode(sb, codes, companyId)) ?? new Map<string, string>();
    return notReadyLines(
      rows.filter((r) => !customerOwned.has(String(r.item_code ?? '').trim())),
      processed,
      await loadNonSellingWarehouses(sb),
      (code) => groupByCode.get(String(code ?? '').trim()) ?? null,
    );
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[do-not-ready-lines] readiness read failed:', e instanceof Error ? e.message : e);
    return [];
  }
}

export function itemsNotReadyResponse(lines: NotReadyLine[]) {
  return {
    error: 'items_not_ready',
    message: `${lines.length} line${lines.length === 1 ? ' is' : 's are'} not ready to deliver: `
      + `${[...new Set(lines.map((l) => l.itemCode))].join(', ')}.`,
    lines,
  };
}
