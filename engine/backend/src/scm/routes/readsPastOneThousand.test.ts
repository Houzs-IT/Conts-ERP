import { Hono } from 'hono';
import { expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../lib/fake-postgrest';
import { loadOpenPoLines } from '../lib/grn-scan-load';

vi.mock('../middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../lib/sku-company-side', async (orig) => ({ ...(await orig<typeof import('../lib/sku-company-side')>()), callerCompanySide: async () => 'DREAM_CRAFTER' }));
import { mfgProducts } from './mfg-products';

/* The database answers at most 1,000 rows a read, without saying so. */
const capped = (tables: Record<string, Row[]>) => fakeSb(tables, {}, [], [], 1000);
const id = (i: number) => String(i).padStart(5, '0');

test('a salesperson sees a group whose first SKU is past the 1,000th', async () => {
  const sku = (i: number, group: string): Row => ({ id: id(i), company_id: 1, status: 'ACTIVE', company_side: null, category_group: group, sub_category: `${group}-1` });
  const sb = capped({ mfg_products: [...Array.from({ length: 2300 }, (_, i) => sku(i, 'WORKS')), sku(2300, 'LIGHTING')] });
  const app = new Hono<{ Variables: Record<string, unknown> }>();
  app.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', 1); await next(); });
  app.route('/', mfgProducts);
  const body = await (await app.request('/visible-categories')).json();
  expect(body).toEqual({ limited: true, groups: ['WORKS', 'LIGHTING'], subs: ['WORKS-1', 'LIGHTING-1'] });
});

test('a scanned delivery note can match a PO line past the 1,000th', async () => {
  const line = (i: number): Row => ({ 'purchase_orders.status': 'SUBMITTED', id: id(i), company_id: 1, purchase_order_id: 'po', item_code: `SKU-${i}`, qty: 1, received_qty: 0, po: { id: 'po', po_number: 'PO-1', supplier_id: null, status: 'SUBMITTED', on_hold: false } });
  const sb = capped({ purchase_order_items: Array.from({ length: 1200 }, (_, i) => line(i)) });
  const lines = await loadOpenPoLines(sb as unknown as Parameters<typeof loadOpenPoLines>[0], 1);
  expect(lines).toHaveLength(1200);
});
