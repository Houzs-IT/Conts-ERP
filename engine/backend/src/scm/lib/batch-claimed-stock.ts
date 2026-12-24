export type ClaimedDemandLine = {
  soItemId: string;
  bucketKey: string;
  allocatedBatchNo: string | null;
  remainingQty: number;
};

export type BatchClaims = {
  qtyByLine: Map<string, number>;
  qtyByBucket: Map<string, number>;
};

export function collectBatchClaims(lines: ClaimedDemandLine[]): BatchClaims {
  const qtyByLine = new Map<string, number>();
  const qtyByBucket = new Map<string, number>();
  for (const l of lines) {
    if (!l.allocatedBatchNo) continue;
    const qty = Number(l.remainingQty ?? 0);
    if (qty <= 0) continue;
    qtyByLine.set(l.soItemId, (qtyByLine.get(l.soItemId) ?? 0) + qty);
    qtyByBucket.set(l.bucketKey, (qtyByBucket.get(l.bucketKey) ?? 0) + qty);
  }
  return { qtyByLine, qtyByBucket };
}

export type BucketStock = { reserve: number; free: number };

export function openBucketStock(onHand: number, claimedQty: number): BucketStock {
  const reserve = Math.min(Math.max(claimedQty, 0), Math.max(onHand, 0));
  return { reserve, free: onHand - reserve };
}

export function drawBucketStock(stock: BucketStock, lineClaim: number, need: number): number {
  const fromReserve = Math.max(0, Math.min(lineClaim, stock.reserve, need));
  stock.reserve -= fromReserve;
  const remainder = need - fromReserve;
  const fromFree = remainder > 0 ? Math.min(stock.free, remainder) : 0;
  stock.free -= fromFree;
  return fromReserve + fromFree;
}
