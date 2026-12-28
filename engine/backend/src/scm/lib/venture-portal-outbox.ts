import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../env';
import { getSupabaseService } from '../../db/supabase';
import { isFeedEnabled, readFeedScope, type FeedScope } from './venture-portal-feed-flag';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
type ScmClient = SupabaseClient<any, any, any>;

export const VP_DRAIN_BATCH = 25;

export const VP_MAX_ATTEMPTS = 6;

const VP_TIMEOUT_MS = 10_000;

export const VP_ROW_STATUSES = ['pending', 'sent', 'failed', 'skipped'] as const;

export const VP_CONFIG_KEYS = ['vp.url', 'vp.secret', 'vp.since'] as const;

export const VP_RECONCILE_OP = 'RECONCILE';

export type VpConfig = { url: string; secret: string; since: string | null };

export type VpDrainSummary = {
  skipped?: string;
  processed: number;
  sent: number;
  failed: number;
  retried: number;
  outOfScope: number;
};

type VpOutboxRow = {
  id: string;
  doc_no: string;
  op: string;
  attempts: number;
};

type VpPayload = {
  docNo: string;
  deleted: boolean;
  snapshotAt: string;
  header?: Record<string, unknown> | null;
  items?: unknown[];
  payments?: unknown[];
  salesperson?: unknown;
};

export async function readVpConfig(
  sb: ScmClient,
): Promise<VpConfig | null> {
  const { data, error } = await sb
    .from('sync_config')
    .select('k, v')
    .in('k', VP_CONFIG_KEYS as unknown as string[]);
  if (error) return null;
  const rows = (data as { k: string; v: string }[] | null) ?? [];
  const at = (k: string) => rows.find((r) => r.k === k)?.v.trim() || '';
  const url = at('vp.url');
  const secret = at('vp.secret');
  if (!url || !secret) return null;
  return { url, secret, since: at('vp.since') || null };
}

export function classifyVpResponse(status: number): {
  outcome: 'sent' | 'failed' | 'retry';
  attempt: boolean;
  note: string;
} {
  if (status >= 200 && status <= 299) {
    return { outcome: 'sent', attempt: true, note: '' };
  }
  if (status === 401) {
    return { outcome: 'retry', attempt: false, note: 'http 401 — wrong or missing shared secret; fix the secret on the feed settings page' };
  }
  if (status === 503) {
    return { outcome: 'retry', attempt: false, note: 'http 503 — the portal has no ERP_SYNC_SECRET set yet; nothing to fix on our side' };
  }
  if (status === 400 || status === 422) {
    return { outcome: 'failed', attempt: true, note: `http ${status} — the portal could not read this delivery; a person must look` };
  }
  return { outcome: 'retry', attempt: true, note: `http ${status}` };
}

function readPortalOutcome(body: string): string | null {
  try {
    const j = JSON.parse(body) as { outcome?: unknown; result?: unknown };
    const v = j.outcome ?? j.result;
    return typeof v === 'string' && v.length <= 40 ? v : null;
  } catch {
    return null;
  }
}

function inScope(scope: FeedScope, companyId: number | null): boolean {
  if (scope === 'off') return false;
  if (scope === 'all') return true;
  if (companyId == null) return false;
  return scope.includes(Number(companyId));
}

