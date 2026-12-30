// ATOMICITY (2026-09-23): a create-as-posted GRN must be INSERTED as DRAFT, then
// flipped to POSTED by postGrnAndRollup (the one chokepoint that also writes
// stock IN + rolls up the PO received_qty). Inserting it POSTED first and posting
// in a separate step left a phantom POSTED GRN — status POSTED, no posted_at, no
// stock, PO still outstanding — whenever the request died in between
// (HC-GRN-2609-118, the 2026-09-22 Worker crashes). This drives the REAL create
// route and asserts the row is inserted DRAFT with a null posted_at.
import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';
import type { StockTx, StockTxFailure } from '../lib/stock-post-tx';

const grnInserts: Row[] = [];

const base = fakeSb({
  grns: [],
  grn_items: [],
  mfg_products: [{ code: 'X-1', company_id: 1, status: 'ACTIVE' }], // Conts C6: codes must be in Products
  purchase_orders: [],
  purchase_order_items: [],
  warehouses: [{ id: 'wh-1', company_id: 1, is_default: true, code: 'KL' }],
  inventory_movements: [],
  entity_audit_log: [],
  app_config: [],
});

// Wrap from('grns').insert to record every inserted header payload.
const sb = Object.assign(
  {
    ...base,
    from(table: string) {
      const b = base.from(table);
      if (table === 'grns') {
        const origInsert = b.insert.bind(b);
        b.insert = (payload: Row | Row[]) => {
          for (const r of Array.isArray(payload) ? payload : [payload]) {
            if (r && typeof r === 'object' && 'grn_number' in r) grnInserts.push(r);
          }
          return origInsert(payload);
        };
      }
      return b;
    },
  },
  { rpc: async () => ({ data: true, error: null }) },
);

/* What the one transaction of the post answers, and what it left behind. */
let post: () => Promise<StockTxFailure>;
vi.mock('../lib/stock-post-tx', async (original) => ({
  ...(await original<typeof import('../lib/stock-post-tx')>()),
  stockTxFor: (): StockTx => () => post(),
}));

vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));

const CALLER = {
  id: '7', email: 'buyer@houzs.test', app_metadata: {},
  user_metadata: { name: 'Buyer' }, aud: 'authenticated', created_at: '',
} as unknown as User;

const { grns } = await import('./grns');

async function createPosted() {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('user', CALLER);
    c.set('companyId', 1);
    c.set('supabase', sb as never);
    await next();
  });
  app.route('/', grns);
  return app.request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      supplierId: 'sup-1',
      warehouseId: 'wh-1',
      // A manual (no purchaseOrderItemId) priced line — skips the PO over-receipt
      // and zero-cost gates, so the create reaches its header insert cleanly.
      items: [{
        materialKind: 'mfg_product', itemCode: 'X-1', materialName: 'Widget',
        qtyReceived: 1, qtyAccepted: 1, unitPriceSen: 10000, unitCostSen: 10000,
      }],
    }),
  });
}

const refused: StockTxFailure = { ok: false, reason: 'stock_tx_rolled_back', status: 503 };

describe('GRN create is atomic — inserted DRAFT, never a phantom POSTED', () => {
  it('inserts a create-as-posted GRN with status DRAFT and null posted_at', async () => {
    post = async () => refused;
    await createPosted();
    expect(grnInserts.length).toBeGreaterThan(0);
    const header = grnInserts[grnInserts.length - 1]!;
    expect(header.status).toBe('DRAFT');
    expect(header.posted_at).toBeNull();
  });

  it('a post that was rolled back leaves no receipt behind and says nothing was posted', async () => {
    post = async () => refused;
    const res = await createPosted();
    expect([res.status, ((await res.json()) as Row).error]).toEqual([503, 'stock_tx_rolled_back']);
    expect(base.tables.grns).toEqual([]);
    expect(base.tables.grn_items).toEqual([]);
  });

  it('a post that did commit before the connection dropped keeps the receipt and asks staff to look first', async () => {
    post = async () => {
      base.tables.grns![0]!.status = 'POSTED';
      return refused;
    };
    const res = await createPosted();
    expect([res.status, ((await res.json()) as Row).error]).toEqual([503, 'post_answer_lost']);
    expect(base.tables.grns).toHaveLength(1);
    expect(base.tables.grn_items).toHaveLength(1);
  });
});
