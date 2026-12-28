import { poRefByPiLine, poRefByPoItemId } from './line-po-ref';
import { piPriceDifferenceSummary } from './pi-po-price-rule';

export { comparePiLinePrice, defaultPiUnitPriceSen, piPriceDifferenceSummary, type PiLinePriceComparison } from './pi-po-price-rule';

export const poUnitPriceByPiLine = (
  piLines: ReadonlyArray<{ id: string; grn_item_id?: string | null }>,
  grnItems: ReadonlyArray<{ id: string; purchase_order_item_id?: string | null }>,
  poItems: ReadonlyArray<{ id: string; unit_price_sen?: number | null }>,
): Map<string, number | null> => {
  const poiByGrnItem = new Map<string, string | null>();
  for (const g of grnItems) poiByGrnItem.set(g.id, g.purchase_order_item_id ?? null);
  const priceByPoi = new Map<string, number | null>();
  for (const p of poItems) {
    priceByPoi.set(p.id, typeof p.unit_price_sen === 'number' ? p.unit_price_sen : null);
  }
  const out = new Map<string, number | null>();
  for (const line of piLines) {
    const grnItemId = line.grn_item_id ?? null;
    if (!grnItemId) { out.set(line.id, null); continue; }
    const poiId = poiByGrnItem.get(grnItemId) ?? null;
    if (!poiId) { out.set(line.id, null); continue; }
    out.set(line.id, priceByPoi.get(poiId) ?? null);
  }
  return out;
};

export type PiLineEnrichable = Record<string, unknown> & { id: string; grn_item_id?: string | null };

type MinimalPgrest = {
  from: (t: string) => {
    select: (cols: string) => {
      in: (col: string, vals: string[]) => PromiseLike<{ data: unknown; error: unknown }>;
    };
  };
};

/* ── The trail, taken once ─────────────────────────────────────────────────
   Migration 20260914T0200 stores the ordered price ON the invoice line. Every
   insert path calls this on the rows it is about to write, so the value comes
   from the server's own link at that moment — a `po_unit_price_sen` in a
   request body is overwritten, and a line with no purchase order behind it is
   null. A failed read THROWS: an invoice written with a silent trail of nulls
   would look exactly like "no purchase order", which is the wrong answer. */
export async function stampPoPriceSnapshot(sb: MinimalPgrest, rows: Array<Record<string, unknown>>): Promise<void> {
  const grnItemIds = [...new Set(rows.map((r) => r.grn_item_id).filter((v): v is string => typeof v === 'string' && !!v))];
  for (const r of rows) r.po_unit_price_sen = null;
  if (!grnItemIds.length) return;
  const g = await sb.from('grn_items').select('id, purchase_order_item_id').in('id', grnItemIds);
  if (g.error) throw new Error(`grn_items read failed: ${String((g.error as { message?: string }).message ?? g.error)}`);
  const grnRows = (g.data ?? []) as Array<{ id: string; purchase_order_item_id: string | null }>;
  const poiIds = [...new Set(grnRows.map((x) => x.purchase_order_item_id).filter((v): v is string => !!v))];
  const poItems: Array<{ id: string; unit_price_sen: number | null }> = [];
  if (poiIds.length) {
    const p = await sb.from('purchase_order_items').select('id, unit_price_sen').in('id', poiIds);
    if (p.error) throw new Error(`purchase_order_items read failed: ${String((p.error as { message?: string }).message ?? p.error)}`);
    poItems.push(...((p.data ?? []) as Array<{ id: string; unit_price_sen: number | null }>));
  }
  const keyed = rows.map((r, i) => ({ id: String(i), grn_item_id: (r.grn_item_id as string | null | undefined) ?? null }));
  const byLine = poUnitPriceByPiLine(keyed, grnRows, poItems);
  rows.forEach((r, i) => { r.po_unit_price_sen = byLine.get(String(i)) ?? null; });
}

export async function withPoPriceSnapshot<R extends { error: { message: string } | null }>(
  sb: unknown,
  rows: Array<Record<string, unknown>>,
  insert: () => PromiseLike<R>,
): Promise<R | { data: null; error: { message: string } }> {
  try {
    await stampPoPriceSnapshot(sb as MinimalPgrest, rows);
  } catch (e) {
    return { data: null, error: { message: e instanceof Error ? e.message : String(e) } };
  }
  return insert();
}

