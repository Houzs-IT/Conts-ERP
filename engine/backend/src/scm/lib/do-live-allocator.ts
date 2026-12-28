import { computeVariantKey, effectiveDelivery } from '../shared';
import type { OutstandingCommitment } from './ship-commitment';
import { pgrestIn } from './pgrest-in-list';

export type IncomingLine = {
  poNumber: string;
  itemCode: string;
  variantKey: string;
  warehouseId: string | null;
  qtyLeft: number;
  eta: string | null;
};

const bucketKey = (itemCode: string, variantKey: string) => `${itemCode}::${variantKey}`;

const supplyOrder = (a: { eta: string | null; poNumber: string }, b: { eta: string | null; poNumber: string }): number => {
  if (a.eta !== b.eta) {
    if (a.eta == null) return 1;
    if (b.eta == null) return -1;
    return a.eta < b.eta ? -1 : 1;
  }
  return a.poNumber < b.poNumber ? -1 : a.poNumber > b.poNumber ? 1 : 0;
};

export function pickIncomingForBucket(
  lines: IncomingLine[],
  itemCode: string,
  variantKey: string,
  need: number,
): { poNumber: string; eta: string | null; qtyLeft: number } | null {
  const pool = lines
    .filter((l) => l.itemCode === itemCode && l.variantKey === variantKey && l.qtyLeft > 0);
  if (pool.length === 0) return null;
  const byPo = new Map<string, { poNumber: string; eta: string | null; qtyLeft: number }>();
  for (const l of pool) {
    const cur = byPo.get(l.poNumber);
    if (cur) {
      cur.qtyLeft += l.qtyLeft;
      if (supplyOrder({ eta: l.eta, poNumber: l.poNumber }, { eta: cur.eta, poNumber: cur.poNumber }) < 0) cur.eta = l.eta;
    } else {
      byPo.set(l.poNumber, { poNumber: l.poNumber, eta: l.eta, qtyLeft: l.qtyLeft });
    }
  }
  const ordered = [...byPo.values()].sort(supplyOrder);
  return ordered.find((p) => p.qtyLeft >= need) ?? ordered[0];
}

export function pickIncomingForSofaSet(
  lines: IncomingLine[],
  needs: Map<string, number>,
  preferPoNumber?: string | null,
): { poNumber: string; eta: string | null } | null {
  if (needs.size === 0) return null;
  const byPo = new Map<string, Map<string, number>>();
  const etaByPo = new Map<string, string | null>();
  for (const l of lines) {
    if (l.qtyLeft <= 0) continue;
    const k = bucketKey(l.itemCode, l.variantKey);
    if (!needs.has(k)) continue;
    const buckets = byPo.get(l.poNumber) ?? new Map<string, number>();
    buckets.set(k, (buckets.get(k) ?? 0) + l.qtyLeft);
    byPo.set(l.poNumber, buckets);
    const cur = etaByPo.has(l.poNumber) ? etaByPo.get(l.poNumber) ?? null : undefined;
    if (cur === undefined || supplyOrder({ eta: l.eta, poNumber: l.poNumber }, { eta: cur, poNumber: l.poNumber }) < 0) {
      etaByPo.set(l.poNumber, l.eta);
    }
  }
  const candidates: Array<{ poNumber: string; eta: string | null }> = [];
  for (const [po, buckets] of byPo) {
    let covers = true;
    for (const [k, need] of needs) {
      if ((buckets.get(k) ?? 0) < need) { covers = false; break; }
    }
    if (covers) candidates.push({ poNumber: po, eta: etaByPo.get(po) ?? null });
  }
  if (candidates.length === 0) return null;
  if (preferPoNumber) {
    const preferred = candidates.find((c) => c.poNumber === preferPoNumber);
    if (preferred) return preferred;
  }
  candidates.sort(supplyOrder);
  return candidates[0];
}

export function subtractOutstanding(
  lines: IncomingLine[],
  committed: Iterable<OutstandingCommitment>,
): IncomingLine[] {
  const out = lines.map((l) => ({ ...l }));
  for (const c of committed) {
    let left = Number(c.qty ?? 0);
    for (const l of out) {
      if (left <= 0) break;
      if (l.poNumber !== c.batchNo || l.itemCode !== c.itemCode || l.variantKey !== c.variantKey) continue;
      if ((l.warehouseId ?? null) !== (c.warehouseId ?? null)) continue;
      const take = Math.min(l.qtyLeft, left);
      l.qtyLeft -= take;
      left -= take;
    }
  }
  return out;
}

export type AllocatorDemandLine = {
  lineRef: string;
  itemCode: string;
  variantKey: string;
  shipQty: number;
  isSofa: boolean;
  soDocNo: string | null;
  allocatedBatchNo: string | null;
  deliveryDate: string | null;
};

export type AllocatorPick = { poNumber: string; eta: string | null };

