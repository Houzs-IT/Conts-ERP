import type { HinlimStockRow } from './hinlim-api';

export type HinlimStockSnapshot = { rows: HinlimStockRow[]; fetchedAt: string };

export type SnapshotAction = 'serve' | 'serveAndRefresh' | 'fetch';

export const SNAPSHOT_FRESH_FOR_MS = 15 * 60_000;
export const MIN_REFRESH_GAP_MS = 60_000;

const snapshotAgeMs = (snapshot: HinlimStockSnapshot, nowMs: number): number => nowMs - Date.parse(snapshot.fetchedAt);

export function pickSnapshotAction(cachedSnapshot: HinlimStockSnapshot | null, isRefreshAsked: boolean, nowMs: number): SnapshotAction {
  if (!cachedSnapshot) return 'fetch';
  const ageMs = snapshotAgeMs(cachedSnapshot, nowMs);
  if (isRefreshAsked) return ageMs < MIN_REFRESH_GAP_MS ? 'serve' : 'fetch';
  return ageMs < SNAPSHOT_FRESH_FOR_MS ? 'serve' : 'serveAndRefresh';
}
