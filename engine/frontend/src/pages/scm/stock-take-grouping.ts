// ----------------------------------------------------------------------------
// stock-take-grouping — the PURE fold behind the count sheet's model view
// (phase 1, owner-approved 2026-08-08).
//
// Variant-heavy categories (sofa / bedframe) put one LINE per (item_code,
// variant_key) on the sheet, so one model easily owns a dozen rows. The model
// view collapses those to one header row per MODEL — which, on this sheet, IS
// the item_code: migration 0035/0183 made the count variant-grained UNDER a
// single code, so "CODY · 12 lines · system 3" is exactly the code's bucket
// list. Expanding shows the variant lines; "all zero" fills the group.
//
// Pure and framework-free so the fold is testable beside itself (the same
// posture as backend/src/scm/shared/*): the page hands it draft rows, it hands
// back ordered groups. It never touches React state.
// ----------------------------------------------------------------------------

import type { StockTakeLine, StockTakeLineUpdate, StockTakeOtherSize } from '../../vendor/scm/lib/stock-queries';
import { compareSizes, groupSkusByItem, stockItemReader } from '../../vendor/scm/lib/sku-items';

export type GroupableLine = {
  id: string;
  itemCode: string;
  productName: string | null;
  /* null while a blind take hides the figure from this viewer. */
  systemQty: number | null;
  /* '' = uncounted (the sheet's draft convention). */
  countedQtyInput: string;
};

export type ModelGroup<T extends GroupableLine> = {
  /* The grouping key — the product code (the model). */
  itemCode: string;
  productName: string | null;
  lines: T[];
  /* Sum of system qty across the group; null when ANY line hides it (blind) —
     a partial sum would leak the very number the blind flag withholds. */
  systemTotal: number | null;
  /* Sum of the counted entries typed so far (uncounted lines contribute 0). */
  countedTotal: number;
  countedLines: number;
};

export const parseCounted = (countedText: string): number | null => {
  if (countedText.trim() === '') return null;
  const wholeQty = Math.max(0, Math.floor(Number(countedText)));
  return Number.isFinite(wholeQty) ? wholeQty : null;
};

/**
 * Fold draft lines into model groups, preserving the incoming line order and
 * first-seen group order (the sheet is already sorted code-then-variant, so
 * groups arrive alphabetically without re-sorting here).
 */
export function groupByModel<T extends GroupableLine>(lines: readonly T[]): ModelGroup<T>[] {
  const byCode = new Map<string, ModelGroup<T>>();
  const out: ModelGroup<T>[] = [];
  for (const l of lines) {
    let g = byCode.get(l.itemCode);
    if (!g) {
      g = {
        itemCode: l.itemCode,
        productName: l.productName,
        lines: [],
        systemTotal: 0,
        countedTotal: 0,
        countedLines: 0,
      };
      byCode.set(l.itemCode, g);
      out.push(g);
    }
    g.lines.push(l);
    if (g.productName == null && l.productName != null) g.productName = l.productName;
    if (l.systemQty == null) g.systemTotal = null;
    else if (g.systemTotal != null) g.systemTotal += l.systemQty;
    const counted = parseCounted(l.countedQtyInput);
    if (counted != null) {
      g.countedTotal += counted;
      g.countedLines += 1;
    }
  }
  return out;
}

export type LineDraft = GroupableLine & {
  source: StockTakeLine;
  variantLabel: string | null;
  notes: string;
  origCountedQty: number | null;
  origNotes: string;
  countedBy: string | null;
  countedAt: string | null;
  estUnitCostSen: number | null;
  addedOnCount: boolean;
  rackId: string | null;
  origRackId: string | null;
};

export const toDraft = (line: StockTakeLine): LineDraft => ({
  id: line.id,
  source: line,
  itemCode: line.item_code,
  productName: line.product_name,
  variantLabel: line.variant_label,
  systemQty: line.system_qty,
  countedQtyInput: line.counted_qty == null ? '' : String(line.counted_qty),
  notes: line.notes ?? '',
  origCountedQty: line.counted_qty,
  origNotes: line.notes ?? '',
  countedBy: line.counted_by ?? null,
  countedAt: line.counted_at ?? null,
  estUnitCostSen: line.est_unit_cost_sen ?? null,
  addedOnCount: line.added_on_count === true,
  rackId: line.rack_id ?? null,
  origRackId: line.rack_id ?? null,
});

