/* company-scope-file: every write here targets
   scm.stock_allocation_recompute_queue by `job_key` / `locked_by` /
   `request_token`. That table carries NO company_id — mig 0083 stamped 116
   tables and left it alone, deliberately — because it is global infrastructure:
   one recompute at a time across the whole system. There is no company to scope
   to. `job_key` is the queue's own identity, not a business key two companies
   could each hold. */

import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseService } from '../../db/supabase';
import type { Env } from '../env';
import { recomputeSoStockAllocation } from './so-stock-allocation';
import { enqueueStockAllocationRecompute } from './stock-allocation-queue';
import { deferScmAfterCommit } from './pg-supabase-transaction';
import { tryGetContext } from 'hono/context-storage';

const JOB_KEY = 'GLOBAL';
const LEASE_MS = 4 * 60_000;

const MAX_ATTEMPTS = 10;
export const DEAD_LETTER_STATE = 'DEAD';
export const PENDING_STATE = 'PENDING';

const DEFER_BACKOFF_BASE_MS = 45_000;
const DEFER_BACKOFF_JITTER_MS = 60_000;
const DEFER_BACKOFF_CAP_MS = 4 * 60_000;

export function deferralBackoffMs(
  deferrals: number,
  random: () => number = Math.random,
): number {
  const grown = DEFER_BACKOFF_BASE_MS * Math.min(4, Math.max(1, deferrals));
  return Math.min(DEFER_BACKOFF_CAP_MS, grown) + Math.floor(random() * DEFER_BACKOFF_JITTER_MS);
}

type QueueRow = {
  job_key: string;
  request_token: string;
  requested_at: string;
  attempts: number;
  deferrals?: number;
  state?: string | null;
  next_attempt_at?: string | null;
};

export type AllocationDrainResult = {
  processed: boolean;
  completed: boolean;
  deferred?: boolean;
  deadLettered?: boolean;
  attempts?: number;
  reason?: string;
};

export { enqueueStockAllocationRecompute };

