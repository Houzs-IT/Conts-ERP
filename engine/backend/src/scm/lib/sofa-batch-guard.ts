import { computeVariantKey, type VariantAttrs } from '../shared';
import { loadSofaBatchStock, sofaStockKey } from './sofa-set-coverage';
import { pgrestIn } from './pgrest-in-list';
import { netDeliveredBySoItem, type CoverageSoLine } from './do-unlinked-coverage';
import { chunkIn } from './paginate-all';
import { readFailureError } from './read-failure';

export type SofaGuardLine = {
  itemCode: string;
  itemGroup: string | null;
  soItemId: string | null;
};

export type SofaGuardOffender = { itemCode: string; soItemId: string | null };

export async function findSofaLinesWithoutCompleteBatch(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  lines: SofaGuardLine[],
  companyId: number | null | undefined,
): Promise<SofaGuardOffender[]> {
  if (lines.length === 0) return [];

  const codes = [...new Set(lines.map((l) => l.itemCode).filter(Boolean))];
  const batchedCodes = new Set<string>();
  if (codes.length > 0) {
    let catQ = pgrestIn(sb.from('mfg_products').select('code, category'), 'code', codes);
    if (companyId != null) catQ = catQ.eq('company_id', companyId);
    const { data: catRows, error: catErr } = await catQ;
    if (catErr) {
      // eslint-disable-next-line no-console
      console.error('[sofa-batch-guard] mfg_products category read failed:', (catErr as { message?: unknown }).message ?? catErr);
    }
    for (const p of (catRows ?? []) as Array<{ code: string; category: string | null }>) {
      if ((p.category ?? '').toUpperCase() === 'SOFA') batchedCodes.add(p.code);
    }
  }
  const isSofa = (l: SofaGuardLine) =>
    batchedCodes.has(l.itemCode) || (l.itemGroup ?? '').toUpperCase().includes('SOFA');
  const sofaLines = lines.filter(isSofa);
  if (sofaLines.length === 0) return [];

  type SoInfo = { whId: string | null; itemCode: string; variantKey: string; qty: number; batch: string | null };
  const soInfo = new Map<string, SoInfo>();
  const soItemIds = [...new Set(sofaLines.map((l) => l.soItemId).filter((x): x is string => !!x))];
  if (soItemIds.length > 0) {
    const { data: rows } = await sb
      .from('mfg_sales_order_items')
      .select('id, item_code, item_group, variants, qty, warehouse_id, allocated_batch_no')
      .in('id', soItemIds);
    for (const r of (rows ?? []) as Array<{
      id: string; item_code: string; item_group: string | null;
      variants: VariantAttrs | null; qty: number | null; warehouse_id: string | null; allocated_batch_no: string | null;
    }>) {
      soInfo.set(r.id, {
        whId: r.warehouse_id ?? null,
        itemCode: r.item_code,
        variantKey: computeVariantKey(r.item_group ?? null, r.variants ?? null),
        qty: Number(r.qty ?? 0),
        batch: r.allocated_batch_no ?? null,
      });
    }
  }

  const sofaStock = await loadSofaBatchStock(sb, [...new Set([...soInfo.values()].map((s) => s.itemCode))]);

  const offenders: SofaGuardOffender[] = [];
  const coverable: Array<{ line: SofaGuardLine; info: SoInfo }> = [];
  for (const l of sofaLines) {
    const info = l.soItemId ? soInfo.get(l.soItemId) : undefined;
    if (!info || !info.batch || !info.whId) {
      offenders.push({ itemCode: l.itemCode, soItemId: l.soItemId ?? null });
    } else {
      coverable.push({ line: l, info });
    }
  }
  const groups = new Map<string, { have: number; need: number; lines: SofaGuardLine[] }>();
  for (const { line, info } of coverable) {
    const key = sofaStockKey(info.whId as string, info.batch as string, info.itemCode, info.variantKey);
    const g = groups.get(key) ?? { have: sofaStock.remaining.get(key) ?? 0, need: 0, lines: [] };
    g.need += info.qty;
    g.lines.push(line);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    if (g.have < g.need) for (const l of g.lines) offenders.push({ itemCode: l.itemCode, soItemId: l.soItemId ?? null });
  }
  return offenders;
}

