import type { SupabaseClient } from '@supabase/supabase-js';

type Sb = SupabaseClient<any, any, any>;

export const AC_CLAIM_LEASE_MS = 10 * 60 * 1000;

/**
 * TAKE THIS ROW, or find out that somebody else already has it.
 *
 * WHY THIS EXISTS AT ALL. Until the AutoCount Sync page grew a "Send now"
 * button there was exactly ONE dispatcher — the 5-minute cron — and a single
 * caller cannot race itself. Nothing else guarded the table: the drain's SELECT
 * takes no lock, `mark()` carries no status predicate, and there is no lease
 * column. The safety was structural luck, and a human who can press a button is
 * the second dispatcher that spends it. Two presses, or a press landing inside a
 * sweep, would otherwise send one document into a licensed account book twice.
 *
 * ATOMIC BECAUSE IT IS ONE STATEMENT. `UPDATE … WHERE … RETURNING` is evaluated
 * under a row lock: a second claimant blocks, and when it is let through
 * Postgres re-checks its predicate against the row as it NOW stands (READ
 * COMMITTED re-evaluation). It therefore sees the claim the first one took and
 * matches nothing. A read-then-write would have a window between the two halves;
 * this has none, which is the same reason `requeueOutboxRow` puts both its
 * predicates on one statement.
 *
 * A STALE CLAIM IS NOT A CLAIM. Anything older than the lease is treated as
 * abandoned and may be taken again — see AC_CLAIM_LEASE_MS for why a killed
 * Worker must not be able to strand a document.
 *
 * Returns false for "somebody else has it", for "it is no longer pending", and
 * for a query error, and the caller must treat all three the same way: do not
 * send. Failing closed here costs at most one sweep's delay; failing open costs
 * a duplicate accounting document.
 */
export async function claimOutboxRow(sb: Sb, rowId: string): Promise<boolean> {
  const { data, error } = await sb.from('autocount_outbox')
    .update({ claimed_at: new Date().toISOString() })
    .eq('id', rowId)
    .eq('status', 'pending')
    .is('claimed_at', null)
    .select('id')
    .maybeSingle();
  if (error) return false;
  return data !== null;
}

export async function releaseExpiredClaims(sb: Sb): Promise<void> {
  const staleBefore = new Date(Date.now() - AC_CLAIM_LEASE_MS).toISOString();
  await sb.from('autocount_outbox')
    .update({ claimed_at: null })
    .eq('status', 'pending')
    .lte('claimed_at', staleBefore);
}