export async function drainStockAllocationRecomputeWithClient(
  sb: any,
  recompute: typeof recomputeSoStockAllocation = recomputeSoStockAllocation,
  random: () => number = Math.random,
): Promise<AllocationDrainResult> {
  const { data: pending, error: loadError } = await sb.from('stock_allocation_recompute_queue')
    .select('job_key, request_token, requested_at, attempts, deferrals, state, next_attempt_at')
    .eq('job_key', JOB_KEY)
    .maybeSingle();
  if (loadError) return { processed: false, completed: false, reason: loadError.message };
  if (!pending) return { processed: false, completed: true };

  const row = pending as QueueRow;
  const attempts = Number(row.attempts ?? 0);

  if (row.state === DEAD_LETTER_STATE) {
    return {
      processed: false,
      completed: false,
      deadLettered: true,
      attempts,
      reason: `dead_letter: stock allocation recompute failed ${attempts} times and is parked for IT`,
    };
  }

  const dueAt = row.next_attempt_at ? Date.parse(row.next_attempt_at) : NaN;
  if (Number.isFinite(dueAt) && dueAt > Date.now()) {
    return { processed: false, completed: false, deferred: true, attempts, reason: 'backoff_not_due' };
  }

  const token = crypto.randomUUID();
  const now = new Date().toISOString();
  const lockedUntil = new Date(Date.now() + LEASE_MS).toISOString();
  const { data: claimed, error: claimError } = await sb.from('stock_allocation_recompute_queue')
    .update({ locked_by: token, locked_until: lockedUntil })
    .eq('job_key', JOB_KEY)
    .eq('request_token', row.request_token)
    .or(`locked_by.is.null,locked_until.lt.${now}`)
    .select('job_key')
    .maybeSingle();
  if (claimError) return { processed: false, completed: false, reason: claimError.message };
  if (!claimed) return { processed: false, completed: false, deferred: true, reason: 'job_already_claimed' };

  let failure: string | null = null;
  let softDefer: string | null = null;
  try {
    const result = await recompute(sb);
    if (!result.ok) failure = result.reason ?? 'stock allocation returned ok=false';
    else if (result.reason === 'another_recompute_in_progress') softDefer = result.reason;
    else if (result.deferredDocNos && result.deferredDocNos.length > 0) {
      softDefer = `headers_leased:${result.deferredDocNos.join(',')}`;
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }

  if (softDefer) {
    const deferrals = Number(row.deferrals ?? 0) + 1;
    const { error } = await sb.from('stock_allocation_recompute_queue').update({
      deferrals,
      last_error: softDefer,
      next_attempt_at: new Date(Date.now() + deferralBackoffMs(deferrals, random)).toISOString(),
      locked_by: null,
      locked_until: null,
    }).eq('job_key', JOB_KEY).eq('locked_by', token);
    return {
      processed: true,
      completed: false,
      deferred: true,
      attempts,
      reason: error ? `${softDefer}; queue release failed: ${error.message}` : softDefer,
    };
  }

  if (failure) {
    const nextAttempts = attempts + 1;
    const dead = nextAttempts >= MAX_ATTEMPTS;
    const { error } = await sb.from('stock_allocation_recompute_queue').update({
      attempts: nextAttempts,
      last_error: failure,
      state: dead ? DEAD_LETTER_STATE : PENDING_STATE,
      dead_lettered_at: dead ? new Date().toISOString() : null,
      locked_by: null,
      locked_until: null,
    }).eq('job_key', JOB_KEY).eq('locked_by', token);
    return {
      processed: true,
      completed: false,
      deadLettered: dead,
      attempts: nextAttempts,
      reason: error ? `${failure}; queue release failed: ${error.message}` : failure,
    };
  }

  const { data: deleted, error: deleteError } = await sb.from('stock_allocation_recompute_queue')
    .delete()
    .eq('job_key', JOB_KEY)
    .eq('locked_by', token)
    .eq('request_token', row.request_token)
    .select('job_key')
    .maybeSingle();
  if (deleteError) return { processed: true, completed: false, reason: deleteError.message };
  if (!deleted) {
    const { error } = await sb.from('stock_allocation_recompute_queue').update({
      locked_by: null,
      locked_until: null,
    }).eq('job_key', JOB_KEY).eq('locked_by', token);
    return {
      processed: true,
      completed: false,
      deferred: true,
      reason: error ? `new_work_arrived; queue release failed: ${error.message}` : 'new_work_arrived',
    };
  }
  return { processed: true, completed: true };
}

export async function drainStockAllocationRecompute(env: Env): Promise<AllocationDrainResult> {
  return drainStockAllocationRecomputeWithClient(getSupabaseService(env));
}

export function deferAllocationRecompute(c: any, sb: any, where: string): void {
  const sweep = enqueueStockAllocationRecompute(sb, `deferred:${where}`)
    .then(() => drainCoalesced(sb))
    .then(
      (result) => {
        if (!result.completed && !result.deferred) {
          // eslint-disable-next-line no-console
          console.error(`[so-allocation] ${where} left the recompute pending:`, result.reason);
        }
      },
      (error: unknown) => {
        // eslint-disable-next-line no-console
        console.error(`[so-allocation] ${where} failed:`, error);
      },
    );
  try { c.executionCtx.waitUntil(sweep); }
  catch { /* non-Workers runtime — let the floating promise run */ }
}

const MAX_DRAIN_PASSES = 4;
type QueueDb = Parameters<typeof drainStockAllocationRecomputeWithClient>[0];
export async function drainCoalesced(
  sb: QueueDb,
  drain: (sb: QueueDb) => Promise<AllocationDrainResult> = drainStockAllocationRecomputeWithClient,
): Promise<AllocationDrainResult> {
  let result = await drain(sb);
  for (let pass = 1; pass < MAX_DRAIN_PASSES && result.reason === 'new_work_arrived'; pass += 1) {
    result = await drain(sb);
  }
  return result;
}

export async function queueAllocationRecompute(sb: QueueDb, where: string): Promise<void> {
  const c = tryGetContext();
  let canDefer = false;
  try { canDefer = typeof c?.executionCtx.waitUntil === 'function'; } catch { canDefer = false; }
  if (!canDefer) { await recomputeSoStockAllocation(sb); return; }
  deferAllocationRecompute(c, sb, where);
}

export async function scheduleStockAllocationAfterCommand(c: any, sb: any, reason: string): Promise<void> {
  await enqueueStockAllocationRecompute(sb, reason);
  deferScmAfterCommit(c, async () => {
    const attempt = drainStockAllocationRecomputeWithClient(c.get('supabase') as SupabaseClient)
      .then((result) => {
        if (!result.completed && !result.deferred && !result.deadLettered) {
          throw new Error(result.reason ?? 'stock-allocation drain failed');
        }
      });
    try { c.executionCtx.waitUntil(attempt); }
    catch { await attempt; }
  });
}
