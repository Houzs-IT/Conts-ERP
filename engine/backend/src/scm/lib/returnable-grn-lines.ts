export type GrnLineRow = {
  id: string;
  grn_id: string;
  purchase_order_item_id: string | null;
  material_kind: string | null;
  item_code: string;
  material_name: string | null;
  item_group: string | null;
  variants: Record<string, unknown> | null;
  qty_accepted: number | null;
  returned_qty: number | null;
  unit_price_sen: number | null;
  rejection_reason: string | null;
};

export type ReturnableLine = {
  grnItemId: string;
  grnNumber: string | null;
  materialKind: string | null;
  itemCode: string;
  materialName: string | null;
  itemGroup: string | null;
  variants: Record<string, unknown> | null;
  unitPriceSen: number;
  rejectionReason: string | null;
  remaining: number;
};

export function buildReturnablePool(
  rows: readonly GrnLineRow[],
  postedGrnNumberById: ReadonlyMap<string, string>,
  poItemIds: ReadonlySet<string>,
  headerGrnIds: ReadonlySet<string>,
): ReturnableLine[] {
  const seen = new Set<string>();
  const out: ReturnableLine[] = [];
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    // Only POSTED receipts: a draft receipt's stock has not moved in yet.
    const grnNumber = postedGrnNumberById.get(r.grn_id);
    if (grnNumber === undefined) continue;
    const byLine = r.purchase_order_item_id != null && poItemIds.has(r.purchase_order_item_id);
    const byHeaderLegacy = r.purchase_order_item_id == null && headerGrnIds.has(r.grn_id);
    if (!byLine && !byHeaderLegacy) continue;
    const remaining = Math.max(0, (r.qty_accepted ?? 0) - (r.returned_qty ?? 0));
    if (remaining <= 0) continue;
    seen.add(r.id);
    out.push({
      grnItemId: r.id,
      grnNumber,
      materialKind: r.material_kind,
      itemCode: r.item_code,
      materialName: r.material_name,
      itemGroup: r.item_group,
      variants: r.variants,
      unitPriceSen: r.unit_price_sen ?? 0,
      rejectionReason: r.rejection_reason,
      remaining,
    });
  }
  return out;
}
