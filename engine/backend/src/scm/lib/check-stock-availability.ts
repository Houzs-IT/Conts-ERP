import { isServiceLine } from '../shared';
import { isHardBoundLine, HARD_BOUND_COMPANY_ID } from './so-stock-allocation';
import { loadUnitBoundCodes, NO_UNIT_BOUND_CODES } from './unit-bound-sku';
import { pgrestIn } from './pgrest-in-list';

export type StockLineRequest = {
  itemCode: string;
  productName: string | null;
  variantKey: string;
  qty: number;
};

export function stockCheckableLines<
  T extends { itemCode: string; itemGroup?: string | null; qty: number; soItemId?: string | null },
>(lines: T[], dedicatedlyCovered: ReadonlySet<string>): T[] {
  return lines.filter(
    (l) =>
      Number(l.qty) > 0
      && !isServiceLine({ itemGroup: l.itemGroup ?? null, itemCode: l.itemCode })
      && !(l.soItemId != null && dedicatedlyCovered.has(l.soItemId)),
  );
}

export type WarehouseAlt = {
  warehouseId: string;
  warehouseCode: string | null;
  warehouseName: string | null;
  available: number;
};

export type StockShortage = {
  itemCode: string;
  productName: string | null;
  variantKey: string;
  warehouseId: string;
  warehouseName: string | null;
  needed: number;
  available: number;
  short: number;
  alternatives: WarehouseAlt[];
};

export async function checkStockAvailability(
  sb: any,
  warehouseId: string,
  lines: StockLineRequest[],
  companyId: number | null | undefined,
): Promise<StockShortage[]> {
  type Ask = { item_code: string; variant_key: string; product_name: string | null; needed: number };
  const byItem = new Map<string, Ask>();
  for (const l of lines) {
    const qty = Number(l.qty || 0);
    if (qty <= 0) continue;
    const cur = byItem.get(l.itemCode);
    if (cur) { cur.needed += qty; }
    else byItem.set(l.itemCode, {
      item_code: l.itemCode,
      variant_key: l.variantKey ?? '',
      product_name: l.productName ?? null,
      needed: qty,
    });
  }
  const asks = [...byItem.values()];
  if (asks.length === 0) return [];

  const itemCodes = [...new Set(asks.map((b) => b.item_code))];
  const { data: balRows, error: balErr } = await pgrestIn(sb
    .from('inventory_balances')
    .select('item_code, variant_key, qty')
    .eq('warehouse_id', warehouseId), 'item_code', itemCodes);
  if (balErr) {
    // eslint-disable-next-line no-console
    console.error('[check-stock-availability] warehouse balances read failed:', (balErr as { message?: unknown }).message ?? balErr);
  }
  const balByItem = new Map<string, number>();
  for (const r of (balRows ?? []) as Array<{ item_code: string; variant_key: string | null; qty: number }>) {
    balByItem.set(r.item_code, (balByItem.get(r.item_code) ?? 0) + Number(r.qty ?? 0));
  }

  const shortBuckets: Array<{ b: Ask; available: number }> = [];
  for (const b of asks) {
    const available = balByItem.get(b.item_code) ?? 0;
    if (available < b.needed) shortBuckets.push({ b, available });
  }
  if (shortBuckets.length === 0) return [];

  // Pull warehouse names (target + alternatives) in one shot — SCOPED to the
  // active company. In the merged Houzs/2990 DB an unscoped select advertises
  // the OTHER company's warehouse to this operator; scoping the name lookup and
  // the alternatives scan below to company_id closes that. Degrades to no
  // predicate when the company is unresolved (single-company Houzs / cold-start),
  // matching scopeToCompany's fail-open on a READ.
  const scoped = Number.isInteger(companyId) && Number(companyId) > 0;
  let whQuery = sb.from('warehouses').select('id, code, name');
  if (scoped) whQuery = whQuery.eq('company_id', companyId);
  const { data: whRows } = await whQuery;
  const whById = new Map(((whRows ?? []) as Array<{ id: string; code: string; name: string }>).map((w) => [w.id, w]));
  const targetWh = whById.get(warehouseId);

  const shortCodes = [...new Set(shortBuckets.map((s) => s.b.item_code))];
  const altByItem = new Map<string, Map<string, WarehouseAlt>>();
  if (shortCodes.length > 0) {
    let altQuery = pgrestIn(sb
      .from('inventory_balances')
      .select('warehouse_id, item_code, variant_key, qty')
      .neq('warehouse_id', warehouseId), 'item_code', shortCodes)
      .gt('qty', 0);
    if (scoped) altQuery = altQuery.eq('company_id', companyId);
    const { data: altRows, error: altErr } = await altQuery;
    if (altErr) {
      // eslint-disable-next-line no-console
      console.error('[check-stock-availability] alt-warehouse balances read failed:', (altErr as { message?: unknown }).message ?? altErr);
    }
    for (const r of (altRows ?? []) as Array<{ warehouse_id: string; item_code: string; variant_key: string | null; qty: number }>) {
      const wh = whById.get(r.warehouse_id);
      const perWh = altByItem.get(r.item_code) ?? new Map<string, WarehouseAlt>();
      const cur = perWh.get(r.warehouse_id);
      if (cur) cur.available += Number(r.qty ?? 0);
      else perWh.set(r.warehouse_id, {
        warehouseId: r.warehouse_id,
        warehouseCode: wh?.code ?? null,
        warehouseName: wh?.name ?? null,
        available: Number(r.qty ?? 0),
      });
      altByItem.set(r.item_code, perWh);
    }
  }

  return shortBuckets.map(({ b, available }) => ({
    itemCode: b.item_code,
    productName: b.product_name,
    variantKey: b.variant_key,
    warehouseId,
    warehouseName: targetWh?.name ?? null,
    needed: b.needed,
    available,
    short: b.needed - available,
    alternatives: [...(altByItem.get(b.item_code)?.values() ?? [])]
      .sort((a, c) => c.available - a.available),
  }));
}

