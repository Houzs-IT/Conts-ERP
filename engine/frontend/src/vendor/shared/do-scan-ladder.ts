import type { DoStatus } from './do-shipped-states';

function norm(status: string | null | undefined): string {
  return String(status ?? '').trim().toLowerCase();
}

export type DoScanStep = {
  status: Extract<DoStatus, 'LOADED' | 'DISPATCHED' | 'IN_TRANSIT' | 'DELIVERED'>;
  label: string;
  note: string;
};

export function doScanStep(
  status: string | null | undefined,
  onHold: boolean | null,
): DoScanStep | null {
  if (onHold === true) return null;
  switch (norm(status)) {
    case 'draft':
      return {
        status: 'LOADED',
        label: 'Confirm loading',
        note: 'This confirms the delivery order and takes the goods out of warehouse stock.',
      };
    case 'loaded':
      return {
        status: 'DISPATCHED',
        label: 'Confirm Loaded',
        note: 'Press this once every item on this delivery order is on the lorry. Stock is not touched — it left when the delivery order was confirmed.',
      };
    case 'dispatched':
      return {
        status: 'IN_TRANSIT',
        label: 'Confirm Departure',
        note: 'Press this when the lorry pulls out. Stock is not touched.',
      };
    case 'in_transit':
      return {
        status: 'DELIVERED',
        label: 'Confirm Delivered',
        note: DO_SCAN_DELIVERED_EVIDENCE_NOTE,
      };
    default:
      return null;
  }
}

export function doScanBlockReason(
  status: string | null | undefined,
  onHold: boolean | null,
): string | null {
  if (doScanStep(status, onHold)) return null;
  if (onHold === true) {
    return 'This delivery order is on hold, so it must not move. Call the office before putting anything on or off the lorry.';
  }
  const s = norm(status);
  if (s === 'cancelled') {
    return 'This delivery order is cancelled. Do not load or move these goods — call the office.';
  }
  if (s === 'signed' || s === 'delivered' || s === 'invoiced') {
    return 'Nothing left to do on this document.';
  }
  return 'This delivery order is in an unexpected state, so no next step can be offered. Please check with the office.';
}

export function doScanConfirmation(written: DoScanStep['status']): string {
  switch (written) {
    case 'LOADED':     return 'Loading confirmed. The goods are out of warehouse stock.';
    case 'DISPATCHED': return 'Recorded as loaded onto the lorry. The driver scans again when the lorry leaves.';
    case 'IN_TRANSIT': return 'Recorded as departed. Scan again at the delivery address.';
    case 'DELIVERED':  return 'Recorded as delivered.';
  }
}

export const DO_SCAN_DELIVERED_EVIDENCE_NOTE =
  'This records that the driver reported the goods as delivered. It is not a signed receipt — no customer signature, no photo and no location are captured here. Use Proof of Delivery in the Delivery app when the customer signs.';

export function doScanLadderOrder(): string[] {
  const order = ['draft'];
  let cur: string = 'DRAFT';
  for (let i = 0; i < 8; i += 1) {
    const next = doScanStep(cur, false);
    if (!next) break;
    order.push(next.status.toLowerCase());
    cur = next.status;
  }
  return order;
}

export function doScanRungIndex(status: string | null | undefined): number {
  return doScanLadderOrder().indexOf(norm(status));
}
