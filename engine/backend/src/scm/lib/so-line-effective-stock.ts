import type { ReadinessLine } from './so-readiness';
import { isHardBoundLine } from './so-stock-allocation';
import { nonSellingWarehouseNotice, type NonSellingWarehouse } from './non-selling-warehouse';

export type LiveStockState = 'stock' | 'po' | 'shortage' | null;

export type EffectiveStockStatus = 'READY' | 'PARTIAL' | 'PENDING';

export type PromotionGates = {
  orderProcessed: boolean;
  lineHardBound: boolean;
  lineNonSellingWarehouse: boolean;
};

export function effectiveLineStockStatus(
  storedStatus: string | null | undefined,
  liveState: LiveStockState,
  gates: PromotionGates | null,
): EffectiveStockStatus {
  const stored = (storedStatus ?? '').toUpperCase();
  if (gates !== null && gates.lineNonSellingWarehouse) return 'PENDING';
  if (stored === 'READY') return 'READY';
  if (liveState === 'stock' && gates !== null && gates.orderProcessed && !gates.lineHardBound) return 'READY';
  if (stored === 'PARTIAL') return 'PARTIAL';
  return 'PENDING';
}

export type SoLineStockVerdictRow = {
  stock_status?: string | null;
  item_group?: string | null;
  item_code?: string | null;
  warehouse_id?: string | null;
};

export function soLineStockVerdict(
  row: SoLineStockVerdictRow,
  liveState: LiveStockState,
  orderProcessed: boolean,
  nonSelling: ReadonlyMap<string, NonSellingWarehouse>,
): {
  stock_status_effective: EffectiveStockStatus;
  non_selling_warehouse: { code: string | null; name: string | null; type: string | null; notice: string } | null;
} {
  const w = nonSelling.get(String(row.warehouse_id ?? '')) ?? null;
  return {
    stock_status_effective: effectiveLineStockStatus(row.stock_status ?? null, liveState, {
      orderProcessed,
      lineHardBound: isHardBoundLine(row.item_group ?? null, row.item_code ?? null),
      lineNonSellingWarehouse: w !== null,
    }),
    non_selling_warehouse: w === null
      ? null
      : { code: w.code, name: w.name, type: w.type, notice: nonSellingWarehouseNotice(w) },
  };
}

export function readinessLinesByDoc(
  rows: Array<{
    id: string; doc_no: string; item_group: string | null;
    item_code: string | null; stock_status?: string | null; cancelled?: boolean | null;
    warehouse_id?: string | null;
  }>,
  coverage: Map<string, { source: string }> | null,
  processedDocs: ReadonlySet<string> | null,
  nonSellingWarehouseIds: ReadonlySet<string> | null,
): Map<string, ReadinessLine[]> {
  const out = new Map<string, ReadinessLine[]>();
  for (const r of rows) {
    const arr = out.get(r.doc_no) ?? [];
    const nonSelling = nonSellingWarehouseIds !== null
      && r.warehouse_id != null
      && nonSellingWarehouseIds.has(r.warehouse_id);
    arr.push({
      item_group: r.item_group,
      item_code: r.item_code,
      cancelled: r.cancelled ?? false,
      stock_status: effectiveLineStockStatus(
        r.stock_status ?? null,
        (coverage?.get(r.id)?.source ?? null) as LiveStockState,
        processedDocs === null && !nonSelling ? null : {
          orderProcessed: processedDocs !== null && processedDocs.has(r.doc_no),
          lineHardBound: isHardBoundLine(r.item_group, r.item_code),
          lineNonSellingWarehouse: nonSelling,
        },
      ),
    });
    out.set(r.doc_no, arr);
  }
  return out;
}
