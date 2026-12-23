/* A renovation contract refuses the SO amendment route: its lines change by POST /renovation/sales-orders/:docNo/line-edits,
   which raises and applies one VO. This turns the phone's line changes into that request, as the desktop's saveContractEdit
   does. Options alone are not a VO: the caller saves those on the line (saveOnly). */
export type PhoneLineChange = {
  salesOrderItemId?: string | null;
  changeType: string;
  newItemCode?: string | null;
  newQty?: number | null;
  newUnitPriceSen?: number | null;
  newVariants?: unknown;
  newRemark?: string;
};
type Snap = { id: string; item_code: string | null; qty: number | null; unit_price_sen: number | null };
export type ContractEdit = { soItemId: string; qty?: number; itemCode?: string; unitPriceSen?: number; remove?: boolean; variants?: Record<string, unknown>; remark?: string };
export type ContractAdd = { room: string; itemCode: string; qty: number; unitPriceSen: number; variants?: Record<string, unknown>; remark?: string };

export const CONTRACT_DISCOUNT_CODE = 'RENO-DISCOUNT';

/** The contract's document discount is one negative RENO-DISCOUNT row, not a contract line, so the VO takes its new
    amount on its own, always as a positive number: 0 when the row is binned, the typed amount when it is repriced or
    added as a line. Throws the sentence to show when the row is changed in a way a discount cannot be. */
export function contractDiscountSen<L extends PhoneLineChange>(lines: readonly L[], items: readonly (Snap & { cancelled?: boolean | null })[]): { discountSen?: number; discountRemark?: string; lineChanges: L[] } {
  const isLiveDiscountCode = (it: (typeof items)[number]) => it.item_code === CONTRACT_DISCOUNT_CODE && it.cancelled !== true;
  const discountRow = items.find((it) => isLiveDiscountCode(it) && (it.unit_price_sen ?? 0) < 0);
  const strayDiscountIds = new Set(items.filter((it) => isLiveDiscountCode(it) && it.id !== discountRow?.id).map((it) => it.id));
  let discountSen: number | undefined;
  let discountRemark: string | undefined;
  const lineChanges: L[] = [];
  for (const l of lines) {
    if (l.changeType === 'ADD' && l.newItemCode === CONTRACT_DISCOUNT_CODE) {
      if (discountRow) throw new Error(CONTRACT_HAS_DISCOUNT_MESSAGE);
      discountSen = Math.abs(Math.round(l.newUnitPriceSen ?? 0));
      discountRemark = l.newRemark;
      continue;
    }
    if (l.salesOrderItemId && strayDiscountIds.has(l.salesOrderItemId) && l.changeType !== 'REMOVE' && l.newUnitPriceSen != null) {
      throw new Error(STRAY_DISCOUNT_LINE_MESSAGE);
    }
    if (!discountRow || l.salesOrderItemId !== discountRow.id) { lineChanges.push(l); continue; }
    if (l.changeType === 'REMOVE') { discountSen = 0; continue; }
    const codeMoved = l.newItemCode != null && l.newItemCode !== discountRow.item_code;
    const qtyMoved = l.newQty != null && l.newQty !== discountRow.qty;
    if (codeMoved || qtyMoved) throw new Error('The discount row only takes a new amount, or the bin to remove it.');
    if (l.newUnitPriceSen == null || Math.abs(l.newUnitPriceSen) === Math.abs(discountRow.unit_price_sen ?? 0)) {
      if (l.newRemark !== undefined) lineChanges.push({ ...l, newUnitPriceSen: undefined });
      continue;
    }
    discountSen = Math.abs(Math.round(l.newUnitPriceSen));
    discountRemark = l.newRemark;
  }
  return { discountSen, discountRemark, lineChanges };
}

export const STRAY_DISCOUNT_LINE_MESSAGE = 'This RM 0 discount line is not the contract discount. Bin it and type the amount in the Discount box.';

export const CONTRACT_HAS_DISCOUNT_MESSAGE = 'This contract already has a discount. Change its amount instead of adding another discount line.';

export const DISCOUNT_LINE_NOTE = 'Contract discount: type the amount, for example 1560. The total drops by it. The bin removes it.';

export function contractLineEdits(allLines: readonly PhoneLineChange[], items: readonly Snap[]): { edits: ContractEdit[]; adds: ContractAdd[]; discountSen?: number; discountRemark?: string } {
  const { discountSen, discountRemark, lineChanges: lines } = contractDiscountSen(allLines, items);
  const byId = new Map(items.map((it) => [it.id, it]));
  const edits: ContractEdit[] = [];
  const adds: ContractAdd[] = [];
  for (const l of lines) {
    const variants = (l.newVariants ?? undefined) as Record<string, unknown> | undefined;
    if (l.changeType === 'ADD') {
      /* The phone has no room picker: the server files a line with no room under Additional works. */
      adds.push({ room: '', itemCode: l.newItemCode ?? '', qty: l.newQty ?? 1, unitPriceSen: Math.max(0, Math.round(l.newUnitPriceSen ?? 0)), variants, remark: l.newRemark });
      continue;
    }
    const it = l.salesOrderItemId ? byId.get(l.salesOrderItemId) : undefined;
    if (!it) continue;
    if (l.changeType === 'REMOVE') { edits.push({ soItemId: it.id, remove: true }); continue; }
    const e: ContractEdit = { soItemId: it.id };
    const code = l.newItemCode ?? it.item_code;
    if (code !== it.item_code) Object.assign(e, { itemCode: code, variants, remark: l.newRemark });
    if (l.newQty != null && l.newQty !== it.qty) e.qty = l.newQty;
    if (l.newUnitPriceSen != null && l.newUnitPriceSen !== it.unit_price_sen) e.unitPriceSen = Math.max(0, Math.round(l.newUnitPriceSen));
    if (e.itemCode !== undefined || e.qty !== undefined || e.unitPriceSen !== undefined) edits.push(e);
  }
  return { edits, adds, discountSen, discountRemark };
}
