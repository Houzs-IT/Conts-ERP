import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../lib/fake-postgrest';
import { codesLinkedByPoLines } from '../lib/mrp-linked-codes';
import { NO_BUFFERS } from '../lib/lead-time';

vi.mock('../middleware/auth', async (original) => ({
  ...(await original<object>()),
  supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next(),
}));
vi.mock('../../services/agents/procurement-learning', async (original) => ({
  ...(await original<object>()),
  loadLeadBuffers: async () => ({ supplierBufferDays: {}, seasonBufferDays: {} }),
}));

import { computeMrp, type MrpResult } from './mrp';
import { mfgPurchaseOrders } from './mfg-purchase-orders';

type Tables = Record<string, Row[]>;
type Line = { id: string; code: string; qty: number; date: string | null; project?: number | null; more?: Row; so?: Row };

const soLine = ({ id, code, qty, date, project = null, more = {}, so = {} }: Line): Row => {
  const order = {
    doc_no: `SO-${id}`, debtor_name: 'Ms Tan', branding: null, status: 'CONFIRMED', on_hold: false, so_date: '2026-12-01', customer_delivery_date: date,
    amended_delivery_date: null, processing_date: null, customer_state: null, sales_location: null, ref: null, customer_so_no: null, project_id: project, ...so,
  };
  return {
    id, company_id: 1, doc_no: order.doc_no, item_code: code, item_group: 'mattress', description: code, qty, po_qty_picked: 0, unit_price_sen: 100, variants: null,
    line_suffix: null, cancelled: false, line_delivery_date: null, line_no: 1, created_at: '2026-12-01', remark: null, warehouse_id: 'W1', ...more, so: order,
    'so.status': order.status,
  };
};

const poLine = (id: string, code: string, qty: number, soItemId: string | null, more: Row = {}, header: Row = {}): Row => {
  const po = { po_number: `PO-${id}`, status: 'SUBMITTED', expected_at: '2026-12-20', purchase_location_id: 'W1', supplier_id: null, ...header };
  return {
    id, company_id: 1, purchase_order_id: `h-${id}`, item_code: code, item_group: 'mattress', variants: null, qty, received_qty: 0, warehouse_id: 'W1', so_item_id: soItemId,
    production_material_id: null, delivery_date: null, ...more, po, purchase_order: po, 'purchase_order.status': po.status,
  };
};

const master = (codes: Array<[code: string, category: string]>): Tables => ({
  projects: [5, 6].map((id) => ({ id, company_id: 1, code: `P${id}`, name: `Project ${id}`, customer_name: 'Mr Lim', state: 'KL' })),
  mfg_products: [1, 2].flatMap((company_id) => codes.map(([code, category]) => ({ id: `${company_id}-${code}`, company_id, code, name: code, category }))),
  warehouses: [1, 2].flatMap((company_id) => ['W1', 'W2'].map((id) => ({ id, company_id, code: id, name: id, is_default: id === 'W1', is_active: true }))),
});

function client(tables: Tables) {
  /* What the plan reads with a PO line: the linked sales line's own code. */
  const codeOf = new Map(tables.mfg_sales_order_items.map((l) => [l.id, l.item_code]));
  for (const p of tables.purchase_order_items) p.so_line = p.so_item_id ? { item_code: codeOf.get(p.so_item_id) } : null;
  const base = fakeSb(tables, {}, [], [], 1000);
  const from = (table: string) => {
    const b = base.from(table) as Record<string, (...a: unknown[]) => unknown>;
    const { not } = b;
    // The plan's status filters are left to its own code, which applies them again.
    b.not = (col, op, val) => (op === 'in' ? b : not(col, op, val));
    return b;
  };
  return { ...base, from, schema: () => ({ from }) };
}

const plan = (tables: Tables, companyId: number, limit: { itemCodes?: string[]; focusLineIds?: string[] } = {}): Promise<MrpResult> =>
  computeMrp(client(structuredClone(tables)), { catFilter: null, whFilter: null, includeUndated: true, companyId, leadBuffers: NO_BUFFERS, ...limit });

/** Every figure the plan gives for the rows of the wanted codes, and for the lines asked for when only those are planned. */
function figuresOf(result: MrpResult, codes: ReadonlySet<string>, lineIds?: ReadonlySet<string>): string[] {
  const wanted = (id: string) => lineIds == null || lineIds.has(id);
  const skus = result.skus.filter((s) => codes.has(s.itemCode)).flatMap(({ lines, ...row }) => [
    ...(lineIds == null ? [JSON.stringify(row)] : []),
    ...lines.filter((l) => wanted(l.soItemId)).map((l) => JSON.stringify([row.itemCode, row.warehouseId, row.variantKey, row.suppliers, l])),
  ]);
  return [...skus, ...result.sofaSets.filter((s) => codes.has(s.itemCode) && wanted(s.soItemId)).map((s) => JSON.stringify(s))].sort();
}

