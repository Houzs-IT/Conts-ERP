import { DR_SEARCH_COLS, pageRange, parseReturnListPage, returnSearchOr } from '../lib/return-list-page';
import { readStatusCounts } from '../lib/status-counts';
import { readStatusMoney } from '../lib/status-money';
import { Hono, type Context } from 'hono';
import { normalizePhone } from '../shared/phone';
import { buildVariantSummary } from '../shared';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { scopeToCompany, activeCompanyId, stampCompany, companyDocPrefix,
  crossCompanySourceRefusal,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY } from '../lib/companyScope';
import { DELIVERY_RETURN_DOC, resolveDocId } from '../lib/doc-ref';
import { stampDoLineSoRefs } from '../lib/so-ref-lookup';
import { deliveryOrderIdsForSoDocNos, inArm, projectTextBySoDocNo, soDocNosByProject } from '../lib/so-ref-search';
import { isMigratedNoStock, type MigratedFlagRow } from '../lib/migrated-no-stock';
import { writeMovements, defaultWarehouseId } from '../lib/inventory-movements';
import { assertLinkedLineItemsMatch } from '../lib/line-link-item-identity';
import { dateOrNull, coerceEmptyDates } from '../lib/date-coerce';
import { reconcileUncostedAfterIn } from '../lib/oversell-retrocost';
import { warehouseLabel } from '../lib/warehouse-label';
import { computeVariantKey, type VariantAttrs } from '../shared';
import { doLineRemaining, returnableRemainingFrom, resolveCandidateDoIds, custKeyOf, remainingUnavailableResponse, type DoRemainingLine, type DoRemainingResult } from '../lib/do-line-remaining';
import { todayMyt } from '../lib/my-time';
import { validateItemCodes, unknownItemCodeResponse, unknownProductCodeRefusal } from '../lib/validate-item-codes';
import { resolveItemGroups } from '../lib/sku-category';
import { isServiceLine } from '../shared';
import { findServiceLineCodes, serviceLinesNotReturnableResponse, serviceGuardUnavailableResponse } from '../lib/service-line-guard';
import { findUnlinkedDrLines, unlinkedReturnResponse } from '../lib/return-unlinked-lines';
import { unlinkedEditRefusal, unlinkedScanRefusal } from '../lib/unlinked-line-edit-guard';
import { mintMonthlyDocNo, insertWithDocNoRetry } from '../lib/doc-no';
import { canViewAllSales, canViewScmFinance } from '../lib/houzs-perms';
import { SO_ITEM_FINANCE_KEYS } from '../lib/finance-keys';
import { sourceUnitCostByItemId } from '../lib/source-cost';
import { resolveSalesScopeIds, salesDocOutOfScope, resolveCallerStaffId } from '../lib/salesScope';
import { enrichLinesWithFabricSupplierCode } from '../lib/fabric-supplier-code';
import { drCancelCapRefusal } from '../lib/dr-cancel-cap';
import {
  DR_FINANCE_KEYS,
  DR_HEADER_COLS,
  attachDeliveryReturnLines,
  filterDeliveryReturnList,
  gateDrListFinance,
  orderDeliveryReturnList,
  readDeliveryReturnListFilters,
  stampDrListBookSpellings,
  stampDrListSoDocNo,
  type DrLineHeader,
} from '../lib/delivery-return-list-read';

export const deliveryReturns = new Hono<{ Bindings: Env; Variables: Variables }>();
deliveryReturns.use('*', supabaseAuth);

function gateDrFinance(
  c: Parameters<typeof canViewScmFinance>[0],
  deliveryReturn: unknown,
  items: unknown,
): void {
  if (canViewScmFinance(c)) return;
  if (deliveryReturn && typeof deliveryReturn === 'object') {
    for (const k of DR_FINANCE_KEYS) delete (deliveryReturn as Record<string, unknown>)[k];
  }
  for (const it of (Array.isArray(items) ? items : []) as Array<Record<string, unknown>>) {
    for (const k of SO_ITEM_FINANCE_KEYS) delete it[k];
  }
}

const HEADER = DR_HEADER_COLS;

const ITEM =
  'id, delivery_return_id, do_item_id, item_code, item_group, description, description2, ' +
  'uom, qty_returned, condition, unit_price_sen, discount_sen, line_total_sen, ' +
  'unit_cost_sen, line_cost_sen, line_margin_sen, refund_sen, variants, notes, created_at';

const nextNum = async (sb: any, c: any): Promise<string> => {
  const d = new Date();
  const yymm = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  const p = companyDocPrefix(c);
  return mintMonthlyDocNo(sb, 'delivery_returns', 'return_number', `${p}DR-${yymm}`);
};

/* Re-derive the DR header's per-category revenue/cost totals + grand total from
   its line items. Mirrors the DO recomputeTotals plain per-category rollup.
   Called after every item mutation.

   Fails CLOSED and never throws (2026-07-17) — same contract as the SO's
   recomputeTotals (mfg-sales-orders.ts), which carries the full rationale: a
   read it cannot vouch for must not become a written total, and it aborts by
   LOGGING because this roll-up only runs AFTER its triggering line write has
   committed (a throw becomes a 500 the client retries into a duplicate line).
   See BUG-HISTORY 2026-07-17 (fix/zeroing-twins). */
async function recomputeTotals(sb: any, deliveryReturnId: string) {
  const { data: items, error: itemsErr } = await sb.from('delivery_return_items')
    .select('item_group, line_total_sen, line_cost_sen')
    .eq('delivery_return_id', deliveryReturnId);
  /* A failed READ is not an empty return, and `?? []` cannot tell them apart —
     it folded a transient blip into a ZERO header AND a ZERO refund_sen on a
     return whose lines were intact, i.e. a refund owed to a customer silently
     became no refund. The ERROR is the signal, never the emptiness: a genuinely
     empty return resolves error === null with data === [] and MUST still zero. */
  if (itemsErr) {
    /* eslint-disable-next-line no-console */
    console.error('[dr-recompute] item read failed — header left unchanged:', deliveryReturnId, itemsErr.message);
    return;
  }
  let mattressSofa = 0, bedframe = 0, accessories = 0, others = 0, total = 0, totalCost = 0;
  let mattressSofaCost = 0, bedframeCost = 0, accessoriesCost = 0, othersCost = 0;
  for (const it of (items ?? []) as Array<{ item_group: string | null; line_total_sen: number | null; line_cost_sen: number | null }>) {
    const lineTotal = Number(it.line_total_sen ?? 0);
    const lineCost  = Number(it.line_cost_sen ?? 0);
    total += lineTotal;
    totalCost += lineCost;
    const g = (it.item_group ?? '').toLowerCase();
    if (g.includes('mattress') || g.includes('sofa')) { mattressSofa += lineTotal; mattressSofaCost += lineCost; }
    else if (g.includes('bedframe')) { bedframe += lineTotal; bedframeCost += lineCost; }
    else if (g.includes('accessor')) { accessories += lineTotal; accessoriesCost += lineCost; }
    else { others += lineTotal; othersCost += lineCost; }
  }
  const margin = total - totalCost;
  const { error: updErr } = await sb.from('delivery_returns').update({
    mattress_sofa_sen: mattressSofa,
    bedframe_sen: bedframe,
    accessories_sen: accessories,
    others_sen: others,
    mattress_sofa_cost_sen: mattressSofaCost,
    bedframe_cost_sen: bedframeCost,
    accessories_cost_sen: accessoriesCost,
    others_cost_sen: othersCost,
    local_total_sen: total,
    total_cost_sen: totalCost,
    total_margin_sen: margin,
    margin_pct_basis: total > 0 ? Math.round((margin / total) * 10000) : 0,
    line_count: (items ?? []).length,
    refund_sen: total,
    updated_at: new Date().toISOString(),
  }).eq('id', deliveryReturnId);
  if (updErr) {
    /* eslint-disable-next-line no-console */
    console.error('[dr-recompute] header update failed — totals left STALE:', deliveryReturnId, updErr.message);
  }
}

/* INCREASE inventory for a DR exactly once. ROBUST: fires on create (goods are
   received back the moment the return is created). IDEMPOTENT: a pre-insert
   existence check on the DR id skips re-increasing, and the partial UNIQUE
   index uq_inv_mov_dr_source (migration 0102) is the hard backstop against a
   race. Best-effort — a movement failure never rolls back the create (audit-DLQ
   pattern, same as the rest of inventory-movements + the DO deduction).

   This is the MIRROR IMAGE of delivery-orders-mfg.ts deductInventoryForDo: it
   writes IN movements (the FIFO trigger from migration 0053/0095 creates a lot
   per IN row), one row per (item_code, variant_key) bucket. The lot's unit
   cost is seeded from the line's unit_cost_sen (sen) so returned stock
   re-enters at its original cost rather than zero. */
export async function resolveDrLineWarehouses(
  sb: any,
  items: Array<{ id: string; do_item_id?: string | null }>,
  drHeaderWarehouseId: string | null,
  companyId: number | undefined,
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const doItemIds = [...new Set(items
    .map((it) => it.do_item_id ?? null)
    .filter((x): x is string => !!x))];

  const doLineMeta = new Map<string, { soItemId: string | null; doWarehouseId: string | null }>();
  const soItemIds = new Set<string>();
  if (doItemIds.length > 0) {
    const { data: doLines } = await sb.from('delivery_order_items')
      .select('id, so_item_id, delivery_order_id').in('id', doItemIds);
    const doRows = (doLines ?? []) as Array<{ id: string; so_item_id: string | null; delivery_order_id: string }>;
    const doIds = [...new Set(doRows.map((r) => r.delivery_order_id).filter(Boolean))];
    const doHeaderWh = new Map<string, string | null>();
    if (doIds.length > 0) {
      const { data: doHeaders } = await sb.from('delivery_orders')
        .select('id, warehouse_id').in('id', doIds);
      for (const d of (doHeaders ?? []) as Array<{ id: string; warehouse_id: string | null }>) {
        doHeaderWh.set(d.id, d.warehouse_id ?? null);
      }
    }
    for (const r of doRows) {
      if (r.so_item_id) soItemIds.add(r.so_item_id);
      doLineMeta.set(r.id, { soItemId: r.so_item_id ?? null, doWarehouseId: doHeaderWh.get(r.delivery_order_id) ?? null });
    }
  }

  const soWh = new Map<string, string | null>();
  if (soItemIds.size > 0) {
    const { data: soRows } = await sb.from('mfg_sales_order_items')
      .select('id, warehouse_id').in('id', [...soItemIds]);
    for (const r of (soRows ?? []) as Array<{ id: string; warehouse_id: string | null }>) {
      soWh.set(r.id, r.warehouse_id ?? null);
    }
  }

  const fallback = drHeaderWarehouseId ?? (await defaultWarehouseId(sb, companyId));
  for (const it of items) {
    const meta = it.do_item_id ? doLineMeta.get(it.do_item_id) : undefined;
    const fromSo = meta?.soItemId ? (soWh.get(meta.soItemId) ?? null) : null;
    out.set(it.id, meta?.doWarehouseId ?? fromSo ?? fallback);
  }
  return out;
}

