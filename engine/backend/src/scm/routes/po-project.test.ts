// A purchase order's project, named by hand (chew, 16 Dec 2026: "开manual po的时候要可以连接project"). Pinned:
//   1. the create saves the project named on the form, only one of this company's, and an order the lines come from wins;
//   2. a saved PO names, changes or clears it, received or not, and what took it from the PO goes with it;
//   3. a PO raised from a sales order or a production order keeps that order's project, and a cancelled one is left alone;
//   4. the projects to choose from are read under the Purchase Orders right, not the Ledger's;
//   5. each line can name its own project, on a new PO and a saved one (chew, the same day: "per item line 可能多个project
//      呢？"); one that names none follows the PO's, and one raised from an order keeps that order's.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { withPoLineProjects } from '../lib/fake-po-line-projects';
import { fakeSb, publicTablesOnly, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HAND = id(1); const ORDERED = id(2); const MATERIAL = id(3); const RECEIVED = id(4); const CANCELLED = id(5); const OTHER_COMPANY = id(6); const LATE = id(7);
const TRIPS = id(8); const TRIP_1 = id(81); const TRIP_2 = id(82); const TRIP_SO = id(83); const TRIP_PRO = id(84); const LATE_LINE = id(71); const GONE_LINE = id(51);
const BLOSSOM = { id: 7, company_id: 1, code: 'RN-2612-007', name: 'BLOSSOM RESIDENCE A-12-3' };
const CEDAR = { id: 8, company_id: 1, code: 'RN-2612-008', name: 'CEDAR COURT B-8-2' };

const world = () => {
  const po = (poId: string, over: Row = {}): Row => ({ id: poId, company_id: 1, po_number: `TC-PO-${poId.slice(-1)}`, status: 'SUBMITTED', project_id: null, ...over });
  const material = { item_code: 'RM-PLY', uom: 'PCS', qty_needed: 10, company_id: 1 };
  return fakeSb(withPoLineProjects({
    projects: [{ ...BLOSSOM }, { ...CEDAR }, { id: 90, company_id: 2, code: 'X-1', name: 'ANOTHER COMPANY' }],
    purchase_orders: [
      po(HAND), po(ORDERED, { project_id: 7 }), po(MATERIAL, { project_id: 8 }), po(RECEIVED, { status: 'RECEIVED', project_id: 7 }),
      po(CANCELLED, { status: 'CANCELLED' }), po(OTHER_COMPANY, { company_id: 2 }), po(LATE), po(TRIPS, { status: 'RECEIVED', project_id: 7 }),
    ],
    purchase_order_items: [
      { id: 'l1', company_id: 1, purchase_order_id: HAND, so_item_id: null, production_material_id: null },
      { id: 'l2', company_id: 1, purchase_order_id: ORDERED, so_item_id: 'so-line-1', production_material_id: null },
      { id: 'l3', company_id: 1, purchase_order_id: MATERIAL, so_item_id: null, production_material_id: 'mat-1' },
      { id: 'l4', company_id: 1, purchase_order_id: MATERIAL, so_item_id: null, production_material_id: 'mat-2' },
      { id: 'l5', company_id: 1, purchase_order_id: LATE, so_item_id: 'so-line-1', production_material_id: null },
      { id: LATE_LINE, company_id: 1, purchase_order_id: LATE, so_item_id: 'so-line-2', production_material_id: null, item_code: 'SOFA' },
      { id: GONE_LINE, company_id: 1, purchase_order_id: CANCELLED, so_item_id: null, production_material_id: null, item_code: 'TRIP' },
      { id: TRIP_1, company_id: 1, purchase_order_id: TRIPS, line_no: 1, line_total_sen: 23_570, item_code: 'TRIP', so_item_id: null, production_material_id: null },
      { id: TRIP_2, company_id: 1, purchase_order_id: TRIPS, line_no: 2, line_total_sen: 5_650, item_code: 'TRIP', so_item_id: null, production_material_id: null, project_id: 8 },
      { id: TRIP_SO, company_id: 1, purchase_order_id: TRIPS, line_no: 3, line_total_sen: 100, item_code: 'CHAIR', so_item_id: 'so-line-1', production_material_id: null },
      { id: TRIP_PRO, company_id: 1, purchase_order_id: TRIPS, line_no: 4, line_total_sen: 200, item_code: 'RM-PLY', so_item_id: null, production_material_id: 'mat-1' },
    ],
    mfg_sales_order_items: [
      { id: 'so-line-1', company_id: 1, doc_no: 'TC-SO-1', item_code: 'CHAIR', item_group: 'accessory', qty: 5, po_qty_picked: 0 },
      { id: 'so-line-2', company_id: 1, doc_no: 'TC-SO-2', item_code: 'SOFA', item_group: 'accessory', qty: 5, po_qty_picked: 0 },
    ],
    mfg_sales_orders: [{ doc_no: 'TC-SO-1', company_id: 1, project_id: 7, status: 'CONFIRMED' }, { doc_no: 'TC-SO-2', company_id: 1, project_id: null, status: 'CONFIRMED' }],
    production_order_materials: ['mat-1', 'mat-2'].map((m) => ({ ...material, id: m, order: { po_number: 'PRO-1', status: 'SUBMITTED', on_hold: false, project_id: 8 } })),
    production_orders: [
      { id: 'pro-1', company_id: 1, source_po_id: HAND, project_id: null },
      { id: 'pro-2', company_id: 1, source_po_id: RECEIVED, project_id: 5 },
    ],
    grns: [
      { id: 'grn-1', company_id: 1, purchase_order_id: RECEIVED, project_id: 7, received_at_site: false },
      { id: 'grn-site', company_id: 1, purchase_order_id: RECEIVED, project_id: 7, received_at_site: true },
      { id: 'grn-2', company_id: 1, purchase_order_id: HAND, project_id: null, received_at_site: false },
    ],
    mfg_products: [{ id: 'sku-1', company_id: 1, code: 'CHAIR', name: 'Chair', status: 'ACTIVE' }],
    app_config: [],
    entity_audit_log: [],
  }));
};
let sb = world();
vi.mock('../../db/supabase', () => ({ getSupabaseService: () => publicTablesOnly(sb, ['projects']) }));
vi.mock('../../conts/project-limit-routes', () => ({ listProjectsHandler: (c: { json: (b: unknown) => Response }) => c.json({ projects: [BLOSSOM] }) }));

const { poProject } = await import('./po-project');
const { mfgPurchaseOrders } = await import('./mfg-purchase-orders');

const CALLER = { id: '7', email: 'buyer@conts.test', app_metadata: {}, user_metadata: { name: 'Buyer' }, aud: 'authenticated', created_at: '' } as unknown as User;
const app = new Hono<{ Bindings: Env; Variables: Variables }>();
app.use('*', async (c, next) => { c.set('user', CALLER); c.set('companyId', 1); await next(); });
app.route('/', poProject);
app.route('/', mfgPurchaseOrders);

const ask = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};
const put = (poId: string, projectId: unknown) => ask('PUT', `/${poId}/project`, { projectId });
const rowOf = (table: string, rowId: string): Row => sb.tables[table]!.find((r) => r.id === rowId)!;
const history = () => sb.tables.entity_audit_log!.filter((r) => r.entity_id !== null && r.action === 'UPDATE');

