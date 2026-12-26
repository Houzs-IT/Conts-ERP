/* Owner, 26 Dec 2026: applying one date to a batch of production orders "seemed to hang". The route walked the orders one
   by one, some five database round trips each, so 50 orders kept the screen on "Applying…" while a slow spell could
   push it past the browser's 30-second wait, and one failure part-way threw away the report of what had already saved.
   These pin the new shape: a few orders at a time, each on its own, every order answered in the order picked. */
import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { fakeSb, type Row } from '../lib/fake-postgrest';
import { bulkSupplierDateHandler } from './production-orders';
import { BULK_SUPPLIER_DATE_CONCURRENCY, splitBulkDateOutcomes } from './mfg-purchase-orders';

const order = (i: number, companyId = 1): Row => ({
  id: `o${i}`, company_id: companyId, po_number: `TC-PRO-${String(i).padStart(3, '0')}`, status: 'SUBMITTED',
  supplier_delivery_date_2: null, supplier_delivery_date_3: null, supplier_delivery_date_4: null,
});
const line = (i: number): Row => ({ id: `l${i}`, production_order_id: `o${i}`, company_id: 1, supplier_delivery_date_2: null });

function app(sb: unknown) {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => {
    c.set('companyId', 1);
    c.set('supabase', sb);
    c.set('user', { id: 'staff' });
    c.set('houzsUser', { id: 9, name: 'Mei' });
    await next();
  });
  a.post('/bulk-supplier-date', (c) => bulkSupplierDateHandler(c));
  return a;
}
const apply = (sb: unknown, poIds: string[]) => app(sb).request('/bulk-supplier-date', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ poIds, slot: 2, date: '2027-01-15', applyToLines: true }),
});

/* The fake answers at once; these hold each order's first read a moment and count how many are open together. */
type FakeSb = ReturnType<typeof fakeSb>;
function slowReads(sb: FakeSb, failId?: string) {
  let open = 0; let most = 0;
  const from = sb.from.bind(sb);
  const wrapped: FakeSb = {
    ...sb,
    from: (t: string) => {
      const q = from(t);
      if (t !== 'production_orders') return q;
      let id: unknown = null;
      const eq = q.eq.bind(q);
      q.eq = (col: string, v: unknown) => { if (col === 'id') id = v; return eq(col, v); };
      const one = q.maybeSingle.bind(q);
      q.maybeSingle = async () => {
        open += 1; most = Math.max(most, open);
        await new Promise((r) => setTimeout(r, 5));
        open -= 1;
        if (id === failId) throw new Error('connection reset');
        return one();
      };
      return q;
    },
  };
  return { sb: wrapped, most: () => most };
}

describe('bulk supplier date on production orders', () => {
  it('sets the date on every picked order and its lines, a few at a time, and answers in the order picked', async () => {
    const orders = Array.from({ length: 30 }, (_, i) => order(i + 1));
    const base = fakeSb({ production_orders: orders, production_order_items: orders.map((_, i) => line(i + 1)), entity_audit_log: [] });
    const { sb, most } = slowReads(base);
    const ids = orders.map((o) => o.id as string);
    const res = await apply(sb, ids);
    expect(res.status).toBe(200);
    const body = await res.json() as { updated: Array<{ id: string }>; skipped: unknown[] };
    expect(body.updated.map((u) => u.id)).toEqual(ids);
    expect(body.skipped).toEqual([]);
    expect(base.tables.production_orders.every((o: Row) => o.supplier_delivery_date_2 === '2027-01-15')).toBe(true);
    expect(base.tables.production_order_items.every((l: Row) => l.supplier_delivery_date_2 === '2027-01-15')).toBe(true);
    expect(most()).toBeGreaterThan(1);
    expect(most()).toBeLessThanOrEqual(BULK_SUPPLIER_DATE_CONCURRENCY);
  });

  it('an order that fails, or is not this company\'s, is named with its reason and the rest still save', async () => {
    const orders = [...Array.from({ length: 10 }, (_, i) => order(i + 1)), order(99, 2)];
    const base = fakeSb({ production_orders: orders, production_order_items: [], entity_audit_log: [] });
    const { sb } = slowReads(base, 'o4');
    const res = await apply(sb, ['o1', 'o2', 'o3', 'o4', 'o5', 'o99', 'o6', 'nope', 'o7', 'o8', 'o9', 'o10']);
    expect(res.status).toBe(200);
    const body = await res.json() as { updated: Array<{ id: string }>; skipped: Array<{ id: string; reason: string }> };
    expect(body.updated.map((u) => u.id)).toEqual(['o1', 'o2', 'o3', 'o5', 'o6', 'o7', 'o8', 'o9', 'o10']);
    expect(body.skipped.map((s) => s.id)).toEqual(['o4', 'o99', 'nope']);
    expect(body.skipped[0].reason).toBe('Not saved: connection reset');
    expect(body.skipped[1].reason).toBe('Not found in this company.');
    const dated = base.tables.production_orders.filter((o: Row) => o.supplier_delivery_date_2 === '2027-01-15').map((o: Row) => o.id);
    expect(dated.sort()).toEqual(['o1', 'o10', 'o2', 'o3', 'o5', 'o6', 'o7', 'o8', 'o9']);
  });
});

describe('splitBulkDateOutcomes', () => {
  it('keeps the picked order in both lists', () => {
    expect(splitBulkDateOutcomes([
      { id: 'a', poNumber: 'A', reason: null }, { id: 'b', poNumber: null, reason: 'Not found in this company.' }, { id: 'c', poNumber: 'C', reason: null },
    ])).toEqual({ updated: [{ id: 'a', poNumber: 'A' }, { id: 'c', poNumber: 'C' }], skipped: [{ id: 'b', poNumber: null, reason: 'Not found in this company.' }] });
  });
});