async function warehouseCodeMap(
  sb: any,
  ids: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (uniq.length === 0) return out;
  const { data } = await sb.from('warehouses').select('id, code, name').in('id', uniq);
  for (const w of (data ?? []) as Array<{ id: string; code: string | null; name: string | null }>) {
    out.set(w.id, warehouseLabel(w) ?? '');
  }
  return out;
}

async function resolveDrLineBatches(
  sb: any,
  items: Array<{ id: string; do_item_id?: string | null }>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const doItemIds = [...new Set(items.map((it) => it.do_item_id ?? null).filter((x): x is string => !!x))];
  if (doItemIds.length === 0) return out;
  const { data: doLines } = await sb.from('delivery_order_items')
    .select('id, so_item_id').in('id', doItemIds);
  const doRows = (doLines ?? []) as Array<{ id: string; so_item_id: string | null }>;
  const soByDoLine = new Map<string, string>();
  const soItemIds = new Set<string>();
  for (const r of doRows) { if (r.so_item_id) { soByDoLine.set(r.id, r.so_item_id); soItemIds.add(r.so_item_id); } }
  if (soItemIds.size === 0) return out;
  const batchBySo = new Map<string, string>();
  try {
    const { data: soRows, error } = await sb.from('mfg_sales_order_items')
      .select('id, allocated_batch_no').in('id', [...soItemIds]);
    if (!error) for (const r of (soRows ?? []) as Array<{ id: string; allocated_batch_no: string | null }>) {
      if (r.allocated_batch_no) batchBySo.set(r.id, r.allocated_batch_no);
    }
  } catch { /* column absent pre-0121 — no batches */ }
  for (const it of items) {
    const so = it.do_item_id ? soByDoLine.get(it.do_item_id) : undefined;
    const batch = so ? batchBySo.get(so) : undefined;
    if (batch) out.set(it.id, batch);
  }
  return out;
}

async function noStockDrLines(sb: any, items: ReadonlyArray<{ id: string; do_item_id?: string | null }>, headerDoId: string | null): Promise<Set<string>> {
  const doItemIds = [...new Set(items.map((it) => it.do_item_id ?? null).filter((x): x is string => !!x))];
  const { data: doLines } = doItemIds.length ? await sb.from('delivery_order_items').select('id, delivery_order_id').in('id', doItemIds) : { data: [] };
  const doOfLine = new Map(((doLines ?? []) as Array<{ id: string; delivery_order_id: string }>).map((l) => [l.id, l.delivery_order_id]));
  const doIds = [...new Set([...doOfLine.values(), ...(headerDoId ? [headerDoId] : [])])];
  if (doIds.length === 0) return new Set();
  const { data: dos } = await sb.from('delivery_orders').select('id, migrated_no_stock').in('id', doIds);
  const noStock = new Set(((dos ?? []) as Array<{ id: string } & MigratedFlagRow>).filter((d) => isMigratedNoStock(d)).map((d) => d.id));
  return new Set(items.filter((it) => {
    const doId = (it.do_item_id ? doOfLine.get(it.do_item_id) : null) ?? headerDoId;
    return !!doId && noStock.has(doId);
  }).map((it) => it.id));
}

async function increaseInventoryForReturn(sb: any, deliveryReturnId: string, performedBy: string): Promise<string[]> {
  const { count: existing } = await sb
    .from('inventory_movements')
    .select('id', { head: true, count: 'exact' })
    .eq('source_doc_type', 'DR')
    .eq('source_doc_id', deliveryReturnId)
    .eq('movement_type', 'IN');
  if ((existing ?? 0) > 0) return [];

  const { data: drHeader } = await sb.from('delivery_returns')
    .select('return_number, warehouse_id, company_id, delivery_order_id')
    .eq('id', deliveryReturnId).maybeSingle();
  const { data: items } = await sb.from('delivery_return_items')
    .select('id, do_item_id, item_code, description, qty_returned, item_group, variants, unit_cost_sen')
    .eq('delivery_return_id', deliveryReturnId);
  const drHeaderWarehouseId = (drHeader as { warehouse_id: string | null } | null)?.warehouse_id ?? null;
  const drNo = (drHeader as { return_number: string } | null)?.return_number ?? deliveryReturnId;
  if (!items) return [];

  const lineWh = await resolveDrLineWarehouses(
    sb,
    items as Array<{ id: string; do_item_id?: string | null }>,
    drHeaderWarehouseId,
    (drHeader as { company_id?: number | null } | null)?.company_id ?? undefined,
  );
  const lineBatch = await resolveDrLineBatches(sb, items as Array<{ id: string; do_item_id?: string | null }>);
  const noStockLines = await noStockDrLines(sb, items as Array<{ id: string; do_item_id?: string | null }>, (drHeader as { delivery_order_id?: string | null } | null)?.delivery_order_id ?? null);

  const byKey = new Map<string, {
    warehouse_id: string; item_code: string; variant_key: string; product_name: string | null; qty: number; unit_cost_sen: number; batch_no: string | null;
  }>();
  for (const it of (items as Array<{ id: string; item_code: string; description: string | null; qty_returned: number; item_group?: string | null; variants?: VariantAttrs | null; unit_cost_sen?: number | null }>)) {
    if (isServiceLine({ itemGroup: it.item_group, itemCode: it.item_code }) || noStockLines.has(it.id)) continue;
    const qty = Number(it.qty_returned ?? 0);
    if (qty <= 0) continue;
    const warehouseId = lineWh.get(it.id) ?? null;
    if (!warehouseId) continue;
    const variantKey = computeVariantKey(it.item_group ?? null, it.variants ?? null);
    const batchNo = lineBatch.get(it.id) ?? null;
    const k = `${warehouseId}::${it.item_code}::${variantKey}::${batchNo ?? ''}`;
    const cur = byKey.get(k);
    if (cur) { cur.qty += qty; }
    else byKey.set(k, {
      warehouse_id: warehouseId,
      item_code: it.item_code,
      variant_key: variantKey,
      product_name: it.description,
      qty,
      unit_cost_sen: Number(it.unit_cost_sen ?? 0),
      batch_no: batchNo,
    });
  }
  const movements = [...byKey.values()].map((m) => ({
    movement_type: 'IN' as const,
    warehouse_id: m.warehouse_id,
    item_code: m.item_code,
    variant_key: m.variant_key,
    product_name: m.product_name,
    qty: m.qty,
    unit_cost_sen: m.unit_cost_sen,
    source_doc_type: 'DR' as const,
    source_doc_id: deliveryReturnId,
    source_doc_no: drNo,
    performed_by: performedBy,
    ...(m.batch_no ? { batch_no: m.batch_no } : {}),
  }));
  const movementErrors: string[] = [];
  if (movements.length > 0) {
    const res = await writeMovements(sb, movements, (drHeader as { company_id?: number | null } | null)?.company_id ?? null);
    if (!res.ok) movementErrors.push(`IN ${drNo}: ${res.reason ?? 'unknown'}`);
    if (res.ok) await reconcileUncostedAfterIn(sb, movements, performedBy);
  }
  return movementErrors;
}