beforeEach(() => { sb = world(); });

describe('a saved PO', () => {
  it('raised by hand, names its project: its goods receipts and production order go with it, and the history says so', async () => {
    expect(await ask('GET', `/${HAND}/project`)).toMatchObject({ status: 200, body: { project: null, from: null, lines: [{ itemId: 'l1', project: null, from: null }] } });
    expect(await put(HAND, 7)).toMatchObject({ status: 200, body: { project: { id: 7, code: 'RN-2612-007' } } });
    expect(rowOf('purchase_orders', HAND).project_id).toBe(7);
    expect(rowOf('grns', 'grn-2').project_id).toBe(7);
    expect(rowOf('production_orders', 'pro-1').project_id).toBe(7);
    expect(history()).toHaveLength(1);
    expect(history()[0]).toMatchObject({ entity_type: 'PURCHASE_ORDER', entity_id: HAND, entity_doc_no: 'TC-PO-1' });
    expect(JSON.stringify(history()[0]!.field_changes)).toBe(JSON.stringify([{ field: 'project', from: null, to: 'RN-2612-007 · BLOSSOM RESIDENCE A-12-3' }]));
  });

  it('already received, can still change it; a receipt signed on site and a production order of its own stay', async () => {
    expect((await put(RECEIVED, 8)).status).toBe(200);
    expect(rowOf('purchase_orders', RECEIVED).project_id).toBe(8);
    expect(rowOf('grns', 'grn-1').project_id).toBe(8);
    expect(rowOf('grns', 'grn-site').project_id).toBe(7);
    expect(rowOf('production_orders', 'pro-2').project_id).toBe(5);
    expect(rowOf('grns', 'grn-2').project_id).toBeNull();
  });

  it('can go back to no project', async () => {
    expect(await put(RECEIVED, null)).toEqual({ status: 200, body: { project: null } });
    expect(rowOf('purchase_orders', RECEIVED).project_id).toBeNull();
    expect(rowOf('grns', 'grn-1').project_id).toBeNull();
  });

  it('saved with the project it has writes nothing', async () => {
    expect((await put(RECEIVED, 7)).status).toBe(200);
    expect(history()).toEqual([]);
  });

  it('raised from a sales order keeps that order’s project', async () => {
    expect((await ask('GET', `/${ORDERED}/project`)).body).toMatchObject({ project: { id: 7 }, from: 'sales order' });
    expect(await put(ORDERED, 8)).toMatchObject({ status: 409, body: { error: 'project_from_lines', message: "This PO was raised from a sales order, so it keeps that order's project." } });
    expect(rowOf('purchase_orders', ORDERED).project_id).toBe(7);
  });

  it('bought for one project’s production orders keeps that project', async () => {
    expect((await ask('GET', `/${MATERIAL}/project`)).body).toMatchObject({ project: { id: 8 }, from: 'production order' });
    expect((await put(MATERIAL, 7)).status).toBe(409);
  });

  it('raised before its sales order had a project can be given that one, and no other', async () => {
    expect((await ask('GET', `/${LATE}/project`)).body).toMatchObject({ project: null, from: null });
    expect((await put(LATE, 8)).status).toBe(409);
    expect((await put(LATE, 7)).status).toBe(200);
    expect(rowOf('purchase_orders', LATE).project_id).toBe(7);
  });

  it('cancelled, or another company’s, or given another company’s project, is refused and nothing is written', async () => {
    expect((await put(CANCELLED, 7)).status).toBe(409);
    expect((await put(OTHER_COMPANY, 7)).status).toBe(404);
    expect((await put(HAND, 90)).status).toBe(400);
    expect((await put(HAND, 'x')).status).toBe(400);
    expect((await ask('PUT', `/${HAND}/project`, {})).status).toBe(400);
    expect(sb.tables.purchase_orders!.map((p) => p.project_id)).toEqual([null, 7, 8, 7, null, null, null, 7]);
    expect(history()).toEqual([]);
  });
});

