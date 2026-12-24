import type { Env } from '../scm/env';
import { acServiceConfig } from './autocount-writeback';

export const AC_READ_ROUTE = {
  last_errors: '/last-errors',
  doc_read: '/doc-read',
  table_columns: '/table-columns',
  line_fingerprints: '/line-fingerprints',
  delivery_dates: '/delivery-dates',
} as const;

export type AcReadOp = keyof typeof AC_READ_ROUTE;

export interface AcReadResult {
  ok: boolean;
  status: number;
  body: Record<string, unknown> | null;
  error: string | null;
}

export async function callAcRead(
  env: Env,
  op: AcReadOp,
  payload: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<AcReadResult> {
  const cfg = acServiceConfig(env);
  if (!cfg) {
    return { ok: false, status: 0, body: null, error: 'AC_SYNC_URL is not configured' };
  }
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.url}${AC_READ_ROUTE[op]}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cfg.key ? { 'X-API-KEY': cfg.key } : {}),
      },
      body: JSON.stringify(payload ?? {}),
    });
  } catch (e) {
    return {
      ok: false, status: 0, body: null,
      error: `the AutoCount host could not be reached: ${e instanceof Error ? e.message : String(e)}`,
    };
  }

  const text = await res.text().catch(() => '');
  let body: Record<string, unknown> | null = null;
  try { body = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch { body = null; }

  if (res.ok && body && body.ok !== false) {
    return { ok: true, status: res.status, body, error: null };
  }
  const GATEWAY = new Set([502, 503, 504]);
  if (body === null && GATEWAY.has(res.status)) {
    return {
      ok: false, status: res.status, body: null,
      error: `the AutoCount host did not answer (HTTP ${res.status}) — the request never reached it, `
        + 'so this says nothing about the account book. Check that AcSyncService is running on the host.',
    };
  }
  return {
    ok: false,
    status: res.status,
    body,
    error: String((body?.error as string | undefined) ?? (text.slice(0, 300) || `HTTP ${res.status}`)),
  };
}
