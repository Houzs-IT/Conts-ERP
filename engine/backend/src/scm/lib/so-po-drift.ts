import { buildVariantSummary } from '../shared';
import {
  resolveLineWarehouseId,
  warehousesDiffer,
  type SoWarehouseMasters,
  type SoWarehouseSource,
} from './so-warehouse';

export type SoDrift = {
  specPo: string;
  specSo: string;
  itemPo: string;
  itemSo: string;
  itemChanged: boolean;
  warehouseChanged: boolean;
  warehousePoId: string | null;
  warehouseSoId: string | null;
};

export type DriftLine = {
  item_code?: string | null;
  item_group?: string | null;
  variants?: Record<string, unknown> | null;
  warehouse_id?: string | null;
};

const DISPLAY_ONLY_VARIANT_KEYS = ['fabricSupplierCode'] as const;

function specOf(line: DriftLine): string {
  const v = line.variants ?? null;
  let spec = v;
  if (v && typeof v === 'object') {
    const clean = { ...v };
    for (const k of DISPLAY_ONLY_VARIANT_KEYS) delete clean[k];
    spec = clean;
  }
  return buildVariantSummary(String(line.item_group ?? ''), spec);
}

export function computeSoDrift(
  poLine: DriftLine,
  soLine: DriftLine,
  soHeader: SoWarehouseSource | null | undefined,
  masters: SoWarehouseMasters,
): SoDrift | null {
  const specPo = specOf(poLine);
  const specSo = specOf(soLine);
  const itemPo = String(poLine.item_code ?? '');
  const itemSo = String(soLine.item_code ?? '');
  const itemChanged = itemPo !== itemSo;
  const warehousePoId = poLine.warehouse_id ?? null;
  const warehouseSoId = resolveLineWarehouseId(soLine.warehouse_id ?? null, soHeader ?? null, masters);
  const warehouseChanged = warehousesDiffer(warehousePoId, warehouseSoId);
  if (specPo !== specSo || itemChanged || warehouseChanged) {
    return { specPo, specSo, itemPo, itemSo, itemChanged, warehouseChanged, warehousePoId, warehouseSoId };
  }
  return null;
}