async function resyncInventoryForReturn(sb: any, deliveryReturnId: string, performedBy: string): Promise<string[]> {
  const { data: drHeader } = await sb.from('delivery_returns')
    .select('return_number, status, warehouse_id, company_id, delivery_order_id')
    .eq('id', deliveryReturnId).maybeSingle();
  if (!drHeader) return [];
  const drStatus = ((drHeader as { status: string | null }).status ?? '').toUpperCase();
  const drHeaderWarehouseId = (drHeader as { warehouse_id: string | null }).warehouse_id ?? null;
  const drNo = (drHeader as { return_number: string }).return_number ?? deliveryReturnId;

  type Bucket = { warehouse_id: string; item_code: string; variant_key: string; batch_no: string | null; product_name: string | null; qty: number; unit_cost_sen: number };
  const targetByBucket = new Map<string, Bucket>();
  if (drStatus !== 'CANCELLED') {
    const { data: items } = await sb.from('delivery_return_items')
      .select('id, do_item_id, item_code, description, qty_returned, item_group, variants, unit_cost_sen')
      .eq('delivery_return_id', deliveryReturnId);
    const lineRows = (items ?? []) as Array<{ id: string; do_item_id?: string | null; item_code: string; description: string | null; qty_returned: number; item_group?: string | null; variants?: VariantAttrs | null; unit_cost_sen?: number | null }>;
    const lineWh = await resolveDrLineWarehouses(
      sb,
      lineRows as Array<{ id: string; do_item_id?: string | null }>,
      drHeaderWarehouseId,
      (drHeader as { company_id?: number | null }).company_id ?? undefined,
    );
    const lineBatch = await resolveDrLineBatches(sb, lineRows as Array<{ id: string; do_item_id?: string | null }>);
    const noStockLines = await noStockDrLines(sb, lineRows, (drHeader as { delivery_order_id?: string | null }).delivery_order_id ?? null);
    for (const it of lineRows) {
      if (isServiceLine({ itemGroup: it.item_group, itemCode: it.item_code }) || noStockLines.has(it.id)) continue;
      const qty = Number(it.qty_returned ?? 0);
      if (qty <= 0) continue;
      const warehouseId = lineWh.get(it.id) ?? null;
      if (!warehouseId) continue;
      const variant_key = computeVariantKey(it.item_group ?? null, it.variants ?? null);
      const batch_no = lineBatch.get(it.id) ?? null;
      const k = `${warehouseId}::${it.item_code}::${variant_key}::${batch_no ?? ''}`;
      const cur = targetByBucket.get(k);
      if (cur) { cur.qty += qty; }
      else targetByBucket.set(k, { warehouse_id: warehouseId, item_code: it.item_code, variant_key, batch_no, product_name: it.description, qty, unit_cost_sen: Number(it.unit_cost_sen ?? 0) });
    }
  }

  type Agg = { net_in: number; product_name: string | null };
  const aggByBucket = new Map<string, Agg>();
  const addMov = (m: { movement_type: string; warehouse_id: string; item_code: string; variant_key: string | null; batch_no?: string | null; qty: number; product_name: string | null }) => {
    const k = `${m.warehouse_id}::${m.item_code}::${m.variant_key ?? ''}::${m.batch_no ?? ''}`;
    let agg = aggByBucket.get(k);
    if (!agg) { agg = { net_in: 0, product_name: m.product_name }; aggByBucket.set(k, agg); }
    const q = Number(m.qty ?? 0);
    if (m.movement_type === 'IN') agg.net_in += q;
    else if (m.movement_type === 'OUT') agg.net_in -= q;
    else if (m.movement_type === 'ADJUSTMENT') agg.net_in += q;
    if (!agg.product_name) agg.product_name = m.product_name;
  };
  const readDrMovs = async (sourceType: string) => {
    const sel = 'movement_type, warehouse_id, item_code, variant_key, batch_no, qty, product_name';
    let res = await sb.from('inventory_movements').select(sel)
      .eq('source_doc_type', sourceType).eq('source_doc_id', deliveryReturnId);
    if (res.error && (res.error.message ?? '').includes('batch_no')) {
      res = await sb.from('inventory_movements')
        .select('movement_type, warehouse_id, item_code, variant_key, qty, product_name')
        .eq('source_doc_type', sourceType).eq('source_doc_id', deliveryReturnId);
    }
    return (res.data ?? []) as any[];
  };
  for (const m of await readDrMovs('DR')) addMov(m);
  for (const m of await readDrMovs('ADJUSTMENT')) addMov(m);

  const allKeys = new Set<string>([...targetByBucket.keys(), ...aggByBucket.keys()]);
  type MovOut = Parameters<typeof writeMovements>[1][number];
  const writes: MovOut[] = [];
  for (const k of allKeys) {
    const t = targetByBucket.get(k);
    const a = aggByBucket.get(k) ?? { net_in: 0, product_name: null };
    const delta = (t?.qty ?? 0) - a.net_in;
    if (delta === 0) continue;
    const parts = k.split('::');
    const batchNo = parts[3] || null;
    const note = drStatus === 'CANCELLED'
      ? `Delivery return ${drNo} cancelled — reversing return (stock removed)`
      : `Delivery return ${drNo} line edited — resyncing returned stock`;
    const base = {
      warehouse_id: parts[0] ?? '',
      item_code: parts[1] ?? '',
      variant_key: parts[2] ?? '',
      product_name: t?.product_name ?? a.product_name ?? null,
      source_doc_type: 'ADJUSTMENT' as const,
      source_doc_id: deliveryReturnId,
      source_doc_no: drNo,
      performed_by: performedBy,
      notes: note,
    };
    if (batchNo) {
      writes.push(delta > 0
        ? { ...base, movement_type: 'IN', qty: delta, unit_cost_sen: t?.unit_cost_sen ?? 0, batch_no: batchNo }
        : { ...base, movement_type: 'OUT', qty: -delta, batch_no: batchNo });
    } else {
      writes.push({
        ...base,
        movement_type: 'ADJUSTMENT',
        qty: delta,
        unit_cost_sen: delta > 0 ? (t?.unit_cost_sen ?? 0) : 0,
      });
    }
  }
  const resyncErrors: string[] = [];
  if (writes.length > 0) {
    const wrote = await writeMovements(sb, writes, (drHeader as { company_id?: number | null } | null)?.company_id ?? null);
    if (!wrote.ok) resyncErrors.push('return resync: ' + (wrote.reason ?? 'unknown'));
    await reconcileUncostedAfterIn(sb, writes, performedBy);
    try {
      const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
      await queueAllocationRecompute(sb, 'post-dr-resync');
    } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-dr-resync failed:', e); }
  }
  await reopenSoFromReturn(sb, deliveryReturnId, performedBy);
  return resyncErrors;
}

async function reopenSoFromReturn(
  sb: any,
  deliveryReturnId: string,
  actorId?: string | null,
): Promise<void> {
  try {
    const docs = new Set<string>();
    const { data: drHdr } = await sb.from('delivery_returns')
      .select('delivery_order_id').eq('id', deliveryReturnId).maybeSingle();
    const doId = (drHdr as { delivery_order_id: string | null } | null)?.delivery_order_id ?? null;
    if (doId) {
      const { data: doHdr } = await sb.from('delivery_orders')
        .select('so_doc_no').eq('id', doId).maybeSingle();
      const so = (doHdr as { so_doc_no: string | null } | null)?.so_doc_no ?? null;
      if (so) docs.add(so);
    }
    if (docs.size === 0) {
      const { data: drItems } = await sb.from('delivery_return_items')
        .select('do_item_id').eq('delivery_return_id', deliveryReturnId);
      const doItemIds = [...new Set(((drItems ?? []) as Array<{ do_item_id: string | null }>)
        .map((r) => r.do_item_id).filter((x): x is string => !!x))];
      if (doItemIds.length > 0) {
        const { data: doItems } = await sb.from('delivery_order_items')
          .select('so_item_id').in('id', doItemIds);
        const soItemIds = [...new Set(((doItems ?? []) as Array<{ so_item_id: string | null }>)
          .map((r) => r.so_item_id).filter((x): x is string => !!x))];
        if (soItemIds.length > 0) {
          const { data: soItems } = await sb.from('mfg_sales_order_items')
            .select('doc_no').in('id', soItemIds);
          for (const r of (soItems ?? []) as Array<{ doc_no: string | null }>) {
            if (r.doc_no) docs.add(r.doc_no);
          }
        }
      }
    }
    if (docs.size === 0) return;
    const { syncSoDeliveredFromDo } = await import('../lib/so-delivery-sync');
    await syncSoDeliveredFromDo(sb, [...docs], actorId ?? null);
  } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-delivered-sync] post-dr failed:', e); }
}

/* Commander 2026-05-30 (Phase B) — LINE-LEVEL, QUANTITY-BASED DO → Delivery
   Return remaining.

     remaining_to_return = delivered − returned          (owner 2026-09-20)

   NOT delivered − invoiced − returned. Returning used to share ONE pool with
   invoicing, so a fully-invoiced DO had remaining_to_return = 0 — the picker
   showed nothing and no return could be started. That blocked the ordinary
   retail flow: the customer pays, the DO is invoiced, THEN part of it comes
   back. Whether goods can come back is a fact about what physically shipped, not
   about billing, so this subtracts only prior returns and caps total returns at
   what was delivered.

   The INVOICE pool is unchanged — doLineRemaining/'invoiceable' still subtracts
   returned — so returned goods still can't be invoiced and nothing double-bills.
   The MONEY side of returning invoiced goods (credit note / AR reversal) is a
   separate, deferred phase; this only lets stock come back. Cancelling a return
   releases its qty (it drops out of `returned`). */
async function doReturnableRemaining(sb: any, doIds: string[]): Promise<DoRemainingResult> {
  const base = await doLineRemaining(sb, doIds, 'delivered');
  if (!base.ok) return base;
  return { ok: true, lines: returnableRemainingFrom(base.lines) };
}

/* Over-return guard for the bulk create POST. Every DO-linked line must respect
   the returnable pool (delivered − returned). Callers reject lines
   with no doItemId BEFORE calling this (bug #16 — "no DO, no Return"), so any line
   reaching here is DO-linked. Mirrors the convert-from-DO picker's per-line check
   so the New-Return form is not a back door that returns more than was delivered.
   Returns a 409 body to reject, or null to allow. */
type DrOverRemainingRefusal =
  | { status: 409; body: { error: string; message: string; lines: Array<{ doItemId: string; requested: number; remaining: number }> } }
  | { status: 503; body: { error: string; message: string } };

async function checkDrOverRemaining(
  sb: any,
  items: Array<Record<string, unknown>>,
): Promise<DrOverRemainingRefusal | null> {
  const wanted = new Map<string, number>();
  for (const it of items) {
    const doItemId = (it.doItemId as string | undefined) ?? null;
    if (!doItemId) continue;
    const q = Number(it.qtyReturned ?? it.qty ?? 0);
    wanted.set(doItemId, (wanted.get(doItemId) ?? 0) + q);
  }
  if (wanted.size === 0) return null;

  const ids = [...wanted.keys()];
  const { data: rows, error } = await sb
    .from('delivery_order_items')
    .select('id, delivery_order_id')
    .in('id', ids);
  /* WAS `return null` — "load failure → don't block; the insert will surface
     real errors". It does not: the insert is a plain INSERT with no cap of its
     own, so the only thing standing between a blip and an over-return WAS this
     read. A guard that answers "allowed" when it could not run is not a guard. */
  if (error) return { status: 503, body: remainingUnavailableResponse(`delivery_order_items: ${error.message}`) };
  const doIds = [...new Set((rows ?? []).map((r: { delivery_order_id: string }) => r.delivery_order_id))] as string[];
  const remaining = await doReturnableRemaining(sb, doIds);
  if (!remaining.ok) return { status: 503, body: remainingUnavailableResponse(remaining.reason) };

  const offenders: Array<{ doItemId: string; requested: number; remaining: number }> = [];
  for (const [doItemId, requested] of wanted) {
    const open = remaining.lines.get(doItemId)?.remaining ?? 0;
    if (requested > open) offenders.push({ doItemId, requested, remaining: open });
  }
  if (offenders.length === 0) return null;
  return {
    status: 409,
    body: {
      error: 'over_remaining',
      message: 'One or more lines return more than the remaining (delivered − returned) quantity.',
      lines: offenders,
    },
  };
}

/* Build one delivery_return_items insert row from a client line payload.
   Shared by POST / (bulk create), POST /:id/items (single add), and the
   convert-from-DO copy. Computes line_total / line_cost / margin so
   recomputeTotals can roll them up.

   `sourceCostByDoItem` (lib/source-cost) is the server's own read of the SOURCE
   DO line's unit_cost_sen. When the line is DO-linked it WINS over the
   client's `unitCostSen` unconditionally — a return must be booked at the cost
   the DO actually shipped at, and that is a historical snapshot, not a catalog
   lookup. Ignoring the client here is what makes stripping the cost off
   /returnable-do-lines safe: a non-finance caller now echoes nothing that can
   reach the column (the #632 trap, disarmed at its root rather than trusted not
   to fire). A free-hand line has no source row, so it keeps the client value. */
