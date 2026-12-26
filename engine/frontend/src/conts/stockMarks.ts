// Conts only: the words behind the marks on a stock figure, so a red number or a warning sign never stands on screen
// without a reason a storekeeper can read (walk W4-23: "-923" with no remark; a red sign beside "8" saying nothing).
import { fmtQty } from '@2990s/shared';

/** Under a stock figure below zero, or null when it is not. */
export function belowZeroNote(qty: number | null | undefined): string | null {
  return qty != null && Number(qty) < 0 ? 'Below zero: used before it was received.' : null;
}

/** What the warning sign beside a Stock figure means: the two stock records of this SKU give different figures. */
export function ledgerMismatchNote(byMovements: number, byLots: number): string {
  return `Two stock records disagree: the stock movements give ${fmtQty(byMovements)}, the stock lots give ${fmtQty(byLots)}. `
    + 'This row shows the stock lots. Actions > "Reconcile a SKU" settles it from the documents.';
}