const demandOrder = (a: AllocatorDemandLine, b: AllocatorDemandLine): number => {
  if (a.deliveryDate !== b.deliveryDate) {
    if (a.deliveryDate == null) return 1;
    if (b.deliveryDate == null) return -1;
    return a.deliveryDate < b.deliveryDate ? -1 : 1;
  }
  const ad = a.soDocNo ?? '';
  const bd = b.soDocNo ?? '';
  if (ad !== bd) return ad < bd ? -1 : 1;
  return a.lineRef < b.lineRef ? -1 : a.lineRef > b.lineRef ? 1 : 0;
};

const drawFromPool = (
  pool: IncomingLine[],
  poNumber: string,
  itemCode: string,
  variantKey: string,
  qty: number,
): void => {
  let left = qty;
  for (const l of pool) {
    if (left <= 0) break;
    if (l.poNumber !== poNumber || l.itemCode !== itemCode || l.variantKey !== variantKey) continue;
    const take = Math.min(l.qtyLeft, left);
    l.qtyLeft -= take;
    left -= take;
  }
};

export function allocateExpectedBatches(
  incoming: IncomingLine[],
  demand: AllocatorDemandLine[],
): Map<string, AllocatorPick> {
  const pool = incoming.map((l) => ({ ...l }));
  const out = new Map<string, AllocatorPick>();
  const setDone = new Set<string>();
  const ordered = [...demand].sort(demandOrder);

  for (const d of ordered) {
    if (!(Number(d.shipQty) > 0)) continue;

    if (d.isSofa && d.soDocNo) {
      if (setDone.has(d.soDocNo)) continue;
      setDone.add(d.soDocNo);
      const modules = ordered.filter((m) => m.isSofa && m.soDocNo === d.soDocNo);
      const needs = new Map<string, number>();
      for (const m of modules) {
        if (m.allocatedBatchNo || !(Number(m.shipQty) > 0)) continue;
        const k = bucketKey(m.itemCode, m.variantKey);
        needs.set(k, (needs.get(k) ?? 0) + Number(m.shipQty));
      }
      if (needs.size === 0) continue;
      const anchors = [...new Set(modules.map((m) => m.allocatedBatchNo).filter((b): b is string => !!b))];
      const preferPo = anchors.length === 1 ? anchors[0] : null;
      const pick = pickIncomingForSofaSet(pool, needs, preferPo);
      if (!pick) continue;
      for (const m of modules) {
        if (m.allocatedBatchNo || !(Number(m.shipQty) > 0)) continue;
        out.set(m.lineRef, { poNumber: pick.poNumber, eta: pick.eta ?? null });
        drawFromPool(pool, pick.poNumber, m.itemCode, m.variantKey, Number(m.shipQty));
      }
      continue;
    }

    if (d.allocatedBatchNo) continue;
    const pick = pickIncomingForBucket(pool, d.itemCode, d.variantKey, Number(d.shipQty));
    if (!pick) continue;
    out.set(d.lineRef, { poNumber: pick.poNumber, eta: pick.eta ?? null });
    drawFromPool(pool, pick.poNumber, d.itemCode, d.variantKey, Number(d.shipQty));
  }

  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadIncomingLines(sb: any, itemCodes: string[], warehouseId: string | null): Promise<IncomingLine[]> {
  if (itemCodes.length === 0) return [];
  const { data, error } = await pgrestIn(sb
    .from('purchase_order_items')
    .select(`
      item_code, item_group, variants, qty, received_qty, delivery_date,
      supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4,
      warehouse_id,
      po:purchase_orders!inner ( po_number, status, expected_at, supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4, purchase_location_id )
    `), 'item_code', itemCodes)
    .not('po.status', 'in', '("CANCELLED","DRAFT")');
  if (error) throw new Error(`incoming_load_failed: ${error.message}`);
  const out: IncomingLine[] = [];
  for (const r of (data ?? []) as Array<Record<string, unknown>>) {
    const po = r.po as Record<string, unknown> | null;
    if (!po) continue;
    const left = Number(r.qty ?? 0) - Number(r.received_qty ?? 0);
    if (left <= 0) continue;
    const lineWh = (r.warehouse_id as string | null) ?? (po.purchase_location_id as string | null) ?? null;
    if (warehouseId && lineWh !== warehouseId) continue;
    const lineEta = effectiveDelivery(
      r.delivery_date as string | null,
      r.supplier_delivery_date_2 as string | null,
      r.supplier_delivery_date_3 as string | null,
      r.supplier_delivery_date_4 as string | null,
    );
    const headerEta = effectiveDelivery(
      po.expected_at as string | null,
      po.supplier_delivery_date_2 as string | null,
      po.supplier_delivery_date_3 as string | null,
      po.supplier_delivery_date_4 as string | null,
    );
    out.push({
      poNumber: String(po.po_number ?? ''),
      itemCode: String(r.item_code ?? ''),
      variantKey: computeVariantKey(
        (r.item_group as string | null) ?? null,
        (r.variants as Record<string, unknown> | null) ?? null,
      ),
      warehouseId: lineWh,
      qtyLeft: left,
      eta: lineEta ?? headerEta ?? null,
    });
  }
  return out;
}

export const incomingBucketKey = bucketKey;