describe('a plan limited to some item codes: a PO line of one code raised for a sales line of another', () => {
  const mismatched = (): Tables => ({
    ...master([['X', 'MATTRESS'], ['Y', 'MATTRESS']]),
    mfg_sales_order_items: [
      soLine({ id: 'a1', code: 'X', qty: 1, date: '2027-01-05' }),
      soLine({ id: 'b', code: 'Y', qty: 1, date: '2027-01-07', project: 5 }),
    ],
    purchase_order_items: [poLine('1', 'X', 1, 'b')],
  });

  async function picker(path: string): Promise<Array<[string, number]>> {
    const app = new Hono();
    app.use('*', async (c, next) => {
      const set = c.set as (k: string, v: unknown) => void;
      set('supabase', client(mismatched()));
      set('companyId', 1);
      set('houzsUser', { id: 5, permissions_set: new Set(['*']) });
      await next();
    });
    app.route('/', mfgPurchaseOrders as unknown as Hono);
    const res = await app.request(path, {}, { DB: {} });
    const body: { items: Array<{ soItemId: string; remainingQty: number }> } = await res.json();
    return body.items.map((r) => [r.soItemId, r.remainingQty]);
  }

  test('searching for the order in the PO "From SO" picker returns its short line', async () => {
    expect(await picker('/outstanding-so-items')).toEqual([['a1', 1]]);
    expect(await picker('/outstanding-so-items?limit=50&q=SO-a1')).toEqual([['a1', 1]]);
  });

  test('the PO covers the line it was raised for whichever of the two codes is asked', async () => {
    const sourceOf = async (code: string) => (await plan(mismatched(), 1, { itemCodes: [code] })).skus.flatMap((s) => s.lines).map((l) => [l.soItemId, l.source]).sort();
    for (const code of ['X', 'Y']) expect(await sourceOf(code)).toEqual([['a1', 'shortage'], ['b', 'po']]);
  });
});

test("a row's PO Outstanding counts the PO raised for its own project line", async () => {
  const { skus } = await plan({
    ...master([['TABLE', 'ACCESSORY']]),
    mfg_sales_order_items: [soLine({ id: 'a', code: 'TABLE', qty: 3, date: '2027-01-05', project: 5 })],
    purchase_order_items: [poLine('1', 'TABLE', 2, 'a')],
  }, 1);
  expect(skus.map((s) => [s.itemCode, s.qtyNeeded, s.poOutstanding, s.shortage])).toEqual([['TABLE', 3, 2, 1]]);
});

test('codes are followed along every link, and codes with none are left out', () => {
  const links = [{ poCode: 'A', soCode: 'B' }, { poCode: 'C', soCode: 'B' }, { poCode: 'C', soCode: 'D' }, { poCode: 'E', soCode: 'F' }, { poCode: 'A', soCode: null }, { poCode: 'G', soCode: 'G' }];
  expect(codesLinkedByPoLines(['A'], links).sort()).toEqual(['B', 'C', 'D']);
  expect(codesLinkedByPoLines(['G', 'E'], links)).toEqual(['F']);
  expect(codesLinkedByPoLines([], links)).toEqual([]);
});

/* Made-up companies: mismatched links, cancelled lines and POs, held and project orders, part-received and part-delivered
   goods, sofa sets locked to a batch, production materials, several warehouses and variants. Seeded, so a failure repeats. */
const CODES: Array<[string, string]> = [['BED-1', 'BEDFRAME'], ['BED-2', 'BEDFRAME'], ['MAT-1', 'MATTRESS'], ['MAT-2 (SP)', 'MATTRESS'], ['SOFA-1', 'SOFA'], ['SOFA-2', 'SOFA'], ['WORK-1', 'WORKS'], ['ACC 12"', 'ACCESSORY']];
const WORLDS = 12;
const GROUP: Record<string, string> = { BEDFRAME: 'bedframe', MATTRESS: 'mattress', SOFA: 'sofa', WORKS: 'works', ACCESSORY: 'accessory' };

