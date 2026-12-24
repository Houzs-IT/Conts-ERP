export interface BucketLine {
  id: string;
  qty: number;
}

export interface AllocatedCost {
  lineCostSen: number;
  unitCostSen: number;
}

/**
 * Split `netCostSen` across `lines` in proportion to qty.
 *
 * Guarantees, in this order of priority:
 *   1. the shares sum EXACTLY to `netCostSen` — never more, never less;
 *   2. every share is a whole number of sen;
 *   3. each share is as close to its proportional value as (1) and (2) allow.
 *
 * A bucket with no positive quantity allocates nothing: there is no basis to
 * split on, and inventing one would put cost on a line that took no stock.
 */
export function allocateBucketCost(
  lines: readonly BucketLine[],
  netCostSen: number,
): Map<string, AllocatedCost> {
  const out = new Map<string, AllocatedCost>();
  const positive = lines.filter((l) => Number(l.qty) > 0);
  const totalQty = positive.reduce((s, l) => s + Number(l.qty), 0);

  if (totalQty <= 0) {
    for (const l of lines) out.set(l.id, { lineCostSen: 0, unitCostSen: 0 });
    return out;
  }

  let allocated = 0;
  const lastId = positive[positive.length - 1]!.id;
  for (const l of positive) {
    const qty = Number(l.qty);
    const share = l.id === lastId
      ? netCostSen - allocated
      : Math.round((netCostSen * qty) / totalQty);
    if (l.id !== lastId) allocated += share;
    out.set(l.id, { lineCostSen: share, unitCostSen: Math.round(share / qty) });
  }
  for (const l of lines) {
    if (!out.has(l.id)) out.set(l.id, { lineCostSen: 0, unitCostSen: 0 });
  }
  return out;
}

/**
 * Group `items` by bucket and allocate each bucket's booked cost across them.
 *
 * A line whose bucket has no booked outflow is ABSENT from the result, not zero
 * — the caller leaves those alone rather than restamping them to nothing, which
 * is the behaviour the DO restamp loop already had and must keep.
 */
export function allocateAcrossBuckets<T extends { id: string; qty?: unknown }>(
  items: readonly T[],
  buckets: ReadonlyMap<string, { net_qty: number; net_cost: number }>,
  keyOf: (item: T) => string,
): Map<string, AllocatedCost> {
  const byBucket = new Map<string, BucketLine[]>();
  for (const it of items) {
    const b = buckets.get(keyOf(it));
    if (!b || b.net_qty <= 0) continue;
    const list = byBucket.get(keyOf(it)) ?? [];
    list.push({ id: it.id, qty: Number(it.qty ?? 0) });
    byBucket.set(keyOf(it), list);
  }
  const out = new Map<string, AllocatedCost>();
  for (const [key, lines] of byBucket) {
    for (const [id, v] of allocateBucketCost(lines, buckets.get(key)!.net_cost)) out.set(id, v);
  }
  return out;
}