export async function drainVenturePortalOutbox(
  env: Env,
  limit: number = VP_DRAIN_BATCH,
  fetchImpl: typeof fetch = fetch,
): Promise<VpDrainSummary> {
  const zero = { processed: 0, sent: 0, failed: 0, retried: 0, outOfScope: 0 };
  const sb = getSupabaseService(env);

  const scope = await readFeedScope(sb);
  if (scope === 'off') return { skipped: 'feed_off', ...zero };

  const cfg = await readVpConfig(sb);
  if (!cfg) return { skipped: 'not_configured', ...zero };

  const { data: liveData, error: liveErr } = await sb
    .from('venture_portal_outbox')
    .select('id, doc_no, op, attempts')
    .eq('status', 'pending')
    .lt('attempts', VP_MAX_ATTEMPTS)
    .neq('op', VP_RECONCILE_OP)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (liveErr) return { skipped: 'query_failed', ...zero };

  const rows = (liveData as VpOutboxRow[] | null) ?? [];
  if (rows.length < limit) {
    const { data: backfillData, error: backfillErr } = await sb
      .from('venture_portal_outbox')
      .select('id, doc_no, op, attempts')
      .eq('status', 'pending')
      .lt('attempts', VP_MAX_ATTEMPTS)
      .eq('op', VP_RECONCILE_OP)
      .order('created_at', { ascending: true })
      .limit(limit - rows.length);
    if (backfillErr) return { skipped: 'query_failed', ...zero };
    rows.push(...((backfillData as VpOutboxRow[] | null) ?? []));
  }
  if (!rows.length) return { ...zero };

  /* SCOPE FIRST, and from the order itself. A document whose company is not
     enabled, or which predates vp.since, is marked skipped WITHOUT a request,
     so the queue never fills with orders the portal does not want. A row whose
     order no longer exists is NOT out of scope — it is a deletion, and the
     portal needs it to stop paying commission on a cancelled sale. */
  const docNos = rows.map((r) => r.doc_no);
  const { data: soData, error: soErr } = await sb
    .from('mfg_sales_orders')
    .select('doc_no, company_id, so_date')
    .in('doc_no', docNos);
  /* THE ERROR IS BOUND AND THE SWEEP ABORTS, and this is the one read here where
     swallowing it is not a cosmetic bug. This map IS the company-scope check.
     Left unbound, a five-second database blip returns no rows, every `so` below
     is undefined, `if (so)` is false — and the row falls through to `deliverable`
     WITHOUT ANY SCOPE CHECK AT ALL. A blip would deliver another company's sales
     order, with its costs and margins, to an external portal. That is the exact
     shape audit:swallowed-reads exists to catch, and it caught it here.
     Returning leaves every row pending, which the next sweep retries. */
  if (soErr) return { skipped: 'scope_read_failed', ...zero };
  const soByDoc = new Map<string, { company_id: number | null; so_date: string | null }>(
    ((soData ?? []) as { doc_no: string; company_id: number | null; so_date: string | null }[])
      .map((s) => [s.doc_no, { company_id: s.company_id, so_date: s.so_date }]),
  );

  const summary = { ...zero };
  const deliverable: VpOutboxRow[] = [];
  for (const row of rows) {
    const so = soByDoc.get(row.doc_no);
    if (so) {
      const tooOld = cfg.since != null && so.so_date != null && so.so_date < cfg.since;
      if (!inScope(scope, so.company_id) || tooOld) {
        await sb
          .from('venture_portal_outbox')
          .update({
            status: 'skipped',
            last_error: tooOld ? `dated before vp.since (${cfg.since})` : 'company not enabled for the feed',
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id);
        summary.outOfScope += 1;
        continue;
      }
    }
    deliverable.push(row);
  }
  if (!deliverable.length) return summary;

  const { data: built, error: buildErr } = await sb.rpc('vp_build_payloads', {
    p_doc_nos: deliverable.map((r) => r.doc_no),
  });
  if (buildErr || !built) {
    return { skipped: 'payload_build_failed', ...summary };
  }
  const payloadByDoc = new Map<string, VpPayload>(
    (built as VpPayload[]).map((p) => [p.docNo, p]),
  );

  for (const row of deliverable) {
    const payload = payloadByDoc.get(row.doc_no);
    if (!payload) {
      await markRetry(sb, row, 'the snapshot builder returned no payload for this document', true);
      summary.processed += 1;
      summary.retried += 1;
      continue;
    }

    const so = soByDoc.get(row.doc_no);
    if (so && !(await isFeedEnabled(sb, so.company_id))) break;

    summary.processed += 1;
    const result = await deliverOne(cfg, payload, fetchImpl);
    const verdict = classifyVpResponse(result.status);

    if (verdict.outcome === 'sent') {
      await sb
        .from('venture_portal_outbox')
        .update({
          status: 'sent',
          attempts: row.attempts + 1,
          last_error: null,
          portal_outcome: result.outcome,
          sent_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
      summary.sent += 1;
      continue;
    }

    const note = result.transportError ? `${verdict.note} ${result.transportError}`.trim() : verdict.note;
    if (verdict.outcome === 'failed') {
      await markFailed(sb, row, note, verdict.attempt);
      summary.failed += 1;
      continue;
    }

    const attempts = verdict.attempt ? row.attempts + 1 : row.attempts;
    if (verdict.attempt && attempts >= VP_MAX_ATTEMPTS) {
      await markFailed(sb, row, `${note} (gave up after ${attempts} attempts)`, true);
      summary.failed += 1;
    } else {
      await markRetry(sb, row, note, verdict.attempt);
      summary.retried += 1;
    }
  }

  return summary;
}

async function markRetry(
  sb: ScmClient,
  row: VpOutboxRow,
  note: string,
  countAttempt: boolean,
): Promise<void> {
  await sb
    .from('venture_portal_outbox')
    .update({
      status: 'pending',
      attempts: countAttempt ? row.attempts + 1 : row.attempts,
      last_error: note,
      updated_at: new Date().toISOString(),
    })
    .eq('id', row.id);
}

async function markFailed(
  sb: ScmClient,
  row: VpOutboxRow,
  note: string,
  countAttempt: boolean,
): Promise<void> {
  await sb
    .from('venture_portal_outbox')
    .update({
      status: 'failed',
      attempts: countAttempt ? row.attempts + 1 : row.attempts,
      last_error: note,
      updated_at: new Date().toISOString(),
    })
    .eq('id', row.id);
}

/**
 * One delivery. Never throws: a transport failure is an outcome, reported as
 * status 0 so classifyVpResponse retries it.
 *
 * The secret goes in the header the portal's own mirror receivers already use.
 * It is never logged and never returned.
 */
async function deliverOne(
  cfg: VpConfig,
  payload: VpPayload,
  fetchImpl: typeof fetch,
): Promise<{ status: number; outcome: string | null; transportError: string | null }> {
  try {
    const res = await fetchImpl(cfg.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sync-secret': cfg.secret,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(VP_TIMEOUT_MS),
    });
    const body = await res.text().catch(() => '');
    return {
      status: res.status,
      outcome: res.ok ? readPortalOutcome(body) : null,
      transportError: res.ok ? null : body.slice(0, 300) || null,
    };
  } catch (e) {
    return { status: 0, outcome: null, transportError: String((e as Error | undefined)?.message ?? e).slice(0, 200) };
  }
}

export async function probeVenturePortal(
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number; body: string; reason?: string }> {
  const sb = getSupabaseService(env);
  const cfg = await readVpConfig(sb);
  if (!cfg) return { ok: false, status: 0, body: '', reason: 'not_configured' };
  const healthUrl = cfg.url.replace(/\/[^/]*$/, '/health');
  try {
    const res = await fetchImpl(healthUrl, {
      method: 'GET',
      headers: { 'x-sync-secret': cfg.secret },
      signal: AbortSignal.timeout(VP_TIMEOUT_MS),
    });
    const body = (await res.text().catch(() => '')).slice(0, 500);
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    return { ok: false, status: 0, body: '', reason: String((e as Error | undefined)?.message ?? e).slice(0, 200) };
  }
}

export async function reconcileVenturePortalOutbox(
  env: Env,
  opts: { includeFailed: boolean },
): Promise<{ skipped?: string; requeued: number }> {
  const sb = getSupabaseService(env);
  const scope = await readFeedScope(sb);
  if (scope === 'off') return { skipped: 'feed_off', requeued: 0 };
  const cfg = await readVpConfig(sb);
  if (!cfg) return { skipped: 'not_configured', requeued: 0 };

  const { data, error } = await sb.rpc('vp_requeue_undelivered', {
    p_companies: scope === 'all' ? null : scope,
    p_since: cfg.since,
    p_include_failed: opts.includeFailed,
  });
  if (error) return { skipped: 'requeue_failed', requeued: 0 };
  return { requeued: Number(data ?? 0) };
}

export const VP_SECRET_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export const VP_SECRET_LENGTH = 48;

/**
 * A new shared secret.
 *
 * `byte & 63` is UNIFORM because 64 divides 256 exactly — every symbol is
 * reachable from exactly four byte values. That is why the alphabet is 64 long
 * and not 62: a `% 62` over an alphanumeric alphabet would make the first two
 * symbols likelier than the rest, and the usual fix (reject and re-draw) is code
 * nobody needs if the arithmetic is chosen not to need it. A test pins the
 * LENGTH of the alphabet for exactly this reason — shorten it and the bias is
 * silent.
 *
 * URL-safe rather than plain base64: this value is typed into a form on the
 * portal by a person and sent as an HTTP header, and `+`, `/` and `=` survive
 * neither road reliably.
 */
export function mintVpSecret(): string {
  const bytes = new Uint8Array(VP_SECRET_LENGTH);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += VP_SECRET_ALPHABET[b & 63];
  return out;
}

export const VP_KICK_DELAY_MS = 1_500;

export const VP_KICK_MAX_SWEEPS = 4;

type VpKickSeams = { now: () => number; sleep: (ms: number) => Promise<void> };

const VP_KICK_PRODUCTION_SEAMS: VpKickSeams = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

let vpKickSeams: VpKickSeams = VP_KICK_PRODUCTION_SEAMS;
let vpLastKickAt = 0;

export function resetVpKick(over?: Partial<VpKickSeams>): void {
  vpLastKickAt = 0;
  vpKickSeams = over ? { ...VP_KICK_PRODUCTION_SEAMS, ...over } : VP_KICK_PRODUCTION_SEAMS;
}

export type VpKickOutcome = 'scheduled' | 'debounced' | 'no_execution_context';

export function vpKickSweepAgain(summary: VpDrainSummary): boolean {
  if (summary.skipped) return false;
  return summary.sent + summary.failed + summary.outOfScope >= VP_DRAIN_BATCH;
}

export function kickVenturePortalDrain(
  env: Env,
  ctx: { waitUntil(p: Promise<unknown>): void } | null,
  afterDrain: ((env: Env) => Promise<unknown>) | null,
): VpKickOutcome {
  if (ctx == null) return 'no_execution_context';

  const now = vpKickSeams.now();
  if (now - vpLastKickAt < VP_KICK_DELAY_MS) return 'debounced';

  try {
    ctx.waitUntil(runVpKick(env, afterDrain));
    vpLastKickAt = now;
  } catch (e) {
    console.error('[vp-kick] could not schedule a drain', String((e as Error | undefined)?.message ?? e));
    return 'no_execution_context';
  }
  return 'scheduled';
}

async function runVpKick(env: Env, afterDrain: ((env: Env) => Promise<unknown>) | null): Promise<void> {
  try {
    await vpKickSeams.sleep(VP_KICK_DELAY_MS);
    for (let sweep = 0; sweep < VP_KICK_MAX_SWEEPS; sweep += 1) {
      const summary = await drainVenturePortalOutbox(env);
      if (!vpKickSweepAgain(summary)) break;
    }
  } catch (e) {
    console.error('[vp-kick] drain failed', String((e as Error | undefined)?.message ?? e));
  }
  if (afterDrain == null) return;
  try {
    await afterDrain(env);
  } catch (e) {
    console.error('[vp-kick] the step after the drain failed', String((e as Error | undefined)?.message ?? e));
  }
}