function madeUp(seed: number): Tables {
  let state = seed * 7919 + 1;
  const upTo = (n: number): number => { state = (state * 48271) % 2147483647; return Math.floor((state / 2147483647) * n); };
  const pick = <T>(from: readonly T[]): T => from[upTo(from.length)]!;
  const goods = () => {
    const [code, category] = pick(CODES);
    const fabric = category === 'BEDFRAME' || category === 'SOFA';
    return { code, more: { item_group: upTo(9) === 0 ? 'accessory' : GROUP[category], variants: fabric ? { fabricCode: pick(['RED', 'RED', 'BLUE']) } : null, warehouse_id: pick(['W1', 'W1', 'W1', 'W2']) } };
  };
  const lines = Array.from({ length: 48 }, (_, i) => {
    const { code, more } = goods();
    const company = i % 4 === 3 ? 2 : 1;
    return soLine({
      id: `s${String(i).padStart(2, '0')}`, code, qty: 1 + upTo(4), date: upTo(6) === 0 ? null : `2027-01-${String(1 + upTo(20)).padStart(2, '0')}`,
      project: company === 1 && upTo(4) === 0 ? pick([5, 6]) : null,
      more: { ...more, company_id: company, cancelled: upTo(12) === 0, remark: upTo(10) === 0 ? 'Custom: 200cm' : null, allocated_batch_no: more.item_group === 'sofa' && upTo(5) === 0 ? 'PO-OLD' : null },
      so: { status: pick(['CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CANCELLED']), on_hold: upTo(12) === 0 },
    });
  });
  const pos = Array.from({ length: 30 }, (_, i) => {
    const linked = upTo(4) > 0 ? pick(lines) : null;
    const { code, more } = goods();
    const same = linked != null && upTo(2) === 0;
    const qty = 1 + upTo(4);
    return poLine(`p${String(i).padStart(2, '0')}`, same ? String(linked.item_code) : code, qty, linked ? String(linked.id) : null, {
      ...(same ? { item_group: linked.item_group, variants: linked.variants, warehouse_id: linked.warehouse_id } : more),
      company_id: linked?.company_id ?? 1 + upTo(2), received_qty: pick([0, 0, 0, 1, qty]), delivery_date: `2026-12-${String(10 + upTo(18))}`,
    }, { status: pick(['SUBMITTED', 'SUBMITTED', 'SUBMITTED', 'PARTIALLY_RECEIVED', 'CANCELLED']), supplier_id: pick([null, 'S1']) });
  });
  const materials = Array.from({ length: 8 }, (_, i) => {
    const order = { id: `o${i}`, po_number: `PRO-${i}`, purchase_location_id: 'W1', project_id: null, status: 'SUBMITTED', on_hold: false };
    return { id: `m${i}`, company_id: 1 + upTo(2), item_code: goods().code, description: null, qty_needed: 1 + upTo(4), qty_issued: upTo(2), qty_issued_short: 0, processing_date: null, delivery_date: `2027-01-${String(10 + upTo(9))}`, created_at: '2026-12-01', order, 'order.status': order.status };
  });
  const materialPos = materials.slice(0, 3).map((m, i) => poLine(`q${i}`, upTo(2) === 0 ? m.item_code : goods().code, 2, null, { company_id: m.company_id, production_material_id: m.id }));
  const delivered = lines.filter(() => upTo(6) === 0).map((l, i) => ({ id: `d${i}`, company_id: l.company_id, so_item_id: l.id, qty: 1, parent: { status: 'DELIVERED' }, 'so_line.doc_no': l.doc_no }));
  return {
    ...master(CODES),
    mfg_sales_order_items: lines,
    purchase_order_items: [...pos, ...materialPos],
    production_order_materials: materials,
    delivery_order_items: delivered,
    inventory_balances: Array.from({ length: 8 }, () => {
      const { code, more } = goods();
      return { company_id: 1 + upTo(2), item_code: code, warehouse_id: more.warehouse_id, variant_key: more.variants ? `fabriccode=${more.variants.fabricCode.toLowerCase()}` : '', qty: upTo(4) };
    }),
    suppliers: [1, 2].map((company_id) => ({ id: 'S1', company_id, code: 'S1', name: 'Supplier One' })),
  };
}

test('every item limited to itself reads the same figures as in the whole plan', async () => {
  let compared = 0;
  for (let seed = 1; seed <= WORLDS; seed += 1) {
    const tables = madeUp(seed);
    for (const companyId of [1, 2]) {
      const whole = await plan(tables, companyId);
      for (const [code] of CODES) {
        const codes = new Set([code]);
        const expected = figuresOf(whole, codes);
        expect(figuresOf(await plan(tables, companyId, { itemCodes: [code] }), codes), `world ${seed}, company ${companyId}, ${code}`).toEqual(expected);
        const ownLines = tables.mfg_sales_order_items.filter((l) => l.item_code === code && l.company_id === companyId).map((l) => String(l.id)).slice(0, 2);
        const focus = new Set(ownLines);
        expect(figuresOf(await plan(tables, companyId, { itemCodes: [code], focusLineIds: ownLines }), codes, focus), `world ${seed}, company ${companyId}, ${code}, lines ${ownLines.join()}`)
          .toEqual(figuresOf(whole, codes, focus));
        compared += expected.length;
      }
    }
  }
  expect(compared).toBeGreaterThan(WORLDS * 15);
}, 60_000);
