import { computeVariantKey, type VariantAttrs } from '../shared';
import { isServiceLine } from '../shared/service-sku';
import { resolveExpectedBatchBySoItem } from './dropship-batch';
import { CHUNK_CONCURRENCY, chunkIn, UUID_CHUNK } from './paginate-all';
import { mapBounded } from './concurrency';
import type { MrpResult } from '../routes/mrp';
import { pgrestIn } from './pgrest-in-list';

export type BucketTrace = { pos: string[]; adjQty: number };

export type ReadySourceChip = {
  po: string | null;
  qty: number;
  kind: 'po' | 'adjustment';
};

const CHUNK = UUID_CHUNK;

const bucketKey = (doId: string, code: string, vk: string | null): string =>
  `${doId}::${code}::${vk ?? ''}`;

type MutableTrace = { pos: Set<string>; adjQty: number };
const traceOf = (m: Map<string, MutableTrace>, k: string): MutableTrace => {
  const cur = m.get(k);
  if (cur) return cur;
  const fresh: MutableTrace = { pos: new Set<string>(), adjQty: 0 };
  m.set(k, fresh);
  return fresh;
};

const freeze = (m: Map<string, MutableTrace>): Map<string, BucketTrace> => {
  const out = new Map<string, BucketTrace>();
  for (const [k, v] of m.entries()) {
    if (v.pos.size === 0 && v.adjQty <= 0) continue;
    out.set(k, {
      pos: [...v.pos].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      adjQty: v.adjQty,
    });
  }
  return out;
};

/* Resolve GRN ids → their PO numbers (the read-time twin of the durable
   backfill). Company is NOT filtered here: the caller's DO set already scopes
   the lots, and a lot's GRN is by construction the same company's. */
async function poNumbersByGrnId(sb: any, grnIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(grnIds.filter(Boolean))];
  if (ids.length === 0) return out;
  try {
    const poIdByGrn = new Map<string, string>();
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data } = await sb.from('grns')
        .select('id, purchase_order_id')
        .in('id', ids.slice(i, i + CHUNK));
      for (const g of (data ?? []) as Array<{ id: string; purchase_order_id: string | null }>) {
        if (g.purchase_order_id) poIdByGrn.set(g.id, g.purchase_order_id);
      }
    }
    const poIds = [...new Set(poIdByGrn.values())];
    const poNoById = new Map<string, string>();
    for (let i = 0; i < poIds.length; i += CHUNK) {
      const { data } = await sb.from('purchase_orders')
        .select('id, po_number')
        .in('id', poIds.slice(i, i + CHUNK));
      for (const p of (data ?? []) as Array<{ id: string; po_number: string | null }>) {
        if (p.po_number) poNoById.set(p.id, p.po_number);
      }
    }
    for (const [grnId, poId] of poIdByGrn.entries()) {
      const poNo = poNoById.get(poId);
      if (poNo) out.set(grnId, poNo);
    }
  } catch { /* grns/purchase_orders unreadable — lots stay unresolved */ }
  return out;
}

type LotClassRow = {
  id: string;
  batch_no: string | null;
  source_doc_type: string | null;
  source_doc_id: string | null;
};

