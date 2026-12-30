// Which stock comes back when a line of a shipped delivery order is deleted or lowered.
// Ported from Houzs (lib/do-resync-return.ts, #6787). Used by resyncInventoryForDo.

export const DO_RETURN_NOTES = 'Resync: line qty reduced / line deleted (shipped DO).';
export const DO_RAISE_NOTES = 'Resync: line qty increased / line added (shipped DO).';

const DO_LINE_TAG = /\[DO line ([^\]]+)\]/;
/** A movement's note, naming the DO line whose edit caused it. */
export const noteForDoLine = (note: string, doLineId: string | null): string => (doLineId ? `${note} [DO line ${doLineId}]` : note);
const doLineOf = (notes: string | null | undefined): string | null => DO_LINE_TAG.exec(notes ?? '')?.[1] ?? null;

export type DoStockMove = {
  movement_type: string; batch_no?: string | null; qty: number | null; correction_seq?: number | null; created_at?: string | null; notes?: string | null;
};
export type LineHolding = { id: string; qty: number; created_at?: string | null };

/** Which batches a return comes off when no line of the DO names one any more. A
 *  raise names its line, so a line that was not edited keeps the units it was raised
 *  by. Beyond those, each remaining line keeps the OLDEST units that left since it
 *  was added (a raise ships after the line's own units, and a line cannot hold a unit
 *  that left before it existed), never one raised for another line. What no line keeps
 *  goes back. fn_return_do_units_at_cost matches the batch exactly. */
export function splitReturnByBatch(
  moves: readonly DoStockMove[], lines: readonly LineHolding[], qty: number, editedLineId: string | null,
): Array<{ batch_no: string | null; qty: number }> {
  const at = (v: string | null | undefined, missing: number) => (v ? new Date(v).getTime() : missing);
  const oldestFirst = [...moves].sort((a, b) => Number(a.correction_seq ?? 0) - Number(b.correction_seq ?? 0));
  const held = oldestFirst.filter((m) => m.movement_type === 'OUT')
    .map((m) => ({ batch: m.batch_no ?? '', left: at(m.created_at, Infinity), qty: Number(m.qty ?? 0), raisedFor: doLineOf(m.notes) }));
  const take = (from: typeof held, want: number): number => {
    let need = want;
    for (const h of from) {
      const n = Math.max(0, Math.min(need, h.qty));
      h.qty -= n;
      need -= n;
    }
    return want - need;
  };
  for (const m of oldestFirst) {
    if (m.movement_type !== 'IN') continue;
    const line = doLineOf(m.notes);
    const newestOfBatch = held.filter((h) => h.batch === (m.batch_no ?? '')).reverse();
    const back = Number(m.qty ?? 0);
    take(newestOfBatch, back - take(newestOfBatch.filter((h) => line !== null && h.raisedFor === line), back));
  }
  let toKeep = held.reduce((sum, h) => sum + h.qty, 0) - qty;
  const newestLineFirst = lines.map((l) => ({ id: l.id, need: l.qty, added: at(l.created_at, 0) })).sort((a, b) => b.added - a.added);
  const keep = (l: (typeof newestLineFirst)[number], from: typeof held) => {
    const n = take(from, Math.min(l.need, toKeep));
    l.need -= n;
    toKeep -= n;
  };
  for (const l of newestLineFirst) if (l.id !== editedLineId) keep(l, held.filter((h) => h.raisedFor === l.id));
  for (const l of newestLineFirst) keep(l, held.filter((h) => h.left >= l.added && (h.raisedFor === null || h.raisedFor === l.id)));
  take(held, toKeep);
  const out = new Map<string, number>();
  for (const h of held) if (h.qty > 0) out.set(h.batch, (out.get(h.batch) ?? 0) + h.qty);
  return [...out].map(([batch, n]) => ({ batch_no: batch || null, qty: n }));
}
