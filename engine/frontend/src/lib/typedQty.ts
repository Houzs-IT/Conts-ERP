/* The owner's rule for a typed number (26 Dec 2026): what the person typed stands. It is never changed quietly; it is
   kept, shown red with the reason, and the save waits until it is fixed. Goods receipts and purchase invoices count
   whole pieces (qty is a whole number through PO, receipt, invoice and stock: the decimal-qty rule). */

/** Why a quantity typed on a goods receipt line cannot be saved, or null. `left` is what the PO line still has to
    receive (null on a line with no PO). Experience walk W3-22 / W3-23: 20 on a line of 12 became 12 and posted; 5.5
    became 5. */
export function receiveQtyProblem(qty: number, left: number | null): string | null {
  if (!Number.isInteger(qty)) return 'Whole numbers only: a goods receipt counts pieces.';
  if (left != null && qty > left) return `Only ${left} left to receive on this PO.`;
  return null;
}

/** Why a quantity typed to bill a goods-receipt line cannot be saved, or null (experience walk W3-27). */
export function billQtyProblem(qty: number, left: number | null): string | null {
  if (!Number.isInteger(qty)) return 'Whole numbers only: an invoice line counts pieces.';
  if (left != null && qty > left) return `Only ${left} left to bill on this goods receipt line.`;
  return null;
}