export async function detectSofaSoItemIds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  rows: Array<{ itemCode: string; itemGroup: string | null; soItemId: string | null }>,
  companyId: number | null | undefined,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (rows.length === 0) return out;
  const codes = [...new Set(rows.map((r) => r.itemCode).filter(Boolean))];
  const sofaCodes = new Set<string>();
  if (codes.length > 0) {
    let catQ = pgrestIn(sb.from('mfg_products').select('code, category'), 'code', codes);
    if (companyId != null) catQ = catQ.eq('company_id', companyId);
    const { data: cats, error: catErr } = await catQ;
    if (catErr) {
      // eslint-disable-next-line no-console
      console.error('[sofa-batch-guard] mfg_products category read failed:', (catErr as { message?: unknown }).message ?? catErr);
    }
    for (const p of (cats ?? []) as Array<{ code: string; category: string | null }>) {
      if ((p.category ?? '').toUpperCase() === 'SOFA') sofaCodes.add(p.code);
    }
  }
  for (const r of rows) {
    if (!r.soItemId) continue;
    if (sofaCodes.has(r.itemCode) || (r.itemGroup ?? '').toUpperCase().includes('SOFA')) out.add(r.soItemId);
  }
  return out;
}

async function detectSofa(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  rows: Array<{ item_code: string; item_group: string | null }>,
  companyId: number | null | undefined,
): Promise<(r: { item_code: string; item_group: string | null }) => boolean> {
  const codes = [...new Set(rows.map((r) => r.item_code).filter(Boolean))];
  const sofaCodes = new Set<string>();
  if (codes.length > 0) {
    let catQ = pgrestIn(sb.from('mfg_products').select('code, category'), 'code', codes);
    if (companyId != null) catQ = catQ.eq('company_id', companyId);
    const { data: cats, error: catErr } = await catQ;
    if (catErr) {
      // eslint-disable-next-line no-console
      console.error('[sofa-batch-guard] mfg_products category read failed:', (catErr as { message?: unknown }).message ?? catErr);
    }
    for (const p of (cats ?? []) as Array<{ code: string; category: string | null }>) {
      if ((p.category ?? '').toUpperCase() === 'SOFA') sofaCodes.add(p.code);
    }
  }
  return (r) => sofaCodes.has(r.item_code) || (r.item_group ?? '').toUpperCase().includes('SOFA');
}

export type IncompleteSofaSet = { docNo: string; missingItemCodes: string[] };

export async function findIncompleteSofaSets(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  soItemIds: Array<string | null | undefined>,
  companyId: number | null | undefined,
): Promise<IncompleteSofaSet[]> {
  const ids = [...new Set(soItemIds.filter((x): x is string => !!x))];
  if (ids.length === 0) return [];

  const { data: provRows } = await sb
    .from('mfg_sales_order_items')
    .select('id, doc_no, item_code, item_group')
    .in('id', ids)
    .eq('cancelled', false);
  const provided = (provRows ?? []) as Array<{ id: string; doc_no: string; item_code: string; item_group: string | null }>;
  if (provided.length === 0) return [];
  const isSofaProv = await detectSofa(sb, provided, companyId);
  const providedSofa = provided.filter(isSofaProv);
  if (providedSofa.length === 0) return [];
  const docs = [...new Set(providedSofa.map((r) => r.doc_no))];
  const providedByDoc = new Map<string, Set<string>>();
  for (const r of providedSofa) {
    const s = providedByDoc.get(r.doc_no) ?? new Set<string>();
    s.add(r.id); providedByDoc.set(r.doc_no, s);
  }

  const { data: setRows } = await sb
    .from('mfg_sales_order_items')
    .select('id, doc_no, item_code, item_group, stock_status, qty')
    .in('doc_no', docs)
    .eq('stock_status', 'READY')
    .eq('cancelled', false);
  const setLines = (setRows ?? []) as Array<{ id: string; doc_no: string; item_code: string; item_group: string | null; qty: number | null }>;
  const isSofaSet = await detectSofa(sb, setLines, companyId);
  const fullByDoc = new Map<string, Array<{ id: string; item_code: string; qty: number }>>();
  for (const r of setLines) {
    if (!isSofaSet(r)) continue;
    const arr = fullByDoc.get(r.doc_no) ?? [];
    arr.push({ id: r.id, item_code: r.item_code, qty: Number(r.qty ?? 1) }); fullByDoc.set(r.doc_no, arr);
  }

  const missingByDoc = new Map<string, Array<{ id: string; item_code: string; qty: number }>>();
  for (const doc of docs) {
    const full = fullByDoc.get(doc) ?? [];
    const inDo = providedByDoc.get(doc) ?? new Set<string>();
    const missing = full.filter((l) => !inDo.has(l.id));
    if (missing.length > 0) missingByDoc.set(doc, missing);
  }
  if (missingByDoc.size === 0) return [];

  const missingLines = [...missingByDoc.entries()].flatMap(([doc, ls]) =>
    ls.map((l) => ({ id: l.id, docNo: doc, itemCode: l.item_code, qty: l.qty })));
  const shipped = await shippedQtyBySoItem(sb, [...missingByDoc.keys()], missingLines);
  const out: IncompleteSofaSet[] = [];
  for (const [doc, missing] of missingByDoc) {
    const left = missing.filter((l) => (shipped.get(l.id) ?? 0) < l.qty);
    if (left.length > 0) out.push({ docNo: doc, missingItemCodes: [...new Set(left.map((m) => m.item_code))] });
  }
  return out;
}

