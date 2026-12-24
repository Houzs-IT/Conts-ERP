export type CountQueryResult = {
  count?: number | null;
  error?: { message?: string | null } | null;
};

export type StatusCountsRead<K extends string> =
  | { ok: true; counts: Record<K, number> }
  | { ok: false; reason: string };

export function readStatusCounts<K extends string>(
  results: Record<K, CountQueryResult>,
): StatusCountsRead<K> {
  const counts = {} as Record<K, number>;
  for (const key of Object.keys(results) as K[]) {
    const res = results[key];
    const err = res.error;
    if (err) {
      return { ok: false, reason: `${key} count failed: ${err.message || 'unknown error'}` };
    }
    const n = res.count;
    if (typeof n !== 'number' || !Number.isFinite(n)) {
      return { ok: false, reason: `${key} count returned no value` };
    }
    counts[key] = n;
  }
  return { ok: true, counts };
}

export type StatusTally =
  | { ok: true; byStatus: Record<string, number> }
  | { ok: false; reason: string };

export function tallyStatusRows<T extends { status?: string | null }>(
  res: { data: T[] | null | undefined; error?: { message?: string | null } | null },
  weight: (row: T) => number,
): StatusTally {
  if (res.error) return { ok: false, reason: res.error.message || 'unknown error' };
  if (res.data === null || res.data === undefined) {
    return { ok: false, reason: 'status rows returned no value' };
  }
  const byStatus: Record<string, number> = {};
  for (const row of res.data) {
    const key = String(row.status ?? '').toUpperCase() || 'UNKNOWN';
    byStatus[key] = (byStatus[key] ?? 0) + weight(row);
  }
  return { ok: true, byStatus };
}
