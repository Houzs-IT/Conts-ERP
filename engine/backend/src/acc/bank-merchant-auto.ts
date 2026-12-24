export type AgreedShare = { batchId: number; amountSen: number };

export type AgreedLine = {
  id: number;
  amountSen: number;
  kind: string;
  matchedBatchId: number | null;
  split: AgreedShare[] | null;
  byAdvice: boolean;
  qr: { ready: boolean; jeNos: string[] } | null;
};

export type AgreedBatch = { id: number; outstandingSen: number };

export type AgreedAction =
  | { kind: 'qr'; lineId: number; jeNos: string[] }
  | { kind: 'payout'; lineId: number; allocations: AgreedShare[] };

/** The credits the merchant side already accounts for, in the order given. A
    report is paid by one credit here, and an entry claimed by one: a second
    credit that would take either is left for a person. */
export function merchantAgreedActions(lines: readonly AgreedLine[], batches: readonly AgreedBatch[]): AgreedAction[] {
  const batchOf = new Map(batches.map((b) => [b.id, b]));
  const paidBatches = new Set<number>();
  const usedEntries = new Set<string>();
  const out: AgreedAction[] = [];
  for (const l of lines) {
    if (!(l.amountSen > 0)) continue;
    if (l.kind === 'QR') {
      const jeNos = l.qr?.ready ? [...new Set(l.qr.jeNos)] : [];
      if (jeNos.length === 0 || jeNos.some((n) => usedEntries.has(n))) continue;
      for (const n of jeNos) usedEntries.add(n);
      out.push({ kind: 'qr', lineId: l.id, jeNos });
      continue;
    }
    const shares = payoutShares(l, batchOf);
    if (!shares || shares.some((s) => paidBatches.has(s.batchId))) continue;
    for (const s of shares) paidBatches.add(s.batchId);
    out.push({ kind: 'payout', lineId: l.id, allocations: shares });
  }
  return out;
}

function payoutShares(l: AgreedLine, batchOf: ReadonlyMap<number, AgreedBatch>): AgreedShare[] | null {
  const split = l.split ?? [];
  if (l.kind === 'PAYOUT' && l.matchedBatchId != null && split.length === 0) {
    const b = batchOf.get(l.matchedBatchId);
    return b && b.outstandingSen === l.amountSen ? [{ batchId: b.id, amountSen: l.amountSen }] : null;
  }
  if (l.kind === 'PAYOUT_SPLIT' && l.byAdvice && split.length > 1) {
    const exact = split.every((s) => batchOf.get(s.batchId)?.outstandingSen === s.amountSen);
    const distinct = new Set(split.map((s) => s.batchId)).size === split.length;
    const total = split.reduce((sum, s) => sum + s.amountSen, 0);
    return exact && distinct && total === l.amountSen ? split.map((s) => ({ ...s })) : null;
  }
  return null;
}