function buildItemRow(
  deliveryReturnId: string,
  it: Record<string, unknown>,
  sourceCostByDoItem?: Map<string, number>,
) {
  const qty = Number(it.qtyReturned ?? it.qty ?? 1);
  const unitPrice = Number(it.unitPriceSen ?? 0);
  const discount = Number(it.discountSen ?? 0);
  const doItemId = (it.doItemId as string | undefined) ?? undefined;
  const sourceCost = doItemId ? sourceCostByDoItem?.get(doItemId) : undefined;
  const unitCost = sourceCost !== undefined ? sourceCost : Number(it.unitCostSen ?? 0);
  const lineTotal = Math.max(0, (qty * unitPrice) - discount);
  const lineCost = qty * unitCost;
  const itemGroup = (it.itemGroup as string) ?? null;
  const variants = (it.variants as unknown) ?? null;
  const refund = it.refundSen !== undefined ? Number(it.refundSen) : lineTotal;
  return {
    delivery_return_id: deliveryReturnId,
    do_item_id: (it.doItemId as string | undefined) ?? null,
    item_code: it.itemCode,
    item_group: itemGroup,
    description: (it.description as string) ?? null,
    description2: buildVariantSummary(String(itemGroup ?? ''), (variants as Record<string, unknown> | null) ?? null) || (it.description2 as string) || null,
    uom: (it.uom as string) ?? 'UNIT',
    qty_returned: qty,
    condition: (it.condition as string) ?? null,
    unit_price_sen: unitPrice,
    discount_sen: discount,
    line_total_sen: lineTotal,
    unit_cost_sen: unitCost,
    line_cost_sen: lineCost,
    line_margin_sen: lineTotal - lineCost,
    refund_sen: refund,
    variants,
    notes: (it.notes as string | undefined) ?? null,
  };
}

const DR_STATUS_BUCKETS: Readonly<Record<string, string[] | undefined>> = {
  draft: [],
  open: ['PENDING', 'RECEIVED'],
  inspected: ['INSPECTED'],
  refunded: ['REFUNDED', 'CREDIT_NOTED'],
  cancelled: ['REJECTED', 'CANCELLED'],
};

type StatusNarrowable = {
  in(column: string, values: string[]): StatusNarrowable;
  is(column: string, value: null): StatusNarrowable;
  or(filters: string): StatusNarrowable;
};

function inStatuses<Q>(builder: Q, statuses: string[]): Q {
  const narrowable = builder as unknown as StatusNarrowable;
  return (statuses.length > 0 ? narrowable.in('status', statuses) : narrowable.is('id', null)) as unknown as Q;
}

async function readDrListSummary(
  sb: Context<{ Bindings: Env; Variables: Variables }>['var']['supabase'],
  c: Context<{ Bindings: Env; Variables: Variables }>,
  scopeIds: string[] | null,
  narrowed: <Q>(builder: Q) => Q,
): Promise<{ statusCounts: Record<string, number>; summary: { refundSen: number; pendingCount: number; refundedCount: number } } | { error: string }> {
  const noStatus = { status: null };
  const headCount = () => filterDeliveryReturnList(sb.from('delivery_returns').select('id', { count: 'exact', head: true }), noStatus, c, scopeIds);
  const bucketNames = Object.keys(DR_STATUS_BUCKETS);
  const [allCount, ...bucketCounts] = await Promise.all([
    headCount(),
    ...bucketNames.map((name) => inStatuses(headCount(), DR_STATUS_BUCKETS[name] ?? [])),
  ]);
  const counted = readStatusCounts({ all: allCount, ...Object.fromEntries(bucketNames.map((name, i) => [name, bucketCounts[i]])) });
  if (!counted.ok) return { error: counted.reason };
  const shownHeadCount = () => narrowed(headCount());
  const [pendingOpen, pendingInspected, refunded, money] = await Promise.all([
    inStatuses(shownHeadCount(), DR_STATUS_BUCKETS.open ?? []),
    inStatuses(shownHeadCount(), DR_STATUS_BUCKETS.inspected ?? []),
    inStatuses(shownHeadCount(), DR_STATUS_BUCKETS.refunded ?? []),
    readStatusMoney((select) => narrowed(filterDeliveryReturnList(sb.from('delivery_returns').select(select), noStatus, c, scopeIds)), 'local_total_sen', DR_STATUS_BUCKETS as Record<string, string[]>),
  ]);
  const shown = readStatusCounts({ pendingOpen, pendingInspected, refunded });
  if (!shown.ok) return { error: shown.reason };
  if (money === undefined) return { error: 'refund total could not be read' };
  return {
    statusCounts: counted.counts,
    summary: { refundSen: money.all, pendingCount: shown.counts.pendingOpen + shown.counts.pendingInspected, refundedCount: shown.counts.refunded },
  };
}

export async function deliveryReturnListHandler(c: Context<{ Bindings: Env; Variables: Variables }>) {
  const sb = c.get('supabase');
  /* Row-level visibility scope — the SAME rule and the SAME source of truth as
     the SO / DO / SI list handlers (lib/salesScope): view-all callers
     (`scm.so.view_all` or a director position via canViewAllSales) are
     unrestricted; everyone else sees SELF + their full manager_id downline.
     DR was the one sales document that row-scoped NOBODY, so every salesperson
     read every other salesperson's returns while the sibling lists denied them.
     A NULL salesperson_id row is NOT visible to a scoped caller — `.in()` never
     matches NULL, the same way SO/DO/SI already behave, and salesScope's
     salesDocOutOfScope rules null out-of-scope explicitly. An unattributed
     return stays visible to every view-all caller, who can assign its
     salesperson via PATCH /:id and hand it back to the rep's list.
     NOTE: must pass the REAL Houzs integer user id (houzsUser) — user.id here
     is the bridge's pinned system staff uuid, and feeding that to the scope
     lookup is the documented non-admin 500. */
  const scopeIds = await resolveSalesScopeIds(sb, c.env, c.get('houzsUser')?.id, canViewAllSales(c));
  const filters = readDeliveryReturnListFilters((k) => c.req.query(k));
  const paged = parseReturnListPage((k) => c.req.query(k));
  const bucketStatuses = paged ? DR_STATUS_BUCKETS[String(c.req.query('bucket') ?? '')] : undefined;
  let searchOr: string | null = null;
  if (paged) {
    searchOr = returnSearchOr(DR_SEARCH_COLS, paged.q);
    let projectDoIds: string[] = [];
    if (searchOr) {
      try {
        projectDoIds = await deliveryOrderIdsForSoDocNos(sb, c, await soDocNosByProject(sb, c, paged.q));
      } catch (e) {
        console.warn('[delivery-returns] project search skipped', e instanceof Error ? e.message : e);
      }
      searchOr = [searchOr, ...inArm('delivery_order_id', projectDoIds)].join(',');
    }
  }
  const narrowed = <Q>(builder: Q): Q => {
    const withBucket = bucketStatuses ? inStatuses(builder, bucketStatuses) : builder;
    return searchOr ? (withBucket as unknown as StatusNarrowable).or(searchOr) as unknown as Q : withBucket;
  };
  const q = narrowed(filterDeliveryReturnList(sb.from('delivery_returns').select(HEADER, paged ? { count: 'exact' } : undefined), filters, c, scopeIds));
  const ordered = orderDeliveryReturnList(q);
  const { data, error, count } = await (paged ? ordered.range(...pageRange(paged)) : ordered.limit(500));
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const rows = (data ?? []) as unknown as Array<DrLineHeader & Record<string, unknown>>;
  await stampDrListSoDocNo(sb, c, rows);
  try {
    const projectBySo = await projectTextBySoDocNo(sb, c, rows.map((row) => String(row.so_doc_no ?? '')));
    for (const row of rows) row.so_project = projectBySo.get(String(row.so_doc_no ?? '')) ?? null;
  } catch (e) {
    console.warn('[delivery-returns] project names skipped', e instanceof Error ? e.message : e);
  }
  await stampDrListBookSpellings(sb, c, rows);
  gateDrListFinance(rows, canViewScmFinance(c));
  const attached = await attachDeliveryReturnLines(sb, c, rows);
  if (attached.error !== null) return c.json({ error: 'load_failed', reason: attached.error }, 500);
  if (paged) {
    const tiles = c.req.query('summary') === '1' ? await readDrListSummary(sb, c, scopeIds, narrowed) : null;
    if (tiles && 'error' in tiles) return c.json({ error: 'summary_failed', reason: tiles.error }, 500);
    return c.json({ deliveryReturns: attached.rows, total: count ?? attached.rows.length, page: paged.page, pageSize: paged.pageSize, ...(tiles ?? {}) });
  }
  return c.json({ deliveryReturns: attached.rows });
}
deliveryReturns.get('/', deliveryReturnListHandler);

deliveryReturns.get('/returnable-do-lines', async (c) => {
  const sb = c.get('supabase');
  const candidates = await resolveCandidateDoIds(sb, c.req.query('doIds'), activeCompanyId(c), 'delivered');
  if (!candidates.ok) return c.json({ error: 'load_failed', reason: candidates.reason }, 500);
  if (candidates.doIds.length === 0) return c.json({ lines: [] });
  const remaining = await doReturnableRemaining(sb, candidates.doIds);
  if (!remaining.ok) return c.json({ error: 'load_failed', reason: remaining.reason }, 500);
  const lines = [...remaining.lines.values()].filter((l) => l.remaining > 0);
  if (!canViewScmFinance(c)) {
    for (const l of lines) delete (l as unknown as Record<string, unknown>).unitCostSen;
  }
  await stampDoLineSoRefs(sb, lines, (q) => scopeToCompany(q, c), 'returnable-do-lines');
  return c.json({ lines });
});

