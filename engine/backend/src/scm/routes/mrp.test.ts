import { describe, expect, test } from 'vitest';
import { computeMrp, mrpLineCoverage, mrpStockAssignment, saveMaterialWarehouse, stockAssignmentKey, parseIncludeUndated, InvalidQueryFlag } from './mrp';
import { fakeSb as fakeTables } from '../lib/fake-postgrest';
import { NO_BUFFERS } from '../lib/lead-time';
import { distributeAssignedToLots, isMakeToOrderCategory } from '../lib/inventory-movements';
import { parsePgrestInList } from '../lib/pgrest-in-list';

type Row = Record<string, unknown>;

const PGRST_MAX_ROWS = 1000;

function fakeSb(tables: Record<string, Row[]>) {
  class Q {
    rows: Row[];
    private window: [number, number] | null = null;
    constructor(rows: Row[]) { this.rows = [...rows]; }
    select() { return this; }
    eq(col: string, val: unknown) { this.rows = this.rows.filter((r) => r[col] === val); return this; }
    in(col: string, vals: unknown[]) { this.rows = this.rows.filter((r) => (vals as unknown[]).includes(r[col])); return this; }
    filter(col: string, op: string, val: string) {
      if (op !== 'in') throw new Error(`fake: filter(${op}) is not implemented`);
      return this.in(col, parsePgrestInList(val));
    }
    not() { return this; }
    limit(n: number) { this.rows = this.rows.slice(0, n); return this; }
    order() { return this; }
    range(from: number, to: number) { this.window = [from, to]; return this; }
    private result() {
      const windowed = this.window ? this.rows.slice(this.window[0], this.window[1] + 1) : this.rows;
      return { data: windowed.slice(0, PGRST_MAX_ROWS), error: null as null };
    }
    then<T>(onF: (v: { data: Row[]; error: null }) => T, onR?: (e: unknown) => T) {
      return Promise.resolve(this.result()).then(onF, onR);
    }
  }
  return { from: (table: string) => new Q(tables[table] ?? []) };
}

const BASE_TABLES: Record<string, Row[]> = {
  mfg_sales_order_items: [],
  purchase_order_items: [],
  inventory_balances: [],
  mfg_products: [],
  warehouses: [],
  state_warehouse_mappings: [],
  supplier_material_bindings: [],
  suppliers: [],
  mrp_category_lead_times: [],
  fabric_trackings: [],
  delivery_order_items: [],
  delivery_return_items: [],
};

const opts = { catFilter: null, whFilter: null, includeUndated: true, companyId: null, leadBuffers: NO_BUFFERS };

const demandRed = (qty: number): Row => ({
  id: 'si-red', doc_no: 'SO-1', item_code: 'BF-100', description: 'Baron Bedframe',
  item_group: 'bedframe', variants: { fabricCode: 'RED' }, qty,
  warehouse_id: 'W1', line_delivery_date: '2026-12-01', line_no: 1, created_at: '2026-07-01T00:00:00Z',
  cancelled: false,
  so: { debtor_name: 'Acme', status: 'CONFIRMED', so_date: '2026-07-01', customer_delivery_date: '2026-12-01', processing_date: null, customer_state: null },
});

const poLine = (poNumber: string, qty: number, variant: Row | null, eta: string): Row => ({
  item_code: 'BF-100', item_group: 'bedframe', variants: variant ?? {}, qty, received_qty: 0,
  delivery_date: eta, supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
  warehouse_id: 'W1', so_item_id: null,
  po: {
    po_number: poNumber, status: 'SUBMITTED', expected_at: eta,
    supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
    purchase_location_id: 'W1', supplier_id: null,
  },
});

describe('computeMrp — supply must match demand on the FULL variant key', () => {
  test('a real variant with its own PO does NOT also count the stale "" PO on top', async () => {
    const sb = fakeSb({
      mfg_sales_order_items: [demandRed(8)],
      purchase_order_items: [
        poLine('PO-RED', 5, { fabricCode: 'RED' }, '2026-11-01'),
        poLine('PO-LEGACY', 5, null, '2026-10-01'),
      ],
      inventory_balances: [],
      mfg_products: [],
      warehouses: [],
      supplier_material_bindings: [],
      suppliers: [],
      mrp_category_lead_times: [],
      fabric_trackings: [],
      delivery_order_items: [],
      delivery_return_items: [],
    });

    const res = await computeMrp(asSb(sb), opts);
    expect(res.skus).toHaveLength(1);
    const row = res.skus[0]!;
    expect(row.itemCode).toBe('BF-100');
    expect(row.variantKey).toBe('fabriccode=red');
    expect(row.qtyNeeded).toBe(8);
    expect(row.stock).toBe(0);
    expect(row.poOutstanding).toBe(5);
    expect(row.shortage).toBe(3);
    expect(res.totals.shortageUnits).toBe(3);
  });

  test('a variant demand with NO own PO is NOT covered by an empty-variant PO', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [demandRed(5)],
      purchase_order_items: [poLine('PO-LEGACY', 5, null, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), opts);
    expect(res.skus).toHaveLength(1);
    const row = res.skus[0]!;
    expect(row.variantKey).toBe('fabriccode=red');
    expect(row.poOutstanding).toBe(0);
    expect(row.shortage).toBe(5);
    expect(row.lines).toHaveLength(1);
    expect(row.lines[0]!.source).toBe('shortage');
    expect(row.lines[0]!.poNumber).toBeNull();
    expect(res.totals.shortageUnits).toBe(5);
  });

  test('the empty-variant demand bucket still draws the empty-variant PO (its OWN pool)', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [{ ...demandRed(5), variants: {} }],
      purchase_order_items: [poLine('PO-LEGACY', 5, null, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), opts);
    const row = res.skus[0]!;
    expect(row.variantKey).toBe('');
    expect(row.poOutstanding).toBe(5);
    expect(row.shortage).toBe(0);
    expect(row.lines[0]!.poNumber).toBe('PO-LEGACY');
  });

  test('two different real variants never cover each other', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [demandRed(4)],
      purchase_order_items: [poLine('PO-BLUE', 9, { fabricCode: 'BLUE' }, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), opts);
    const red = res.skus.find((s) => s.variantKey === 'fabriccode=red')!;
    expect(red.poOutstanding).toBe(0);
    expect(red.shortage).toBe(4);
  });

  test('MATTRESS is unaffected: no key attributes, so its key is "" either way', async () => {
    const mattress: Row = {
      ...demandRed(3), id: 'si-mat', doc_no: 'SO-MAT', item_code: 'MAT-100',
      item_group: 'mattress', variants: { fabricCode: 'RED' },
    };
    const matPo: Row = {
      ...poLine('PO-MAT', 3, null, '2026-10-01'), item_code: 'MAT-100', item_group: 'mattress',
    };
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [mattress],
      purchase_order_items: [matPo],
    });

    const res = await computeMrp(asSb(sb), opts);
    expect(res.skus).toHaveLength(1);
    const row = res.skus[0]!;
    expect(row.itemCode).toBe('MAT-100');
    expect(row.variantKey).toBe('');
    expect(row.poOutstanding).toBe(3);
    expect(row.shortage).toBe(0);
  });

  test('a NULL item_group line keys to "" on BOTH sides, so it matches its own kind and nothing else', async () => {
    const nullGroup: Row = {
      ...demandRed(2), id: 'si-null', doc_no: 'SO-NULL',
      item_group: null, variants: { fabricCode: 'RED' },
    };
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [demandRed(2), nullGroup],
      purchase_order_items: [
        poLine('PO-RED', 2, { fabricCode: 'RED' }, '2026-10-01'),
        { ...poLine('PO-NULLGRP', 2, { fabricCode: 'RED' }, '2026-10-02'), item_group: null },
      ],
    });

    const res = await computeMrp(asSb(sb), opts);
    expect(res.skus.map((s) => s.variantKey).sort()).toEqual(['', 'fabriccode=red']);

    const red = res.skus.find((s) => s.variantKey === 'fabriccode=red')!;
    expect(red.qtyNeeded).toBe(2);
    expect(red.poOutstanding).toBe(2);
    expect(red.shortage).toBe(0);

    const unclassified = res.skus.find((s) => s.variantKey === '')!;
    expect(unclassified.qtyNeeded).toBe(2);
    expect(unclassified.poOutstanding).toBe(2);
    expect(unclassified.shortage).toBe(0);
    expect(unclassified.lines[0]!.poNumber).toBe('PO-NULLGRP');
  });
});

const stockRed = (qty: number): Row => ({
  item_code: 'BF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty,
});

