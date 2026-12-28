export type PoLockHeader = { status: string | null; has_children: boolean | null };
export type GrnLockHeader = { status: string | null; has_children: boolean | null };
export type PiLockHeader = { status: string | null; paid_sen: number | null };
export type SiLockHeader = { status: string | null };

const up = (s: string | null): string => (s ?? '').toUpperCase();

export function purchaseOrderLinesLocked(po: PoLockHeader): boolean {
  const s = up(po.status);
  const isEditableStatus = s === 'DRAFT' || s === 'SUBMITTED' || s === 'PARTIALLY_RECEIVED';
  return !isEditableStatus || Boolean(po.has_children);
}

/**
 * GOODS RECEIPT. DRAFT is editable (the line endpoints write a draft without
 * moving stock); POSTED is editable until a purchase invoice or return hangs off
 * it; CANCELLED / CLOSED lock. (Moved from GoodsReceivedDetail.tsx.)
 */
export function goodsReceiptLinesLocked(grn: GrnLockHeader): boolean {
  const s = up(grn.status);
  return !(s === 'DRAFT' || (s === 'POSTED' && !grn.has_children));
}

export function purchaseInvoiceLinesLocked(pi: PiLockHeader): boolean {
  return up(pi.status) === 'CANCELLED' || (pi.paid_sen ?? 0) > 0;
}

/**
 * SALES INVOICE. Lines open on a DRAFT only. Once issued, adding a line raises
 * what the customer owes and void+reposts the GL while the PDF in their hand
 * does not change; CANCELLED is refused too. Mirrors `POST /sales-invoices/:id/items`.
 * (Moved from SalesInvoiceDetailV2.tsx's `siIsDraft`.)
 */
export function salesInvoiceLinesOpen(si: SiLockHeader): boolean {
  return up(si.status) === 'DRAFT';
}