deliveryReturns.get('/:id', async (c) => {
  const sb = c.get('supabase');
  const resolved = await resolveDocId(DELIVERY_RETURN_DOC, c.req.param('id'), (q) => scopeToCompany(q, c), sb);
  if (!resolved.ok) return c.json(resolved.body, resolved.status);
  const id = resolved.id;
  const [h, i] = await Promise.all([
    scopeToCompany(sb.from('delivery_returns').select(HEADER).eq('id', id), c).maybeSingle(),
    sb.from('delivery_return_items').select(ITEM).eq('delivery_return_id', id).order('created_at'),
  ]);
  if (h.error) return c.json({ error: 'load_failed', reason: h.error.message }, 500);
  if (!h.data) return c.json({ error: 'not_found' }, 404);
  /* Own/downline sales scope (lib/salesScope.ts) — mirror the list scope above,
     exactly as the DO and SI details do. A scoped seller must not read another
     salesperson's return by enumerating ids; out-of-scope → 404, indistinguishable
     from a missing one. Directors/view-all bypass. HEADER carries salesperson_id
     already. Runs BEFORE the warehouse resolution so an out-of-scope id costs no
     extra queries. */
  {
    const sp = (h.data as { salesperson_id?: number | string | null }).salesperson_id;
    if (await salesDocOutOfScope(sb, c.env, c.get('houzsUser')?.id, canViewAllSales(c), sp)) {
      return c.json({ error: 'not_found' }, 404);
    }
  }
  const rawItems = (i.data ?? []) as unknown as Array<{ id: string; do_item_id?: string | null } & Record<string, unknown>>;
  const headerWh = (h.data as { warehouse_id?: string | null }).warehouse_id ?? null;
  const lineWh = await resolveDrLineWarehouses(sb, rawItems, headerWh, activeCompanyId(c));
  const codeMap = await warehouseCodeMap(sb, [...lineWh.values()]);
  const items = rawItems.map((it) => {
    const wid = lineWh.get(it.id) ?? null;
    return { ...it, warehouse_id: wid, warehouse_code: wid ? (codeMap.get(wid) ?? null) : null };
  });
  /* Finance gate — cost / margin (header + per line) reach ONLY a finance-viewer.
     The refund/total everyone is meant to see (local_total_sen / refund_sen /
     line_total_sen) are deliberately NOT stripped. */
  gateDrFinance(c, h.data, items);
  await enrichLinesWithFabricSupplierCode(sb, c, items);
  return c.json({ deliveryReturn: h.data, items });
});

async function insertHeader(sb: any, userId: string, body: Record<string, unknown>, c: any) {
  const phoneRaw = (body.phone as string | undefined) ?? null;
  const emPhoneRaw = (body.emergencyContactPhone as string | undefined) ?? null;
  const salespersonId =
    (body.salespersonId as string | null | undefined) ??
    (await resolveCallerStaffId(sb, c.get('houzsUser')?.id));
  return insertWithDocNoRetry<{ id: string; return_number: string }>(
    () => nextNum(sb, c),
    (returnNumber) => sb.from('delivery_returns').insert({
    company_id: activeCompanyId(c),
    return_number: returnNumber,
    do_doc_no: (body.doDocNo as string) ?? null,
    delivery_order_id: (body.deliveryOrderId as string) ?? null,
    sales_invoice_id: (body.salesInvoiceId as string) ?? null,
    debtor_code: (body.debtorCode as string) ?? null,
    debtor_name: (body.debtorName ?? body.customerName) as string,
    return_date: dateOrNull(body.returnDate) ?? todayMyt(),
    reason: (body.reason as string) ?? null,
    address1: (body.address1 as string) ?? null,
    address2: (body.address2 as string) ?? null,
    city: (body.city as string) ?? null,
    state: (body.state as string) ?? (body.customerState as string) ?? null,
    customer_state: (body.customerState as string) ?? (body.state as string) ?? null,
    customer_country: (body.customerCountry as string) ?? null,
    postcode: (body.postcode as string) ?? null,
    phone: phoneRaw ? (normalizePhone(phoneRaw) ?? phoneRaw) : null,
    salesperson_id: salespersonId,
    agent: (body.agent as string) ?? null,
    email: (body.email as string) ?? null,
    customer_type: (body.customerType as string) ?? null,
    building_type: (body.buildingType as string) ?? null,
    branding: (body.branding as string) ?? null,
    venue: (body.venue as string) ?? null,
    venue_id: (body.venueId as string) ?? null,
    ref: (body.ref as string) ?? null,
    customer_so_no: (body.customerSoNo as string) ?? null,
    sales_location: (body.salesLocation as string) ?? null,
    note: (body.note as string) ?? null,
    emergency_contact_name: (body.emergencyContactName as string) ?? null,
    emergency_contact_phone: emPhoneRaw ? (normalizePhone(emPhoneRaw) ?? emPhoneRaw) : null,
    emergency_contact_relationship: (body.emergencyContactRelationship as string) ?? null,
    warehouse_id: (body.warehouseId as string) ?? null,
    currency: (body.currency as string) ?? 'MYR',
    status: 'RECEIVED',
    received_at: new Date().toISOString(),
    notes: (body.notes as string) ?? null,
    created_by: userId,
    }).select(HEADER).single(),
  );
}

/* CROSS-COMPANY GUARD for the DO -> DR conversion.

   companyScope.ts names four converters of this shape (SO->DO, SO->SI, DO->SI,
   PO->GRN) and every one of them refuses a source document from another
   company. DO -> DR is a FIFTH and had no check at all: both create paths take
   the source DO from the request and insertHeader stamps `activeCompanyId(c)`,
   so a 2990 delivery returned while the switcher said Houzs minted a HOUZS
   return — Houzs doc number, Houzs company_id — which then writes the stock IN
   and re-opens the source SO against Houzs' books for goods Houzs never sold.

   REFUSE, not inherit, for the same reason as the SI converter: the return is
   minted under the ACTIVE company's numbering, so inheriting would leave the
   doc number and the company_id disagreeing. Unresolved company / NULL source
   company degrade to allowed — the three-state sentinel, as everywhere. */
/* ONE CALLER LEFT: the bare-create POST / below. The /from-do + /from-dos
   converter used this too and no longer does — it scopes its source reads
   instead, so a cross-company DO is not visible to it and a refusal there could
   never fire. POST / keeps the refusal because its source DO arrives as an
   OPTIONAL body field on a path that also serves manual, DO-less returns: there
   is no single source read to scope, and the ids come from two places (the
   header deliveryOrderId and each line's doItemId).

   DELEGATES to crossCompanySourceRefusal (scm/lib/companyScope.ts) since
   2026-08-13. This was its own copy of the rule, and grns.ts had a third —
   three implementations of one invariant, each named differently, which is
   precisely why four conversions were guarded and seven were not with nothing
   in the code saying which was which.

   The shared primitive also FAILS CLOSED on a read error, which this copy did
   not: it destructured `data` and dropped `error`, so a transient failure read
   as "no offending source" and let the conversion through. A conversion moves
   money; "unknown" must not resolve to "allowed". */
async function crossCompanyDoSourceBlocked(sb: any, c: any, doIds: string[]) {
  const res = await crossCompanySourceRefusal(sb, c, 'delivery_orders', doIds, 'do_number');
  if (res && 'loadError' in res) {
    return {
      error: 'cross_company_check_failed',
      message: 'Could not verify which company that delivery order belongs to. Try again.',
    };
  }
  return res?.blocked ?? null;
}

