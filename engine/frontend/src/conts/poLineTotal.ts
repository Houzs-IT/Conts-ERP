// Conts only (not part of Houzs's code): a purchase order line priced from its total. chew, 17 Dec 2026: "我希望开 PO
// 或 Claim 的时候，我可以填 Qty 和 Total Amount，然后你算 per unit 的价钱可以吗？", then "先改 PO".
//
// A line stays what it is everywhere after the PO (goods received, bills, the printout, AutoCount): qty × unit price
// less its discount. Typing a total only works the price out from the qty. A price is in sen, so when the total does
// not divide by the qty the price is rounded up and the sen over go back as discount: 3 for RM 100.00 is RM 33.34 each
// less RM 0.02.

/** What a PO line carries about its price. `totalSen` is the total typed on the line, which a new qty keeps;
 *  `roundingSen` is the part of the discount that evens that total out. Neither is saved: the PO keeps the qty, the
 *  price and the discount. */
export type PricedLine = {
  qty: number;
  unitPriceSen: number;
  discountSen?: number;
  totalSen?: number | null;
  roundingSen?: number;
  priceTouched?: boolean;
};

/** A line's amount: qty × unit price less its discount, never below nothing (as the PO's own sums). */
export const lineAmountSen = (l: Pick<PricedLine, "qty" | "unitPriceSen" | "discountSen">): number =>
  Math.max(0, l.qty * l.unitPriceSen - (l.discountSen ?? 0));

/** The total the line still keeps: null once its price, discount or amount moved some other way. A line with no qty
 *  (its Qty box being typed over) keeps it for the qty to come. */
export const keptTotalSen = (l: PricedLine): number | null =>
  l.totalSen != null && (l.qty <= 0 || lineAmountSen(l) === l.totalSen) ? l.totalSen : null;

/** The sen of the discount that even out a kept total; 0 when the line keeps none. */
export const roundingOf = (l: PricedLine): number => (keptTotalSen(l) == null ? 0 : l.roundingSen ?? 0);

/** The discount typed on the line, without the sen a typed total put in it. */
const ownDiscountSen = (l: PricedLine): number => Math.max(0, (l.discountSen ?? 0) - roundingOf(l));

/** The price and discount for `qty` to come to `totalSen` with `ownDiscount` off: the price rounded up to the sen,
 *  and the sen over back as discount. */
export function priceForTotal(qty: number, totalSen: number, ownDiscount = 0): { unitPriceSen: number; discountSen: number; roundingSen: number } {
  const grossSen = totalSen + ownDiscount;
  const unitPriceSen = Math.ceil(grossSen / qty);
  const roundingSen = qty * unitPriceSen - grossSen;
  return { unitPriceSen, discountSen: ownDiscount + roundingSen, roundingSen };
}

/** A change to a line, with what follows from it for its price:
 *  - a total typed works the price out from the qty (a line with no qty takes 1);
 *  - a new qty keeps a typed total and works the price out again; with no total typed the price stays and the
 *    total follows, as before;
 *  - a price or a discount typed, or a price an item brings, leads again: the total follows.
 *  Any other change passes as it is. */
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
