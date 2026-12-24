import type { SupabaseClient as SupabaseClientGeneric } from '@supabase/supabase-js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- schema-parameterised scm client, same alias as scan-so.ts
type SupabaseClient = SupabaseClientGeneric<any, any, any>;

export const SCAN_JOB_STALE_MS = 3 * 60 * 1000;

export type ScanDocType = 'SO' | 'GR' | 'PI';

export function isStalledScanJob(status: string, updatedAt: string | null | undefined, now = Date.now()): boolean {
  if (status !== 'queued' && status !== 'running') return false;
  const t = updatedAt ? Date.parse(updatedAt) : NaN;
  return Number.isFinite(t) && now - t > SCAN_JOB_STALE_MS;
}

export async function claimScanJobForWork(
  svc: SupabaseClient, id: string, companyId: number | null, docType: ScanDocType, now = Date.now(),
): Promise<boolean> {
  const nowIso = new Date(now).toISOString();
  const cutoff = new Date(now - SCAN_JOB_STALE_MS).toISOString();
  let q = svc
    .from('scan_jobs')
    .update({ status: 'running', updated_at: nowIso })
    .eq('id', id)
    .eq('document_type', docType)
    .or(`status.eq.queued,and(status.eq.running,updated_at.lt.${cutoff})`);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q.select('id');
  if (error) {
    console.warn('[scan-job drive] claim failed:', id, error.message);
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}

export async function requeueScanJob(
  svc: SupabaseClient, id: string, companyId: number | null, docType: ScanDocType, now = Date.now(),
): Promise<'requeued' | 'not_found' | 'not_replayable' | 'busy'> {
  let read = svc.from('scan_jobs').select('id, status, image_keys, updated_at').eq('id', id).eq('document_type', docType);
  if (companyId != null) read = read.eq('company_id', companyId);
  const { data, error } = await read.limit(1).maybeSingle();
  if (error || !data) return 'not_found';
  const r = data as Record<string, unknown>;
  const status = String(r.status ?? '');
  const keys = r.imageKeys ?? r.image_keys;
  if (!Array.isArray(keys) || keys.length === 0) return 'not_replayable';
  const updatedAt = (r.updatedAt ?? r.updated_at ?? null) as string | null;
  if (status !== 'error' && !isStalledScanJob(status, updatedAt, now)) return 'busy';

  const { data: moved } = await svc
    .from('scan_jobs')
    .update({ status: 'queued', error: null, retry_count: 0, updated_at: new Date(now).toISOString() })
    .eq('id', id)
    .eq('status', status)
    .select('id');
  return Array.isArray(moved) && moved.length > 0 ? 'requeued' : 'busy';
}

export async function handOffReclaimedJob(env: { SCAN_QUEUE?: { send(m: unknown): Promise<unknown> } }, id: string): Promise<void> {
  if (!env.SCAN_QUEUE) return;
  try {
    await env.SCAN_QUEUE.send({ jobId: id });
  } catch (e) {
    console.warn('[scan-job drive] SCAN_QUEUE.send failed for re-queued job:', id, (e as Error).message);
  }
}

const JOB_COLUMNS = 'id, status, salesperson, so_doc_no, linked_doc_no, document_type, error, sample_id, duplicate_of, image_keys, created_at, updated_at';
const DRIVE_FAILED = 'The scan stopped before it finished. Press Retry to run it again.';

export async function workScanJob(
  env: { SCAN_QUEUE?: unknown },
  svc: SupabaseClient,
  id: string,
  companyId: number | null,
  docType: ScanDocType,
  run: (jobId: string) => Promise<void>,
): Promise<{ ran: boolean; job: Record<string, unknown> | null }> {
  let ran = false;
  if (!env.SCAN_QUEUE && (await claimScanJobForWork(svc, id, companyId, docType))) {
    ran = true;
    try {
      await run(id);
    } catch (e) {
      console.error('[scan-job drive] run threw:', id, (e as Error).message);
      await svc.from('scan_jobs')
        .update({ status: 'error', error: DRIVE_FAILED, updated_at: new Date().toISOString() })
        .eq('id', id).in('status', ['queued', 'running']);
    }
  }
  let q = svc.from('scan_jobs').select(JOB_COLUMNS).eq('id', id).eq('document_type', docType);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data } = await q.limit(1).maybeSingle();
  return { ran, job: (data as Record<string, unknown> | null) ?? null };
}

export const REQUEUE_REASON: Record<'not_found' | 'not_replayable' | 'busy', string> = {
  not_found: 'That scan is no longer on the list.',
  not_replayable: 'The photos for this scan were not kept, so it cannot run again. Please scan it again.',
  busy: 'This scan is still running. Wait a moment, then try again.',
};
