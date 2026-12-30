import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeSb, publicTablesOnly, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const CEDAR = { id: 8, company_id: 1, code: 'RN-2612-008', name: 'CEDAR COURT B-8-2' };

const seedTables = () => fakeSb({
  projects: [{ id: 7, company_id: 1, code: 'RN-2612-007', name: 'BLOSSOM RESIDENCE A-12-3' }, CEDAR, { id: 90, company_id: 2, code: 'X-1', name: 'ANOTHER COMPANY' }],
  production_orders: [],
  production_order_items: [],
  mfg_sales_order_items: [{ id: 'so-line-1', company_id: 1, doc_no: 'TC-SO-1' }],
  mfg_sales_orders: [{ doc_no: 'TC-SO-1', company_id: 1, project_id: 7 }],
  mfg_products: [{ id: 'sku-1', company_id: 1, code: 'CHAIR', name: 'Chair', status: 'ACTIVE' }],
  app_config: [],
  entity_audit_log: [],
});
let database = seedTables();
vi.mock('../../db/supabase', () => ({ getSupabaseService: () => publicTablesOnly(database, ['projects']) }));
vi.mock('../../conts/project-limit-routes', () => ({ listProjectsHandler: (context: { json: (body: unknown) => Response }) => context.json({ projects: [CEDAR] }) }));

const { productionOrders, recomputePoExpectedAt } = await import('./production-orders');

const CALLER = { id: '7', email: 'maker@conts.test', app_metadata: {}, user_metadata: { name: 'Maker' }, aud: 'authenticated', created_at: '' } as unknown as User;
const app = new Hono<{ Bindings: Env; Variables: Variables }>();
app.use('*', async (context, next) => { context.set('user', CALLER); context.set('companyId', 1); await next(); });
app.route('/', productionOrders);

const chairLine = (overrides: Row = {}): Row => ({ materialKind: 'mfg_product', itemCode: 'CHAIR', materialName: 'Chair', qty: 1, unitPriceSen: 100, ...overrides });
const createOrder = async (overrides: Row = {}) => {
  const response = await app.request('/', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ supplierId: 'inhouse', purchaseLocationId: 'wh-1', items: [chairLine()], ...overrides }),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};
const savedOrder = (): Row => database.tables.production_orders!.at(-1)!;
const savedItemProjects = (): unknown[] => database.tables.production_order_items!.map((item) => item.project_id);

beforeEach(() => { database = seedTables(); });

describe('a production order raised by hand', () => {
  it('saves the project named on the form and records it in the history', async () => {
    const response = await createOrder({ projectId: 8 });
    expect(response, JSON.stringify(response.body)).toMatchObject({ status: 201 });
    expect(savedOrder().project_id).toBe(8);
    expect(JSON.stringify(database.tables.entity_audit_log!.at(-1)!.field_changes)).toContain('RN-2612-008 · CEDAR COURT B-8-2');
  });

  it('has no project when the form names none', async () => {
    expect((await createOrder()).status).toBe(201);
    expect(savedOrder().project_id).toBeNull();
  });

  it('takes the project of the sales order its line came from', async () => {
    expect((await createOrder({ projectId: 8, items: [chairLine({ soItemId: 'so-line-1' })] })).status).toBe(201);
    expect(savedOrder().project_id).toBe(7);
  });

  it('saves the project chosen on each item, and leaves the order without one when they differ', async () => {
    expect((await createOrder({ items: [chairLine({ projectId: 7 }), chairLine({ projectId: 8 }), chairLine()] })).status).toBe(201);
    expect(savedItemProjects()).toEqual([7, 8, null]);
    expect(savedOrder().project_id).toBeNull();
  });

  it('is for the project every item names when the form names none', async () => {
    expect((await createOrder({ items: [chairLine({ projectId: 8 }), chairLine({ projectId: 8 })] })).status).toBe(201);
    expect(savedOrder().project_id).toBe(8);
  });

  it('refuses another company’s project on an item and saves nothing', async () => {
    expect(await createOrder({ items: [chairLine({ projectId: 90 })] })).toMatchObject({ status: 400, body: { error: 'bad_project' } });
    expect(database.tables.production_orders).toHaveLength(0);
  });

  it('refuses another company’s project and saves nothing', async () => {
    expect(await createOrder({ projectId: 90 })).toMatchObject({ status: 400, body: { error: 'bad_project' } });
    expect(database.tables.production_orders).toHaveLength(0);
  });
});

it('lists the projects to choose from ahead of the order page', async () => {
  const response = await app.request('/project-options');
  expect(await response.json()).toEqual({ projects: [CEDAR] });
});

describe('the completion date after an item is saved', () => {
  const completionDateAfter = async (itemDeliveryDates: Array<string | null>): Promise<unknown> => {
    database.tables.production_orders = [{ id: 'order-1', company_id: 1, expected_at: '2026-12-30' }];
    database.tables.production_order_items = itemDeliveryDates.map((deliveryDate, index) => ({ id: `item-${index}`, production_order_id: 'order-1', delivery_date: deliveryDate }));
    await recomputePoExpectedAt(database, 'order-1');
    return savedOrder().expected_at;
  };

  it('stays as it is when no item has a delivery date', async () => {
    expect(await completionDateAfter([null, null])).toBe('2026-12-30');
  });

  it('is the earliest delivery date of the items', async () => {
    expect(await completionDateAfter([null, '2027-01-20', '2027-01-10'])).toBe('2027-01-10');
  });
});
