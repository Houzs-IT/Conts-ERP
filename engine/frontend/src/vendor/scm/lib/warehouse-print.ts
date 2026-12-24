import { authedFetch } from './authed-fetch';
import type { RenoDocInfo } from './renovation-doc-print';

type Warehouse = { id: string; code?: string | null; name?: string | null; location?: string | null };

export async function warehouseLine(id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  try {
    const res = await authedFetch<{ warehouses?: Warehouse[] }>('/inventory/warehouses?includeInactive=true');
    const wh = (res.warehouses ?? []).find((w) => w.id === id);
    if (!wh) return null;
    return [[wh.code, wh.name].filter(Boolean).join(' '), wh.location].filter(Boolean).join(', ') || null;
  } catch {
    return null;
  }
}

export function deliverToAddress(code: string, address: string, reno?: RenoDocInfo | null): string {
  if (code !== 'ONSITE') return address;
  const site = [reno?.info?.building, reno?.info?.unitNo].filter(Boolean).join(' ') || reno?.info?.projectName || '';
  return site ? `${address}: ${site}` : address;
}
