export type OutLot = {
  lotId: string;
  receivedAt: string;
  qtyRemaining: number;
  unitCostSen: number;
  batchNo: string | null;
};

export type OutConsumeResult = {
  totalCostSen: number;
  unitCostSen: number;
  /** Units still uncosted after the batch consume AND the plain-FIFO fallback —
   *  a GENUINE short (no open stock for the SKU). Left for the 0154 receipt-time
   *  retro-cost path, exactly as before. */
  qtyShort: number;
  qtyConsumed: number;
  lotsAfter: OutLot[];
  usedFallback: boolean;
};

function fifo(a: OutLot, b: OutLot): number {
  if (a.receivedAt !== b.receivedAt) return a.receivedAt < b.receivedAt ? -1 : 1;
  return a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0;
}

function consume(lots: OutLot[], need: number, batchNo: string | null): { cost: number; taken: number } {
  let remaining = need;
  let cost = 0;
  let taken = 0;
  for (const lot of lots) {
    if (remaining <= 0) break;
    if (lot.qtyRemaining <= 0) continue;
    if (batchNo !== null && lot.batchNo !== batchNo) continue;
    const take = Math.min(lot.qtyRemaining, remaining);
    lot.qtyRemaining -= take;
    cost += take * lot.unitCostSen;
    taken += take;
    remaining -= take;
  }
  return { cost, taken };
}

export function planOutConsume(qty: number, batchNo: string | null, lots: OutLot[]): OutConsumeResult {
  const absQty = Math.abs(qty);
  const lotsAfter = lots.map((l) => ({ ...l })).sort(fifo);

  let cost = 0;
  let short = absQty;
  let usedFallback = false;

  if (batchNo !== null) {
    const batchPass = consume(lotsAfter, absQty, batchNo);
    cost += batchPass.cost;
    short = absQty - batchPass.taken;
    if (short > 0) {
      usedFallback = true;
      const plainPass = consume(lotsAfter, short, null);
      cost += plainPass.cost;
      short -= plainPass.taken;
    }
  } else {
    const plainPass = consume(lotsAfter, absQty, null);
    cost += plainPass.cost;
    short = absQty - plainPass.taken;
  }

  const qtyConsumed = absQty - short;
  return {
    totalCostSen: cost,
    unitCostSen: absQty > 0 ? Math.trunc(cost / absQty) : 0,
    qtyShort: short,
    qtyConsumed,
    lotsAfter,
    usedFallback,
  };
}
