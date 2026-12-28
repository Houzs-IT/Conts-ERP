import { authedFetch } from './authed-fetch';
import { applyListMrpEnrichment, type EnrichableMrpRow, type ListMrpEnrichment } from '../../../lib/listMrpEnrichment';
import type { PoListLine } from './po-line-export-columns';

export type PoListFilterParams = { from?: string; to?: string;
  status?: string;
  supplierId?: string;
  q?: string;
  sort?: string;
  creditorNames?: string[];
  creditorCodes?: string[];
  currencies?: string[];
  docDates?: string[];
};

export function poListParams(f: PoListFilterParams): URLSearchParams {
  const usp = new URLSearchParams();
  if (f.from) usp.set('from', f.from);
  if (f.to) usp.set('to', f.to);
  if (f.status) usp.set('status', f.status);
  if (f.supplierId) usp.set('supplierId', f.supplierId);
  if (f.q && f.q.trim()) usp.set('q', f.q.trim());
  if (f.sort) usp.set('sort', f.sort);
  if (f.creditorNames && f.creditorNames.length) usp.set('creditorNames', JSON.stringify(f.creditorNames));
  if (f.creditorCodes && f.creditorCodes.length) usp.set('creditorCodes', JSON.stringify(f.creditorCodes));
  if (f.currencies && f.currencies.length) usp.set('currencies', JSON.stringify(f.currencies));
  if (f.docDates && f.docDates.length) usp.set('docDates', JSON.stringify(f.docDates));
  return usp;
}

const withQuery = (path: string, usp: URLSearchParams) => (usp.toString() ? `${path}?${usp.toString()}` : path);

export class ExportTruncatedError extends Error {
  constructor(what: string) {
    super(`More ${what} match these filters than one export can hold, so no file was written. Narrow the tab or the search and export again.`);
    this.name = 'ExportTruncatedError';
  }
}

const ENRICH_CHUNK = 200;
const ENRICH_CONCURRENCY = 2;

const MRP_COLUMNS = new Set(['assigned_so', 'delivered']);

export async function fetchPoExportRows<T extends EnrichableMrpRow & { id: string; lines?: PoListLine[] }>(
  f: PoListFilterParams,
  need: { exportKeys: string[]; filterKeys: string[] },
): Promise<T[]> {
  const body = await authedFetch<{ purchaseOrders?: T[]; total: number; truncated: boolean }>(
    withQuery('/mfg-purchase-orders/export/rows', poListParams(f)),
  );
  if (body.truncated) throw new ExportTruncatedError('purchase orders');
  const rows = body.purchaseOrders ?? [];
  const withMrp = need.exportKeys.includes('delivered') || need.filterKeys.some((k) => MRP_COLUMNS.has(k));
  if (!withMrp || rows.length === 0) return rows;

  const ids = rows.map((r) => r.id);
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ENRICH_CHUNK) chunks.push(ids.slice(i, i + ENRICH_CHUNK));
  const byId = new Map<string, ListMrpEnrichment>();
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const chunk = chunks[next++]!;
      const res = await authedFetch<{ enrichment?: Record<string, ListMrpEnrichment> }>(
        `/mfg-purchase-orders/list-mrp-enrichment?poIds=${encodeURIComponent(chunk.join(','))}`,
      );
      for (const [k, v] of Object.entries(res.enrichment ?? {})) byId.set(k, v);
    }
  };
  await Promise.all(Array.from({ length: Math.min(ENRICH_CONCURRENCY, chunks.length) }, worker));
  return rows.map((r) => applyListMrpEnrichment(r, byId.get(r.id)));
}

/** Every order id a list's filters match, read page by page as the list itself reads one page: what "Tick all" ticks
 *  (owner, 26 Dec 2026: ticking every row of a page stopped at the 50 shown). At most `max` ids; `total` says how many
 *  matched, so a caller can say when it took fewer. */
export async function fetchAllListIds(
  path: '/production-orders' | '/mfg-purchase-orders',
  f: PoListFilterParams,
  max = 1000,
): Promise<{ ids: string[]; total: number }> {
  const ids: string[] = [];
  let total = 0;
  for (let page = 0; ids.length < max; page += 1) {
    const usp = poListParams(f);
    usp.set('page', String(page));
    usp.set('pageSize', '100');
    const r = await authedFetch<{ purchaseOrders: Array<{ id: string }>; total: number }>(`${path}?${usp.toString()}`);
    total = r.total;
    ids.push(...r.purchaseOrders.map((o) => o.id));
    if (r.purchaseOrders.length < 100 || ids.length >= total) break;
  }
  return { ids: [...new Set(ids)].slice(0, max), total };
}
