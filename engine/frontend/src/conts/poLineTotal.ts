// Conts only (not part of Houzs's code): a purchase order line priced from its total. chew, 17 Dec 2026: "我希望开 PO
// 或 Claim 的时候，我可以填 Qty 和 Total Amount，然后你算 per unit 的价钱可以吗？", then "先改 PO".
//
// A line stays what it is everywhere after the PO (goods received, bills, the printout, AutoCount): qty × unit price
// less its discount. Typing a total only works the price out from the qty. A price is in sen, so when the total does
// not divide by the qty the price is rounded up and the sen over go back as discount: 3 for RM 100.00 is RM 33.34 each
// less RM 0.02.

export type PricedLine = {
  qty: number;
  unitPriceSen: number;
  discountSen?: number;
  totalSen?: number | null;
  roundingSen?: number;
  priceTouched?: boolean;
};

export const lineAmountSen = (l: Pick<PricedLine, "qty" | "unitPriceSen" | "discountSen">): number =>
  Math.max(0, l.qty * l.unitPriceSen - (l.discountSen ?? 0));

export const keptTotalSen = (l: PricedLine): number | null =>
  l.totalSen != null && (l.qty <= 0 || lineAmountSen(l) === l.totalSen) ? l.totalSen : null;

export const roundingOf = (l: PricedLine): number => (keptTotalSen(l) == null ? 0 : l.roundingSen ?? 0);

const ownDiscountSen = (l: PricedLine): number => Math.max(0, (l.discountSen ?? 0) - roundingOf(l));

export function priceForTotal(qty: number, totalSen: number, ownDiscount = 0): { unitPriceSen: number; discountSen: number; roundingSen: number } {
  const grossSen = totalSen + ownDiscount;
  const unitPriceSen = Math.ceil(grossSen / qty);
  const roundingSen = qty * unitPriceSen - grossSen;
  return { unitPriceSen, discountSen: ownDiscount + roundingSen, roundingSen };
}

export function withTotal<L extends PricedLine>(line: L, patch: Partial<L>): Partial<L> {
  if (patch.totalSen != null) {
    const qty = line.qty > 0 ? line.qty : 1;
    return { ...patch, qty, ...priceForTotal(qty, patch.totalSen, ownDiscountSen(line)), priceTouched: true };
  }
  if (patch.unitPriceSen !== undefined) {
    return { discountSen: ownDiscountSen(line), ...patch, totalSen: null, roundingSen: 0 };
  }
  if (patch.discountSen !== undefined) return { ...patch, totalSen: null, roundingSen: 0 };
  if (patch.qty !== undefined) {
    const kept = keptTotalSen(line);
    if (kept == null) return { ...patch, totalSen: null, roundingSen: 0 };
    if (!(patch.qty > 0)) return patch;
    return { ...patch, ...priceForTotal(patch.qty, kept, ownDiscountSen(line)) };
  }
  return patch;
}