describe('one line of a saved PO', () => {
  const putLine = (poId: string, itemId: string, projectId: unknown) => ask('PUT', `/${poId}/items/${itemId}/project`, { projectId });
  const lines = async (poId: string) => ((await ask('GET', `/${poId}/project`)).body.lines as Array<{ itemId: string; project: { id: number } | null; from: string | null; sen: number }>)
    .map((l) => [l.itemId, l.project?.id ?? null, l.from, l.sen]);

  it('says which project it is for, and what says so', async () => {
    expect(await lines(TRIPS)).toEqual([[TRIP_1, 7, 'po', 23_570], [TRIP_2, 8, 'line', 5_650], [TRIP_SO, 7, 'sales order', 100], [TRIP_PRO, 8, 'production order', 200]]);
  });

  it('names its own project after the goods came in, and the history says which line', async () => {
    expect(await putLine(TRIPS, TRIP_1, 8)).toMatchObject({ status: 200, body: { project: { id: 8, code: 'RN-2612-008' } } });
    expect(rowOf('purchase_order_items', TRIP_1).project_id).toBe(8);
    expect(rowOf('purchase_orders', TRIPS).project_id).toBe(7);
    expect(history()).toHaveLength(1);
    expect(history()[0]).toMatchObject({ entity_id: TRIPS, note: 'Line edited: TRIP' });
    expect(JSON.stringify(history()[0]!.field_changes)).toBe(JSON.stringify([{ field: 'project', from: null, to: 'RN-2612-008 · CEDAR COURT B-8-2' }]));
  });

  it('follows the PO again when it names none', async () => {
    expect(await putLine(TRIPS, TRIP_2, null)).toEqual({ status: 200, body: { project: null } });
    expect((await lines(TRIPS))[1]).toEqual([TRIP_2, 7, 'po', 5_650]);
  });

  it('saved with the project it names writes nothing', async () => {
    expect((await putLine(TRIPS, TRIP_2, 8)).status).toBe(200);
    expect(history()).toEqual([]);
  });

  it('raised from an order with a project keeps that one; from an order without one, it can be named', async () => {
    expect(await putLine(TRIPS, TRIP_SO, 8)).toMatchObject({ status: 409, body: { error: 'project_from_lines', message: "This line was raised from a sales order, so it keeps that order's project." } });
    expect((await putLine(TRIPS, TRIP_PRO, 7)).status).toBe(409);
    expect((await putLine(LATE, LATE_LINE, 8)).status).toBe(200);
    expect(rowOf('purchase_order_items', LATE_LINE).project_id).toBe(8);
  });

  it('goes with the PO when it is for the project the PO leaves; one for another project stays', async () => {
    rowOf('purchase_order_items', TRIP_1).project_id = 7;
    sb.tables.purchase_order_items = sb.tables.purchase_order_items!.filter((l) => l.id !== TRIP_SO && l.id !== TRIP_PRO);
    sb.tables.projects!.push({ id: 9, company_id: 1, code: 'RN-2612-009', name: 'DAHLIA' });
    expect((await put(TRIPS, 9)).status).toBe(200);
    expect(await lines(TRIPS)).toEqual([[TRIP_1, 9, 'po', 23_570], [TRIP_2, 8, 'line', 5_650]]);
  });

  it('of another PO, a cancelled one, or given another company’s project, is refused and nothing is written', async () => {
    expect((await putLine(HAND, TRIP_1, 8)).status).toBe(404);
    expect((await putLine(TRIPS, 'l1', 8)).status).toBe(404);
    expect((await putLine(CANCELLED, GONE_LINE, 7)).status).toBe(409);
    expect((await putLine(TRIPS, TRIP_1, 90)).status).toBe(400);
    expect((await ask('PUT', `/${TRIPS}/items/${TRIP_1}/project`, {})).status).toBe(400);
    expect(history()).toEqual([]);
  });

  it('is added or edited with its project', async () => {
    const add = await ask('POST', `/${LATE}/items`, { itemCode: 'CHAIR', materialName: 'Chair', materialKind: 'mfg_product', qty: 1, unitPriceSen: 100, projectId: 8 });
    expect(add, JSON.stringify(add.body)).toMatchObject({ status: 201 });
    const added = sb.tables.purchase_order_items!.at(-1)!;
    expect(added.project_id).toBe(8);
    expect(history().at(-1)).toMatchObject({ note: 'Line added: CHAIR' });
    expect(history().at(-1)!.field_changes).toContainEqual({ field: 'project', from: null, to: 'RN-2612-008 · CEDAR COURT B-8-2' });

    const edit = (body: Row) => ask('PATCH', `/${LATE}/items/${added.id}`, body);
    expect((await edit({ qty: 2 })).status).toBe(200);
    expect(added.project_id).toBe(8);
    expect((await edit({ projectId: 90 })).status).toBe(400);
    expect((await edit({ projectId: null })).status).toBe(200);
    expect(added.project_id).toBeNull();
    expect(history().at(-1)!.field_changes).toEqual([{ field: 'project', from: 'RN-2612-008 · CEDAR COURT B-8-2', to: null }]);
  });
});