async function classifyLots(
  sb: any,
  lotIds: string[],
): Promise<Map<string, { po: string | null; adjustment: boolean }>> {
  const out = new Map<string, { po: string | null; adjustment: boolean }>();
  const ids = [...new Set(lotIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const rows: LotClassRow[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data } = await sb.from('inventory_lots')
      .select('id, batch_no, source_doc_type, source_doc_id')
      .in('id', ids.slice(i, i + CHUNK));
    for (const l of (data ?? []) as LotClassRow[]) rows.push(l);
  }
  const grnIds = rows
    .filter((l) => !l.batch_no && (l.source_doc_type ?? '').toUpperCase() === 'GRN' && l.source_doc_id)
    .map((l) => l.source_doc_id as string);
  const poByGrn = await poNumbersByGrnId(sb, grnIds);
  for (const l of rows) {
    const srcType = (l.source_doc_type ?? '').toUpperCase();
    const po = l.batch_no
      ?? (srcType === 'GRN' && l.source_doc_id ? (poByGrn.get(l.source_doc_id) ?? null) : null);
    out.set(l.id, { po, adjustment: !po && srcType === 'ADJUSTMENT' });
  }
  return out;
}

export type DoShipmentTrace = {
  byBucket: Map<string, BucketTrace>;
  byDo: Map<string, BucketTrace>;
};

export async function traceDoShipmentSources(
  sb: any,
  doIds: Array<string | null | undefined>,
): Promise<DoShipmentTrace> {
  const byBucket = new Map<string, MutableTrace>();
  const byDo = new Map<string, MutableTrace>();
  const ids = [...new Set(doIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return { byBucket: new Map(), byDo: new Map() };

  const addPo = (doId: string, code: string, vk: string | null, po: string | null): void => {
    if (!po) return;
    traceOf(byBucket, bucketKey(doId, code, vk)).pos.add(po);
    traceOf(byDo, doId).pos.add(po);
  };
  const addAdj = (doId: string, code: string, vk: string | null, qty: number): void => {
    if (!(qty > 0)) return;
    traceOf(byBucket, bucketKey(doId, code, vk)).adjQty += qty;
    traceOf(byDo, doId).adjQty += qty;
  };

  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    try {
      const { data: movs } = await sb.from('inventory_movements')
        .select('source_doc_id, item_code, variant_key, batch_no')
        .eq('source_doc_type', 'DO')
        .eq('movement_type', 'OUT')
        .in('source_doc_id', chunk)
        .not('batch_no', 'is', null);
      for (const m of (movs ?? []) as Array<{ source_doc_id: string | null; item_code: string | null; variant_key: string | null; batch_no: string | null }>) {
        if (m.source_doc_id && m.item_code) addPo(m.source_doc_id, m.item_code, m.variant_key, m.batch_no);
      }
    } catch { /* column/table absent — the consumption path still contributes */ }
    try {
      const { data: cons } = await sb.from('inventory_lot_consumptions')
        .select('source_doc_id, lot_id, item_code, variant_key, qty_consumed')
        .eq('source_doc_type', 'DO')
        .in('source_doc_id', chunk);
      const consRows = (cons ?? []) as Array<{ source_doc_id: string | null; lot_id: string; item_code: string | null; variant_key: string | null; qty_consumed: number | null }>;
      const lotClass = await classifyLots(sb, consRows.map((r) => r.lot_id));
      for (const r of consRows) {
        if (!r.source_doc_id || !r.item_code) continue;
        const cls = lotClass.get(r.lot_id);
        if (!cls) continue;
        if (cls.po) addPo(r.source_doc_id, r.item_code, r.variant_key, cls.po);
        else if (cls.adjustment) addAdj(r.source_doc_id, r.item_code, r.variant_key, Math.abs(Number(r.qty_consumed ?? 0)));
      }
    } catch { /* consumption table absent — movement batches stand alone */ }
  }
  return { byBucket: freeze(byBucket), byDo: freeze(byDo) };
}

export async function resolveDoSources(
  sb: any,
  doIds: Array<string | null | undefined>,
): Promise<Map<string, BucketTrace>> {
  return (await traceDoShipmentSources(sb, doIds)).byDo;
}

export async function resolveDoLineSources(
  sb: any,
  deliveryOrderId: string,
): Promise<Map<string, BucketTrace>> {
  const { byBucket } = await traceDoShipmentSources(sb, [deliveryOrderId]);
  const out = new Map<string, BucketTrace>();
  const prefix = `${deliveryOrderId}::`;
  for (const [k, v] of byBucket.entries()) {
    if (k.startsWith(prefix)) out.set(k.slice(prefix.length), v);
  }
  return out;
}

type ShippedDoLine = {
  so_item_id: string | null; delivery_order_id: string; item_code: string;
  item_group: string | null; variants: VariantAttrs | null;
};

const SHIPPED_DO_LINE_SELECT = 'so_item_id, delivery_order_id, item_code, item_group, variants';

type ShippedTraceClient = Parameters<typeof soLineShippedSources>[0];

async function readShippedDoLinesBySoItem(sb: ShippedTraceClient, ids: string[]): Promise<ShippedDoLine[]> {
  const idChunks: string[][] = [];
  for (let chunkStart = 0; chunkStart < ids.length; chunkStart += CHUNK) idChunks.push(ids.slice(chunkStart, chunkStart + CHUNK));
  const doLinesByChunk = await mapBounded(idChunks, CHUNK_CONCURRENCY, async (idChunk) => {
    const { data: doItems } = await sb.from('delivery_order_items')
      .select(SHIPPED_DO_LINE_SELECT)
      .in('so_item_id', idChunk);
    return (doItems ?? []) as ShippedDoLine[];
  });
  return doLinesByChunk.flat();
}

async function readShippedDoLinesByOrder(sb: ShippedTraceClient, orderDocNos: readonly string[], ids: ReadonlySet<string>): Promise<ShippedDoLine[] | null> {
  const docs = [...new Set(orderDocNos.filter(Boolean))];
  try {
    const { data, error } = await chunkIn<ShippedDoLine>(docs, (batch, from, to) => sb
      .from('delivery_order_items')
      .select(`${SHIPPED_DO_LINE_SELECT}, so_line:mfg_sales_order_items!inner(doc_no, cancelled)`)
      .in('so_line.doc_no', batch)
      .eq('so_line.cancelled', false)
      .order('id')
      .range(from, to));
    if (!error) return data.filter((doLine) => doLine.so_item_id != null && ids.has(doLine.so_item_id));
    // eslint-disable-next-line no-console
    console.error('[source-po-trace] shipped DO lines by SO number failed; reading by SO line instead:', error.message);
    return null;
  } catch (readError) {
    // eslint-disable-next-line no-console
    console.error('[source-po-trace] shipped DO lines by SO number failed; reading by SO line instead:', readError);
    return null;
  }
}

export async function soLineShippedSources(
  sb: any,
  soItemIds: string[],
  options: { orderDocNos?: readonly string[] } = {},
): Promise<Map<string, BucketTrace>> {
  const out = new Map<string, MutableTrace>();
  const ids = [...new Set(soItemIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return new Map();
  try {
    const doLines = (options.orderDocNos ? await readShippedDoLinesByOrder(sb, options.orderDocNos, new Set(ids)) : null)
      ?? await readShippedDoLinesBySoItem(sb, ids);
    if (doLines.length === 0) return new Map();
    const { byBucket } = await traceDoShipmentSources(sb, doLines.map((r) => r.delivery_order_id));
    for (const dl of doLines) {
      if (!dl.so_item_id) continue;
      const vk = computeVariantKey(dl.item_group ?? null, dl.variants ?? null);
      const trace = byBucket.get(bucketKey(dl.delivery_order_id, dl.item_code, vk));
      if (!trace) continue;
      const acc = traceOf(out, dl.so_item_id);
      for (const po of trace.pos) acc.pos.add(po);
      acc.adjQty += trace.adjQty;
    }
  } catch { /* ledger unreadable — no shipped source (falls back to coverage PO) */ }
  return freeze(out);
}

export async function soLineShippedSourcePosImpl(
  sb: any,
  soItemIds: string[],
): Promise<Map<string, string[]>> {
  const rich = await soLineShippedSources(sb, soItemIds);
  return new Map([...rich.entries()].map(([k, v]) => [k, v.pos]));
}

export async function resolveDoLineSourcePosImpl(
  sb: any,
  deliveryOrderId: string,
): Promise<Map<string, string[]>> {
  const rich = await resolveDoLineSources(sb, deliveryOrderId);
  return new Map([...rich.entries()].map(([k, v]) => [k, v.pos]));
}

export async function resolveDoSourcePosForDosImpl(
  sb: any,
  doIds: Array<string | null | undefined>,
): Promise<Map<string, string[]>> {
  const rich = await resolveDoSources(sb, doIds);
  const out = new Map<string, string[]>();
  for (const [k, v] of rich.entries()) {
    if (v.pos.length > 0) out.set(k, v.pos);
  }
  return out;
}

export type HeaderUnionLine = {
  docKey: string;
  bucketDoId: string;
  itemCode: string | null;
  itemGroup: string | null;
  variants: VariantAttrs | null;
  fallbackPo?: string | null;
};

export function unionLineTraces(
  byBucket: Map<string, BucketTrace>,
  lines: HeaderUnionLine[],
): Map<string, BucketTrace> {
  const acc = new Map<string, { pos: Set<string>; adjBuckets: Map<string, number> }>();
  for (const l of lines) {
    if (!l.docKey || !l.itemCode) continue;
    if (isServiceLine({ itemGroup: l.itemGroup ?? null, itemCode: l.itemCode ?? null })) continue;
    const vk = computeVariantKey(l.itemGroup ?? null, l.variants ?? null);
    const bKey = bucketKey(l.bucketDoId, l.itemCode, vk);
    const trace = byBucket.get(bKey);
    let cur = acc.get(l.docKey);
    if (!cur) { cur = { pos: new Set<string>(), adjBuckets: new Map<string, number>() }; acc.set(l.docKey, cur); }
    if (trace && (trace.pos.length > 0 || trace.adjQty > 0)) {
      for (const po of trace.pos) cur.pos.add(po);
      if (trace.adjQty > 0) cur.adjBuckets.set(bKey, trace.adjQty);
    } else if (l.fallbackPo) {
      cur.pos.add(l.fallbackPo);
    }
  }
  const out = new Map<string, BucketTrace>();
  for (const [k, v] of acc.entries()) {
    const adjQty = [...v.adjBuckets.values()].reduce((s, n) => s + n, 0);
    if (v.pos.size === 0 && adjQty <= 0) continue;
    out.set(k, {
      pos: [...v.pos].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      adjQty,
    });
  }
  return out;
}

export async function resolveDoHeaderSources(
  sb: any,
  doIds: Array<string | null | undefined>,
): Promise<Map<string, BucketTrace>> {
  const ids = [...new Set(doIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return new Map();
  try {
    type DoLine = {
      delivery_order_id: string; so_item_id: string | null; item_code: string | null;
      item_group: string | null; variants: VariantAttrs | null;
    };
    const doLines: DoLine[] = [];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data } = await sb.from('delivery_order_items')
        .select('delivery_order_id, so_item_id, item_code, item_group, variants')
        .in('delivery_order_id', ids.slice(i, i + CHUNK));
      for (const r of (data ?? []) as DoLine[]) doLines.push(r);
    }
    const { byBucket } = await traceDoShipmentSources(sb, ids);
    const unresolvedSoIds = doLines
      .filter((l) => {
        if (!l.item_code || !l.so_item_id) return false;
        if (isServiceLine({ itemGroup: l.item_group ?? null, itemCode: l.item_code ?? null })) return false;
        const vk = computeVariantKey(l.item_group ?? null, l.variants ?? null);
        const t = byBucket.get(bucketKey(l.delivery_order_id, l.item_code, vk));
        return !t || (t.pos.length === 0 && t.adjQty <= 0);
      })
      .map((l) => l.so_item_id as string);
    let boundPoBySoItem = new Map<string, { poNumber: string | null }>();
    if (unresolvedSoIds.length > 0) {
      try { boundPoBySoItem = await resolveExpectedBatchBySoItem(sb, unresolvedSoIds, { onMultiPo: 'latest' }); } catch { /* fallback only */ }
    }
    return unionLineTraces(byBucket, doLines.map((l) => ({
      docKey: l.delivery_order_id,
      bucketDoId: l.delivery_order_id,
      itemCode: l.item_code,
      itemGroup: l.item_group,
      variants: l.variants,
      fallbackPo: l.so_item_id ? (boundPoBySoItem.get(l.so_item_id)?.poNumber ?? null) : null,
    })));
  } catch {
    return new Map();
  }
}

export async function resolveSiHeaderSources(
  sb: any,
  sis: Array<{ id: string | null | undefined; delivery_order_id: string | null | undefined }>,
): Promise<Map<string, BucketTrace>> {
  const rows = sis.filter((s): s is { id: string; delivery_order_id: string } =>
    Boolean(s.id) && Boolean(s.delivery_order_id));
  if (rows.length === 0) return new Map();
  try {
    const doBySi = new Map(rows.map((r) => [r.id, r.delivery_order_id]));
    const siIds = [...doBySi.keys()];
    type SiLine = {
      sales_invoice_id: string; item_code: string | null;
      item_group: string | null; variants: VariantAttrs | null;
    };
    const siLines: SiLine[] = [];
    for (let i = 0; i < siIds.length; i += CHUNK) {
      const { data } = await sb.from('sales_invoice_items')
        .select('sales_invoice_id, item_code, item_group, variants')
        .in('sales_invoice_id', siIds.slice(i, i + CHUNK));
      for (const r of (data ?? []) as SiLine[]) siLines.push(r);
    }
    const { byBucket } = await traceDoShipmentSources(sb, [...new Set(doBySi.values())]);
    return unionLineTraces(byBucket, siLines
      .filter((l) => doBySi.has(l.sales_invoice_id))
      .map((l) => ({
        docKey: l.sales_invoice_id,
        bucketDoId: doBySi.get(l.sales_invoice_id) as string,
        itemCode: l.item_code,
        itemGroup: l.item_group,
        variants: l.variants,
      })));
  } catch {
    return new Map();
  }
}

export function unionSoLineChips(
  items: Array<{ id: string; docNo: string }>,
  shipped: Map<string, BucketTrace>,
  ready: Map<string, ReadySourceChip[]>,
  fullyShippedItemIds: Set<string>,
): Map<string, { pos: string[]; adj: boolean }> {
  const acc = new Map<string, { pos: Set<string>; adj: boolean }>();
  for (const it of items) {
    if (!it.id || !it.docNo) continue;
    let cur = acc.get(it.docNo);
    if (!cur) { cur = { pos: new Set<string>(), adj: false }; acc.set(it.docNo, cur); }
    const s = shipped.get(it.id);
    if (s) {
      for (const po of s.pos) cur.pos.add(po);
      if (s.adjQty > 0) cur.adj = true;
    }
    if (!fullyShippedItemIds.has(it.id)) {
      for (const ch of ready.get(it.id) ?? []) {
        if (ch.kind === 'adjustment') cur.adj = true;
        else if (ch.po) cur.pos.add(ch.po);
      }
    }
  }
  const out = new Map<string, { pos: string[]; adj: boolean }>();
  for (const [doc, v] of acc.entries()) {
    if (v.pos.size === 0 && !v.adj) continue;
    out.set(doc, {
      pos: [...v.pos].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      adj: v.adj,
    });
  }
  return out;
}

export function projectReadyFifo(
  claims: Array<{ soItemId: string; stockQty: number }>,
  lots: Array<{ qty: number; po: string | null; adjustment: boolean }>,
): Map<string, ReadySourceChip[]> {
  const out = new Map<string, ReadySourceChip[]>();
  let lotIdx = 0;
  let lotUsed = 0;
  for (const claim of claims) {
    let need = Math.max(0, Math.floor(claim.stockQty));
    const chips = new Map<string, ReadySourceChip>();
    while (need > 0 && lotIdx < lots.length) {
      const lot = lots[lotIdx];
      if (!lot) break;
      const avail = Math.max(0, Math.floor(lot.qty) - lotUsed);
      if (avail <= 0) { lotIdx += 1; lotUsed = 0; continue; }
      const take = Math.min(avail, need);
      need -= take;
      lotUsed += take;
      if (lot.po || lot.adjustment) {
        const key = lot.po ?? '::adj';
        const cur = chips.get(key);
        if (cur) cur.qty += take;
        else chips.set(key, { po: lot.po, qty: take, kind: lot.po ? 'po' : 'adjustment' });
      }
      if (lotUsed >= Math.floor(lot.qty)) { lotIdx += 1; lotUsed = 0; }
    }
    if (chips.size > 0) {
      const arr = [...chips.values()].sort((a, b) =>
        (a.po ?? '￿').localeCompare(b.po ?? '￿', undefined, { numeric: true }));
      const prev = out.get(claim.soItemId);
      if (prev) {
        for (const ch of arr) {
          const hit = prev.find((p) => p.po === ch.po && p.kind === ch.kind);
          if (hit) hit.qty += ch.qty;
          else prev.push(ch);
        }
      } else {
        out.set(claim.soItemId, arr);
      }
    }
  }
  return out;
}

export async function soLineReadySourcePos(
  sb: any,
  companyId: number | null,
  mrp: MrpResult | null,
  items: Array<{
    id: string;
    item_group?: string | null;
    qty?: number | null;
    stock_status?: string | null;
    allocated_batch_no?: string | null;
  }>,
): Promise<Map<string, ReadySourceChip[]>> {
  const out = new Map<string, ReadySourceChip[]>();
  const wanted = new Set(items.map((it) => it.id).filter(Boolean));
  if (wanted.size === 0) return out;

  for (const it of items) {
    const isSofa = String(it.item_group ?? '').toUpperCase().includes('SOFA');
    const batch = (it.allocated_batch_no ?? '').trim();
    if (isSofa && batch && String(it.stock_status ?? '').toUpperCase() === 'READY') {
      out.set(it.id, [{ po: batch, qty: Math.max(1, Number(it.qty ?? 1)), kind: 'po' }]);
    }
  }
  if (!mrp) return out;

  try {
    type Bucket = {
      warehouseId: string | null;
      itemCode: string;
      variantKey: string;
      claims: Array<{ soItemId: string; stockQty: number }>;
    };
    const buckets: Bucket[] = [];
    for (const sku of mrp.skus) {
      let ours = false;
      const claims: Array<{ soItemId: string; stockQty: number }> = [];
      for (const l of sku.lines) {
        if (!(l.stockQty > 0)) continue;
        claims.push({ soItemId: l.soItemId, stockQty: l.stockQty });
        if (wanted.has(l.soItemId)) ours = true;
      }
      if (ours && claims.length > 0) {
        buckets.push({ warehouseId: sku.warehouseId, itemCode: sku.itemCode, variantKey: sku.variantKey, claims });
      }
    }
    if (buckets.length === 0) return out;

    const codes = [...new Set(buckets.map((b) => b.itemCode))];
    const whIds = [...new Set(buckets.map((b) => b.warehouseId).filter((x): x is string => Boolean(x)))];
    if (whIds.length === 0) return out;
    type LotRow = {
      id: string; warehouse_id: string; item_code: string; variant_key: string | null;
      qty_remaining: number | null; batch_no: string | null;
      source_doc_type: string | null; source_doc_id: string | null;
      received_at: string | null;
    };
    const lots: LotRow[] = [];
    for (let i = 0; i < codes.length; i += CHUNK) {
      let q = pgrestIn(sb.from('inventory_lots')
        .select('id, warehouse_id, item_code, variant_key, qty_remaining, batch_no, source_doc_type, source_doc_id, received_at'), 'item_code', codes.slice(i, i + CHUNK))
        .in('warehouse_id', whIds)
        .gt('qty_remaining', 0)
        .order('received_at', { ascending: true })
        .order('id', { ascending: true });
      if (companyId != null) q = q.eq('company_id', companyId);
      const { data, error } = await q;
      if (error) {
        // eslint-disable-next-line no-console
        console.error('[source-po-trace] inventory_lots read failed:', (error as { message?: unknown }).message ?? error);
      }
      for (const l of (data ?? []) as LotRow[]) lots.push(l);
    }
    if (lots.length === 0) return out;

    const nullBatch = lots.filter((l) => !l.batch_no);
    const grnIds = nullBatch
      .filter((l) => (l.source_doc_type ?? '').toUpperCase() === 'GRN' && l.source_doc_id)
      .map((l) => l.source_doc_id as string);
    const poByGrn = await poNumbersByGrnId(sb, grnIds);

    const lotsByBucket = new Map<string, LotRow[]>();
    for (const l of lots) {
      const k = `${l.warehouse_id}::${l.item_code}::${l.variant_key ?? ''}`;
      const arr = lotsByBucket.get(k) ?? [];
      arr.push(l);
      lotsByBucket.set(k, arr);
    }

    for (const b of buckets) {
      if (!b.warehouseId) continue;
      const bucketLots = lotsByBucket.get(`${b.warehouseId}::${b.itemCode}::${b.variantKey}`) ?? [];
      if (bucketLots.length === 0) continue;
      const projected = projectReadyFifo(
        b.claims,
        bucketLots.map((l) => {
          const srcType = (l.source_doc_type ?? '').toUpperCase();
          const po = l.batch_no
            ?? (srcType === 'GRN' && l.source_doc_id ? (poByGrn.get(l.source_doc_id) ?? null) : null);
          return {
            qty: Number(l.qty_remaining ?? 0),
            po,
            adjustment: !po && srcType === 'ADJUSTMENT',
          };
        }),
      );
      for (const [soItemId, chips] of projected.entries()) {
        if (!wanted.has(soItemId)) continue;
        if (!out.has(soItemId)) out.set(soItemId, chips);
      }
    }
  } catch { /* projection is display-only — degrade to no chips */ }
  return out;
}

export type PoDeliveredLedger = {
  qtyByPoDo: Map<string, Map<string, number>>;
  qtyByPoDoCode: Map<string, Map<string, Map<string, number>>>;
  bucketsByPo: Map<string, Set<string>>;
  doIds: Set<string>;
};

export async function tracePoDeliveredLedger(
  sb: any,
  poNumbers: string[],
): Promise<PoDeliveredLedger> {
  const qtyByPoDo = new Map<string, Map<string, number>>();
  const qtyByPoDoCode = new Map<string, Map<string, Map<string, number>>>();
  const bucketsByPo = new Map<string, Set<string>>();
  const doIds = new Set<string>();
  const consumedBuckets = new Set<string>();
  const bump = (poNum: string | null, doId: string | null, code: string | null, qty: number): void => {
    if (!poNum || !doId) return;
    const q = Math.abs(Number(qty) || 0);
    const inner = qtyByPoDo.get(poNum) ?? new Map<string, number>();
    inner.set(doId, (inner.get(doId) ?? 0) + q);
    qtyByPoDo.set(poNum, inner);
    if (code) {
      const byDo = qtyByPoDoCode.get(poNum) ?? new Map<string, Map<string, number>>();
      const byCode = byDo.get(doId) ?? new Map<string, number>();
      byCode.set(code, (byCode.get(code) ?? 0) + q);
      byDo.set(doId, byCode);
      qtyByPoDoCode.set(poNum, byDo);
    }
    doIds.add(doId);
  };
  const addBucket = (poNum: string | null, doId: string | null, code: string | null, vk: string | null): void => {
    if (!poNum || !doId || !code) return;
    const set = bucketsByPo.get(poNum) ?? new Set<string>();
    set.add(`${doId}::${code}::${vk ?? ''}`);
    bucketsByPo.set(poNum, set);
    doIds.add(doId);
  };
  if (poNumbers.length === 0) return { qtyByPoDo, qtyByPoDoCode, bucketsByPo, doIds };
  try {
    const { data: lots } = await chunkIn<{ id: string; batch_no: string | null }>(poNumbers, (batch, from, to) =>
      sb.from('inventory_lots').select('id, batch_no').in('batch_no', batch).order('id').range(from, to));
    const lotPo = new Map<string, string>();
    for (const l of lots) {
      if (l.id && l.batch_no) lotPo.set(l.id, l.batch_no);
    }
    const lotIds = [...lotPo.keys()];
    for (let k = 0; k < lotIds.length; k += CHUNK) {
      const chunk = lotIds.slice(k, k + CHUNK);
      if (chunk.length === 0) continue;
      const { data: cons } = await sb.from('inventory_lot_consumptions')
        .select('source_doc_id, lot_id, item_code, variant_key, qty_consumed')
        .eq('source_doc_type', 'DO').in('lot_id', chunk);
      for (const r of (cons ?? []) as Array<{ source_doc_id: string | null; lot_id: string; item_code: string | null; variant_key: string | null; qty_consumed: number | null }>) {
        const poNum = lotPo.get(r.lot_id) ?? null;
        if (poNum && r.source_doc_id && r.item_code) {
          consumedBuckets.add(`${poNum}::${r.source_doc_id}::${r.item_code}`);
        }
        bump(poNum, r.source_doc_id, r.item_code, Number(r.qty_consumed ?? 0));
        addBucket(poNum, r.source_doc_id, r.item_code, r.variant_key);
      }
    }
  } catch { /* consumption / lot table absent — movement batches stand alone */ }
  try {
    const { data: movs } = await chunkIn<{ source_doc_id: string | null; item_code: string | null; variant_key: string | null; batch_no: string | null; qty: number | null }>(poNumbers, (batch, from, to) => sb.from('inventory_movements')
      .select('source_doc_id, item_code, variant_key, batch_no, qty')
      .eq('source_doc_type', 'DO').eq('movement_type', 'OUT').in('batch_no', batch).order('id').range(from, to));
    for (const m of movs) {
      addBucket(m.batch_no, m.source_doc_id, m.item_code, m.variant_key);
      if (m.batch_no && m.source_doc_id && m.item_code
        && consumedBuckets.has(`${m.batch_no}::${m.source_doc_id}::${m.item_code}`)) {
        continue;
      }
      bump(m.batch_no, m.source_doc_id, m.item_code, Number(m.qty ?? 0));
    }
  } catch { /* movements shape differs — consumption path still contributes */ }
  return { qtyByPoDo, qtyByPoDoCode, bucketsByPo, doIds };
}

export async function resolveDoSourceSos(
  sb: any,
  doIds: Array<string | null | undefined>,
): Promise<Map<string, string[]>> {
  const ids = [...new Set(doIds.filter((x): x is string => Boolean(x)))];
  const out = new Map<string, string[]>();
  if (ids.length === 0) return out;
  try {
    const { data: rows } = await chunkIn<{ delivery_order_id: string; so_item_id: string | null }>(ids, (batch, from, to) => sb
      .from('delivery_order_items')
      .select('delivery_order_id, so_item_id')
      .in('delivery_order_id', batch)
      .order('id')
      .range(from, to));
    const soItemIds = [...new Set(rows.map((r) => r.so_item_id).filter((x): x is string => Boolean(x)))];
    if (soItemIds.length === 0) return out;

    const { data: soItems } = await chunkIn<{ id: string; doc_no: string | null }>(soItemIds, (batch, from, to) => sb
      .from('mfg_sales_order_items')
      .select('id, doc_no')
      .in('id', batch)
      .order('id')
      .range(from, to));
    const docByItem = new Map<string, string>(
      soItems
        .filter((r) => r.doc_no)
        .map((r) => [r.id, r.doc_no as string]),
    );

    const byDo = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!r.so_item_id) continue;
      const doc = docByItem.get(r.so_item_id);
      if (!doc) continue;
      if (!byDo.has(r.delivery_order_id)) byDo.set(r.delivery_order_id, new Set());
      byDo.get(r.delivery_order_id)!.add(doc);
    }
    for (const [doId, set] of byDo) out.set(doId, [...set].sort());
    return out;
  } catch {
    return out;
  }
}
