import type { PoStatus } from './suppliers-queries';
import { humaniseStatusKey } from './status-pill';

export const PO_STATUS_LABEL: Record<PoStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  PARTIALLY_RECEIVED: 'Partially received',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
};

export function poStatusLabel(status: PoStatus): string {
  return PO_STATUS_LABEL[status] ?? humaniseStatusKey(status);
}

export function poDisplayNumber(
  poNumber: string | null | undefined,
  revision: number | string | null | undefined,
): string {
  const base = String(poNumber ?? '');
  const rev = Number(revision ?? 1);
  return Number.isFinite(rev) && rev > 1 ? `${base}_R${rev - 1}` : base;
}
