export const STOCK_BUCKETS = ['customer', 'display', 'service'] as const;
export type StockBucket = (typeof STOCK_BUCKETS)[number];

export const isStockBucket = (v: unknown): v is StockBucket =>
  typeof v === 'string' && (STOCK_BUCKETS as readonly string[]).includes(v);

export function stockBucketOf(w: { type?: string | null; stock_bucket?: string | null } | null | undefined): StockBucket {
  if (w && isStockBucket(w.stock_bucket)) return w.stock_bucket;
  const type = String(w?.type ?? '').toLowerCase();
  if (type === 'showroom' || type === 'display') return 'display';
  if (type === 'service') return 'service';
  return 'customer';
}

export const emptyBuckets = (): Record<StockBucket, number> => ({ customer: 0, display: 0, service: 0 });
