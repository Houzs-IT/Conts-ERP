/* company-scope-file: this module WRITES NOTHING. It maps GRN lines to the
   reversing OUT rows the caller hands to `writeMovements`, and that helper
   stamps company_id on every row it inserts. There is no statement here to
   carry a predicate. */

import { computeVariantKey, isServiceLine, type VariantAttrs } from '../shared';

export type GrnCancelLine = {
  purchase_order_item_id: string | null;
  /* Nullable on purpose: this is read straight off scm.grn_items, whose column
     accepts NULL, and the `?? 0` guards below are the only thing standing
     between a null qty and a movement row. Typing it `number` because the
     caller's cast says so is what makes the linter call those guards
     redundant. */
  qty_accepted: number | null;
  item_code: string;
  material_name: string | null;
  item_group?: string | null;
  variants?: VariantAttrs | null;
};

export type GrnCancelReversalContext = {
  warehouseId: string;
  grnId: string;
  grnNumber: string;
  performedBy: string;
};

export function buildGrnCancelReversals(
  lines: readonly GrnCancelLine[],
  batchByItem: ReadonlyMap<string, string>,
  ctx: GrnCancelReversalContext,
) {
  return lines
    .filter((it) => !isServiceLine({ itemGroup: it.item_group ?? null, itemCode: it.item_code }))
    .filter((it) => (it.qty_accepted ?? 0) > 0)
    .map((it) => {
      const variant_key = computeVariantKey(it.item_group, it.variants ?? null);
      const batch_no = it.purchase_order_item_id ? (batchByItem.get(it.purchase_order_item_id) ?? null) : null;
      return {
        movement_type: 'OUT' as const,
        warehouse_id: ctx.warehouseId,
        item_code: it.item_code,
        variant_key,
        product_name: it.material_name,
        qty: it.qty_accepted ?? 0,
        source_doc_type: 'GRN' as const,
        source_doc_id: ctx.grnId,
        source_doc_no: ctx.grnNumber,
        performed_by: ctx.performedBy,
        ...(batch_no != null ? { batch_no } : {}),
        notes: 'GRN cancelled — reversing receipt',
      };
    });
}
