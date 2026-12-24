export type NoopCheckLine = {
  salesOrderItemId?: string | null;
  changeType?: string;
  newItemCode?: string | null;
  newVariants?: unknown;
  newQty?: number | null;
  newMeasure?: number | string | null;
  newUnitPriceSen?: number | null;
  newRemark?: string | null;
  newDiscountSen?: number | null;
};

export type StoredLine = {
  id: string;
  item_code: string | null;
  qty: number | null;
  unit_price_sen: number | null;
  measure?: number | string | null;
  measure_rate_sen?: number | null;
  variants: unknown;
  remark: string | null;
  discount_sen: number | null;
};

export function canonicalJson(o: unknown): string {
  if (o == null) return 'null';
  if (typeof o !== 'object') return JSON.stringify(o);
  if (Array.isArray(o)) return `[${o.map(canonicalJson).join(',')}]`;
  const rec = o as Record<string, unknown>;
  return `{${Object.keys(rec).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`;
}

export function variantsForCompare(v: unknown): string {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) return canonicalJson(v ?? null);
  const rest: Record<string, unknown> = { ...(v as Record<string, unknown>) };
  delete rest.remark;
  return Object.keys(rest).length === 0 ? 'null' : canonicalJson(rest);
}

const measureMoved = (l: NoopCheckLine, cur: StoredLine): boolean =>
  l.newMeasure != null && l.newMeasure !== '' && Number(l.newMeasure) !== Number(cur.measure ?? NaN);

const storedPrice = (l: NoopCheckLine, cur: StoredLine): number =>
  Math.round(Number(l.newMeasure != null && cur.measure != null ? cur.measure_rate_sen ?? cur.unit_price_sen ?? 0 : cur.unit_price_sen ?? 0));

export function amendmentLineIsNoop(l: NoopCheckLine, cur: StoredLine): boolean {
  const type = String(l.changeType ?? '').toUpperCase();
  if (type === 'ADD' || type === 'REMOVE') return false;
  if (l.newItemCode != null && l.newItemCode.trim() !== (cur.item_code ?? '').trim()) return false;
  if (measureMoved(l, cur)) return false;
  if (l.newQty != null && Number(l.newQty) !== Number(cur.qty ?? 1)) return false;
  if (l.newUnitPriceSen != null && Math.round(Number(l.newUnitPriceSen)) !== storedPrice(l, cur)) return false;
  if (l.newRemark != null && l.newRemark.trim() !== (cur.remark ?? '').trim()) return false;
  if (l.newDiscountSen != null && Math.round(Number(l.newDiscountSen)) !== Math.round(Number(cur.discount_sen ?? 0))) return false;
  if (l.newVariants != null && variantsForCompare(l.newVariants) !== variantsForCompare(cur.variants)) return false;
  return true;
}

/** True when the ONLY value this line moves is the sell price and/or discount —
 *  SKU / quantity / colour-fabric / remark all still equal the stored line. This
 *  is the price-lane carve-out signal (shared/amendment-lane.ts PRICE lane): a
 *  price-only change on a 2990 product line signs with Finance, not the
 *  Purchaser. It uses the SAME field-by-field comparison as amendmentLineIsNoop,
 *  so the two can never disagree about what "changed"; a no-op line (nothing
 *  moved) is not price-only. ADD / REMOVE are whole-line changes, never
 *  price-only. */
export function amendmentLinePriceOnly(l: NoopCheckLine, cur: StoredLine): boolean {
  const type = String(l.changeType ?? '').toUpperCase();
  if (type === 'ADD' || type === 'REMOVE') return false;
  const priceMoved =
    (l.newUnitPriceSen != null && Math.round(Number(l.newUnitPriceSen)) !== storedPrice(l, cur))
    || (l.newDiscountSen != null && Math.round(Number(l.newDiscountSen)) !== Math.round(Number(cur.discount_sen ?? 0)));
  if (!priceMoved) return false;
  const nonPriceMoved =
    (l.newItemCode != null && l.newItemCode.trim() !== (cur.item_code ?? '').trim())
    || measureMoved(l, cur)
    || (l.newQty != null && Number(l.newQty) !== Number(cur.qty ?? 1))
    || (l.newRemark != null && l.newRemark.trim() !== (cur.remark ?? '').trim())
    || (l.newVariants != null && variantsForCompare(l.newVariants) !== variantsForCompare(cur.variants));
  return !nonPriceMoved;
}

export async function dropNoopAmendmentLines<L extends NoopCheckLine>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped at every call site in this tree.
  sb: any,
  docNo: string,
  lines: L[],
): Promise<{ kept: L[]; dropped: L[] } | null> {
  const ids = [...new Set(lines
    .map((l) => l.salesOrderItemId)
    .filter((x): x is string => typeof x === 'string' && x.length > 0))];
  if (ids.length === 0) return { kept: [...lines], dropped: [] };
  const { data, error } = await sb.from('mfg_sales_order_items')
    .select('id, item_code, qty, unit_price_sen, variants, remark, discount_sen, measure, measure_rate_sen')
    .eq('doc_no', docNo).in('id', ids);
  if (error) return null;
  const byId = new Map<string, StoredLine>();
  for (const r of (data ?? []) as StoredLine[]) byId.set(r.id, r);
  const kept: L[] = [];
  const dropped: L[] = [];
  for (const l of lines) {
    const cur = l.salesOrderItemId ? byId.get(l.salesOrderItemId) : undefined;
    if (cur && amendmentLineIsNoop(l, cur)) dropped.push(l);
    else kept.push(l);
  }
  return { kept, dropped };
}