describe('mrpStockAssignment — assigned-vs-free split (owner 2026-07-25, dead-stock view)', () => {
  test('10 on hand, 3 allocated to an SO → 3 assigned / 7 free', async () => {
    const sb = fakeSb({
      mfg_sales_order_items: [demandRed(3)],
      purchase_order_items: [],
      inventory_balances: [stockRed(10)],
      mfg_products: [{ code: 'BF-100', name: 'Baron Bedframe', category: 'BEDFRAME' }],
      warehouses: [{ id: 'W1', code: 'KL', name: 'KL WAREHOUSE', is_active: true }],
      supplier_material_bindings: [],
      suppliers: [],
      mrp_category_lead_times: [],
      fabric_trackings: [],
      delivery_order_items: [],
      delivery_return_items: [],
    });

    const res = await computeMrp(asSb(sb), opts);
    const row = res.skus[0]!;
    expect(row.stock).toBe(10);
    expect(row.lines[0]!.source).toBe('stock');
    expect(row.lines[0]!.stockQty).toBe(3);

    const asg = mrpStockAssignment(res);
    const key = stockAssignmentKey('W1', 'BF-100', 'fabriccode=red');
    const bucket = asg.get(key)!;
    expect(bucket.assigned).toBe(3);
    expect(bucket.claims).toHaveLength(1);
    expect(bucket.claims[0]).toMatchObject({ soDocNo: 'SO-1', qty: 3 });

    const [lot] = distributeAssignedToLots([10], bucket.assigned, bucket.claims);
    expect(lot!.assignedQty).toBe(3);
    expect(lot!.freeQty).toBe(7);
    expect(lot!.assignedTo).toEqual([{ soDocNo: 'SO-1', deliveryDate: '2026-12-01', qty: 3 }]);
  });

  test('a make-to-order SKU with stock but NO SO demand → all free = dead stock', async () => {
    const sb = fakeSb({
      mfg_sales_order_items: [],
      purchase_order_items: [],
      inventory_balances: [stockRed(6)],
      mfg_products: [{ code: 'BF-100', name: 'Baron Bedframe', category: 'BEDFRAME' }],
      warehouses: [{ id: 'W1', code: 'KL', name: 'KL WAREHOUSE', is_active: true }],
      supplier_material_bindings: [],
      suppliers: [],
      mrp_category_lead_times: [],
      fabric_trackings: [],
      delivery_order_items: [],
      delivery_return_items: [],
    });

    const res = await computeMrp(asSb(sb), opts);
    const asg = mrpStockAssignment(res);
    const key = stockAssignmentKey('W1', 'BF-100', 'fabriccode=red');
    expect(asg.get(key)).toBeUndefined();

    const [lot] = distributeAssignedToLots([6], asg.get(key)?.assigned ?? 0, asg.get(key)?.claims ?? []);
    expect(lot!.assignedQty).toBe(0);
    expect(lot!.freeQty).toBe(6);
    expect(isMakeToOrderCategory('BEDFRAME')).toBe(true);
    expect(isMakeToOrderCategory('MATTRESS')).toBe(false);
  });
});

describe('distributeAssignedToLots — FIFO spread across multiple lots', () => {
  test('assigns oldest lots first, splitting the boundary lot', () => {
    const claims = [
      { soDocNo: 'SO-A', deliveryDate: '2026-10-01', qty: 3 },
      { soDocNo: 'SO-B', deliveryDate: '2026-11-01', qty: 1 },
    ];
    const out = distributeAssignedToLots([2, 3, 5], 4, claims);
    expect(out[0]).toMatchObject({ assignedQty: 2, freeQty: 0 });
    expect(out[1]).toMatchObject({ assignedQty: 2, freeQty: 1 });
    expect(out[2]).toMatchObject({ assignedQty: 0, freeQty: 5 });
    expect(out[0]!.assignedTo).toEqual([{ soDocNo: 'SO-A', deliveryDate: '2026-10-01', qty: 2 }]);
    expect(out[1]!.assignedTo).toEqual([
      { soDocNo: 'SO-A', deliveryDate: '2026-10-01', qty: 1 },
      { soDocNo: 'SO-B', deliveryDate: '2026-11-01', qty: 1 },
    ]);
  });

  test('null-safe: empty lots / over-assignment are capped, never negative', () => {
    expect(distributeAssignedToLots([], 5, [])).toEqual([]);
    const [lot] = distributeAssignedToLots([3], 99, [{ soDocNo: 'SO-X', deliveryDate: null, qty: 99 }]);
    expect(lot).toMatchObject({ assignedQty: 3, freeQty: 0 });
  });
});

const sofaDemand = (id: string, docNo: string, qty: number, delivery: string | null): Row => ({
  id, doc_no: docNo, item_code: 'SF-100', description: 'Lotti Sofa',
  item_group: 'sofa', variants: { fabricCode: 'RED' }, qty,
  warehouse_id: 'W1', line_delivery_date: delivery, line_no: 1, created_at: '2026-07-01T00:00:00Z',
  cancelled: false,
  so: { debtor_name: 'Acme', status: 'CONFIRMED', so_date: '2026-07-01', customer_delivery_date: delivery, processing_date: null, customer_state: null },
});

const sofaPoLine = (poNumber: string, qty: number, variant: Row | null, eta: string): Row => ({
  item_code: 'SF-100', item_group: 'sofa', variants: variant ?? {}, qty, received_qty: 0,
  delivery_date: eta, supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
  warehouse_id: 'W1', so_item_id: null,
  po: {
    po_number: poNumber, status: 'SUBMITTED', expected_at: eta,
    supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
    purchase_location_id: 'W1', supplier_id: null,
  },
});

describe('computeMrp — sofa supply matches on the full variant key too', () => {
  test('a sofa variant with NO own PO is NOT covered by an empty-variant sofa PO', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [sofaDemand('si-sofa', 'SO-9', 5, '2026-12-01')],
      purchase_order_items: [sofaPoLine('PO-LEGACY-SOFA', 5, null, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), opts);
    expect(res.skus).toHaveLength(0);
    expect(res.sofaSets).toHaveLength(1);
    const set = res.sofaSets[0]!;
    expect(set.variantKey).toBe('fabriccode=red');
    expect(set.orderedQty).toBe(0);
    expect(set.shortageQty).toBe(5);
    expect(set.poNumber).toBeNull();
    expect(res.totals.sofaSetShortageCount).toBe(1);
  });

  test('a sofa variant WITH its own PO draws only that PO, never doubled', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [sofaDemand('si-sofa', 'SO-9', 8, '2026-12-01')],
      purchase_order_items: [
        sofaPoLine('PO-RED-SOFA', 5, { fabricCode: 'RED' }, '2026-11-01'),
        sofaPoLine('PO-LEGACY-SOFA', 5, null, '2026-10-01'),
      ],
    });

    const res = await computeMrp(asSb(sb), opts);
    expect(res.sofaSets).toHaveLength(1);
    const set = res.sofaSets[0]!;
    expect(set.orderedQty).toBe(5);
    expect(set.shortageQty).toBe(3);
    expect(set.poNumber).toBe('PO-RED-SOFA');
    expect(res.totals.sofaSetShortageCount).toBe(1);
  });

  test('a sofa line with NO variant key ("" bucket) never self-folds', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [{ ...sofaDemand('si-sofa', 'SO-9', 8, '2026-12-01'), variants: {} }],
      purchase_order_items: [sofaPoLine('PO-LEGACY-SOFA', 5, null, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), opts);
    const set = res.sofaSets[0]!;
    expect(set.variantKey).toBe('');
    expect(set.orderedQty).toBe(5);
    expect(set.shortageQty).toBe(3);
  });
});

describe('computeMrp — includeUndated is visibility, not a demand filter (audit D6)', () => {
  const dated = demandRed(5);
  const undated: Row = {
    ...demandRed(5), id: 'si-undated', doc_no: 'SO-2',
    line_delivery_date: null,
    so: { debtor_name: 'Beta', status: 'CONFIRMED', so_date: '2026-07-01', customer_delivery_date: null, processing_date: null, customer_state: null },
  };
  const tables = () => ({
    ...BASE_TABLES,
    mfg_sales_order_items: [dated, undated],
    purchase_order_items: [poLine('PO-RED', 6, { fabricCode: 'RED' }, '2026-11-01')],
  });

  test('ONE allocation under both flags: the dated line reads identically; false only hides the undated row', async () => {
    const shown = await computeMrp(fakeSb(tables()) as any, { ...opts, includeUndated: true });
    const hidden = await computeMrp(fakeSb(tables()) as any, { ...opts, includeUndated: false });

    expect(shown.skus).toHaveLength(1);
    expect(shown.skus[0]!.lines).toHaveLength(2);
    const shownDated = shown.skus[0]!.lines.find((l) => l.soItemId === 'si-red')!;
    const shownUndated = shown.skus[0]!.lines.find((l) => l.soItemId === 'si-undated')!;
    expect(shownDated).toMatchObject({ source: 'po', poNumber: 'PO-RED', shortageQty: 0, qty: 5 });
    expect(shownUndated).toMatchObject({ poNumber: 'PO-RED', shortageQty: 4 });

    expect(hidden.skus).toHaveLength(1);
    expect(hidden.skus[0]!.lines).toHaveLength(1);
    expect(hidden.skus[0]!.lines[0]).toMatchObject({ soItemId: 'si-red', source: 'po', poNumber: 'PO-RED', shortageQty: 0, qty: 5 });
    expect(hidden.skus[0]!.qtyNeeded).toBe(5);
    expect(hidden.skus[0]!.poOutstanding).toBe(6);
    expect(hidden.totals.shortageUnits).toBe(0);
  });

  test('a bucket whose ONLY demand is undated renders no row when hidden', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [undated],
      purchase_order_items: [poLine('PO-RED', 6, { fabricCode: 'RED' }, '2026-11-01')],
    });
    const res = await computeMrp(sb as any, { ...opts, includeUndated: false });
    expect(res.skus).toHaveLength(0);
    expect(res.totals.skuCount).toBe(0);
  });

  test('a dated line wins the scarce bucket over an undated one — under either flag, whatever the row order', async () => {
    const scarce = () => ({
      ...BASE_TABLES,
      mfg_sales_order_items: [undated, dated],
      purchase_order_items: [poLine('PO-RED', 6, { fabricCode: 'RED' }, '2026-11-01')],
    });

    for (const includeUndated of [true, false]) {
      const res = await computeMrp(fakeSb(scarce()) as any, { ...opts, includeUndated });
      const datedLine = res.skus[0]!.lines.find((l) => l.soItemId === 'si-red')!;

      expect([includeUndated, datedLine.source]).toEqual([includeUndated, 'po']);
      expect([includeUndated, datedLine.poNumber]).toEqual([includeUndated, 'PO-RED']);
      expect([includeUndated, datedLine.shortageQty]).toEqual([includeUndated, 0]);
      expect([includeUndated, datedLine.qty]).toEqual([includeUndated, 5]);

      expect([includeUndated, res.undated.lines]).toEqual([includeUndated, 1]);
      expect([includeUndated, res.undated.shortageUnits]).toEqual([includeUndated, 4]);
      expect([includeUndated, res.undated.hidden]).toEqual([includeUndated, !includeUndated]);
    }
  });
});