export const keepUnsavedEntries = (previous: readonly LineDraft[], serverLines: readonly StockTakeLine[]): LineDraft[] => {
  const previousById = new Map(previous.map((draft) => [draft.id, draft]));
  return serverLines.map((line) => {
    const fresh = toDraft(line);
    const earlier = previousById.get(line.id);
    if (!earlier || parseCounted(earlier.countedQtyInput) === earlier.origCountedQty) return fresh;
    return { ...fresh, countedQtyInput: earlier.countedQtyInput };
  });
};

export const changedLineUpdates = (drafts: readonly LineDraft[]): StockTakeLineUpdate[] =>
  drafts
    .filter((draft) =>
      parseCounted(draft.countedQtyInput) !== draft.origCountedQty
      || draft.notes !== draft.origNotes
      || draft.rackId !== draft.origRackId)
    .map((draft) => ({
      id: draft.id,
      countedQty: parseCounted(draft.countedQtyInput),
      notes: draft.notes.trim() ? draft.notes.trim() : null,
      ...(draft.rackId !== draft.origRackId ? { rackId: draft.rackId } : {}),
    }));

export const varianceOf = (draft: LineDraft): number | null => {
  const counted = parseCounted(draft.countedQtyInput);
  if (counted == null || draft.systemQty == null) return null;
  return counted - draft.systemQty;
};

export const valueOf = (draft: LineDraft): number | null => {
  const variance = varianceOf(draft);
  return variance == null || draft.estUnitCostSen == null ? null : variance * draft.estUnitCostSen;
};

const CONFIRM_CHANGE_LIMIT = 12;

export const describeChanges = (drafts: readonly LineDraft[]): string[] => {
  const changes = drafts.flatMap((draft) => {
    if (!varianceOf(draft)) return [];
    const productName = draft.productName ?? draft.itemCode;
    const sizeLabel = draft.source.size_label;
    const missingSizeLabel = sizeLabel && !productName.includes(sizeLabel) ? sizeLabel : null;
    const name = [productName, missingSizeLabel, draft.variantLabel].filter(Boolean).join(' · ');
    return [`${name}: ${draft.systemQty} to ${parseCounted(draft.countedQtyInput)}`];
  });
  if (changes.length <= CONFIRM_CHANGE_LIMIT) return changes;
  return [...changes.slice(0, CONFIRM_CHANGE_LIMIT), `and ${changes.length - CONFIRM_CHANGE_LIMIT} more`];
};

export type SizeCell =
  | { kind: 'line'; sizeLabel: string | null; draft: LineDraft }
  | { kind: 'missing'; sizeLabel: string | null; size: StockTakeOtherSize };

export type SheetRow =
  | { kind: 'paint'; key: string; parentCode: string; parentName: string; lines: LineDraft[]; cells: SizeCell[] }
  | { kind: 'model'; group: ModelGroup<LineDraft> };

export function groupSheet(drafts: readonly LineDraft[], otherSizes: readonly StockTakeOtherSize[]): SheetRow[] {
  const items = groupSkusByItem(drafts, {
    key: (draft) => stockItemReader.key(draft.source),
    parentCode: (draft) => stockItemReader.parentCode(draft.source),
    parentName: (draft) => stockItemReader.parentName(draft.source),
    size: (draft) => stockItemReader.size(draft.source),
  });
  return items.flatMap((item): SheetRow[] => {
    if (item.parentCode == null || item.skus.some((draft) => draft.source.variant_key)) {
      return groupByModel(item.skus).map((group) => ({ kind: 'model', group }));
    }
    const cells: SizeCell[] = [
      ...item.skus.map((draft): SizeCell => ({ kind: 'line', sizeLabel: draft.source.size_label ?? null, draft })),
      ...otherSizes
        .filter((size) => size.item_key === item.key)
        .map((size): SizeCell => ({ kind: 'missing', sizeLabel: size.size_label, size })),
    ].sort((left, right) => compareSizes(left.sizeLabel, right.sizeLabel));
    return [{
      kind: 'paint',
      key: item.key,
      parentCode: item.parentCode,
      parentName: item.parentName ?? item.parentCode,
      lines: item.skus,
      cells,
    }];
  });
}
