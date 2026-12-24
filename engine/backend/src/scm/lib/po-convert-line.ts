import { buildVariantSummary } from '../shared';
import { skuCategoryResolver } from './sku-category';
import { stampPoLineNos } from './po-line-order';

import { measureLabel, measuredSen } from './so-line-measure';
import { parseMeasureMilli } from '../shared/renovation-money';

export interface PoConvertLine {
  itemCode: string;
  itemName: string;
  qty: number;
  supplierSku: string;
  unitPriceSen: number;
  warehouseId: string | null;
  deliveryDate: string | null;
  itemGroup: string | null;
  variants: Record<string, unknown> | null;
  soItemId: string | null;
  photoUrls: string[];
  remark: string | null;
  measure?: string | number | null;
  measureUom?: string | null;
}

export function poConvertLineRow(
  purchaseOrderId: string,
  l: PoConvertLine,
  fromMrp: boolean,
  resolvedItemGroup: string | null,
): Record<string, unknown> {
  const milli = l.measure != null && l.measure !== '' ? parseMeasureMilli(String(Number(l.measure))) : null;
  const measured = milli !== null && Number.isFinite(milli) && milli > 0;
  const unitPriceSen = measured ? measuredSen(milli, l.unitPriceSen) : l.unitPriceSen;
  const sizeText = measured ? measureLabel(l.measure, l.measureUom) : null;
  const variantText = buildVariantSummary(String(resolvedItemGroup ?? ''), l.variants ?? null) || null;
  return {
    purchase_order_id: purchaseOrderId,
    material_kind: 'mfg_product',
    item_code: l.itemCode,
    material_name: l.itemName,
    supplier_sku: l.supplierSku,
    qty: l.qty,
    unit_price_sen: unitPriceSen,
    line_total_sen: l.qty * unitPriceSen,
    delivery_date: l.deliveryDate,
    warehouse_id: l.warehouseId,
    item_group: resolvedItemGroup,
    variants: l.variants,
    description2: [sizeText, variantText].filter(Boolean).join(' · ') || null,
    so_item_id: l.soItemId,
    photo_urls: l.photoUrls,
    notes: l.remark,
    from_mrp: fromMrp,
  };
}

export async function poConvertLineRows(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped; see lib/sku-category.ts
  sb: any,
  purchaseOrderId: string,
  lines: readonly PoConvertLine[],
  fromMrp: boolean,
  companyId: number | null,
  startLineNo: number,
): Promise<Array<Record<string, unknown> & { line_no: number }>> {
  const groupOf = await skuCategoryResolver(
    sb,
    lines.map((l) => ({ materialKind: 'mfg_product', itemCode: l.itemCode })),
    companyId,
  );
  return stampPoLineNos(
    lines.map((l) => poConvertLineRow(
      purchaseOrderId, l, fromMrp,
      groupOf({ materialKind: 'mfg_product', itemCode: l.itemCode, itemGroup: l.itemGroup }),
    )),
    startLineNo,
  );
}