async function shippedQtyBySoItem(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  docNos: string[],
  lines: CoverageSoLine[],
): Promise<Map<string, number>> {
  const { deliveredBySoItem, doLineToSoItem } = await netDeliveredBySoItem(sb, docNos, lines);
  const doLineIds = [...doLineToSoItem.keys()];
  if (doLineIds.length === 0) return deliveredBySoItem;
  const { data: drLines, error } = await chunkIn<{ do_item_id: string | null; qty_returned: number; parent: { status: string | null } | null }>(doLineIds, (batch, from, to) => sb
    .from('delivery_return_items')
    .select('do_item_id, qty_returned, parent:delivery_returns(status)')
    .in('do_item_id', batch)
    .order('id')
    .range(from, to));
  if (error) throw readFailureError('sofa_set_returned_sum', error, { table: 'delivery_return_items', in_list_size: doLineIds.length });
  const out = new Map(deliveredBySoItem);
  for (const l of drLines) {
    if (!l.do_item_id || !l.parent || (l.parent.status ?? '').toUpperCase() === 'CANCELLED') continue;
    const soItemId = doLineToSoItem.get(l.do_item_id);
    if (soItemId) out.set(soItemId, (out.get(soItemId) ?? 0) - Number(l.qty_returned ?? 0));
  }
  return out;
}

export function sofaIncompleteSetResponse(sets: IncompleteSofaSet[]) {
  const detail = sets.map((s) => `${s.docNo} (missing ${s.missingItemCodes.join(', ')})`).join('; ');
  return {
    error: 'sofa_partial_set',
    message:
      `A sofa set must ship whole from one batch — this delivery leaves part of the set behind: ${detail}. ` +
      `Include the rest of the set, or ship none of it.`,
    sets,
  };
}

export type SofaDropshipOffender = {
  itemCode: string;
  soItemId: string | null;
  poNumber: string | null;
  eta: string | null;
  multiPo?: boolean;
};

export function sofaNoCompleteBatchResponse(
  offenders: SofaGuardOffender[],
  dropship?: SofaDropshipOffender[],
) {
  const codes = [...new Set(offenders.map((o) => o.itemCode))].join(', ');
  const canDropship = Array.isArray(dropship)
    && dropship.length > 0
    && dropship.every((o) => !!o.poNumber);
  const multiPoCodes = [...new Set((dropship ?? []).filter((o) => o.multiPo).map((o) => o.itemCode))];
  const multiPoNote = multiPoCodes.length > 0
    ? ` Note: ${multiPoCodes.join(', ')} ${multiPoCodes.length === 1 ? 'is' : 'are'} bound to more than one open supplier PO, ` +
      `so drop-ship cannot pick the incoming batch — cancel the extra PO first (drop-ship needs exactly one).`
    : '';
  const noPoCodes = [...new Set(
    (dropship ?? []).filter((o) => !o.poNumber && !o.multiPo).map((o) => o.itemCode),
  )];
  const noPoNote = noPoCodes.length > 0
    ? ` ${noPoCodes.join(', ')} ${noPoCodes.length === 1 ? 'has' : 'have'} no live supplier PO linked, so there is no incoming ` +
      `batch to ship against. Link the purchase order line to its Sales Order line (Purchase Order -> the line -> Source Sales Order line), ` +
      `or raise the PO first.`
    : '';
  return {
    error: 'sofa_no_batch',
    message:
      `No single production batch on hand can fulfil this whole sofa set, ` +
      `so it can't ship without splitting a dye lot or leaving an orphan. ` +
      `Wait until one complete batch is received. Affected: ${codes}.` + multiPoNote + noPoNote,
    offenders,
    ...(dropship ? { dropship, canDropship } : {}),
  };
}