deliveryReturns.post('/', async (c) => {
  /* company-scope: the only by-id write here is the ROLLBACK — the header this
     handler inserted moments earlier is deleted when the child insert fails.
     insertHeader / insertWithDocNoRetry stamp the active company on that row, so
     the id is not caller-supplied and cannot name another company's document.
     Verified 2026-08-13 by reading the handler end to end. */
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const debtorName = (body.debtorName ?? body.customerName) as string | undefined;
  if (!debtorName) return c.json({ error: 'debtor_name_required' }, 400);
  let items = (body.items as Array<Record<string, unknown>> | undefined) ?? [];
  if (!Array.isArray(items) || items.length === 0) return c.json({ error: 'items_required' }, 400);

  const sb = c.get('supabase'); const user = c.get('user');

  {
    const codeCheck = await validateItemCodes(sb, items.map((it) => it.itemCode as string | null | undefined), activeCompanyId(c));
    if (!codeCheck.ok) return c.json(unknownItemCodeResponse(codeCheck.unknown), 409);
  }

  items = await resolveItemGroups(sb, items, activeCompanyId(c) ?? null);

  {
    const doIds: string[] = [];
    const headerDoId = (body.deliveryOrderId as string | undefined) ?? null;
    if (headerDoId) doIds.push(headerDoId);
    const doItemIds = [...new Set(items
      .map((it) => (it.doItemId as string | undefined) ?? null)
      .filter((x): x is string => !!x))];
    if (doItemIds.length > 0) {
      const { data: parents, error: parentsErr } = await sb.from('delivery_order_items')
        .select('delivery_order_id').in('id', doItemIds);
      if (parentsErr) return c.json({ error: 'lookup_failed', reason: parentsErr.message }, 500);
      for (const r of ((parents ?? []) as Array<{ delivery_order_id: string | null }>)) {
        if (r.delivery_order_id) doIds.push(r.delivery_order_id);
      }
    }
    const blocked = await crossCompanyDoSourceBlocked(sb, c, doIds);
    if (blocked) return c.json(blocked, 409);
  }

  /* An unlinked line on a return that NAMES a Delivery Order still brings the
     stock back IN, but counts against no DO line — so the returned pool never
     moves and the same goods can be returned again. Same shape that let one
     Sales Order ship twice (docs/unlinked-line-duplicate-coe.md); refused only
     when the named DO already contains that item, so a goodwill item added to a
     return still passes. */
  {
    const unlinked = await findUnlinkedDrLines(
      sb,
      (body.deliveryOrderId as string | undefined) ?? null,
      (body.doDocNo as string | undefined) ?? null,
      items.map((it, idx) => ({
        lineRef: String(idx),
        itemCode: String(it.itemCode ?? ''),
        qty: Number(it.qtyReturned ?? it.qty ?? 0),
        soItemId: (it.doItemId as string | undefined) ?? null,
      })),
    );
    const bad = unlinkedScanRefusal(unlinked, (o) => unlinkedReturnResponse(o, 'delivery'));
    if (bad) return c.json(bad, 409);
  }

  /* P1 SO-SKU spec §4.6 — SERVICE lines (delivery fee / dispose / lift) ride
     SO→DO→SI but are NOT returnable goods: a DR line for one would write
     phantom stock IN. Reject the whole request so the operator removes them. */
  {
    const svc = await findServiceLineCodes(sb, items.map((it) => ({
      itemCode: it.itemCode as string | null | undefined,
      itemGroup: it.itemGroup as string | null | undefined,
    })), activeCompanyId(c));
    if (!svc.ok) return c.json(serviceGuardUnavailableResponse(svc.reason), 409);
    if (svc.codes.length > 0) return c.json(serviceLinesNotReturnableResponse(svc.codes), 409);
  }

  {
    const freeEntry = items.filter((it) => !((it.doItemId as string | undefined) ?? null));
    if (freeEntry.length > 0) {
      return c.json({
        error: 'do_link_required',
        message: 'Every return line must reference a delivered Delivery Order line. Only shipped goods can be returned.',
        lines: freeEntry.map((it) => ({ itemCode: (it.itemCode as string) ?? null })),
      }, 409);
    }
  }

  /* Remaining-to-return guard — every DO-linked line must respect the live
     Pending pool. Mirrors the convert-from-DO picker so the New-Return form
     can't over-return a delivered line. */
  {
    const over = await checkDrOverRemaining(sb, items);
    if (over) return c.json(over.body, over.status);
  }

  /* IDENTITY, not just the key — docs/bugs/0672 site 15. The guards around this
     one prove the delivery line's company and that the return does not exceed
     what was delivered; none proves it is the SAME PRODUCT. The return books
     stock back IN against this link and `doLineRemaining` subtracts it from the
     source line's remaining, so a wrong link returns goods to the wrong product
     and re-opens a delivery that was fully invoiced. */
  {
    const idc = await assertLinkedLineItemsMatch(sb, 'delivery_order_items',
      (items as Array<Record<string, unknown>>).map((it) => ({ linkId: (it.doItemId as string | undefined) ?? null, itemCode: it.itemCode })),
      { source: 'Delivery Order line' });
    if (!idc.ok) return c.json(idc.body, idc.status);
  }

  const { data: header, error: hErr } = await insertHeader(sb, user.id, body, c);
  if (hErr) return c.json({ error: 'insert_failed', reason: hErr.message }, 500);
  const h = header as unknown as { id: string; return_number: string };

  /* Re-derive every DO-linked line's cost from the SOURCE DO line, server-side.
     The New-Return form seeds its drafts off /returnable-do-lines and posts the
     cost back; trusting that echo is what a finance strip would have turned into
     a silent "book at cost 0" (#632). */
  const sourceCostByDoItem = await sourceUnitCostByItemId(
    sb, 'delivery_order_items', items.map((it: Record<string, unknown>) => it.doItemId as string | undefined),
    activeCompanyId(c) ?? null);
  const rows = items.map((it) => buildItemRow(h.id, it, sourceCostByDoItem));
  const { error: iErr } = await sb.from('delivery_return_items').insert(stampCompany(rows, c));
  if (iErr) { await sb.from('delivery_returns').delete().eq('id', h.id); return c.json({ error: 'items_insert_failed', reason: iErr.message }, 500); }
  await recomputeTotals(sb, h.id);

  /* Bug #3/#11 — over-return race guard. checkDrOverRemaining above is
     read-before-write, so two parallel returns of the same DO line could both
     pass and over-return. After inserting (and BEFORE writing any stock), re-derive
     the live remaining for the referenced DO lines — now counting THIS DR — and
     ROLLBACK (delete the just-created DR) if any line went negative. No inventory
     was written yet, so the rollback is clean. Mirrors the /from-sos Edge #E
     pattern. */
  {
    const drItemDoIds = [...new Set(items
      .map((it) => (it.doItemId as string | undefined) ?? null)
      .filter((x): x is string => !!x))];
    if (drItemDoIds.length > 0) {
      const { data: rowsForDo, error: rowsErr } = await sb.from('delivery_order_items')
        .select('delivery_order_id').in('id', drItemDoIds);
      const doIds = [...new Set(((rowsForDo ?? []) as Array<{ delivery_order_id: string }>)
        .map((r) => r.delivery_order_id))];
      const recheck = rowsErr
        ? { ok: false as const, reason: `delivery_order_items: ${rowsErr.message}` }
        : await doReturnableRemaining(sb, doIds);
      if (!recheck.ok) {
        await sb.from('delivery_return_items').delete().eq('delivery_return_id', h.id);
        await sb.from('delivery_returns').delete().eq('id', h.id);
        return c.json(remainingUnavailableResponse(recheck.reason), 503);
      }
      const overReturned = drItemDoIds
        .map((doItemId) => recheck.lines.get(doItemId))
        .filter((l): l is DoRemainingLine => l !== undefined && l.remaining < 0);
      if (overReturned.length > 0) {
        await sb.from('delivery_return_items').delete().eq('delivery_return_id', h.id);
        await sb.from('delivery_returns').delete().eq('id', h.id);
        return c.json({
          error: 'race_conflict',
          message: 'Another operator just returned overlapping qty from this Delivery Order. Refresh and try again.',
          conflicts: overReturned.map((l) => ({ doNumber: l.doNumber, itemCode: l.itemCode, remaining: l.remaining })),
        }, 409);
      }
    }
  }

  const movementErrors = await increaseInventoryForReturn(sb, h.id, user.id);

  try {
    const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
    await queueAllocationRecompute(sb, 'post-dr');
  } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-dr failed:', e); }

  await reopenSoFromReturn(sb, h.id, user.id);

  return c.json({ id: h.id, returnNumber: h.return_number, movementErrors: movementErrors.length ? movementErrors : undefined }, 201);
});

export const convertDoLinesToReturn = async (c: any) => {
  let body: { picks?: Array<{ doItemId?: string; qty?: number; qtyReturned?: number; condition?: string }> };
  try { body = (await c.req.json()) as typeof body; } catch { return c.json({ error: 'invalid_json' }, 400); }

  const sb = c.get('supabase'); const user = c.get('user');

  const pickQtyById = new Map<string, number>();
  const conditionById = new Map<string, string>();
  for (const p of (body.picks ?? [])) {
    if (!p || !p.doItemId) continue;
    const q = Number(p.qty ?? p.qtyReturned ?? 0);
    if (!(q > 0)) continue;
    pickQtyById.set(p.doItemId, (pickQtyById.get(p.doItemId) ?? 0) + q);
    if (p.condition && !conditionById.has(p.doItemId)) conditionById.set(p.doItemId, p.condition);
  }
  if (pickQtyById.size === 0) return c.json({ error: 'picks_required' }, 400);

  const pickedIds = [...pickQtyById.keys()];
  const { data: pickedItemRows, error: pErr } = await scopeToCompany(sb
    .from('delivery_order_items')
    .select('id, delivery_order_id')
    .in('id', pickedIds), c);
  if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
  const idToDo = new Map<string, string>();
  for (const r of (pickedItemRows ?? []) as Array<{ id: string; delivery_order_id: string }>) idToDo.set(r.id, r.delivery_order_id);
  const missing = pickedIds.filter((id) => !idToDo.has(id));
  if (missing.length > 0) return c.json({ error: 'do_item_not_found', missing }, 404);

  const doIds = [...new Set([...idToDo.values()])];
  const remainingResult = await doReturnableRemaining(sb, doIds);
  if (!remainingResult.ok) return c.json(remainingUnavailableResponse(remainingResult.reason), 503);
  const remainingMap = remainingResult.lines;

  const customers = new Set<string>();
  const customerNames = new Set<string>();
  for (const id of pickedIds) {
    const line = remainingMap.get(id);
    if (!line) return c.json({ error: 'do_item_not_found', missing: [id] }, 404);
    customers.add(custKeyOf(line));
    customerNames.add(line.debtorName ?? line.debtorCode ?? '(none)');
  }
  if (customers.size > 1) {
    return c.json({
      error: 'mixed_customers',
      message: 'All picked Delivery Order lines must belong to the same customer to combine into one Delivery Return.',
      customers: [...customerNames],
    }, 400);
  }

  for (const id of pickedIds) {
    const line = remainingMap.get(id)!;
    const qty = pickQtyById.get(id)!;
    if (qty < 1 || qty > line.remaining) {
      return c.json({
        error: 'over_remaining',
        message: `${line.itemCode} on ${line.doNumber}: return qty ${qty} exceeds remaining ${line.remaining}.`,
        doItemId: id,
        doNumber: line.doNumber,
        itemCode: line.itemCode,
        remaining: line.remaining,
        requested: qty,
      }, 409);
    }
  }

  {
    const unknownCodes = await unknownProductCodeRefusal(sb, pickedIds.map((id) => ({ code: remainingMap.get(id)!.itemCode })), activeCompanyId(c));
    if (unknownCodes) return c.json(unknownCodes, 409);
  }

  {
    const svc = await findServiceLineCodes(sb, pickedIds.map((id) => {
      const line = remainingMap.get(id)!;
      return { itemCode: line.itemCode, itemGroup: line.itemGroup };
    }), activeCompanyId(c));
    if (!svc.ok) return c.json(serviceGuardUnavailableResponse(svc.reason), 409);
    if (svc.codes.length > 0) return c.json(serviceLinesNotReturnableResponse(svc.codes), 409);
  }

  const sortedPicks = pickedIds
    .map((id) => remainingMap.get(id)!)
    .sort((a, b) => a.doNumber.localeCompare(b.doNumber) || a.doItemId.localeCompare(b.doItemId));
  const firstDoId = sortedPicks[0]!.deliveryOrderId;
  const distinctDoNumbers = [...new Set(sortedPicks.map((l) => l.doNumber))].sort();

  const { data: doHeader, error: dhErr } = await scopeToCompany(sb.from('delivery_orders')
    .select('id, do_number, debtor_code, debtor_name, phone, email, salesperson_id, agent, ' +
            'customer_type, building_type, branding, venue, venue_id, ref, customer_so_no, ' +
            'sales_location, customer_state, customer_country, address1, address2, city, state, postcode, ' +
            'emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, ' +
            'warehouse_id, currency, note')
    .eq('id', firstDoId), c).maybeSingle();
  if (dhErr) return c.json({ error: 'load_failed', reason: dhErr.message }, 500);
  if (!doHeader) return c.json({ error: 'delivery_order_not_found' }, 404);
  const doh = doHeader as unknown as Record<string, unknown>;

  const { data: header, error: hErr } = await insertHeader(sb, user.id, {
    doDocNo: doh.do_number,
    deliveryOrderId: doh.id,
    debtorCode: doh.debtor_code,
    debtorName: doh.debtor_name,
    phone: doh.phone,
    email: doh.email,
    salespersonId: doh.salesperson_id,
    agent: doh.agent,
    customerType: doh.customer_type,
    buildingType: doh.building_type,
    branding: doh.branding,
    venue: doh.venue,
    venueId: doh.venue_id,
    ref: distinctDoNumbers.length > 1 ? `Merged from ${distinctDoNumbers.join(', ')}` : (doh.ref ?? null),
    customerSoNo: doh.customer_so_no,
    salesLocation: doh.sales_location,
    customerState: doh.customer_state,
    customerCountry: doh.customer_country,
    address1: doh.address1,
    address2: doh.address2,
    city: doh.city,
    state: doh.state,
    postcode: doh.postcode,
    emergencyContactName: doh.emergency_contact_name,
    emergencyContactPhone: doh.emergency_contact_phone,
    emergencyContactRelationship: doh.emergency_contact_relationship,
    warehouseId: doh.warehouse_id,
    currency: doh.currency,
    note: doh.note,
    reason: distinctDoNumbers.length > 1
      ? `Return from DO ${distinctDoNumbers.join(', ')}`
      : `Return from DO ${String(doh.do_number ?? '')}`,
  }, c);
  if (hErr) return c.json({ error: 'insert_failed', reason: hErr.message }, 500);
  const h = header as unknown as { id: string; return_number: string };

  const rows = sortedPicks.map((line) => buildItemRow(h.id, {
    doItemId: line.doItemId,
    itemCode: line.itemCode,
    itemGroup: line.itemGroup,
    description: line.description,
    uom: line.uom,
    qtyReturned: pickQtyById.get(line.doItemId)!,
    condition: conditionById.get(line.doItemId) ?? 'NEW',
    unitPriceSen: line.unitPriceSen,
    discountSen: line.discountSen,
    unitCostSen: line.unitCostSen,
    variants: line.variants,
  }));
  const { error: iErr } = await sb.from('delivery_return_items').insert(stampCompany(rows, c));
  if (iErr) { await sb.from('delivery_returns').delete().eq('id', h.id); return c.json({ error: 'items_insert_failed', reason: iErr.message }, 500); }
  await recomputeTotals(sb, h.id);

  {
    const recheck = await doReturnableRemaining(sb, doIds);
    if (!recheck.ok) {
      await sb.from('delivery_return_items').delete().eq('delivery_return_id', h.id);
      await sb.from('delivery_returns').delete().eq('id', h.id);
      return c.json(remainingUnavailableResponse(recheck.reason), 503);
    }
    const overReturned = pickedIds
      .map((doItemId) => recheck.lines.get(doItemId))
      .filter((l): l is DoRemainingLine => l !== undefined && l.remaining < 0);
    if (overReturned.length > 0) {
      await sb.from('delivery_return_items').delete().eq('delivery_return_id', h.id);
      await sb.from('delivery_returns').delete().eq('id', h.id);
      return c.json({
        error: 'race_conflict',
        message: 'Another operator just returned overlapping qty from this Delivery Order. Refresh and try again.',
        conflicts: overReturned.map((l) => ({ doNumber: l.doNumber, itemCode: l.itemCode, remaining: l.remaining })),
      }, 409);
    }
  }

  const movementErrors = await increaseInventoryForReturn(sb, h.id, user.id);

  await reopenSoFromReturn(sb, h.id, user.id);

  return c.json({ id: h.id, returnNumber: h.return_number, lineCount: rows.length, movementErrors: movementErrors.length ? movementErrors : undefined }, 201);
};
deliveryReturns.post('/from-do', convertDoLinesToReturn);
deliveryReturns.post('/from-dos', convertDoLinesToReturn);

