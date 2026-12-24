import { splitAmendmentByLane, type LaneSplit, type AmendmentLane } from '../shared/amendment-lane';
import { catalogCategoriesByCode } from './validate-item-codes';
import { amendmentLinePriceOnly, type NoopCheckLine, type StoredLine } from './amendment-noop-lines';

export type LaneResolvableLine = NoopCheckLine;

type StoredLineRow = StoredLine & { item_group: string | null };

export async function resolveAmendmentLaneSplit<L extends LaneResolvableLine>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped at every call site in this tree.
  sb: any,
  docNo: string,
  companyId: number | null | undefined,
  headerChanges: Record<string, string | null>,
  lines: L[],
  /** True only on a PRICE_LANE_COMPANY_CODES company. Required so the
   *  price carve-out is never a silent default — the caller reads the ACTIVE
   *  company code and decides. */
  priceLaneEnabled: boolean,
): Promise<LaneSplit<L> | null> {
  const referencedIds = [...new Set(lines
    .map((l) => l.salesOrderItemId)
    .filter((x): x is string => typeof x === 'string' && x.length > 0))];
  const storedById = new Map<string, StoredLineRow>();
  if (referencedIds.length > 0) {
    const { data, error } = await sb.from('mfg_sales_order_items')
      .select('id, item_code, item_group, qty, unit_price_sen, variants, remark, discount_sen')
      .eq('doc_no', docNo).in('id', referencedIds);
    if (error) return null;
    for (const r of (data ?? []) as StoredLineRow[]) storedById.set(r.id, r);
  }
  const addedCategory = await catalogCategoriesByCode(
    sb, lines.filter((l) => !l.salesOrderItemId).map((l) => l.newItemCode), companyId,
  );
  if (!addedCategory) return null;
  return splitAmendmentByLane(
    headerChanges,
    lines,
    (l) => {
      if (l.salesOrderItemId) {
        const stored = storedById.get(l.salesOrderItemId);
        return stored ? { itemCode: stored.item_code, itemGroup: stored.item_group } : {};
      }
      return { itemCode: l.newItemCode, category: addedCategory.get((l.newItemCode ?? '').trim()) ?? null };
    },
    (l) => {
      const stored = l.salesOrderItemId ? storedById.get(l.salesOrderItemId) : undefined;
      return stored ? amendmentLinePriceOnly(l, stored) : false;
    },
    priceLaneEnabled,
  );
}

export type LaneSplitSummary = {
  lanes: AmendmentLane[];
  perLane: Record<AmendmentLane, { lineCount: number; headerKeys: string[] }>;
};

export function summarizeLaneSplit<L>(split: LaneSplit<L>): LaneSplitSummary {
  const one = (lane: AmendmentLane) => ({
    lineCount: split.perLane[lane].lines.length,
    headerKeys: [...split.perLane[lane].headerKeys],
  });
  return { lanes: [...split.lanes], perLane: { LINES: one('LINES'), DELIVERY: one('DELIVERY'), PRICE: one('PRICE') } };
}
