import { authedFetch } from './authed-fetch';
import { ExportTruncatedError } from './po-list-export';
import { soListSearchParams } from './sales-order-queries';
import { doListSearchParams } from './delivery-order-queries';
import type { SoListFilter } from '../../shared/so-list-filter-model';

export const EXPORT_MAX_DOCUMENTS = 20_000;

type WindowBody<K extends string, T> = { [key in K]?: T[] } & { total: number; lineCount: number; next: number | null };

async function readWindows<K extends string, T>(path: string, usp: URLSearchParams, key: K, idOf: (row: T) => string, what: string): Promise<T[]> {
  const out: T[] = [];
  const seen = new Set<string>();
  let offset: number | null = 0;
  while (offset !== null) {
    const q = new URLSearchParams(usp);
    q.set('offset', String(offset));
    const body: WindowBody<K, T> = await authedFetch<WindowBody<K, T>>(`${path}?${q.toString()}`);
    for (const row of body[key] ?? []) {
      const id = idOf(row);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(row);
    }
    if (body.next !== null && body.next <= offset) throw new Error('The export server answered out of order. Export again.');
    if (body.next !== null && out.length >= EXPORT_MAX_DOCUMENTS) throw new ExportTruncatedError(what);
    offset = body.next;
  }
  return out;
}

export function fetchSoExportRows<T extends { doc_no: string }>(f: { status?: string; q?: string; sort?: string; filters?: readonly SoListFilter[] }): Promise<T[]> {
  return readWindows('/mfg-sales-orders/export/rows', soListSearchParams(f), 'salesOrders', (r: T) => r.doc_no, 'sales orders');
}

export function fetchDoExportRows<T extends { id: string }>(f: { status?: string; type?: string; q?: string; sort?: string }): Promise<T[]> {
  return readWindows('/delivery-orders-mfg/export/rows', doListSearchParams(f), 'deliveryOrders', (r: T) => r.id, 'delivery orders');
}
