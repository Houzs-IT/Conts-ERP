export const GRN_RECEIVABLE_PO_STATUSES = ['submitted', 'partially_received'] as const;

function norm(status: string | null | undefined): string {
  return String(status ?? '').trim().toLowerCase();
}

export function poConfirmBlockReason(status: string | null | undefined): string | null {
  const s = norm(status);
  if (s === 'draft') return null;
  if (s === 'submitted' || s === 'partially_received') {
    return 'This purchase order is already confirmed and live with the supplier.';
  }
  if (s === 'received') {
    return 'This purchase order is marked fully received, so confirming no longer applies to it.';
  }
  if (s === 'cancelled') {
    return 'This purchase order was cancelled. Reopen it to make it live again.';
  }
  return 'Only a draft purchase order can be confirmed.';
}

export function grnTransferBlockReason(status: string | null | undefined): string | null {
  const s = norm(status);
  if ((GRN_RECEIVABLE_PO_STATUSES as readonly string[]).includes(s)) return null;
  if (s === 'draft') {
    return 'Confirm this purchase order first — goods can only be received against a confirmed PO.';
  }
  if (s === 'received') {
    return 'This purchase order is marked fully received, so no further goods can be received against it.';
  }
  if (s === 'cancelled') {
    return 'This purchase order was cancelled, so no goods can be received against it.';
  }
  return 'Goods can only be received against a confirmed purchase order.';
}
