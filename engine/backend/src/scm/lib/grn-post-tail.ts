/* What follows a posted goods receipt once its transaction has committed. Best effort: the goods are in stock by now, and
   each step can run again later. */
import { reconcileDropshipBatches } from './inventory-movements';
import { reconcileUncostedOuts } from './oversell-retrocost';

export type GrnPostTail = {
  grnId: string;
  grnNo: string;
  userId: string;
  /** False for goods received at the customer's unit, which never enter stock. */
  booksStock: boolean;
  /** The buckets the stock IN opened lots in; null when this post booked none. */
  booked: { buckets: Array<{ warehouse_id: string; item_code: string; variant_key: string; batch_no: string | null }>; receiptCutoffTs: string } | null;
};

type ReconcileClient = Parameters<typeof reconcileDropshipBatches>[0];

/* An arriving lot gives earlier deliveries their real cost, so those DO lines and their invoices are stamped again. */
async function restampDos(sb: ReconcileClient, doIds: string[], tag: string): Promise<void> {
  if (doIds.length === 0) return;
  try {
    const { restampDoActualCost } = await import('../routes/delivery-orders-mfg');
    const { restampSiFromDo } = await import('./recost');
    for (const doId of doIds) {
      await restampDoActualCost(sb, doId);
      try { await restampSiFromDo(sb, doId); } catch { /* best-effort */ }
    }
  } catch (e) { console.error(`[${tag}] DO restamp failed:`, e); }
}

export async function runGrnPostTail(sb: ReconcileClient, tail: GrnPostTail): Promise<void> {
  const { grnId, grnNo, userId, booked } = tail;
  if (booked) {
    /* Goods drop-shipped against this batch before it was received (mig 0057): use the new lots for what already left. */
    const dropship = await reconcileDropshipBatches(sb, booked.buckets, userId);
    await restampDos(sb, dropship.affectedDoIds, 'dropship');
    /* Deliveries that shipped short of stock (mig 0154): cost what left uncosted, only for shipments before this receipt. */
    const oversell = await reconcileUncostedOuts(
      sb,
      booked.buckets.map((m) => ({ warehouse_id: m.warehouse_id, item_code: m.item_code, variant_key: m.variant_key })),
      booked.receiptCutoffTs,
      userId,
    );
    await restampDos(sb, oversell.affectedDoIds, 'oversell');
  }
  if (!tail.booksStock) return;
  try {
    const { placeGrnLinesOnRacks } = await import('./grn-rack-sync');
    await placeGrnLinesOnRacks(sb, grnId, grnNo, userId);
  } catch (e) { console.error('[grn-rack] place failed:', e); }
  try {
    const { queueAllocationRecompute } = await import('./stock-allocation-job');
    await queueAllocationRecompute(sb, 'post-grn');
  } catch (e) { console.error('[so-allocation] post-grn failed:', e); }
}

/** A stored date as YYYY-MM-DD: the transaction client hands a date column back as a JS Date. */
export function isoDayOf(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  return typeof value === 'string' && value !== '' ? value.slice(0, 10) : null;
}
