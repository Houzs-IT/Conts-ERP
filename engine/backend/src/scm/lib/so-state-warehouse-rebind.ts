import { isServiceLine } from '../shared';
import { SITE_GROUPS, loadCategoryGroupByCode } from './do-not-ready-lines';

export type StateRebindLine = {
  id: string;
  itemCode: string;
  warehouseId: string | null;
  anchored: boolean;
  isSiteWork?: boolean;
};

export type StateRebindPlan = {
  offenders: Array<{ id: string; itemCode: string; currentWarehouseId: string }>;
  rebindLineIds: string[];
};

export function planStateWarehouseRebind(
  reboundWarehouseId: string | null,
  lines: StateRebindLine[],
): StateRebindPlan {
  if (!reboundWarehouseId) return { offenders: [], rebindLineIds: [] };
  const moved = lines.filter(
    (line) => line.warehouseId != null && line.warehouseId !== reboundWarehouseId && !line.isSiteWork,
  );
  const offenders = moved
    .filter((l) => l.anchored)
    .map((l) => ({ id: l.id, itemCode: l.itemCode, currentWarehouseId: l.warehouseId as string }));
  if (offenders.length > 0) return { offenders, rebindLineIds: [] };
  return { offenders: [], rebindLineIds: moved.map((l) => l.id) };
}

export async function planStateRebindForDoc(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped supabase client this SCM tree passes around
  sb: any,
  docNo: string,
  reboundWarehouseId: string,
  companyId: number | null | undefined,
): Promise<StateRebindPlan> {
  const { data: mismatchRows, error } = await sb
    .from('mfg_sales_order_items')
    .select('id, item_code, item_group, warehouse_id')
    .eq('doc_no', docNo)
    .eq('cancelled', false)
    .not('warehouse_id', 'is', null)
    .neq('warehouse_id', reboundWarehouseId);
  if (error) {
    /* eslint-disable-next-line no-console */
    console.error('[so-state-rebind] mismatch read failed — gate skipped, only NULL lines rebind:', error.message ?? error);
    return { offenders: [], rebindLineIds: [] };
  }
  const conflicts = (mismatchRows ?? []) as Array<{ id: string; item_code: string; item_group: string | null; warehouse_id: string }>;
  if (conflicts.length === 0) return { offenders: [], rebindLineIds: [] };
  const anchors = await loadSoLineDownstreamAnchors(sb, conflicts.map((r) => r.id));
  const itemCodes = [...new Set(conflicts.map((r) => String(r.item_code).trim()).filter(Boolean))];
  const groupByCode = await loadCategoryGroupByCode(sb, itemCodes, companyId);
  return planStateWarehouseRebind(reboundWarehouseId, conflicts.map((r) => ({
    id: r.id,
    itemCode: r.item_code,
    warehouseId: r.warehouse_id,
    anchored: anchors === null ? true : anchors.has(r.id),
    isSiteWork: groupByCode !== null && (
      isServiceLine({ itemGroup: r.item_group, itemCode: r.item_code })
      || SITE_GROUPS.has(String(groupByCode.get(String(r.item_code).trim()) ?? '').toUpperCase())
    ),
  })));
}

export function stateChangeConflictBody(
  reboundWarehouseId: string,
  offenders: StateRebindPlan['offenders'],
): Record<string, unknown> {
  return {
    error: 'state_change_conflicts_line_warehouse',
    reason:
      'One or more lines are already bound to a different warehouse AND have a live PO / DO cut against it. ' +
      'Changing the State would leave that downstream doc targeting the old warehouse — supplier could ship to the wrong place. ' +
      'Cancel the affected downstream doc, or move each line to the new warehouse explicitly, then retry.',
    newWarehouseId: reboundWarehouseId,
    offenders: offenders.map((r) => ({ itemCode: r.itemCode, currentWarehouseId: r.currentWarehouseId })),
  };
}

export async function loadSoLineDownstreamAnchors(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped supabase client this SCM tree passes around
  sb: any,
  lineIds: string[],
): Promise<Set<string> | null> {
  const ids = [...new Set(lineIds.filter(Boolean))];
  if (ids.length === 0) return new Set();
  const anchored = new Set<string>();

  const { data: poRows, error: poErr } = await sb
    .from('purchase_order_items')
    .select('so_item_id, po:purchase_orders!inner(status)')
    .in('so_item_id', ids)
    .not('po.status', 'in', '("CANCELLED")');
  if (poErr) return null;
  for (const r of (poRows ?? []) as Array<{ so_item_id: string | null }>) {
    if (r.so_item_id) anchored.add(r.so_item_id);
  }

  const { data: doRows, error: doErr } = await sb
    .from('delivery_order_items')
    .select('so_item_id, d:delivery_orders!inner(status)')
    .in('so_item_id', ids)
    .not('d.status', 'in', '("CANCELLED")');
  if (doErr) return null;
  for (const r of (doRows ?? []) as Array<{ so_item_id: string | null }>) {
    if (r.so_item_id) anchored.add(r.so_item_id);
  }

  return anchored;
}
