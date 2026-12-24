import type { SlipEnv } from './slip';

export interface ReapResult {
  claimed: number;
  deleted: number;
  errors: number;
  remaining: number;
}

export async function reapOnce(supabase: any, env: SlipEnv, workerId: string): Promise<ReapResult> {
  const { data: claimed, error: claimErr } = await supabase.rpc('lease_orphan_slips', {
    p_worker_id: workerId,
    p_limit: 100,
  });

  if (claimErr) {
    return { claimed: 0, deleted: 0, errors: 1, remaining: 0 };
  }

  const rows = (claimed ?? []) as { id: string; r2_key: string }[];
  let deleted = 0;
  let errors = 0;

  for (const row of rows) {
    try {
      await env.SLIPS!.delete(row.r2_key);
      const { error: updateErr } = await supabase
        .from('pending_slip_uploads')
        .update({ status: 'failed', error_msg: 'reaper: expired' })
        .eq('id', row.id);
      if (updateErr) {
        errors++;
      } else {
        deleted++;
      }
    } catch {
      errors++;
    }
  }

  const { data: remaining } = await supabase.rpc('count_orphan_slips');
  return { claimed: rows.length, deleted, errors, remaining: remaining ?? 0 };
}