const allocOf = (res: Awaited<ReturnType<typeof computeMrp>>) => {
  const out = new Map<string, Record<string, unknown>>();
  for (const s of res.skus) {
    for (const l of s.lines) {
      out.set(l.soItemId, {
        source: l.source, poNumber: l.poNumber, poEta: l.poEta,
        shortageQty: l.shortageQty, stockQty: l.stockQty, qty: l.qty,
      });
    }
  }
  for (const s of res.sofaSets) {
    out.set(s.soItemId, {
      poNumber: s.poNumber, poEta: s.poEta, shortageQty: s.shortageQty,
      stockQty: s.stockQty, orderedQty: s.orderedQty, qty: s.qty,
    });
  }
  return out;
};

describe('computeMrp — undated demand is COUNTED even when it is hidden', () => {
  const d1 = { ...demandRed(5), id: 'si-d1', doc_no: 'SO-D1' };
  const d2 = {
    ...demandRed(1), id: 'si-d2', doc_no: 'SO-D2',
    line_delivery_date: '2026-12-02',
    so: { debtor_name: 'Acme', status: 'CONFIRMED', so_date: '2026-07-01', customer_delivery_date: '2026-12-02', processing_date: null, customer_state: null },
  };
  const undatedSo = (id: string, docNo: string, qty: number): Row => ({
    ...demandRed(qty), id, doc_no: docNo, line_delivery_date: null,
    so: { debtor_name: 'Beta', status: 'CONFIRMED', so_date: '2026-07-01', customer_delivery_date: null, processing_date: null, customer_state: null },
  });
  const tables = () => ({
    ...BASE_TABLES,
    mfg_sales_order_items: [d1, d2, undatedSo('si-u1', 'SO-U1', 3), undatedSo('si-u2', 'SO-U2', 4)],
    purchase_order_items: [poLine('PO-RED', 6, { fabricCode: 'RED' }, '2026-11-01')],
  });

  test('the tally equals exactly the rows the flag removed, and carries their real shortage', async () => {
    const shown = await computeMrp(fakeSb(tables()), { ...opts, includeUndated: true });
    const hidden = await computeMrp(fakeSb(tables()), { ...opts, includeUndated: false });

    const shownIds = [...allocOf(shown).keys()];
    const hiddenIds = new Set(allocOf(hidden).keys());
    const removed = shownIds.filter((id) => !hiddenIds.has(id));
    expect(removed.sort()).toEqual(['si-u1', 'si-u2']);

    expect(hidden.undated.lines).toBe(removed.length);
    expect(shown.undated.lines).toBe(removed.length);

    const shownAlloc = allocOf(shown);
    const realShort = removed.reduce((acc, id) => acc + (shownAlloc.get(id)!.shortageQty as number), 0);
    expect(realShort).toBe(7);
    expect(hidden.undated.shortageUnits).toBe(realShort);
    expect(shown.undated.shortageUnits).toBe(realShort);

    expect(hidden.undated.hidden).toBe(true);
    expect(shown.undated.hidden).toBe(false);

    expect(hidden.totals.shortageUnits).toBe(0);
    expect(shown.totals.shortageUnits).toBe(7);
  });

  test('DISPLAY does not change PLANNING: every dated row allocates identically under both flags', async () => {
    const shown = allocOf(await computeMrp(fakeSb(tables()), { ...opts, includeUndated: true }));
    const hidden = allocOf(await computeMrp(fakeSb(tables()), { ...opts, includeUndated: false }));

    for (const [id, row] of hidden) expect([id, row]).toEqual([id, shown.get(id)]);
    expect([...hidden.keys()].sort()).toEqual(['si-d1', 'si-d2']);
    const bucketOf = (r: Awaited<ReturnType<typeof computeMrp>>) =>
      r.skus.map((s) => ({ stock: s.stock, poOutstanding: s.poOutstanding }));
    expect(bucketOf(await computeMrp(fakeSb(tables()), { ...opts, includeUndated: false })))
      .toEqual(bucketOf(await computeMrp(fakeSb(tables()), { ...opts, includeUndated: true })));
  });

  test('sofa is tallied SEPARATELY — section 8 ignores catFilter, so a blended count would overstate every other tab', async () => {
    const tbl = {
      ...BASE_TABLES,
      mfg_sales_order_items: [
        undatedSo('si-u1', 'SO-U1', 3),
        sofaDemand('si-s1', 'SO-S1', 2, null),
        sofaDemand('si-s2', 'SO-S2', 2, '2026-12-01'),
      ],
      purchase_order_items: [],
    };
    const res = await computeMrp(fakeSb(tbl), { ...opts, includeUndated: false });

    expect(res.undated.lines).toBe(1);
    expect(res.undated.shortageUnits).toBe(3);
    expect(res.undated.sofaSets).toBe(1);
    expect(res.undated.sofaShortageUnits).toBe(2);
    expect(res.sofaSets.map((s) => s.soItemId)).toEqual(['si-s2']);
  });
});

describe('parseIncludeUndated — a truthy-looking value must never be silently false', () => {
  test('?includeUndated=1 is TRUE — the production report that started this', () => {
    expect(parseIncludeUndated('1')).toBe(true);
  });

  test('every accepted spelling, either case, with whitespace', () => {
    for (const v of ['true', '1', 'yes', 'on', 'TRUE', ' True ', 'YES', 'On']) {
      expect([v, parseIncludeUndated(v)]).toEqual([v, true]);
    }
    for (const v of ['false', '0', 'no', 'off', 'FALSE', ' Off ']) {
      expect([v, parseIncludeUndated(v)]).toEqual([v, false]);
    }
  });

  test('omitted is the documented default — FALSE, undated demand is hidden', () => {
    expect(parseIncludeUndated(undefined)).toBe(false);
  });

  test('an explicit "false" still hides — the toggle did not become decorative', () => {
    expect(parseIncludeUndated('false')).toBe(false);
    expect(parseIncludeUndated('0')).toBe(false);
  });

  test('anything else THROWS rather than collapsing onto false', () => {
    for (const v of ['maybe', 'y', 't', '2', '', 'true;drop', 'null']) {
      expect(() => parseIncludeUndated(v)).toThrow(InvalidQueryFlag);
    }
    expect(() => parseIncludeUndated('y')).toThrow(/includeUndated.*true.*1.*yes.*on/s);
  });
});

describe('computeMrp — SHIPPED no longer creates demand (audit D4)', () => {
  test('a SHIPPED-status SO line is done, matching so-stock-allocation / reservations', async () => {
    const shipped: Row = {
      ...demandRed(5),
      so: { debtor_name: 'Acme', status: 'SHIPPED', so_date: '2026-07-01', customer_delivery_date: '2026-12-01', processing_date: null, customer_state: null },
    };
    const sb = fakeSb({ ...BASE_TABLES, mfg_sales_order_items: [shipped] });
    const res = await computeMrp(asSb(sb), opts);
    expect(res.skus).toHaveLength(0);
    expect(res.totals.shortageUnits).toBe(0);
  });
});