deliveryReturns.patch('/:id', async (c) => {
  const sb = c.get('supabase'); const id = c.req.param('id');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }

  const map: Array<[string, string]> = [
    ['debtorCode', 'debtor_code'], ['debtorName', 'debtor_name'], ['agent', 'agent'],
    ['salesLocation', 'sales_location'], ['ref', 'ref'],
    ['venue', 'venue'], ['venueId', 'venue_id'], ['branding', 'branding'],
    ['address1', 'address1'], ['address2', 'address2'],
    ['city', 'city'], ['state', 'state'], ['postcode', 'postcode'], ['phone', 'phone'],
    ['note', 'note'], ['notes', 'notes'], ['reason', 'reason'],
    ['returnDate', 'return_date'], ['currency', 'currency'],
    ['customerState', 'customer_state'], ['customerCountry', 'customer_country'],
    ['customerSoNo', 'customer_so_no'],
    ['email', 'email'], ['customerType', 'customer_type'],
    ['salespersonId', 'salesperson_id'], ['buildingType', 'building_type'],
    ['emergencyContactName', 'emergency_contact_name'],
    ['emergencyContactPhone', 'emergency_contact_phone'],
    ['emergencyContactRelationship', 'emergency_contact_relationship'],
  ];
  const PHONE_FIELDS = new Set(['phone', 'emergencyContactPhone']);
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const [from, to] of map) {
    if (body[from] === undefined) continue;
    if (PHONE_FIELDS.has(from) && typeof body[from] === 'string') {
      const raw = body[from] as string;
      updates[to] = normalizePhone(raw) ?? raw;
    } else {
      updates[to] = body[from];
    }
  }
  coerceEmptyDates(updates);
  if (Object.keys(updates).length === 1) return c.json({ ok: true, changed: 0 });

  const { data, error } = await scopeToCompanyId(sb.from('delivery_returns').update(updates).eq('id', id), co.companyId).select('id').maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  if (!data) return c.json(NOT_THIS_COMPANY, 404);
  return c.json({ ok: true, id });
});

