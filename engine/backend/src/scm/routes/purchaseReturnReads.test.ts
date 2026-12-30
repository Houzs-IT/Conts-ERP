// A purchase return whose reads fail: it used to be saved with no stock taken out and nobody told, or take the goods out of a
// guessed warehouse.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

let sb: ReturnType<typeof fakeSb>;
vi.mock('../middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock('../lib/stock-allocation-job', async (orig) => ({
  ...(await orig<typeof import('../lib/stock-allocation-job')>()),
  queueAllocationRecompute: async () => undefined,
}));
const { purchaseReturns } = await import('./purchase-returns');

const tables = (): Record<string, Row[]> => ({
  grns: [{ id: 'g1', company_id: 1, status: 'POSTED', grn_number: 'GRN-1', warehouse_id: 'a', supplier_id: 's1', received_at_site: false, currency: 'MYR', exchange_rate: 1 }],
  grn_items: [{ id: 'l1', grn_id: 'g1', company_id: 1, purchase_order_item_id: null, qty_accepted: 3, qty_received: 3, qty_rejected: 0, returned_qty: 0, invoiced_qty: 0, item_code: 'MATT-A', material_name: 'Mattress A', material_kind: 'mfg_product', unit_price_sen: 10_000, item_group: 'mattress', variants: null }],
  warehouses: [{ id: 'z', company_id: 1, code: 'Z', is_default: true }, { id: 'a', company_id: 1, code: 'A', is_default: false }],
  inventory_balances: [{ warehouse_id: 'a', item_code: 'MATT-A', variant_key: '', qty: 10, company_id: 1 }],
  mfg_products: [{ code: 'MATT-A', company_id: 1, status: 'ACTIVE' }],
  purchase_returns: [], purchase_return_items: [], inventory_movements: [], entity_audit_log: [], purchase_order_items: [], purchase_invoice_items: [],
});
beforeEach(() => { sb = fakeSb(tables()); });

/* The one read of `table` that asks for exactly `columns` fails, every other read answers. */
const failRead = (table: string, columns: string) => {
  const real = sb.from.bind(sb);
  sb.from = ((t: string) => {
    const q = real(t);
    if (t !== table) return q;
    const select = q.select.bind(q);
    q.select = ((...a: Parameters<typeof select>) => (a[0] === columns
      ? { in: () => Promise.resolve({ data: null, error: { message: 'connection lost' } }), eq: () => Promise.resolve({ data: null, error: { message: 'connection lost' } }) }
      : select(...a))) as unknown as typeof q.select;
    return q;
  }) as typeof sb.from;
};

const app = new Hono<{ Bindings: Env; Variables: Variables }>();
app.use('*', async (c, next) => {
  c.set('supabase', sb as unknown as Variables['supabase']);
  c.set('companyId', 1);
  c.set('user', { id: 'u1' } as unknown as User);
  c.set('houzsUser', { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as unknown as Variables['houzsUser']);
  await next();
});
app.route('/', purchaseReturns);
const send = (path: string, method: string, body: Row) => app.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, {} as Env);
const returnAll = () => send('/from-grn', 'POST', { grnId: 'g1' });
const moved = () => sb.tables.inventory_movements!.map((m) => [m.movement_type, m.warehouse_id, m.qty]);

describe('returning a goods receipt', () => {
  test('the goods leave the warehouse they were received into', async () => {
    const res = await returnAll();
    expect([res.status, moved()]).toEqual([201, [['OUT', 'a', 3]]]);
  });

  test('the receipt cannot be read for its warehouse: refused, nothing saved', async () => {
    failRead('grns', 'id, warehouse_id');
    const res = await returnAll();
    expect(res.status).toBe(503);
    expect((await res.json() as { message: string }).message).toContain('Nothing was saved');
    expect([sb.tables.purchase_returns, moved()]).toEqual([[], []]);
  });

  test('the return lines cannot be read back: the return is not saved', async () => {
    failRead('purchase_return_items', 'id, grn_item_id, item_code, material_name, qty_returned, item_group, variants');
    const res = await returnAll();
    const body = await res.json() as { message: string; reason: string };
    expect(res.status).toBe(503);
    expect(body.message).toMatch(/was not saved/);
    expect(body.reason).toMatch(/no stock was taken out, because the return lines could not be read/);
    expect(sb.tables.purchase_returns).toEqual([]);
    expect(moved()).toEqual([]);
  });
});