describe('computeMrp — every multi-row read is paged past PostgREST\'s 1000-row cap', () => {
  test('demand: 2,500 open SO lines all reach the plan, not the first 1,000', async () => {
    const flood: Row[] = Array.from({ length: 2500 }, (_, i) => ({
      ...demandRed(1), id: `si-${String(i).padStart(5, '0')}`, doc_no: `SO-${i}`, item_code: `BF-${i}`,
    }));
    const sb = fakeSb({ ...BASE_TABLES, mfg_sales_order_items: flood });

    const res = await computeMrp(asSb(sb), opts);
    expect(res.skus).toHaveLength(2500);
    expect(res.totals.skuCount).toBe(2500);
    expect(res.totals.shortageUnits).toBe(2500);
  });

  test('demand read by id ranges plans exactly what the paged read plans', async () => {
    const uuidIds = Array.from({ length: 2500 }, (_unused, index) =>
      `${((index * 2654435761) % 2 ** 32).toString(16).padStart(8, '0')}-0000-4000-8000-${index.toString(16).padStart(12, '0')}`).sort();
    const flood: Row[] = uuidIds.map((id, index) => ({ ...demandRed(1), id, doc_no: `SO-${index}`, item_code: `BF-${index}` }));
    const idRangeCalls: string[] = [];
    const withIdRanges = (tables: Record<string, Row[]>) => {
      const pagedSb = fakeSb(tables);
      return {
        from: (table: string) => {
          const query = pagedSb.from(table);
          if (table !== 'mfg_sales_order_items') return query;
          const keepRows = (isKept: (rowId: string) => boolean) => { query.rows = query.rows.filter((row) => isKept(String(row.id))); return rangedQuery; };
          const rangedQuery = Object.assign(query, {
            gte: (_column: string, fromId: string) => { idRangeCalls.push(`gte ${fromId}`); return keepRows((rowId) => rowId >= fromId); },
            gt: (_column: string, afterId: string) => { idRangeCalls.push(`gt ${afterId}`); return keepRows((rowId) => rowId > afterId); },
            lt: (_column: string, beforeId: string) => { idRangeCalls.push(`lt ${beforeId}`); return keepRows((rowId) => rowId < beforeId); },
          });
          return rangedQuery;
        },
      };
    };

    const byPages = await computeMrp(asSb(fakeSb({ ...BASE_TABLES, mfg_sales_order_items: flood })), opts);
    const byIdRanges = await computeMrp(asSb(withIdRanges({ ...BASE_TABLES, mfg_sales_order_items: flood })), opts);

    expect(idRangeCalls.length).toBeGreaterThan(0);
    expect({ ...byIdRanges, asOf: null }).toEqual({ ...byPages, asOf: null });
    expect(byIdRanges.skus).toHaveLength(2500);
  });

  test('demand: the LAST line by id is planned — the owner\'s "new SO is invisible" bug', async () => {
    const flood: Row[] = Array.from({ length: 1500 }, (_, i) => ({
      ...demandRed(1), id: `si-${String(i).padStart(5, '0')}`, doc_no: `SO-${i}`, item_code: `BF-${i}`,
    }));
    const sb = fakeSb({ ...BASE_TABLES, mfg_sales_order_items: flood });

    const res = await computeMrp(asSb(sb), opts);
    const tail = res.skus.find((s) => s.itemCode === 'BF-1499');
    expect(tail).toBeDefined();
    expect(tail!.lines[0]).toMatchObject({ soItemId: 'si-01499', soDocNo: 'SO-1499', source: 'shortage' });
  });

  test('PO supply: 1,500 open PO lines all count as supply', async () => {
    const poFlood: Row[] = Array.from({ length: 1500 }, (_, i) =>
      poLine(`PO-${i}`, 1, { fabricCode: 'RED' }, '2026-11-01'));
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [demandRed(1500)],
      purchase_order_items: poFlood,
    });

    const res = await computeMrp(asSb(sb), opts);
    const row = res.skus[0]!;
    expect(row.qtyNeeded).toBe(1500);
    expect(row.poOutstanding).toBe(1500);
    expect(row.shortage).toBe(0);
  });

  test('stock: a balance row past the cap is still stock, not a phantom shortage', async () => {
    const balances: Row[] = Array.from({ length: 1199 }, (_, i) => ({
      item_code: `OTHER-${String(i).padStart(5, '0')}`, warehouse_id: 'W1', variant_key: '', qty: 1,
    }));
    balances.push({ item_code: 'ZZ-LAST', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 7 });
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [{ ...demandRed(7), item_code: 'ZZ-LAST' }],
      inventory_balances: balances,
    });

    const res = await computeMrp(asSb(sb), opts);
    const row = res.skus[0]!;
    expect(row.stock).toBe(7);
    expect(row.shortage).toBe(0);
    expect(row.lines[0]!.source).toBe('stock');
  });

  test('supplier bindings: a binding past the cap still names the SKU\'s supplier', async () => {
    const codes = Array.from({ length: 1400 }, (_, i) => `BF-${i}`);
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: codes.map((code, i) => ({
        ...demandRed(1), id: `si-${String(i).padStart(5, '0')}`, doc_no: `SO-${i}`, item_code: code,
      })),
      supplier_material_bindings: codes.map((code, i) => ({
        item_code: code, material_kind: 'mfg_product', is_main_supplier: true,
        supplier_id: `sup-${i}`, supplier: { code: `S${i}`, name: `Supplier ${i}` },
      })),
    });

    const res = await computeMrp(asSb(sb), opts);
    const last = res.skus.find((s) => s.itemCode === 'BF-1399')!;
    expect(last.mainSupplierCode).toBe('S1399');
    expect(last.mainSupplierName).toBe('Supplier 1399');
    expect(res.skus.every((s) => s.mainSupplierCode !== null)).toBe(true);
  });

  test('product master: a category owned only by a row past the cap still lists', async () => {
    const products: Row[] = Array.from({ length: 1300 }, (_, i) => ({
      code: `P-${String(i).padStart(5, '0')}`, name: `P${i}`, category: 'BEDFRAME',
    }));
    products.push({ code: 'ZZ-LAST', name: 'Last', category: 'ACCESSORY' });
    const sb = fakeSb({ ...BASE_TABLES, mfg_products: products });

    const res = await computeMrp(asSb(sb), { ...opts, withCategories: true });
    expect(res.categories).toEqual(['ACCESSORY', 'BEDFRAME']);
  });

  test('product master: callers that do not ask for categories get none and skip the catalogue walk', async () => {
    const sb = fakeSb({ ...BASE_TABLES, mfg_products: [{ code: 'P-1', name: 'P1', category: 'BEDFRAME' }] });

    const res = await computeMrp(asSb(sb), opts);
    expect(res.categories).toEqual([]);
  });
});

type UnhandledHost = {
  on(event: 'unhandledRejection', listener: (e: unknown) => void): void;
  off(event: 'unhandledRejection', listener: (e: unknown) => void): void;
};
const unhandledHost = (globalThis as { process?: UnhandledHost }).process;

type SbArg = Parameters<typeof computeMrp>[0];
const asSb = (fake: unknown): SbArg => fake as SbArg;

function instrumentedSb(tables: Record<string, Row[]>, delayFor: (table: string) => number) {
  const stats = { reads: 0, maxInFlight: 0 };
  let inFlight = 0;
  const inner = fakeSb(tables);
  return {
    stats,
    sb: {
      from(table: string) {
        const q = (inner as unknown as { from: (t: string) => Record<string, unknown> }).from(table);
        const origThen = (q as { then: (...a: unknown[]) => unknown }).then.bind(q);
        (q as Record<string, unknown>).then = (onF: (v: unknown) => unknown, onR?: (e: unknown) => unknown) => {
          stats.reads++;
          inFlight++;
          stats.maxInFlight = Math.max(stats.maxInFlight, inFlight);
          return new Promise((resolve) => setTimeout(resolve, delayFor(table)))
            .then(() => { inFlight--; })
            .then(() => origThen(onF, onR));
        };
        return q;
      },
    },
  };
}

