import { expect, test } from 'vitest';
import { fakeSb } from './fake-postgrest';
import { drainStockAllocationRecomputeWithClient } from './stock-allocation-job';
import { enqueueStockAllocationRecompute } from './stock-allocation-queue';

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const queue = (row: Record<string, unknown>) => fakeSb({ stock_allocation_recompute_queue: [{ job_key: 'GLOBAL', request_token: 't0', requested_at: ago(300_000), attempts: 0, deferrals: 3, state: 'PENDING', locked_by: null, locked_until: null, ...row }] });
const done = async () => ({ ok: true, linesFlipped: 0, ordersAdvanced: 0, ordersRegressed: 0 });

test('a new save runs its sweep now, also when an older request was backing off', async () => {
  const sb = queue({ next_attempt_at: new Date(Date.now() + 200_000).toISOString() });
  expect(await drainStockAllocationRecomputeWithClient(sb, done)).toMatchObject({ reason: 'backoff_not_due' });
  await enqueueStockAllocationRecompute(sb, 'save');
  expect(sb.tables.stock_allocation_recompute_queue![0]!.next_attempt_at).toBeNull();
});

test('a claim is held for a minute, so a sweep stopped halfway does not hold up the saves behind it', async () => {
  const sb = queue({ next_attempt_at: null });
  let until = 0;
  await drainStockAllocationRecomputeWithClient(sb, async () => { until = Date.parse(String(sb.tables.stock_allocation_recompute_queue![0]!.locked_until)); return done(); });
  expect(until - Date.now()).toBeGreaterThan(50_000);
  expect(until - Date.now()).toBeLessThanOrEqual(60_000);
});
