import { describe, expect, it } from 'vitest';
import { pickSnapshotAction, type HinlimStockSnapshot } from './hinlim-stock-snapshot';

const NOW_MS = Date.parse('2026-12-15T10:00:00.000Z');
const snapshotAgedMinutes = (minutes: number): HinlimStockSnapshot => ({
  rows: [],
  fetchedAt: new Date(NOW_MS - minutes * 60_000).toISOString(),
});

describe('pickSnapshotAction', () => {
  it('fetches when nothing is saved', () => {
    expect(pickSnapshotAction(null, false, NOW_MS)).toBe('fetch');
    expect(pickSnapshotAction(null, true, NOW_MS)).toBe('fetch');
  });

  it('serves a copy younger than 15 minutes as it is', () => {
    expect(pickSnapshotAction(snapshotAgedMinutes(14), false, NOW_MS)).toBe('serve');
  });

  it('serves an older copy at once and refreshes it in the background', () => {
    expect(pickSnapshotAction(snapshotAgedMinutes(16), false, NOW_MS)).toBe('serveAndRefresh');
    expect(pickSnapshotAction(snapshotAgedMinutes(23 * 60), false, NOW_MS)).toBe('serveAndRefresh');
  });

  it('refresh waits for Hin Lim unless the copy is under a minute old', () => {
    expect(pickSnapshotAction(snapshotAgedMinutes(0.5), true, NOW_MS)).toBe('serve');
    expect(pickSnapshotAction(snapshotAgedMinutes(2), true, NOW_MS)).toBe('fetch');
  });
});