describe('computeMrp — the read wave overlaps, stays bounded, and cannot change the answer', () => {
  const manyDocs = (): Row[] => Array.from({ length: 600 }, (_, i) => ({
    ...demandRed(1), id: `si-${String(i).padStart(5, '0')}`, doc_no: `SO-${i}`, item_code: `BF-${i}`,
  }));

  test('independent reads run concurrently — they no longer wait for one another', async () => {
    const { sb, stats } = instrumentedSb({ ...BASE_TABLES, mfg_sales_order_items: manyDocs() }, () => 1);
    await computeMrp(asSb(sb), opts);
    expect(stats.maxInFlight).toBeGreaterThan(1);
  });

  test('concurrency stays within the declared bound (pool safety)', async () => {
    const { sb, stats } = instrumentedSb({ ...BASE_TABLES, mfg_sales_order_items: manyDocs() }, () => 1);
    await computeMrp(asSb(sb), opts);
    expect(stats.maxInFlight).toBeLessThanOrEqual(16);
  });

  test('the plan is identical whichever read finishes first', async () => {
    const tables = {
      ...BASE_TABLES,
      mfg_sales_order_items: [demandRed(10)],
      purchase_order_items: [poLine('PO-1', 4, { fabricCode: 'RED' }, '2026-11-01')],
      inventory_balances: [{ item_code: 'BF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 3 }],
      warehouses: [{ id: 'W1', code: 'W1', name: 'Main', is_active: true }],
      mfg_products: [{ id: 'p1', code: 'BF-100', name: 'Baron Bedframe', category: 'BEDFRAME' }],
    };
    const slowSupply = instrumentedSb(tables, (t) =>
      t === 'purchase_order_items' || t === 'inventory_balances' ? 12 : 0);
    const fastSupply = instrumentedSb(tables, (t) =>
      t === 'purchase_order_items' || t === 'inventory_balances' ? 0 : 12);

    const a = await computeMrp(asSb(slowSupply.sb), opts);
    const b = await computeMrp(asSb(fastSupply.sb), opts);
    const { asOf: _a, ...planA } = a;
    const { asOf: _b, ...planB } = b;
    expect(planA).toEqual(planB);
    expect(a.skus[0]).toMatchObject({ qtyNeeded: 10, stock: 3, poOutstanding: 4, shortage: 3 });
  });

  test('a failing read still throws mrp_load_failed, not an unhandled rejection', async () => {
    const seen: unknown[] = [];
    const onUnhandled = (e: unknown) => seen.push(e);
    expect(unhandledHost).toBeDefined();
    unhandledHost!.on('unhandledRejection', onUnhandled);
    try {
      const broken = {
        from: (table: string) => {
          const q = fakeSb({ ...BASE_TABLES, mfg_sales_order_items: [demandRed(1)] }).from(table) as unknown as Record<string, unknown>;
          if (table === 'inventory_balances') {
            q.then = (onF: (v: unknown) => unknown) =>
              Promise.resolve({ data: null, error: { message: 'balances exploded' } }).then(onF);
          }
          return q;
        },
      };
      await expect(computeMrp(asSb(broken), opts)).rejects.toThrow(/mrp_load_failed: balances exploded/);
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      unhandledHost!.off('unhandledRejection', onUnhandled);
    }
    expect(seen).toEqual([]);
  });
});

const demandFor = (docNo: string, dates: Row): Row => ({
  id: `si-${docNo}`, doc_no: docNo, item_code: 'BF-100', description: 'Baron Bedframe',
  item_group: 'bedframe', variants: { fabricCode: 'RED' }, qty: 1,
  warehouse_id: 'W1', line_no: 1, created_at: '2026-07-01T00:00:00Z', cancelled: false,
  line_delivery_date: dates['customer_delivery_date'],
  line_delivery_date_overridden: false,
  so: {
    debtor_name: 'Acme', status: 'CONFIRMED', so_date: '2026-07-01',
    amended_delivery_date: null, processing_date: null, customer_state: null,
    ...dates,
  },
});

const oneUnitWorld = (a: Row, b: Row) => fakeSb({
  ...BASE_TABLES,
  mfg_sales_order_items: [a, b],
  inventory_balances: [{ item_code: 'BF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 1 }],
  warehouses: [{ id: 'W1', code: 'W1', name: 'Main', is_active: true }],
  mfg_products: [{ id: 'p1', code: 'BF-100', name: 'Baron Bedframe', category: 'BEDFRAME' }],
});

const sourceByDoc = (res: Awaited<ReturnType<typeof computeMrp>>) =>
  Object.fromEntries(res.skus[0]!.lines.map((l) => [l.soDocNo, l.source]));

describe('computeMrp — allocation ranks on the EFFECTIVE delivery date', () => {
  test('an order rescheduled EARLIER takes the stock from one whose original was earlier', async () => {
    const sb = oneUnitWorld(
      demandFor('SO-1', { customer_delivery_date: '2026-11-01' }),
      demandFor('SO-2', { customer_delivery_date: '2026-12-01', amended_delivery_date: '2026-10-01' }),
    );

    const res = await computeMrp(asSb(sb), opts);

    expect(res.skus).toHaveLength(1);
    expect(res.skus[0]!.stock).toBe(1);
    expect(sourceByDoc(res)).toEqual({ 'SO-2': 'stock', 'SO-1': 'shortage' });
    expect(res.skus[0]!.lines.find((l) => l.soDocNo === 'SO-2')!.deliveryDate).toBe('2026-10-01');
  });

  test('an order rescheduled LATER loses the stock to one whose original was later', async () => {
    const sb = oneUnitWorld(
      demandFor('SO-1', { customer_delivery_date: '2026-11-01', amended_delivery_date: '2027-01-01' }),
      demandFor('SO-2', { customer_delivery_date: '2026-12-01' }),
    );

    const res = await computeMrp(asSb(sb), opts);

    expect(res.skus[0]!.stock).toBe(1);
    expect(sourceByDoc(res)).toEqual({ 'SO-2': 'stock', 'SO-1': 'shortage' });
  });

  test('CONTROL — with no amendment the earlier original still wins', async () => {
    const sb = oneUnitWorld(
      demandFor('SO-1', { customer_delivery_date: '2026-11-01' }),
      demandFor('SO-2', { customer_delivery_date: '2026-12-01' }),
    );

    const res = await computeMrp(asSb(sb), opts);

    expect(sourceByDoc(res)).toEqual({ 'SO-1': 'stock', 'SO-2': 'shortage' });
  });

  test('the order-by date follows the amendment too — it is derived from the delivery date', async () => {
    const sb = oneUnitWorld(
      demandFor('SO-1', { customer_delivery_date: '2026-12-01', amended_delivery_date: '2026-10-01' }),
      demandFor('SO-2', { customer_delivery_date: '2026-12-05' }),
    );

    const res = await computeMrp(asSb(sb), opts);

    const l1 = res.skus[0]!.lines.find((l) => l.soDocNo === 'SO-1')!;
    expect(l1.deliveryDate).toBe('2026-10-01');
    expect(l1.orderByDate).toBe('2026-10-01');
  });
});

describe('company 1: a bound line is planned from its own purchase order only', () => {
  const co1 = { ...opts, companyId: 1 };
  const boundPo = (poNumber: string, qty: number, receivedQty: number, soItemId: string, variant: Row | null, eta: string): Row => ({
    item_code: 'BF-100', item_group: 'bedframe', variants: variant ?? {}, qty, received_qty: receivedQty,
    delivery_date: eta, supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
    warehouse_id: 'W1', so_item_id: soItemId,
    po: {
      po_number: poNumber, status: 'SUBMITTED', expected_at: eta,
      supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
      purchase_location_id: 'W1', supplier_id: null,
    },
  });
  const stamp = (co: number) => (rows: Row[]): Row[] => rows.map((r) => ({ company_id: co, ...r }));
  const world = (tables: Record<string, Row[]>, co = 1) => {
    const add = stamp(co);
    return fakeSb(Object.fromEntries(Object.entries({
      ...BASE_TABLES,
      warehouses: [{ id: 'W1', code: 'W1', name: 'Main', is_active: true }],
      mfg_products: [{ id: 'p1', code: 'BF-100', name: 'Baron Bedframe', category: 'BEDFRAME' }],
      ...tables,
    }).map(([t, rows]) => [t, add(rows as Row[])])));
  };

  test('its own PO is RECEIVED: covered, even though the units landed under a blank variant', async () => {
    const sb = world({
      mfg_sales_order_items: [demandRed(5)],
      purchase_order_items: [boundPo('PO-OWN', 5, 5, 'si-red', { fabricCode: 'RED' }, '2026-10-01')],
      inventory_balances: [{ item_code: 'BF-100', warehouse_id: 'W1', variant_key: '', qty: 5 }],
    });

    const res = await computeMrp(asSb(sb), co1);

    const row = res.skus.find((s) => s.variantKey === 'fabriccode=red')!;
    expect(row.qtyNeeded).toBe(5);
    expect(row.shortage).toBe(0);
    expect(res.totals.shortageUnits).toBe(0);
    /* Goods received for the line are stock waiting for delivery, not a finished job. */
    expect(row.lines[0]!.done).toBeUndefined();
  });

  test('Works received in full on its own PO is Done, not stock, and leaves Qty Needed (walk W3-16)', async () => {
    /* RN-PLASTER_CEILING: Works keep no stock, so the row read "Stock 0" while its line was chipped "stock". Its own PO
       received in full is the job finished. A bound GOODS line received the same way (the test above) stays stock. */
    const works = (qty: number): Row => ({ ...demandRed(qty), id: 'si-works', item_code: 'RN-PLASTER_CEILING', item_group: 'works', variants: {} });
    const ownPo = (received: number): Row => ({
      item_code: 'RN-PLASTER_CEILING', item_group: 'works', variants: {}, qty: 120, received_qty: received,
      delivery_date: '2026-10-01', supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
      warehouse_id: 'W1', so_item_id: 'si-works',
      po: { po_number: 'PO-WORKS', status: 'SUBMITTED', expected_at: '2026-10-01', supplier_delivery_date_2: null, supplier_delivery_date_3: null,
        supplier_delivery_date_4: null, purchase_location_id: 'W1', supplier_id: null },
    });
    const product = { id: 'p2', code: 'RN-PLASTER_CEILING', name: 'Plaster ceiling', category: 'WORKS' };

    const done = await computeMrp(asSb(world({ mfg_sales_order_items: [works(120)], purchase_order_items: [ownPo(120)], mfg_products: [product] })), co1);
    const row = done.skus.find((s) => s.itemCode === 'RN-PLASTER_CEILING')!;
    expect(row.stock).toBe(0);
    expect(row.lines[0]).toMatchObject({ source: 'stock', done: true, shortageQty: 0 });
    expect(row.qtyNeeded).toBe(0);

    /* Half received: the rest is still on its PO, so it is neither done nor stock. */
    const half = await computeMrp(asSb(world({ mfg_sales_order_items: [works(120)], purchase_order_items: [ownPo(60)], mfg_products: [product] })), co1);
    const open = half.skus.find((s) => s.itemCode === 'RN-PLASTER_CEILING')!;
    expect(open.lines[0]!.done).toBeUndefined();
    expect(open.lines[0]).toMatchObject({ source: 'po', poNumber: 'PO-WORKS' });
    expect(open.qtyNeeded).toBe(120);
  });

  test('its own PO is still OUTSTANDING: covered on that PO, and the PO is named', async () => {
    const sb = world({
      mfg_sales_order_items: [demandRed(5)],
      purchase_order_items: [boundPo('PO-OWN', 5, 0, 'si-red', { fabricCode: 'RED' }, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), co1);

    const row = res.skus.find((s) => s.variantKey === 'fabriccode=red')!;
    expect(row.shortage).toBe(0);
    expect(row.lines[0]!.poNumber).toBe('PO-OWN');
  });

  test('NO purchase order of its own: short, even with matching stock sitting in its bucket', async () => {
    const sb = world({
      mfg_sales_order_items: [demandRed(5)],
      inventory_balances: [{ item_code: 'BF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 5 }],
    });

    const res = await computeMrp(asSb(sb), co1);

    const row = res.skus.find((s) => s.variantKey === 'fabriccode=red')!;
    expect(row.stock).toBe(5);
    expect(row.shortage).toBe(5);
  });

  test("another line's dedicated PO is not free supply", async () => {
    const sb = world({
      mfg_sales_order_items: [demandRed(5)],
      purchase_order_items: [boundPo('PO-SOMEONE-ELSE', 5, 0, 'si-other', { fabricCode: 'RED' }, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), co1);

    const row = res.skus.find((s) => s.variantKey === 'fabriccode=red')!;
    expect(row.poOutstanding).toBe(0);
    expect(row.shortage).toBe(5);
  });

  test('an UNLINKED purchase order does not cover a bound line either (owner 2026-09-09)', async () => {
    const sb = world({
      mfg_sales_order_items: [demandRed(5)],
      purchase_order_items: [poLine('PO-NOBODYS', 5, { fabricCode: 'RED' }, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), co1);

    const row = res.skus.find((s) => s.variantKey === 'fabriccode=red')!;
    expect(row.lines[0]!.poNumber).toBeNull();
    expect(row.shortage).toBe(5);
    expect(row.poOutstanding).toBe(5);
  });

  test('a BOUND PO line linked to an UNBOUND sales line covers that line', async () => {
    const pillowDemand: Row = {
      ...demandRed(2), id: 'si-pillow', item_code: 'SQUARE PILLOW', item_group: 'accessory', variants: {},
    };
    const pillowPo: Row = {
      ...boundPo('PO-PILLOW', 2, 0, 'si-pillow', { fabricCode: 'RED' }, '2026-10-01'),
      item_code: 'SQUARE PILLOW', item_group: 'fabric_accessory',
    };
    const sb = world({
      mfg_sales_order_items: [pillowDemand],
      purchase_order_items: [pillowPo],
      mfg_products: [{ id: 'p2', code: 'SQUARE PILLOW', name: 'Square Pillow', category: 'ACCESSORY' }],
    });

    const res = await computeMrp(asSb(sb), co1);

    const line = res.skus.flatMap((s) => s.lines).find((l) => l.soItemId === 'si-pillow')!;
    expect(line.poNumber).toBe('PO-PILLOW');
    expect(line.shortageQty).toBe(0);
  });

  test('an UNBOUND PO line linked to a BOUND sales line covers that line', async () => {
    const othersPo: Row = { ...boundPo('PO-OTHERS', 5, 0, 'si-red', { fabricCode: 'RED' }, '2026-10-01'), item_group: 'others' };
    const sb = world({
      mfg_sales_order_items: [demandRed(5)],
      purchase_order_items: [othersPo],
    });

    const res = await computeMrp(asSb(sb), co1);

    const row = res.skus.find((s) => s.variantKey === 'fabriccode=red')!;
    expect(row.lines[0]!.poNumber).toBe('PO-OTHERS');
    expect(row.shortage).toBe(0);
  });

  test('company 2 keeps the pooled model — the rule is company-1 only, for now', async () => {
    const sb = world({
      mfg_sales_order_items: [demandRed(5)],
      inventory_balances: [{ item_code: 'BF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 5 }],
    }, 2);

    const res = await computeMrp(asSb(sb), { ...opts, companyId: 2 });

    const row = res.skus.find((s) => s.variantKey === 'fabriccode=red')!;
    expect(row.shortage).toBe(0);
  });
});

describe('company 1: a sofa set is planned from its own purchase order only', () => {
  const co1 = { ...opts, companyId: 1 };
  const boundSofaPo = (
    poNumber: string, qty: number, receivedQty: number, soItemId: string, variant: Row | null, eta: string,
  ): Row => ({
    item_code: 'SF-100', item_group: 'sofa', variants: variant ?? {}, qty, received_qty: receivedQty,
    delivery_date: eta, supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
    warehouse_id: 'W1', so_item_id: soItemId,
    po: {
      po_number: poNumber, status: 'SUBMITTED', expected_at: eta,
      supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
      purchase_location_id: 'W1', supplier_id: null,
    },
  });
  const stamp = (co: number) => (rows: Row[]): Row[] => rows.map((r) => ({ company_id: co, ...r }));
  const world = (tables: Record<string, Row[]>, co = 1) => {
    const add = stamp(co);
    return fakeSb(Object.fromEntries(Object.entries({
      ...BASE_TABLES,
      warehouses: [{ id: 'W1', code: 'W1', name: 'Main', is_active: true }],
      ...tables,
    }).map(([t, rows]) => [t, add(rows as Row[])])));
  };
  const set = (res: Awaited<ReturnType<typeof computeMrp>>) => res.sofaSets[0]!;

  test('HC-SO-011008 reduced: its own PO is RECEIVED but the units landed under a different variant key', async () => {
    const sb = world({
      mfg_sales_order_items: [sofaDemand('si-sofa', 'SO-9', 5, '2026-12-01')],
      purchase_order_items: [boundSofaPo('PO-OWN', 5, 5, 'si-sofa', { fabricCode: 'RED' }, '2026-10-01')],
      inventory_balances: [{ item_code: 'SF-100', warehouse_id: 'W1', variant_key: 'fabriccode=maroon', qty: 5 }],
    });

    const res = await computeMrp(asSb(sb), co1);

    expect(res.sofaSets).toHaveLength(1);
    expect(set(res).shortageQty).toBe(0);
    expect(set(res).orderedQty).toBe(5);
    expect(res.totals.sofaSetShortageCount).toBe(0);
  });

  test('its own PO is still OUTSTANDING: covered on that PO, and the PO is named', async () => {
    const sb = world({
      mfg_sales_order_items: [sofaDemand('si-sofa', 'SO-9', 5, '2026-12-01')],
      purchase_order_items: [boundSofaPo('PO-OWN', 5, 0, 'si-sofa', { fabricCode: 'RED' }, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), co1);

    expect(set(res).shortageQty).toBe(0);
    expect(set(res).poNumber).toBe('PO-OWN');
  });

  test("another line's dedicated sofa PO is not free supply", async () => {
    const sb = world({
      mfg_sales_order_items: [sofaDemand('si-sofa', 'SO-9', 5, '2026-12-01')],
      purchase_order_items: [boundSofaPo('PO-SOMEONE-ELSE', 5, 0, 'si-other', { fabricCode: 'RED' }, '2026-10-01')],
    });

    const res = await computeMrp(asSb(sb), co1);

    expect(set(res).shortageQty).toBe(5);
    expect(set(res).poNumber).toBeNull();
  });

  test('NO purchase order of its own: short, even with an exactly matching set in its bucket', async () => {
    const sb = world({
      mfg_sales_order_items: [sofaDemand('si-sofa', 'SO-9', 5, '2026-12-01')],
      inventory_balances: [{ item_code: 'SF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 5 }],
    });

    const res = await computeMrp(asSb(sb), co1);

    expect(set(res).shortageQty).toBe(5);
    expect(set(res).stockQty).toBe(0);
  });

  test('company 2 keeps the pooled sofa model — the rule is company-1 only', async () => {
    const sb = world({
      mfg_sales_order_items: [sofaDemand('si-sofa', 'SO-9', 5, '2026-12-01')],
      inventory_balances: [{ item_code: 'SF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 5 }],
    }, 2);

    const res = await computeMrp(asSb(sb), { ...opts, companyId: 2 });

    expect(set(res).shortageQty).toBe(0);
  });
});

describe('an uncatalogued line keeps its category on the row, not just in the filter', () => {
  const unlisted = (qty: number): Row => ({
    id: 'si-unlisted', doc_no: 'SO-U1', item_code: 'LONG PILLOW', description: 'AMN-LONG PILLOW',
    item_group: 'accessory', variants: {}, qty,
    warehouse_id: 'W1', line_delivery_date: '2026-12-01', line_no: 1, created_at: '2026-07-01T00:00:00Z',
    cancelled: false,
    so: { debtor_name: 'Acme', status: 'CONFIRMED', so_date: '2026-07-01', customer_delivery_date: '2026-12-01', processing_date: null, customer_state: null },
  });

  test('mfg_products has no row for it: the SKU still says ACCESSORY', async () => {
    const sb = fakeSb({ ...BASE_TABLES, mfg_sales_order_items: [unlisted(3)] });

    const res = await computeMrp(asSb(sb), opts);

    expect(res.skus).toHaveLength(1);
    expect(res.skus[0]!.qtyNeeded).toBe(3);
    expect(res.skus[0]!.category).toBe('ACCESSORY');
  });

  test('the catalog still wins when it has a row', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [unlisted(3)],
      mfg_products: [{ id: 'p9', code: 'LONG PILLOW', name: 'AMN-LONG PILLOW', category: 'ACCESSORY' }],
    });

    const res = await computeMrp(asSb(sb), opts);

    expect(res.skus[0]!.category).toBe('ACCESSORY');
  });

  test('a group that maps to no category still emits null — not a guess', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [{ ...unlisted(3), item_group: 'others', item_code: 'MISC-THING' }],
    });

    const res = await computeMrp(asSb(sb), opts);

    expect(res.skus[0]!.category).toBeNull();
  });
});

describe('company 1: a custom pillow is planned from its own purchase order only', () => {
  const co1 = { ...opts, companyId: 1 };
  const pillow = (id: string, docNo: string, code: string, qty: number, colour: string, due: string): Row => ({
    id, doc_no: docNo, item_code: code, description: code, item_group: 'fabric_accessory',
    variants: { extraAddonNote: colour }, qty, company_id: 1,
    warehouse_id: 'W1', line_delivery_date: due, line_no: 1, created_at: '2026-08-01T00:00:00Z', cancelled: false,
    so: { debtor_name: docNo, status: 'IN_PRODUCTION', so_date: '2026-08-01', customer_delivery_date: due, processing_date: '2026-08-15', customer_state: null },
  });
  const pillowPo = (poNumber: string, code: string, qty: number, received: number, soItemId: string | null, eta: string): Row => ({
    item_code: code, item_group: 'fabric_accessory', variants: null, qty, received_qty: received, company_id: 1,
    delivery_date: eta, supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
    warehouse_id: 'W1', so_item_id: soItemId,
    po: {
      po_number: poNumber, status: 'SUBMITTED', expected_at: eta,
      supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
      purchase_location_id: 'W1', supplier_id: null,
    },
  });
  const world = (tables: Record<string, Row[]>, co = 1) => fakeSb({
    ...BASE_TABLES,
    warehouses: [{ id: 'W1', code: 'W1', name: 'KL', is_active: true, company_id: co }],
    ...Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, rows.map((r) => ({ ...r, company_id: co }))])),
  });
  const lineOf = (res: Awaited<ReturnType<typeof computeMrp>>, id: string) =>
    res.skus.flatMap((s) => s.lines).find((l) => l.soItemId === id)!;

  const demand = [
    pillow('l-013496', 'HC-SO-013496', 'LONG PILLOW', 3, 'HR805-31', '2026-10-15'),
    pillow('l-013236', 'HC-SO-013236', 'LONG PILLOW', 1, 'Col:Nicca-03', '2026-10-16'),
    pillow('l-013385', 'HC-SO-013385', 'LONG PILLOW', 4, 'Col : ZL-16 metal', '2026-10-27'),
    pillow('l-013384', 'HC-SO-013384', 'LONG PILLOW', 3, 'Col : ZL-17 GREY', '2026-10-28'),
  ];
  const supply = [
    pillowPo('HC-PO-009945', 'LONG PILLOW', 1, 0, 'l-013236', '2026-10-01'),
    pillowPo('HC-PO-010084', 'LONG PILLOW', 4, 0, 'l-013385', '2026-10-02'),
    pillowPo('HC-PO-010083', 'LONG PILLOW', 3, 0, 'l-013384', '2026-10-03'),
  ];

  test('HC-SO-013496 has no purchase order: it is SHORT, not covered by HC-SO-013385\'s', async () => {
    const res = await computeMrp(asSb(world({ mfg_sales_order_items: demand, purchase_order_items: supply })), co1);
    const l = lineOf(res, 'l-013496');
    expect(l.poNumber).toBeNull();
    expect(l.shortageQty).toBe(3);
  });

  test('each line with its own purchase order is covered by THAT purchase order', async () => {
    const res = await computeMrp(asSb(world({ mfg_sales_order_items: demand, purchase_order_items: supply })), co1);
    expect(lineOf(res, 'l-013236').poNumber).toBe('HC-PO-009945');
    expect(lineOf(res, 'l-013385').poNumber).toBe('HC-PO-010084');
    expect(lineOf(res, 'l-013384').poNumber).toBe('HC-PO-010083');
    expect(lineOf(res, 'l-013384').shortageQty).toBe(0);
  });

  test('its own purchase order RECEIVED covers it; somebody else\'s receipt in the same bucket does not', async () => {
    const res = await computeMrp(asSb(world({
      mfg_sales_order_items: [demand[1]!, demand[3]!],
      purchase_order_items: [pillowPo('HC-PO-010083', 'LONG PILLOW', 3, 3, 'l-013384', '2026-09-01')],
      inventory_balances: [{ item_code: 'LONG PILLOW', warehouse_id: 'W1', variant_key: '', qty: 12 }],
    })), co1);
    expect(lineOf(res, 'l-013384').shortageQty).toBe(0);
    expect(lineOf(res, 'l-013236').shortageQty).toBe(1);
  });

  test('a PLAIN accessory still pools — only the named custom SKUs bind', async () => {
    const res = await computeMrp(asSb(world({
      mfg_sales_order_items: [{ ...demand[0]!, id: 'l-plain', item_code: 'AK- ESSENTIAL BOLSTER', item_group: 'accessory', variants: {} }],
      purchase_order_items: [{ ...pillowPo('HC-PO-POOL', 'AK- ESSENTIAL BOLSTER', 3, 0, null, '2026-10-01'), item_group: 'accessory' }],
    })), co1);
    expect(lineOf(res, 'l-plain').poNumber).toBe('HC-PO-POOL');
    expect(lineOf(res, 'l-plain').shortageQty).toBe(0);
  });

  test('a pillow line in ACCESSORY pools: the category decides, not the code', async () => {
    const res = await computeMrp(asSb(world({
      mfg_sales_order_items: [{ ...demand[0]!, item_group: 'accessory' }],
      purchase_order_items: [{ ...pillowPo('HC-PO-010084', 'LONG PILLOW', 4, 0, 'l-013385', '2026-10-02'), item_group: 'accessory' }],
    })), co1);
    expect(lineOf(res, 'l-013496').poNumber).toBe('HC-PO-010084');
  });

  test('SB02 / AR01 / BC05-MF in Sofa Accessory are bound like the pillows', async () => {
    for (const code of ['SB02', 'AR01', 'BC05-MF']) {
      const res = await computeMrp(asSb(world({
        mfg_sales_order_items: [
          pillow('l-a', 'HC-SO-A', code, 1, 'COVE-03', '2026-10-01'),
          pillow('l-b', 'HC-SO-B', code, 1, 'NICCA-01', '2026-10-09'),
        ],
        purchase_order_items: [pillowPo('HC-PO-B', code, 1, 0, 'l-b', '2026-09-20')],
      })), co1);
      expect(lineOf(res, 'l-a').poNumber).toBeNull();
      expect(lineOf(res, 'l-a').shortageQty).toBe(1);
      expect(lineOf(res, 'l-b').poNumber).toBe('HC-PO-B');
    }
  });

  test('company 2 keeps the pooled model for pillows too', async () => {
    const res = await computeMrp(asSb(world({ mfg_sales_order_items: demand, purchase_order_items: supply }, 2)), { ...opts, companyId: 2 });
    expect(lineOf(res, 'l-013496').poNumber).not.toBeNull();
  });
});

describe('computeMrp: a held sales order is not demand', () => {
  test('its line neither reads short nor claims stock from a live order', async () => {
    const held = { ...demandRed(5), id: 'si-held', doc_no: 'SO-HELD', line_delivery_date: '2026-11-01', so: { ...(demandRed(5).so as Row), on_hold: true } };
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [held, demandRed(3)],
      inventory_balances: [{ item_code: 'BF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 3 }],
      warehouses: [{ id: 'W1', code: 'KL', name: 'KL WAREHOUSE', is_active: true }],
    });
    const r = await computeMrp(sb, opts);
    const lines = r.skus.flatMap((s) => s.lines);
    expect(lines.map((l) => l.soDocNo)).toEqual(['SO-1']);
    expect(lines[0]?.shortageQty).toBe(0);
  });
});

describe('computeMrp: the warehouse filter narrows the page, never the supply', () => {
  const tables = () => ({
    ...BASE_TABLES,
    mfg_sales_order_items: [
      { ...demandRed(5), warehouse_id: 'W2' },
      { ...demandRed(2), id: 'si-other', doc_no: 'SO-2', warehouse_id: 'W1', line_delivery_date: '2026-12-02' },
    ],
    inventory_balances: [{ item_code: 'BF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 7 }],
    warehouses: [{ id: 'W1', code: 'KL', name: 'KL', is_active: true }, { id: 'W2', code: 'PG', name: 'PG', is_active: true }],
  });
  test('stock in another warehouse still covers the line: no false shortage', async () => {
    const r = await computeMrp(fakeSb(tables()), { ...opts, whFilter: 'W2' });
    const lines = r.skus.flatMap((s) => s.lines);
    expect(lines.map((l) => l.soDocNo)).toEqual(['SO-1']);
    expect(lines[0]?.shortageQty).toBe(0);
    expect(r.skus[0]?.warehouseCode).toBe('PG');
  });
  test('a filtered line still consumes its share of the pool', async () => {
    const t = tables();
    t.inventory_balances[0]!.qty = 5;
    const r = await computeMrp(fakeSb(t), { ...opts, whFilter: 'W1' });
    expect(r.skus.flatMap((s) => s.lines).map((l) => [l.soDocNo, l.shortageQty])).toEqual([['SO-2', 2]]);
  });
});

describe('computeMrp: a PO bought for a production material stays with it', () => {
  const material = {
    id: 'm1', item_code: 'BF-100', description: 'Board', qty_needed: 4, qty_issued: 0, qty_issued_short: 0, processing_date: null, delivery_date: '2026-12-20', created_at: null,
    'order.status': 'SUBMITTED', 'order.on_hold': false,
    order: { id: 'pr1', po_number: 'TC-PRO-1', purchase_location_id: 'W1', project_id: null, status: 'SUBMITTED', on_hold: false },
  };
  const boughtForMaterial = { ...poLine('PO-MAT', 4, null, '2026-12-10'), item_group: 'RAW', variants: null, production_material_id: 'm1' };
  test('an earlier sales line cannot take it and leave the material short', async () => {
    const earlier = { ...demandRed(4), item_group: 'RAW', variants: null, line_delivery_date: '2026-12-01' };
    const sb = fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [earlier],
      purchase_order_items: [boughtForMaterial],
      production_order_materials: [material],
      warehouses: [{ id: 'W1', code: 'KL', name: 'KL', is_active: true }],
    });
    const r = await computeMrp(sb, opts);
    const lines = r.skus.flatMap((s) => s.lines);
    expect(lines.find((l) => l.productionMaterialId === 'm1')).toMatchObject({ shortageQty: 0, poNumber: 'PO-MAT' });
    expect(lines.find((l) => l.soDocNo === 'SO-1')).toMatchObject({ shortageQty: 4, poNumber: null });
  });
});

describe("computeMrp: a PO raised for a project order's line stays with that line", () => {
  const buildApplianceLine = (id: string, docNo: string, projectId: number | null, date: string): Row => ({
    ...demandRed(1), id, doc_no: docNo, item_code: 'FRG-280L', item_group: 'ELECTRICAL ITEM', variants: null, line_delivery_date: date,
    so: { ...(demandRed(1).so as Row), project_id: projectId, so_date: date, customer_delivery_date: date },
  });
  const buildPoLineRaisedFor = (soItemId: string): Row => ({
    ...poLine('PO-NEWER-PROJECT', 1, null, '2026-12-01'), item_code: 'FRG-280L', item_group: 'ELECTRICAL ITEM', variants: null, so_item_id: soItemId,
  });
  const buildFakeDb = (olderProjectId: number | null, newerProjectId: number | null) => {
    const fakeDb = fakeSb({
      ...BASE_TABLES,
      projects: [],
      warehouses: [{ id: 'W1', code: 'ONSITE', name: 'Onsite', is_active: true }],
      mfg_sales_order_items: [
        buildApplianceLine('si-older', 'SO-OLDER', olderProjectId, '2026-11-27'),
        buildApplianceLine('si-newer', 'SO-NEWER', newerProjectId, '2026-12-01'),
      ],
      purchase_order_items: [buildPoLineRaisedFor('si-newer')],
    });
    return { ...fakeDb, schema: () => fakeDb };
  };
  const findMrpLine = async (fakeDb: ReturnType<typeof buildFakeDb>, soItemId: string) =>
    (await computeMrp(fakeDb, opts)).skus.flatMap((sku) => sku.lines).find((mrpLine) => mrpLine.soItemId === soItemId);

  test('an older project order with the same SKU cannot take it', async () => {
    expect(await findMrpLine(buildFakeDb(7, 8), 'si-newer')).toMatchObject({ shortageQty: 0, poNumber: 'PO-NEWER-PROJECT' });
    expect(await findMrpLine(buildFakeDb(7, 8), 'si-older')).toMatchObject({ shortageQty: 1, poNumber: null });
  });

  test('orders outside a project keep the shared pool', async () => {
    expect(await findMrpLine(buildFakeDb(null, null), 'si-older')).toMatchObject({ shortageQty: 0, poNumber: 'PO-NEWER-PROJECT' });
  });
});

describe('MRP: a warehouse picked for one material', () => {
  const orderRow = { id: 'pr1', po_number: 'TC-PRO-1', purchase_location_id: 'W1', project_id: null, status: 'SUBMITTED', on_hold: false };
  const base = { item_code: 'BF-100', description: 'Board', qty_needed: 2, qty_issued: 0, qty_issued_short: 0, processing_date: null, delivery_date: '2026-12-20', created_at: null, 'order.status': 'SUBMITTED', 'order.on_hold': false, order: orderRow };
  test('reads on that material alone', async () => {
    const sb = fakeSb({
      ...BASE_TABLES,
      production_order_materials: [{ ...base, id: 'm1', warehouse_id: 'W2' }, { ...base, id: 'm2', item_code: 'BF-200', warehouse_id: null }],
      warehouses: [{ id: 'W1', code: 'KL', name: 'KL', is_active: true }, { id: 'W2', code: 'PG', name: 'PG', is_active: true }],
    });
    const r = await computeMrp(sb, { ...opts, whFilter: 'W2' });
    expect(r.skus.flatMap((s) => s.lines).map((l) => l.productionMaterialId)).toEqual(['m1']);
  });
  test('the pick writes the material, not the order', async () => {
    const tables = {
      production_order_materials: [{ id: 'm1', company_id: 1, warehouse_id: null }, { id: 'm2', company_id: 1, warehouse_id: null }],
      production_orders: [{ id: 'pr1', company_id: 1, purchase_location_id: 'W1' }],
    };
    await saveMaterialWarehouse(fakeTables(tables), 'm1', 'W2', 1);
    expect(tables.production_order_materials.map((m) => m.warehouse_id)).toEqual(['W2', null]);
    expect(tables.production_orders[0]?.purchase_location_id).toBe('W1');
  });
});

describe('MRP reads a contract line settings', () => {
  const line = (id: string, code: string): Row => ({
    ...demandRed(1), id, item_code: code, item_group: 'RENOVATION', variants: null, line_delivery_date: '2026-12-01',
    so: { ...(demandRed(1).so as Row), project_id: 7, customer_delivery_date: '2026-12-01' },
  });
  const tables = () => ({
    ...BASE_TABLES,
    mfg_sales_order_items: [line('s-goods', 'F-1'), line('s-works', 'W-1'), line('s-sup', 'F-2'), line('s-no-po', 'F-3'), line('s-plan-sup', 'F-4')],
    reno_doc_lines: [
      { id: 'a', so_item_id: 's-goods', supplier_id: null, supply_by_owner: true },
      { id: 'b', so_item_id: 's-works', supplier_id: null, supply_by_owner: true },
      { id: 'c2', so_item_id: 's-sup', supplier_id: 'S9', supply_by_owner: false },
      { id: 'c1', so_item_id: 's-sup', supplier_id: 'S1', supply_by_owner: true },
      { id: 'z-other', so_item_id: 'line-of-another-order', supplier_id: 'S1', supply_by_owner: true },
    ],
    reno_beta_line_plans: [
      { so_item_id: 's-no-po', order_on: null, deliver_on: '2026-12-01', no_po: true, supplier_id: null },
      { so_item_id: 's-plan-sup', order_on: null, deliver_on: '2026-12-01', no_po: false, supplier_id: 'S9' },
    ],
    mfg_products: [{ id: 'p1', code: 'F-1', category: 'FURNITURE', sub_category: null }, { id: 'p2', code: 'W-1', category: 'WORKS', sub_category: null }, { id: 'p3', code: 'F-2', category: 'FURNITURE', sub_category: null }],
    suppliers: [{ id: 'S9', code: 'ACME', name: 'Acme' }],
  });
  const withProjects = () => { const sb = fakeSb({ ...tables(), projects: [] }); return { ...sb, schema: () => sb }; };
  test('goods the owner supplies are not demand, works labour still is', async () => {
    const r = await computeMrp(withProjects(), opts);
    expect(r.skus.flatMap((s) => s.lines).map((l) => l.soItemId).sort()).toEqual(['s-plan-sup', 's-sup', 's-works']);
  });
  test('a line plan marked No PO is not demand, and its planned supplier is used', async () => {
    const result = await computeMrp(withProjects(), opts);
    const lines = result.skus.flatMap((sku) => sku.lines);
    expect(lines.some((l) => l.soItemId === 's-no-po')).toBe(false);
    expect(lines.find((l) => l.soItemId === 's-plan-sup')?.plannedSupplier).toEqual({ supplierId: 'S9', code: 'ACME', name: 'Acme' });
  });
  test("the contract line's supplier is the planned one", async () => {
    const r = await computeMrp(withProjects(), opts);
    const l = r.skus.flatMap((s) => s.lines).find((x) => x.soItemId === 's-sup');
    expect(l?.plannedSupplier).toEqual({ supplierId: 'S9', code: 'ACME', name: 'Acme' });
  });
});

describe('computeMrp — itemCodes plans one page of codes with the whole run\'s figures (PO-from-SO paging, 19 Nov 2026)', () => {
  const line = (id: string, code: string, qty: number, date: string): Row => ({
    ...demandRed(qty), id, doc_no: `SO-${id}`, item_code: code, line_delivery_date: date,
    so: { debtor_name: 'Acme', status: 'CONFIRMED', so_date: '2026-07-01', customer_delivery_date: date, processing_date: null, customer_state: null },
  });
  const tables = () => fakeSb({
    ...BASE_TABLES,
    mfg_sales_order_items: [
      line('a1', 'BF-100', 4, '2026-11-01'), line('a2', 'BF-100', 4, '2026-11-05'), line('a3', 'BF-100', 4, '2026-11-09'),
      line('b1', 'BF-200', 3, '2026-11-02'),
    ],
    purchase_order_items: [poLine('PO-RED', 2, { fabricCode: 'RED' }, '2026-10-20')],
    inventory_balances: [
      { item_code: 'BF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 5 },
      { item_code: 'BF-200', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 1 },
    ],
  });
  const shortages = (r: Awaited<ReturnType<typeof computeMrp>>) =>
    Object.fromEntries(r.skus.flatMap((s) => s.lines).map((l) => [l.soItemId, l.shortageQty]));

  test('the page codes read the same shortages as the whole company, and other codes are not planned', async () => {
    const whole = shortages(await computeMrp(asSb(tables()), opts));
    const page = shortages(await computeMrp(asSb(tables()), { ...opts, itemCodes: ['BF-100'] }));
    expect(Object.keys(page).sort()).toEqual(['a1', 'a2', 'a3']);
    for (const id of ['a1', 'a2', 'a3']) expect(page[id]).toBe(whole[id]);
    expect(page.a3).toBeGreaterThan(0);
    expect(whole.b1).toBe(2);
  });

  test('focus: a code with no stock and no PO is planned from the focus lines alone, with the same figures', async () => {
    const withUnsupplied = () => fakeSb({
      ...BASE_TABLES,
      mfg_sales_order_items: [
        line('a1', 'BF-100', 4, '2026-11-01'), line('a2', 'BF-100', 4, '2026-11-05'), line('a3', 'BF-100', 4, '2026-11-09'),
        line('r1', 'RN-WORK', 2, '2026-11-01'), line('r2', 'RN-WORK', 5, '2026-11-03'), line('r3', 'RN-WORK', 1, '2026-11-04'),
      ],
      purchase_order_items: [poLine('PO-RED', 2, { fabricCode: 'RED' }, '2026-10-20')],
      inventory_balances: [{ item_code: 'BF-100', warehouse_id: 'W1', variant_key: 'fabriccode=red', qty: 5 }],
    });
    const whole = shortages(await computeMrp(asSb(withUnsupplied()), opts));
    const focus = shortages(await computeMrp(asSb(withUnsupplied()), { ...opts, itemCodes: ['BF-100', 'RN-WORK'], focusLineIds: ['a3', 'r2'] }));
    expect(Object.keys(focus).sort()).toEqual(['a1', 'a2', 'a3', 'r2']);
    expect(focus.a3).toBe(whole.a3);
    expect(focus.r2).toBe(whole.r2);
    expect(focus.r2).toBe(5);
  });

  test('one order scoped to its own codes and lines gets the same source, PO and ETA per line as the whole run', async () => {
    const orderLineIds = ['a3', 'b1'];
    const whole = mrpLineCoverage(await computeMrp(asSb(tables()), opts));
    const scoped = mrpLineCoverage(await computeMrp(asSb(tables()), { ...opts, itemCodes: ['BF-100', 'BF-200'], focusLineIds: orderLineIds }));
    for (const id of orderLineIds) expect(scoped.get(id)).toEqual(whole.get(id));
    expect(whole.get('a3')).toBeDefined();
  });

  test('omitted or null plans every code, as before', async () => {
    const a = shortages(await computeMrp(asSb(tables()), opts));
    const b = shortages(await computeMrp(asSb(tables()), { ...opts, itemCodes: null }));
    expect(b).toEqual(a);
  });
});

describe('computeMrp: shipments committed to a PO', () => {
  const committedOut = (movementId: string, poNumber: string, deliveryOrderId: string, qty: number): Row => ({
    id: movementId, warehouse_id: 'W1', item_code: 'BF-100', variant_key: 'fabriccode=red', batch_no: poNumber,
    qty: -qty, source_doc_id: deliveryOrderId, movement_type: 'OUT', source_doc_type: 'DO',
  });
  const committedTables = (): Record<string, Row[]> => ({
    ...BASE_TABLES,
    mfg_sales_order_items: [demandRed(8)],
    purchase_order_items: [
      poLine('PO-FREE', 5, { fabricCode: 'RED' }, '2026-11-01'),
      { ...poLine('PO-DED', 4, { fabricCode: 'RED' }, '2026-11-01'), production_material_id: 'pm-1' },
    ],
    inventory_movements: [committedOut('mov-free', 'PO-FREE', 'do-1', 2), committedOut('mov-ded', 'PO-DED', 'do-2', 1)],
    delivery_orders: [{ id: 'do-1', status: 'CONFIRMED', is_dropship: true }, { id: 'do-2', status: 'CONFIRMED', is_dropship: true }],
    inventory_lot_consumptions: [],
  });

  test('a free PO loses what is already shipped against it', async () => {
    const res = await computeMrp(asSb(fakeSb(committedTables())), opts);
    expect(res.skus[0]?.poOutstanding).toBe(3);
  });

  test('a shipment against a dedicated PO is not reported as unmatched', async () => {
    const res = await computeMrp(asSb(fakeSb(committedTables())), opts);
    expect(res.unmatchedCommitments).toEqual([]);
  });
});
