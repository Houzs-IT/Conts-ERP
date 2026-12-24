import { isServiceLine } from '../shared';

export const NULL_WAREHOUSE_TAG = '[null-warehouse]';

export type NullWarehouseLine = {
  itemCode?: string | null;
  itemGroup?: string | null;
  warehouseId?: string | null;
};

export function signalNullWarehouseLines(
  where: string,
  docNo: string | null | undefined,
  lines: NullWarehouseLine[],
): number {
  const offenders = lines.filter((l) =>
    (l.warehouseId ?? null) === null &&
    !isServiceLine({ itemGroup: l.itemGroup ?? null, itemCode: l.itemCode ?? null }));
  if (offenders.length === 0) return 0;
  const codes = offenders.map((l) => l.itemCode ?? '?').join(', ');
  /* eslint-disable-next-line no-console */
  console.error(
    `${NULL_WAREHOUSE_TAG} ${where} wrote ${offenders.length} goods line(s) with no warehouse on ` +
    `${docNo ?? '(unknown doc)'}: ${codes}. These can never be allocated stock — they will sit at ` +
    `PENDING with no incoming PO until a warehouse is set.`,
  );
  return offenders.length;
}

export function signalNullWarehouseRows(
  where: string,
  docNo: string | null | undefined,
  rows: Array<Record<string, unknown>>,
): number {
  return signalNullWarehouseLines(where, docNo, rows.map((r) => ({
    itemCode: (r.item_code as string | null) ?? null,
    itemGroup: (r.item_group as string | null) ?? null,
    warehouseId: (r.warehouse_id as string | null) ?? null,
  })));
}