describe('a new PO', () => {
  const create = (over: Row) => ask('POST', '/', { supplierId: 'sup-1', purchaseLocationId: 'loc-1', ...over });
  const saved = () => sb.tables.purchase_orders!.at(-1)!;

  it('raised by hand is saved with the project named on the form', async () => {
    expect((await create({ projectId: 8 })).status).toBe(201);
    expect(saved().project_id).toBe(8);
    expect((await create({})).status).toBe(201);
    expect(saved().project_id).toBeUndefined();
  });

  it('with a line from a sales order leaves the project to that order', async () => {
    const line = { materialKind: 'mfg_product', itemCode: 'CHAIR', materialName: 'Chair', itemGroup: 'accessory', qty: 1, unitPriceSen: 100, soItemId: 'so-line-1' };
    const res = await create({ projectId: 8, asDraft: true, items: [line] });
    expect(res, JSON.stringify(res.body)).toMatchObject({ status: 201 });
    expect(saved().project_id).toBeUndefined();
  });

  it('cannot name another company’s project', async () => {
    const before = sb.tables.purchase_orders!.length;
    expect(await create({ projectId: 90 })).toMatchObject({ status: 400, body: { error: 'bad_project' } });
    expect(await create({ projectId: 8, items: [trip({ projectId: 7 }), trip({ projectId: 90 })] })).toMatchObject({ status: 400, body: { error: 'bad_project', reason: "Line 2: That project is not one of this company's." } });
    expect(sb.tables.purchase_orders).toHaveLength(before);
  });

  const trip = (over: Row = {}): Row => ({ materialKind: 'mfg_product', itemCode: 'CHAIR', materialName: 'Chair', qty: 1, unitPriceSen: 100, ...over });
  const savedLines = () => sb.tables.purchase_order_items!.filter((l) => l.purchase_order_id === saved().id).map((l) => l.project_id);

  it('keeps the project each line names; one that names none follows the PO', async () => {
    const res = await create({ projectId: 7, items: [trip(), trip({ projectId: 8 })] });
    expect(res, JSON.stringify(res.body)).toMatchObject({ status: 201 });
    expect(saved().project_id).toBe(7);
    expect(savedLines()).toEqual([null, 8]);
  });

  it('that names none itself is for the project every line names, and for none when they differ', async () => {
    expect((await create({ items: [trip({ projectId: 8 }), trip({ projectId: 8 })] })).status).toBe(201);
    expect(saved().project_id).toBe(8);
    expect((await create({ items: [trip({ projectId: 8 }), trip({ projectId: 7 })] })).status).toBe(201);
    expect(saved().project_id).toBeUndefined();
    expect((await create({ items: [trip({ projectId: 8 }), trip()] })).status).toBe(201);
    expect(saved().project_id).toBeUndefined();
    expect(savedLines()).toEqual([8, null]);
  });
});

it('the projects to choose from are read here, ahead of the PO page’s own /:id', async () => {
  expect((await ask('GET', '/project-options')).body).toEqual({ projects: [BLOSSOM] });
});
