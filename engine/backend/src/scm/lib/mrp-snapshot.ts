/* eslint-disable @typescript-eslint/no-explicit-any -- the untyped supabase-js client this SCM tree passes around (see companyScope.ts header). */
import type { Env } from '../../types';
import { getSupabaseService } from '../../db/supabase';
import { loadLeadBuffers } from '../../services/agents/procurement-learning';
import { computeMrp, type MrpResult } from '../routes/mrp';
import type { StepTimer } from './step-timer';

type Sb = any;

export const MRP_REFRESH_COMPANY_IDS: readonly number[] = [1, 2];

type LeadBuffers = Parameters<typeof computeMrp>[1]['leadBuffers'];

export function isDefaultMrpView(
  catFilter: string | null,
  whFilter: string | null,
  includeUndated: boolean,
): boolean {
  return catFilter === null && whFilter === null && includeUndated === false;
}

export async function readMrpSnapshot(
  sb: Sb,
  companyId: number | null | undefined,
): Promise<{ result: MrpResult; computedAt: string } | null> {
  if (companyId == null) return null;
  const { data, error } = await sb.from('mrp_snapshots')
    .select('result, computed_at')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error || !data) return null;
  return { result: data.result as MrpResult, computedAt: data.computed_at as string };
}

export async function refreshMrpSnapshot(
  sb: Sb,
  companyId: number,
  leadBuffers: LeadBuffers,
  nowIso: string,
  stepTimer?: StepTimer,
): Promise<{ result: MrpResult; computedAt: string }> {
  const result = await computeMrp(sb, {
    catFilter: null, whFilter: null, includeUndated: false, companyId, leadBuffers, withCategories: true, stepTimer,
  });
  const { error } = await sb.from('mrp_snapshots').upsert(
    { company_id: companyId, result, computed_at: nowIso, updated_at: nowIso },
    { onConflict: 'company_id' },
  );
  if (error) throw new Error(`mrp_snapshot upsert failed: ${error.message}`);
  return { result, computedAt: nowIso };
}

export async function expireMrpSnapshot(sb: Sb, companyId: number | null | undefined, where: string): Promise<void> {
  if (companyId == null) return;
  try {
    const { error } = await sb.from('mrp_snapshots').delete().eq('company_id', companyId);
    // eslint-disable-next-line no-console
    if (error) console.error(`[mrp-snapshot] expire after ${where} company=${companyId}:`, error.message);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(`[mrp-snapshot] expire after ${where} company=${companyId}:`, e);
  }
}

export async function refreshAllMrpSnapshots(env: Env, nowIso: string): Promise<void> {
  const sb = getSupabaseService(env);
  const leadBuffers = await loadLeadBuffers((env as { DB: unknown }).DB as Parameters<typeof loadLeadBuffers>[0]);
  for (const companyId of MRP_REFRESH_COMPANY_IDS) {
    try {
      const { computedAt } = await refreshMrpSnapshot(sb, companyId, leadBuffers, nowIso);
      // eslint-disable-next-line no-console
      console.log(`[cron mrp-snapshot] company=${companyId} computedAt=${computedAt}`);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(`[cron mrp-snapshot] company=${companyId}`, e);
    }
  }
}
