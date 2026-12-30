/* A delivery order's first ship: its status and its stock OUT commit together or not at all (Houzs #5627). Written one
   by one, a failure between them left a confirmed delivery whose goods never left stock. What to take out is worked out
   beforehand on the ordinary client; the transaction holds only the status, a check that the lines are still the ones
   that were planned, and the OUT rows, whose trigger takes the FIFO lots. */
import { STOCK_TX_ROLLED_BACK, type StockTx } from './stock-post-tx';
import { writeMovements, type MovementInput } from './inventory-movements';

type Db = Parameters<typeof writeMovements>[0];

type StatusWrite = { data: { id: string; status: string } | null; error: { message: string; code?: string } | null };

export type ShipLine = { id: string; so_item_id?: string | null; item_code: string; qty: number; variants?: unknown };

export type DoShipPlan = {
  deliveryOrderId: string;
  doNo: string;
  companyId: number | null;
  movements: MovementInput[];
  items: ShipLine[];
  lineWh: Map<string, string | null>;
};

/** `errors`: the ship could not be worked out. No plan and no errors: this delivery has no stock left to take out. */
export type DoShipPlanned = { plan: DoShipPlan | null; errors: string[] };

export type DoShipOutcome =
  | { ok: true; data: { id: string; status: string } }
  | { ok: false; reason: 'status_not_written'; write: StatusWrite }
  | { ok: false; reason: string; detail?: string };

const linesKey = (lines: readonly ShipLine[]): string =>
  lines.map((l) => JSON.stringify([l.id, l.so_item_id ?? null, l.item_code, Number(l.qty), l.variants ?? null])).sort().join('\n');

export async function shipDoAtomically(
  tx: StockTx,
  planned: DoShipPlanned,
  writeStatus: (db: Db) => PromiseLike<StatusWrite>,
): Promise<DoShipOutcome> {
  if (planned.errors.length > 0) return { ok: false, reason: STOCK_TX_ROLLED_BACK, detail: planned.errors.join('; ') };
  return tx(async (db): Promise<DoShipOutcome> => {
    let write: StatusWrite;
    try { write = await writeStatus(db); }
    catch (e) { write = { data: null, error: e as { message: string; code?: string } }; }
    if (write.error || !write.data) return { ok: false, reason: 'status_not_written', write };
    const { plan } = planned;
    if (plan) {
      const { data, error } = await db.from('delivery_order_items')
        .select('id, so_item_id, item_code, qty, variants').eq('delivery_order_id', plan.deliveryOrderId);
      if (error) return { ok: false, reason: STOCK_TX_ROLLED_BACK, detail: error.message };
      if (linesKey((data ?? []) as ShipLine[]) !== linesKey(plan.items)) {
        return { ok: false, reason: 'status_not_written', write: { data: null, error: null } };
      }
      const out = await writeMovements(db, plan.movements, plan.companyId);
      if (!out.ok) return { ok: false, reason: STOCK_TX_ROLLED_BACK, detail: `OUT ${plan.doNo}: ${out.reason ?? 'unknown'}` };
    }
    return { ok: true, data: write.data };
  });
}

/** What staff read when a confirm wrote nothing. `reason` keeps the technical part. */
export const doShipRefusal = (detail?: string) => ({
  error: STOCK_TX_ROLLED_BACK,
  message: 'Nothing was shipped: the delivery order and its stock are saved together, and one of them could not be saved. Please try again.',
  ...(detail ? { reason: detail } : {}),
});

/** A delivery order raised as confirmed is saved before its stock leaves. When the stock could not leave it goes back to
 *  Draft, over the LOADED this request wrote and nothing else, and staff are sent to it: raising it again would make a
 *  second one. */
export async function keepCreatedDoAsDraft(sb: Db, id: string, doNo: string, errors: readonly string[]) {
  const { data, error } = await sb.from('delivery_orders')
    .update({ status: 'DRAFT', updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'LOADED')
    .select('id').maybeSingle();
  const kept = !error && !!data;
  if (!kept) console.error('[do-ship] could not put the delivery order back to Draft:', doNo, error);
  return {
    id,
    doNumber: doNo,
    error: STOCK_TX_ROLLED_BACK,
    message: kept
      ? `${doNo} was saved as a Draft: its stock could not be taken out, so nothing was shipped. Open it and confirm it again.`
      : `${doNo} was saved but its stock could not be taken out, and it could not be put back to Draft. Reload it and check it before doing anything else.`,
    reason: errors.join('; '),
  };
}

export type DoUnshipOutcome<T> =
  | { ok: true; data: { id: string; status: string }; moved: T }
  | { ok: false; reason: 'status_not_written'; write: StatusWrite }
  | { ok: false; reason: string; detail?: string };

/** The way back: a shipped delivery is cancelled, or put back to Draft, with its goods back in stock, or not at all. */
export function unshipDoAtomically<T>(
  tx: StockTx,
  writeStatus: (db: Db) => PromiseLike<StatusWrite>,
  putBack: (db: Db) => Promise<{ errors: readonly string[]; moved: T }>,
): Promise<DoUnshipOutcome<T>> {
  return tx(async (db): Promise<DoUnshipOutcome<T>> => {
    let write: StatusWrite;
    try { write = await writeStatus(db); }
    catch (e) { write = { data: null, error: e as { message: string; code?: string } }; }
    if (write.error || !write.data) return { ok: false, reason: 'status_not_written', write };
    const stock = await putBack(db);
    if (stock.errors.length > 0) return { ok: false, reason: STOCK_TX_ROLLED_BACK, detail: stock.errors.join('; ') };
    return { ok: true, data: write.data, moved: stock.moved };
  });
}

export const doUnshipRefusal = (detail?: string) => ({
  error: STOCK_TX_ROLLED_BACK,
  message: 'Nothing was changed: the goods on this delivery order could not be put back into stock, so it stays as it was. Please try again.',
  ...(detail ? { reason: detail } : {}),
});
