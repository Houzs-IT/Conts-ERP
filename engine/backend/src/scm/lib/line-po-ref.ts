export type LinePoRef = { poId: string; poNumber: string };

type PoEmbed = { po_number?: string | null } | Array<{ po_number?: string | null }> | null | undefined;

export const poRefByPoItemId = (
  poItems: ReadonlyArray<{ id: string; purchase_order_id?: string | null; po?: PoEmbed }>,
): Map<string, LinePoRef> => {
  const out = new Map<string, LinePoRef>();
  for (const r of poItems) {
    const po = Array.isArray(r.po) ? r.po[0] : r.po;
    const poNumber = po?.po_number ?? null;
    if (r.purchase_order_id && poNumber) out.set(r.id, { poId: r.purchase_order_id, poNumber });
  }
  return out;
};

export const stampGrnLinePoRefs = (
  lines: Array<Record<string, unknown> & { purchase_order_item_id: string | null }>,
  refs: ReadonlyMap<string, LinePoRef>,
  priceByPoItemId: ReadonlyMap<string, number | null>,
): void => {
  for (const l of lines) {
    const poiId = l.purchase_order_item_id;
    const ref = poiId ? refs.get(poiId) ?? null : null;
    l.source_po_id = ref?.poId ?? null;
    l.source_po_number = ref?.poNumber ?? null;
    l.po_unit_price_sen = poiId ? priceByPoItemId.get(poiId) ?? null : null;
  }
};

/** PO line rows -> unit price per PO line; a non-number reads as null, never 0. */
export const poPriceByPoItemId = (
  poItems: ReadonlyArray<{ id: string; unit_price_sen?: number | null }>,
): Map<string, number | null> =>
  new Map(poItems.map((r) => [r.id, typeof r.unit_price_sen === 'number' ? r.unit_price_sen : null]));

export const poRefByPiLine = (
  piLines: ReadonlyArray<{ id: string; grn_item_id?: string | null }>,
  grnItems: ReadonlyArray<{ id: string; purchase_order_item_id?: string | null }>,
  refs: ReadonlyMap<string, LinePoRef>,
): Map<string, LinePoRef | null> => {
  const poiByGrnItem = new Map<string, string | null>();
  for (const g of grnItems) poiByGrnItem.set(g.id, g.purchase_order_item_id ?? null);
  const out = new Map<string, LinePoRef | null>();
  for (const line of piLines) {
    const poiId = line.grn_item_id ? poiByGrnItem.get(line.grn_item_id) ?? null : null;
    out.set(line.id, poiId ? refs.get(poiId) ?? null : null);
  }
  return out;
};
