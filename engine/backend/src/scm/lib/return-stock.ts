/* A return and its stock are saved together or not at all (Houzs #5639). Before, a return could read as received,
   returned or cancelled while its goods had not moved. */
import type { reverseMovementsCore, writeMovements } from './inventory-movements';
import { ReadFailedError } from './read-failure';
import { STOCK_TX_ROLLED_BACK, type StockTx } from './stock-post-tx';

type Db = Parameters<typeof writeMovements>[0];
type StatusRow = { id: string; status: string };
type StatusWrite = { data: StatusRow | null; error: { message: string } | null };

export type ReturnCancelOutcome<T> =
  | { ok: true; data: StatusRow; moved: T }
  | { ok: false; reason: 'status_not_written' }
  | { ok: false; reason: string; detail?: string };

/** Marks a return cancelled and moves its stock back, in one transaction. `status_not_written`: somebody else moved it first. */
export function cancelReturnAtomically<T>(
  tx: StockTx,
  writeStatus: (db: Db) => PromiseLike<StatusWrite>,
  moveStock: (db: Db) => Promise<{ ok: true; moved: T } | { ok: false; reason?: string }>,
): Promise<ReturnCancelOutcome<T>> {
  return tx(async (db): Promise<ReturnCancelOutcome<T>> => {
    const { data, error } = await writeStatus(db);
    if (error) return { ok: false, reason: STOCK_TX_ROLLED_BACK, detail: error.message };
    if (!data) return { ok: false, reason: 'status_not_written' };
    try {
      const stock = await moveStock(db);
      return stock.ok ? { ok: true, data, moved: stock.moved } : { ok: false, reason: STOCK_TX_ROLLED_BACK, detail: stock.reason };
    } catch (e) {
      if (e instanceof ReadFailedError) return { ok: false, reason: STOCK_TX_ROLLED_BACK, detail: e.message };
      throw e;
    }
  });
}

/** The stock half of a supplier return's cancel, for `cancelReturnAtomically`. */
export const reversalAsMove = (rev: Awaited<ReturnType<typeof reverseMovementsCore>>) =>
  rev.ok
    ? { ok: true as const, moved: rev }
    : { ok: false as const, reason: rev.reason ?? `${rev.failed} of ${rev.failed + rev.reversed} stock lines could not be put back` };

export const cancelReturnRefusal = (detail?: string) => ({
  error: STOCK_TX_ROLLED_BACK,
  message: 'Nothing was cancelled: the return and its stock are saved together, and one of them could not be saved. Please try again.',
  ...(detail ? { reason: detail } : {}),
});

const RETURNS = {
  delivery: { header: 'delivery_returns', lines: 'delivery_return_items', key: 'delivery_return_id', source: 'DR' },
  purchase: { header: 'purchase_returns', lines: 'purchase_return_items', key: 'purchase_return_id', source: 'PURCHASE_RETURN' },
} as const;

/** Takes a return just created back out because its stock did not move. A write that answered an error may still have
 *  landed, so it is removed only once the stock ledger was read and holds nothing for it. */
export async function undoUnstockedReturn(sb: Db, kind: keyof typeof RETURNS, id: string, docNo: string, errors: readonly string[]) {
  const t = RETURNS[kind];
  const { data: moved, error: readErr } = await sb.from('inventory_movements')
    .select('id').eq('source_doc_type', t.source).eq('source_doc_id', id).limit(1);
  let undone = false;
  if (!readErr && (moved ?? []).length === 0) {
    const { error: lineErr } = await sb.from(t.lines).delete().eq(t.key, id);
    const { error: headErr } = lineErr ? { error: lineErr } : await sb.from(t.header).delete().eq('id', id);
    undone = !headErr;
  }
  if (!undone) console.error('[return-stock] could not take the return back out:', docNo, readErr);
  return {
    undone,
    body: {
      error: STOCK_TX_ROLLED_BACK,
      message: undone
        ? 'The return was not saved: its stock could not be moved. Please try again.'
        : `${docNo} was saved, but its stock could not be confirmed. Open it and check its stock before raising another return.`,
      reason: errors.join('; '),
      ...(undone ? {} : { id, returnNumber: docNo }),
    },
  };
}
