export type SoVerdictUnknownReason =
  | 'no-verdict-published'
  | 'verdict-stale'
  | 'verdict-read-failed';

export type SoReconcileVerdict =
  | { kind: 'clean'; measuredAt: string }
  | { kind: 'differs'; axes: string[]; measuredAt: string }
  | { kind: 'unknown'; why: SoVerdictUnknownReason };

/**
 * How old a published verdict may be before it stops being evidence.
 *
 * TWO DAYS, matching the AutoCount snapshot's own limit in
 * check-ac-erp-reconcile.mjs (MAX_SNAPSHOT_AGE_DAYS=2) — a verdict cannot be
 * fresher than the book it was measured against, so a third number here would
 * only ever be the wrong one.
 *
 * The risk being bounded is one-directional and worth naming. A document
 * REPAIRED since the run reads stale-dirty and stays shut: annoying, safe, and
 * fixed by re-running the check. A document that has BROKEN since the run
 * would read clean and open — which is the direction that costs something, and
 * is why an old verdict expires into 'unknown' instead of standing.
 */
export const VERDICT_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;

export interface SoVerdictRow {
  clean: boolean;
  axes: string[] | null;
  measured_at: string;
}

export function soVerdictFromRow(
  row: SoVerdictRow | null,
  now: number,
  maxAgeMs: number = VERDICT_MAX_AGE_MS,
): SoReconcileVerdict {
  if (row == null) return { kind: 'unknown', why: 'no-verdict-published' };

  const measured = Date.parse(row.measured_at ?? '');
  if (!Number.isFinite(measured)) return { kind: 'unknown', why: 'verdict-stale' };
  if (now - measured > maxAgeMs) return { kind: 'unknown', why: 'verdict-stale' };

  if (row.clean === true) return { kind: 'clean', measuredAt: row.measured_at };

  const axes = (row.axes ?? []).filter((a): a is string => typeof a === 'string' && a.length > 0);
  return { kind: 'differs', axes, measuredAt: row.measured_at };
}

export type SoVerdictReader = (docNo: string) => PromiseLike<{ data: unknown; error: unknown }>;

export async function readSoVerdict(
  read: SoVerdictReader,
  docNo: string,
  now: number = Date.now(),
  maxAgeMs: number = VERDICT_MAX_AGE_MS,
): Promise<SoReconcileVerdict> {
  let data: unknown;
  try {
    const res = await read(docNo);
    if (res.error) return { kind: 'unknown', why: 'verdict-read-failed' };
    data = res.data;
  } catch {
    return { kind: 'unknown', why: 'verdict-read-failed' };
  }
  if (data == null) return { kind: 'unknown', why: 'no-verdict-published' };

  const r = data as { clean?: unknown; axes?: unknown; measured_at?: unknown; measuredAt?: unknown };
  const measuredAt = r.measured_at ?? r.measuredAt;
  if (typeof measuredAt !== 'string') return { kind: 'unknown', why: 'verdict-read-failed' };

  return soVerdictFromRow(
    {
      clean: r.clean === true,
      axes: Array.isArray(r.axes) ? (r.axes as string[]) : null,
      measured_at: measuredAt,
    },
    now,
    maxAgeMs,
  );
}