deliveryReturns.post('/:id/items', async (c) => {
  const sb = c.get('supabase'); const id = c.req.param('id');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let it: Record<string, unknown>;
  try { it = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  if (!it.itemCode) return c.json({ error: 'item_code_required' }, 400);

  if (!((it.doItemId as string | undefined) ?? null)) {
    return c.json({
      error: 'do_link_required',
      message: 'Every return line must reference a delivered Delivery Order line. Only shipped goods can be returned.',
    }, 409);
  }

  {
    const codeCheck = await validateItemCodes(sb, [it.itemCode as string], activeCompanyId(c));
    if (!codeCheck.ok) return c.json(unknownItemCodeResponse(codeCheck.unknown), 409);
  }

  it = (await resolveItemGroups(sb, [it], activeCompanyId(c) ?? null))[0]!;

  {
    const svc = await findServiceLineCodes(sb, [{
      itemCode: it.itemCode as string | null | undefined,
      itemGroup: it.itemGroup as string | null | undefined,
    }], activeCompanyId(c));
    if (!svc.ok) return c.json(serviceGuardUnavailableResponse(svc.reason), 409);
    if (svc.codes.length > 0) return c.json(serviceLinesNotReturnableResponse(svc.codes), 409);
  }

  const { data: header } = await scopeToCompanyId(sb.from('delivery_returns').select('id').eq('id', id), co.companyId).maybeSingle();
  if (!header) return c.json(NOT_THIS_COMPANY, 404);

  {
    const over = await checkDrOverRemaining(sb, [it]);
    if (over) return c.json(over.body, over.status);
  }

  /* IDENTITY, not just the key — docs/bugs/0672 site 15. The guards around this
     one prove the delivery line's company and that the return does not exceed
     what was delivered; none proves it is the SAME PRODUCT. The return books
     stock back IN against this link and `doLineRemaining` subtracts it from the
     source line's remaining, so a wrong link returns goods to the wrong product
     and re-opens a delivery that was fully invoiced. */
  {
    const idc = await assertLinkedLineItemsMatch(sb, 'delivery_order_items',
      [{ linkId: (it.doItemId as string | undefined) ?? null, itemCode: it.itemCode }],
      { source: 'Delivery Order line' });
    if (!idc.ok) return c.json(idc.body, idc.status);
  }

  const row = buildItemRow(id, it, await sourceUnitCostByItemId(
    sb, 'delivery_order_items', [it.doItemId as string | undefined],
    activeCompanyId(c) ?? null));
  const { data, error } = await sb.from('delivery_return_items').insert({ ...row, company_id: activeCompanyId(c) }).select(ITEM).single();
  if (error) return c.json({ error: 'insert_failed', reason: error.message }, 500);
  await recomputeTotals(sb, id);
  let resyncErrs: string[] = [];
  try { resyncErrs = await resyncInventoryForReturn(sb, id, c.get('user')?.id); }
  catch (e) { resyncErrs = [`return resync threw: ${(e as Error)?.message ?? 'unknown'}`]; }
  return c.json({ item: data, movementErrors: resyncErrs.length ? resyncErrs : undefined }, 201);
});

deliveryReturns.patch('/:id/items/:itemId', async (c) => {
  const sb = c.get('supabase'); const id = c.req.param('id'); const itemId = c.req.param('itemId'); const user = c.get('user');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let it: Record<string, unknown>;
  try { it = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }

  if (it.itemCode !== undefined) {
    const codeCheck = await validateItemCodes(sb, [it.itemCode as string], activeCompanyId(c));
    if (!codeCheck.ok) return c.json(unknownItemCodeResponse(codeCheck.unknown), 409);
  }

  const { data: prev } = await scopeToCompanyId(sb.from('delivery_return_items')
    .select('qty_returned, unit_price_sen, discount_sen, unit_cost_sen, item_code, item_group, description, uom, variants, notes, condition, do_item_id')
    .eq('id', itemId).eq('delivery_return_id', id), co.companyId).maybeSingle();
  if (!prev) return c.json(NOT_THIS_COMPANY, 404);

  if (it.itemGroup !== undefined || it.itemCode !== undefined) {
    const [resolved] = await resolveItemGroups(sb, [{
      itemCode: (it.itemCode ?? prev.item_code) as string | null,
      itemGroup: (it.itemGroup ?? prev.item_group) as string | null,
    }], activeCompanyId(c) ?? null);
    it.itemGroup = resolved?.itemGroup ?? null;
  }

  if (it.itemCode !== undefined || it.itemGroup !== undefined) {
    const svc = await findServiceLineCodes(sb, [{
      itemCode: (it.itemCode ?? prev.item_code) as string | null | undefined,
      itemGroup: (it.itemGroup ?? prev.item_group) as string | null | undefined,
    }], activeCompanyId(c));
    if (!svc.ok) return c.json(serviceGuardUnavailableResponse(svc.reason), 409);
    if (svc.codes.length > 0) return c.json(serviceLinesNotReturnableResponse(svc.codes), 409);
  }

  const qty = (it.qtyReturned ?? it.qty) !== undefined ? Number(it.qtyReturned ?? it.qty) : Number(prev.qty_returned);

  {
    const doItemId = (prev as { do_item_id?: string | null }).do_item_id ?? null;
    const delta = qty - Number(prev.qty_returned ?? 0);
    if (doItemId && delta > 0) {
      const over = await checkDrOverRemaining(sb, [{ doItemId, qtyReturned: delta } as Record<string, unknown>]);
      if (over) return c.json(over.body, over.status);
    }
  }

  const unitPrice = it.unitPriceSen !== undefined ? Number(it.unitPriceSen) : Number(prev.unit_price_sen);
  const discount = it.discountSen !== undefined ? Number(it.discountSen) : Number(prev.discount_sen);
  /* A caller who cannot READ the cost must not WRITE it. The detail GET now
     strips unit_cost_sen for a non-finance caller, and DeliveryReturnDetail
     seeds each line draft straight off that payload (`unit_cost_sen ?? 0`) and
     posts the value back here on save — so trusting the client would let the
     stripped field round-trip as a genuine 0 and wipe the line's cost basis
     (recomputeTotals would then roll the DR's cost to 0 and its margin to the
     full refund). This route accepts ANY defined value, unlike the SO PATCH,
     whose `explicitCost > 0` precedence makes a 0 fall through to the stored
     cost — which is why the same strip was safe there (#625). Keep the stored
     cost for a non-finance caller; a finance caller is unaffected. */
  const unitCost = (canViewScmFinance(c) && it.unitCostSen !== undefined)
    ? Number(it.unitCostSen)
    : Number(prev.unit_cost_sen);
  const lineTotal = Math.max(0, (qty * unitPrice) - discount);
  const lineCost = qty * unitCost;

  const updates: Record<string, unknown> = {
    qty_returned: qty, unit_price_sen: unitPrice, discount_sen: discount, unit_cost_sen: unitCost,
    line_total_sen: lineTotal, line_cost_sen: lineCost, line_margin_sen: lineTotal - lineCost,
    refund_sen: lineTotal,
  };
  for (const [from, to] of [
    ['itemCode', 'item_code'], ['itemGroup', 'item_group'], ['description', 'description'],
    ['uom', 'uom'], ['variants', 'variants'], ['notes', 'notes'], ['condition', 'condition'],
  ] as const) {
    if (it[from] !== undefined) updates[to] = it[from];
  }
  {
    const effGroup = (it.itemGroup ?? prev.item_group) as string | null | undefined;
    const effVariants = (it.variants ?? prev.variants) as Record<string, unknown> | null | undefined;
    updates['description2'] = buildVariantSummary(String(effGroup ?? ''), effVariants ?? null) || null;
  }

  /* The EDIT half of the back door. A null doItemId cannot be TYPED here ("no DO,
     no Return") but still ARRIVES — do_item_id is ON DELETE SET NULL — and on such
     a row the cap above is skipped. See unlinked-line-edit-guard. */
  {
    const repoint = await unlinkedEditRefusal(sb, 'delivery-return', {
      parent: { table: 'delivery_returns', column: 'delivery_order_id', id, companyId: co.companyId },
      storedLink: (prev as { do_item_id?: string | null }).do_item_id ?? null,
      storedCode: (prev as { item_code?: string | null }).item_code ?? null,
      patchCode: it.itemCode,
    });
    if (repoint) return c.json(repoint, 409);
  }

  const { error } = await scopeToCompanyId(sb.from('delivery_return_items').update(updates).eq('id', itemId), co.companyId);
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  await recomputeTotals(sb, id);
  let resyncErrs: string[] = [];
  try { resyncErrs = await resyncInventoryForReturn(sb, id, user?.id); }
  catch (e) { resyncErrs = [`return resync threw: ${(e as Error)?.message ?? 'unknown'}`]; }
  return c.json({ ok: true, movementErrors: resyncErrs.length ? resyncErrs : undefined });
});

deliveryReturns.delete('/:id/items/:itemId', async (c) => {
  const sb = c.get('supabase'); const id = c.req.param('id'); const itemId = c.req.param('itemId'); const user = c.get('user');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  {
    const { data: line } = await scopeToCompanyId(sb.from('delivery_return_items')
      .select('id').eq('id', itemId).eq('delivery_return_id', id), co.companyId).maybeSingle();
    if (!line) return c.json(NOT_THIS_COMPANY, 404);
  }
  const { error } = await scopeToCompanyId(sb.from('delivery_return_items').delete().eq('id', itemId), co.companyId);
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  await recomputeTotals(sb, id);
  let resyncErrs: string[] = [];
  try { resyncErrs = await resyncInventoryForReturn(sb, id, user?.id); }
  catch (e) { resyncErrs = [`return resync threw: ${(e as Error)?.message ?? 'unknown'}`]; }
  return c.json({ ok: true, movementErrors: resyncErrs.length ? resyncErrs : undefined });
});

export const patchDeliveryReturnStatusHandler = async (c: any) => {
  const sb = c.get('supabase'); const id = c.req.param('id'); const user = c.get('user');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  let body: { status?: string; inspectionNotes?: string };
  try { body = (await c.req.json()) as typeof body; } catch { return c.json({ error: 'invalid_json' }, 400); }
  if (!body.status) return c.json({ error: 'status_required' }, 400);

  /* NORMALISE FIRST, as the Delivery Order handler this document sits beside
     already does (`String(body.status).trim().toUpperCase()`,
     delivery-orders-mfg.ts) — and as consignment-returns.ts, whose own
     `dr_cancelled_final` comment cites THIS handler as its model, now does too.
     The asymmetry was inside this file: resyncInventoryForReturn uppercases the
     PERSISTED status (:448) while every gate below compared the INCOMING status
     raw.

     A lowercase 'cancelled' missed the already-cancelled echo, missed the
     ATOMIC `.neq('status','CANCELLED')` single-flight, fell into the plain
     `else` write, and never called resyncInventoryForReturn — so the return's
     inventory IN was NEVER drained back out while the return read as cancelled.
     That is the Sales Invoice bug (SI_STATUS_CANON) with stock in place of
     revenue, and delivery-orders-mfg.ts records the same class shipping for real
     on the DO ("Cancel DO and Mark signed on the V2 detail page both post
     LOWERCASE, so both had been dead since that page shipped").

     No status whitelist added: `delivery_return_status` is a real vocabulary
     but it is not declared anywhere this handler can import, and a guessed list
     would refuse a legitimate status. Recommended separately. */
  const toStatus = String(body.status).trim().toUpperCase();
  if (toStatus === 'DRAFT') return c.json({ error: 'dr_no_return_to_draft', reason: 'A Delivery Return cannot go back to Draft.' }, 409);

  const { data: cur } = await scopeToCompanyId(sb.from('delivery_returns').select('status').eq('id', id), co.companyId).maybeSingle();
  if (!cur) return c.json(NOT_THIS_COMPANY, 404);
  const prevStatus = (cur as { status: string }).status;
  if (toStatus === 'CANCELLED' && prevStatus === 'CANCELLED') {
    return c.json({ deliveryReturn: { id, status: 'CANCELLED' } });
  }
  /* Audit 2026-06-10 #3 (IMPORTANT) — a CANCELLED DR is FINAL. Un-cancelling
     left the cancel's stock drain in place (resync only runs on the CANCELLED
     transition), so the books said "returned" while the shelf stayed empty.
     Raise a NEW Delivery Return instead. */
  if (prevStatus === 'CANCELLED') {
    return c.json({
      error: 'dr_cancelled_final',
      reason: 'A cancelled Delivery Return cannot be reactivated — its stock entry was already drained. Create a new return instead.',
    }, 409);
  }

  /* Its units go back on the SO lines' delivered total; refuse when a later DO already re-shipped them
     (Houzs 127f66943, done here in the app: lib/dr-cancel-cap.ts). */
  if (toStatus === 'CANCELLED') {
    const cap = await drCancelCapRefusal(sb, id);
    if (cap === 'unreadable') return c.json({ error: 'cancel_check_failed', message: 'Could not check the Sales Order lines this return belongs to. Try again.' }, 503);
    if (cap) return c.json(cap, 409);
  }

  const now = new Date().toISOString();
  const ts: Record<string, string> = { updated_at: now, status: toStatus };
  if (toStatus === 'RECEIVED') ts.received_at = now;
  if (toStatus === 'INSPECTED') { ts.inspected_at = now; if (body.inspectionNotes) ts.inspection_notes = body.inspectionNotes; }
  if (toStatus === 'REFUNDED') ts.refunded_at = now;

  /* Bug #3/#11 — ATOMIC cancel guard. The read-then-write above has a TOCTOU
     window: two concurrent cancels can both read a non-cancelled status and both
     fall through to reverse the return's stock (double-reverse). For the CANCELLED
     transition we make the write conditional on the row still being non-cancelled
     and treat "no row returned" as "someone else already cancelled" → idempotent
     echo, NO second reversal. Postgres serialises the UPDATEs so exactly one wins
     the row and fires the single reversal. */
  let data: { id: string; status: string } | null;
  if (toStatus === 'CANCELLED') {
    const { data: updated, error } = await scopeToCompanyId(sb.from('delivery_returns')
      .update(ts).eq('id', id), co.companyId).neq('status', 'CANCELLED')
      .select('id, status').maybeSingle();
    if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
    if (!updated) {
      return c.json({ deliveryReturn: { id, status: 'CANCELLED' } });
    }
    data = updated as { id: string; status: string };
  } else {
    const { data: updated, error } = await scopeToCompanyId(sb.from('delivery_returns')
      .update(ts).eq('id', id), co.companyId).eq('status', prevStatus).select('id, status').maybeSingle();
    if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
    if (!updated) return c.json({ error: 'status_changed', reason: 'This return just changed. Reload it and try again.' }, 409);
    data = updated as { id: string; status: string };
  }

  // Cancelling a DR → drain the inventory IN it wrote on create back out, via
  // resyncInventoryForReturn (target net 0). It writes a FIFO-neutral signed
  // ADJUSTMENT (unindexed by the DR source key, carrying variant_key) — we CANNOT
  // reuse reverseMovements: its balancing OUT reuses the DR's (source_doc_type,
  // source_doc_id, item_code, variant_key) key, which the partial UNIQUE index
  // uq_inv_mov_dr_source (migration 0102, keyed WITHOUT movement_type) rejects →
  // the insert silently fails and the returned stock stays added.
  // Hoisted: the response below is OUTSIDE this block, so a block-scoped
  // declaration would leave the cancel path unable to report its failures.
  let resyncErrs: string[] = [];
  if (toStatus === 'CANCELLED') {
    resyncErrs = [];
    try { resyncErrs = await resyncInventoryForReturn(sb, id, user.id); }
    catch (e) { resyncErrs = [`return resync threw: ${(e as Error)?.message ?? 'unknown'}`]; }
    try {
      const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
      await queueAllocationRecompute(sb, 'post-dr-cancel');
    } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-dr-cancel failed:', e); }
  }

    return c.json({ deliveryReturn: data, movementErrors: resyncErrs.length ? resyncErrs : undefined });
};
deliveryReturns.patch('/:id/status', patchDeliveryReturnStatusHandler);