export type ShortStockBinding = { itemCode: string; poNumber: string; eta: string | null };

export const shortStockStops = (shortages: readonly unknown[], b: { asDraft?: boolean; confirmShortStock?: boolean }): boolean =>
  shortages.length > 0 && b.asDraft !== true && !b.confirmShortStock;

export const shortStockResponse = (
  shortages: StockShortage[],
  bindings: ShortStockBinding[] = [],
) => ({
  error: 'short_stock',
  message:
    `Stock not enough at the selected warehouse for ${shortages.length} line${shortages.length === 1 ? '' : 's'}. ` +
    `Confirm to ship anyway, or switch warehouse / reduce qty first.`,
  shortages,
  ...(bindings.length > 0 ? { bindings } : {}),
});

export async function dedicatedlyCoveredSoItemIds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped throughout this file
  sb: any,
  lines: Array<{ soItemId: string | null; itemCode: string; itemGroup?: string | null; qty: number }>,
  companyId: number | undefined,
): Promise<Set<string>> {
  if (companyId !== HARD_BOUND_COMPANY_ID) return new Set();
  let unitBound: ReadonlySet<string> = NO_UNIT_BOUND_CODES;
  try {
    unitBound = await loadUnitBoundCodes(sb, companyId, lines.map((l) => l.itemCode));
  } catch (e) {
    /* eslint-disable-next-line no-console */
    console.warn('[do-stock] unit-bound read failed, those lines take the pooled check:', e);
  }
  const needBySoItem = new Map<string, number>();
  for (const l of lines) {
    if (!l.soItemId) continue;
    if (!isHardBoundLine(l.itemGroup ?? null, l.itemCode) && !unitBound.has(l.itemCode)) continue;
    needBySoItem.set(l.soItemId, (needBySoItem.get(l.soItemId) ?? 0) + Number(l.qty || 0));
  }
  if (needBySoItem.size === 0) return new Set();
  const { data, error } = await sb
    .from('purchase_order_items')
    .select('so_item_id, received_qty, po:purchase_orders!inner(status)')
    .in('so_item_id', [...needBySoItem.keys()]);
  if (error) {
    /* eslint-disable-next-line no-console */
    console.warn('[do-stock] dedicated-cover read failed, falling back to the pooled check:', error.message);
    return new Set();
  }
  const receivedBySoItem = new Map<string, number>();
  for (const r of (data ?? []) as Array<{ so_item_id: string | null; received_qty: number | null; po: { status?: string } | Array<{ status?: string }> | null }>) {
    if (!r.so_item_id) continue;
    const po = Array.isArray(r.po) ? r.po[0] : r.po;
    if ((po?.status ?? '') === 'CANCELLED') continue;
    receivedBySoItem.set(r.so_item_id, (receivedBySoItem.get(r.so_item_id) ?? 0) + Number(r.received_qty ?? 0));
  }
  const covered = new Set<string>();
  const candidates = [...needBySoItem].filter(([id, need]) => (receivedBySoItem.get(id) ?? 0) >= need);
  if (candidates.length === 0) return covered;
  const byLine = new Map(lines.filter((l) => l.soItemId).map((l) => [l.soItemId as string, l]));
  const codes = [...new Set(candidates.map(([id]) => byLine.get(id)?.itemCode).filter((c): c is string => !!c))];
  const { data: bal, error: balError } = await pgrestIn(sb
    .from('inventory_balances')
    .select('item_code, warehouse_id, qty'), 'item_code', codes);
  if (balError) {
    /* eslint-disable-next-line no-console */
    console.warn('[do-stock] on-hand read failed, falling back to the pooled check:', balError.message);
    return covered;
  }
  const onHand = new Map<string, number>();
  for (const b of (bal ?? []) as Array<{ item_code: string; warehouse_id: string | null; qty: number }>) {
    const k = `${b.warehouse_id ?? ''}::${b.item_code}`;
    onHand.set(k, (onHand.get(k) ?? 0) + Number(b.qty ?? 0));
  }
  for (const [soItemId, need] of candidates) {
    const l = byLine.get(soItemId);
    if (!l) continue;
    const wh = (l as { warehouseId?: string | null }).warehouseId ?? null;
    if ((onHand.get(`${wh ?? ''}::${l.itemCode}`) ?? 0) >= need) covered.add(soItemId);
  }
  return covered;
}

export async function uncoveredStockCheckLines<
  T extends { lineRef: string; soItemId: string | null; itemCode: string; itemGroup?: string | null; qty: number },
>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped throughout this file
  sb: any,
  shippable: T[],
  lineWh: Map<string, string | null>,
  companyId: number | undefined,
): Promise<T[]> {
  const covered = await dedicatedlyCoveredSoItemIds(
    sb,
    shippable.map((l) => ({ ...l, warehouseId: lineWh.get(l.lineRef) ?? null })),
    companyId,
  );
  return stockCheckableLines(shippable, covered);
}
