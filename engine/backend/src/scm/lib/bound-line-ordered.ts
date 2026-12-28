import { isHardBoundLine, HARD_BOUND_COMPANY_ID } from './so-stock-allocation';
import { chunkIn } from './paginate-all';

const PO_DEAD = new Set(['CANCELLED', 'DRAFT']);

type BoundCandidate = { id: string; item_group: string | null; item_code: string | null };

/**
 * `soItemId -> qty on live purchase-order lines`, for the bound lines among
 * `rows` only. A pooled line gets no entry and costs no read.
 *
 * `companyId` is REQUIRED: binding is a company-1 rule, and a caller that did not
 * say which company it is must not silently get either answer (CLAUDE.md, BUG
 * CLASS optional-param-noop). `null` binds nothing — the pre-existing behaviour.
 */
export async function loadBoundOrderedQty(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped
  sb: any,
  companyId: number | null,
  rows: readonly BoundCandidate[],
  unitBound: ReadonlySet<string>,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = [...new Set(rows.filter((r) => isBoundForCompany(companyId, r, unitBound)).map((r) => r.id))];
  if (ids.length === 0) return out;
  const { data, error } = await chunkIn<{ so_item_id: string; qty: number | null; po: { status: string } | null }>(
    ids,
    (batch, from, to) => sb
      .from('purchase_order_items')
      .select('so_item_id, qty, po:purchase_orders!inner(status)')
      .eq('company_id', companyId)
      .in('so_item_id', batch)
      .order('id')
      .range(from, to),
  );
  /* A failed read must not read as "nothing ordered" — that is the permissive
     direction, and it is exactly the double order this guard exists to stop. */
  if (error) throw new Error(`bound_ordered_read_failed: ${error.message}`);
  for (const r of data) {
    const status = String(r.po?.status ?? '').toUpperCase();
    if (!status || PO_DEAD.has(status)) continue;
    out.set(r.so_item_id, (out.get(r.so_item_id) ?? 0) + Math.max(0, Number(r.qty ?? 0)));
  }
  return out;
}

export function isBoundForCompany(companyId: number | null, row: Omit<BoundCandidate, 'id'>, unitBound: ReadonlySet<string>): boolean {
  return companyId === HARD_BOUND_COMPANY_ID && (isHardBoundLine(row.item_group, row.item_code) || unitBound.has(row.item_code ?? ''));
}

export function boundAwarePicked(
  row: { id: string; po_qty_picked: number | null },
  boundOrdered: ReadonlyMap<string, number>,
): number {
  return Math.max(Number(row.po_qty_picked ?? 0), boundOrdered.get(row.id) ?? 0);
}
