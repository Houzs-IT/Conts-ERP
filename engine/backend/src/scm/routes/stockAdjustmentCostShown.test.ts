// Experience walk W4-19: the unit cost typed on a found-stock line (RM 5) was shown nowhere on the saved adjustment.
// GET /inventory/adjustments/:id now hands that cost back to a caller who sees cost (canViewScmFinance), and to no one
// else: the cost stays finance-only, as the movement rows already are.
import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const tables = () => ({
  stock_adjustments: [
    { id: 'sa-1', adjustment_no: 'TC-SA-2612-001', warehouse_id: 'wh-1', notes: null, company_id: 1,
      created_by: null, created_at: '2026-12-25T00:00:00Z', updated_at: '2026-12-25T00:00:00Z' },
  ],
  stock_adjustment_lines: [
    { id: 'l-1', stock_adjustment_id: 'sa-1', company_id: 1, line_no: 1, item_code: 'CH-1', product_name: 'Chair',
      item_group: null, variants: null, description2: null, variant_key: '', batch_no: null, qty: 1,
      reason_code: 'FOUND', notes: null, unit_cost_sen: 500 },
  ],
});
/* The fake hands back every column whatever is asked, so the question is whether the read NAMES the cost: against a
   table that has no such column, naming it fails the read (42703), as PostgREST does. */
const withCost = fakeSb(tables());
const costNotReadable = fakeSb(tables(), { stock_adjustment_lines: ['unit_cost_sen'] });

/* The route reads through the service client (scmDb), so the fake a test hands in is the one it is given. */
let current = withCost;
vi.mock('../../db/supabase', () => ({ getSupabaseService: () => current }));

const { inventoryAdjustments } = await import('./inventory-adjustments');

/* The route's supabaseAuth derives houzsUser (who sees cost) from the session `user`. */
function open(caller: { position_name?: string; permissions?: string[] }, sb: ReturnType<typeof fakeSb>) {
  current = sb;
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('companyId', 1);
    c.set('supabase', sb as unknown as Variables['supabase']);
    c.set('user', {
      id: 7, email: 'store@houzs.test', name: 'Store', position_name: caller.position_name ?? null,
      permissions: caller.permissions ?? [], permissions_set: new Set(caller.permissions ?? []),
    } as unknown as User);
    await next();
  });
  app.route('/', inventoryAdjustments);
  return app.request('/sa-1');
}

const OWNER = { position_name: 'Owner', permissions: ['*'] };
const STOREKEEPER = { position_name: 'Storekeeper' };

describe('GET /inventory/adjustments/:id — the cost a found line was entered at', () => {
  it('a caller who sees cost gets it back', async () => {
    const res = await open(OWNER, withCost);
    expect(res.status).toBe(200);
    const { adjustment } = (await res.json()) as { adjustment: { lines: Array<{ unit_cost_sen?: number }> } };
    expect(adjustment.lines[0]?.unit_cost_sen).toBe(500);
  });

  it('the cost is read only for that caller: anyone else never asks for it', async () => {
    expect((await open(STOREKEEPER, costNotReadable)).status).toBe(200);
    expect((await open(OWNER, costNotReadable)).status).toBe(500);
  });
});
