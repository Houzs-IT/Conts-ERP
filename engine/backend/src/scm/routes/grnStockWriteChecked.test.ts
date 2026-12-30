// Two edits of a posted goods receipt ignored whether the stock really moved (ported from Houzs #6143): deleting a line, and
// changing the warehouse. writeMovements never throws, so a refused write left the paper and the stock apart.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Hono, type Context } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

type Sb = ReturnType<typeof fakeSb>;
let sb: Sb;
let refuse: string | null = null;

vi.mock('../middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
// Its contract: an answer that is not 2xx rolls every write back.
vi.mock('../lib/pg-supabase-transaction', async (orig) => ({
  ...(await orig<typeof import('../lib/pg-supabase-transaction')>()),
  runScmPgCommand: async (_c: Context, command: (client: Sb) => Promise<Response>) => {
    const before = structuredClone(sb.tables);
    const res = await command(sb);
    if (!res.ok) Object.assign(sb.tables, before);
    return res;
  },
}));
vi.mock('../lib/inventory-movements', async (orig) => {
  const real = await orig<typeof import('../lib/inventory-movements')>();
  return { ...real, writeMovements: async (...args: Parameters<typeof real.writeMovements>) => (refuse ? { ok: false, reason: refuse } : real.writeMovements(...args)) };
});
vi.mock('../lib/stock-allocation-job', async (orig) => ({
  ...(await orig<typeof import('../lib/stock-allocation-job')>()),
  scheduleStockAllocationAfterCommand: async () => undefined,
  queueAllocationRecompute: async () => undefined,
}));
const { grns } = await import('./grns');

const receipt = (extra: Row = {}): Row => ({ id: 'g1', company_id: 1, status: 'POSTED', grn_number: 'GRN-1', warehouse_id: 'a', migrated_no_stock: false, is_site_receipt: false, currency: 'MYR', exchange_rate: 1, supplier_id: 's1', ...extra });
beforeEach(() => {
  refuse = null;
  sb = fakeSb({
    grns: [receipt()],
    grn_items: [{ id: 'l1', grn_id: 'g1', company_id: 1, purchase_order_item_id: null, qty_accepted: 3, qty_received: 3, item_code: 'MATT-A', material_name: 'Mattress A', unit_price_sen: 10_000, item_group: 'mattress', variants: null, invoiced_qty: 0, returned_qty: 0 }],
    warehouses: [{ id: 'a', company_id: 1, code: 'A', is_default: true }, { id: 'b', company_id: 1, code: 'B', is_default: false }],
    inventory_balances: [{ warehouse_id: 'a', item_code: 'MATT-A', variant_key: '', qty: 10, company_id: 1 }],
    inventory_movements: [], purchase_invoice_items: [], purchase_return_items: [], entity_audit_log: [], mfg_products: [],
  });
});

const app = new Hono<{ Bindings: Env; Variables: Variables }>();
app.use('*', async (c, next) => {
  c.set('supabase', sb as unknown as Variables['supabase']);
  c.set('companyId', 1);
  c.set('user', { id: 'u1' } as unknown as User);
  c.set('houzsUser', { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as unknown as Variables['houzsUser']);
  await next();
});
app.route('/', grns);
const removeLine = () => app.request('/g1/items/l1', { method: 'DELETE' }, {} as Env);
const moveTo = (warehouseId: string) => app.request('/g1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ warehouseId }) }, {} as Env);
const moved = () => sb.tables.inventory_movements!.map((m) => [m.movement_type, m.warehouse_id, m.qty]);

describe('deleting a line of a posted receipt', () => {
  test('a line that belongs to another receipt is refused and nothing changes', async () => {
    sb.tables.grn_items![0]!.grn_id = 'g2';
    expect((await removeLine()).status).toBe(404);
    expect(sb.tables.grn_items).toHaveLength(1);
    expect(moved()).toEqual([]);
  });

  test('the stock could not be taken back out: the line stays', async () => {
    refuse = 'refused';
    const res = await removeLine();
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: 'stock_reversal_failed' });
    expect(sb.tables.grn_items).toHaveLength(1);
  });
  test('the stock went out: the line goes', async () => {
    expect((await removeLine()).status).toBe(204);
    expect(sb.tables.grn_items).toEqual([]);
    expect(moved()).toEqual([['OUT', 'a', 3]]);
  });
});

describe('changing the warehouse of a posted receipt', () => {
  test('the stock could not be moved: the receipt keeps its warehouse', async () => {
    refuse = 'refused';
    const res = await moveTo('b');
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: 'relocate_failed' });
    expect(sb.tables.grns![0]!.warehouse_id).toBe('a');
  });
  test('the stock moved: the receipt moves with it', async () => {
    expect((await moveTo('b')).status).toBe(200);
    expect(sb.tables.grns![0]!.warehouse_id).toBe('b');
    expect(moved()).toEqual([['OUT', 'a', 3], ['IN', 'b', 3]]);
  });
});