export async function attachGrnLineFacts(sb: MinimalPgrest, items: PiLineEnrichable[]): Promise<void> {
  const grnItemIds = [...new Set(items.map((r) => r.grn_item_id).filter((v): v is string => !!v))];
  const stored = new Map<string, number>();
  for (const it of items) {
    if (typeof it.po_unit_price_sen === 'number') stored.set(it.id, it.po_unit_price_sen);
    it.supplier_sku = null; it.po_unit_price_sen = null; it.source_po_id = null; it.source_po_number = null;
    it.po_price_source = 'none';
  }
  for (const it of items) {
    if (stored.has(it.id)) { it.po_unit_price_sen = stored.get(it.id)!; it.po_price_source = 'snapshot'; }
  }
  if (!grnItemIds.length) return;

  const { data: gis, error: gErr } = await sb.from('grn_items')
    .select('id, supplier_sku, purchase_order_item_id').in('id', grnItemIds);
  if (gErr) throw new Error(`grn_items read failed: ${String((gErr as { message?: string }).message ?? gErr)}`);
  const grnRows = (gis ?? []) as Array<{
    id: string; supplier_sku: string | null; purchase_order_item_id: string | null;
  }>;

  const skuByGrnItem = new Map<string, string>();
  for (const g of grnRows) if (g.supplier_sku) skuByGrnItem.set(g.id, g.supplier_sku);

  const poiIds = [...new Set(grnRows.map((g) => g.purchase_order_item_id).filter((v): v is string => !!v))];
  type PoItemRow = { id: string; unit_price_sen: number | null; purchase_order_id: string | null; po?: { po_number?: string | null } | null };
  const poItems: PoItemRow[] = [];
  if (poiIds.length) {
    const res = await sb.from('purchase_order_items')
      .select('id, unit_price_sen, purchase_order_id, po:purchase_orders ( po_number )').in('id', poiIds);
    if (res.error) {
      throw new Error(`purchase_order_items read failed: ${String((res.error as { message?: string }).message ?? res.error)}`);
    }
    poItems.push(...((res.data ?? []) as PoItemRow[]));
  }

  const poPriceByLine = poUnitPriceByPiLine(items, grnRows, poItems);
  const poRefByLine = poRefByPiLine(items, grnRows, poRefByPoItemId(poItems));
  for (const it of items) {
    it.supplier_sku = it.grn_item_id ? skuByGrnItem.get(it.grn_item_id) ?? null : null;
    if (!stored.has(it.id)) {
      it.po_unit_price_sen = poPriceByLine.get(it.id) ?? null;
      it.po_price_source = it.po_unit_price_sen == null ? 'none' : 'live';
    }
    const ref = poRefByLine.get(it.id) ?? null;
    it.source_po_id = ref?.poId ?? null;
    it.source_po_number = ref?.poNumber ?? null;
  }
}

export type PiPoPriceSummary = { linesDiffering: number; totalDiffSen: number; comparableLines: number; lines: number; poAmountSen: number };

export const piPoPriceSummaryByInvoice = (
  lines: ReadonlyArray<{ purchase_invoice_id: string; qty?: number | null; unit_price_sen?: number | null; po_unit_price_sen?: number | null }>,
): Map<string, PiPoPriceSummary> => {
  const grouped = new Map<string, Array<{ qty: number; supplierUnitPriceSen: number; poUnitPriceSen: number | null }>>();
  for (const l of lines) {
    const arr = grouped.get(l.purchase_invoice_id) ?? [];
    arr.push({ qty: Number(l.qty ?? 0) || 0, supplierUnitPriceSen: Number(l.unit_price_sen ?? 0) || 0, poUnitPriceSen: l.po_unit_price_sen ?? null });
    grouped.set(l.purchase_invoice_id, arr);
  }
  const out = new Map<string, PiPoPriceSummary>();
  for (const [id, arr] of grouped) {
    const { linesDiffering, totalDiffSen } = piPriceDifferenceSummary(arr);
    const comparable = arr.filter((a) => a.poUnitPriceSen != null && a.poUnitPriceSen !== 0);
    const poAmountSen = comparable.reduce((sum, a) => sum + Math.round(a.qty * (a.poUnitPriceSen ?? 0)), 0);
    out.set(id, { linesDiffering, totalDiffSen, comparableLines: comparable.length, lines: arr.length, poAmountSen });
  }
  return out;
};
