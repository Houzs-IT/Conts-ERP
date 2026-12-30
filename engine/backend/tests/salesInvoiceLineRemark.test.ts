/* An item remark may be typed on an ISSUED sales invoice (finance, 30 Dec 2026): it moves no money. Everything else on
   an issued line stays closed, a cleaning invoice's job list too. On the REAL route. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { salesInvoices } from '../src/scm/routes/sales-invoices';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { fakeSb } from '../src/scm/lib/fake-postgrest';

async function patch(body: unknown, over: { status?: string; notes?: string | null; company?: number } = {}) {
  const item = { id: 'l1', sales_invoice_id: 'si1', company_id: over.company ?? 1, item_code: 'CUS-SOFA', do_item_id: null, notes: over.notes ?? null, qty: 1, unit_price_sen: 5_000, line_total_sen: 5_000 };
  const tables = { sales_invoices: [{ id: 'si1', company_id: 1, status: over.status ?? 'SENT', invoice_number: 'TC-SI-2612-901', updated_at: 'old' }], sales_invoice_items: [item], entity_audit_log: [] };
  const sb = fakeSb(tables);
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, 1 as never);
    c.set('companyCode' as never, 'TC' as never);
    c.set('user' as never, { id: SCM_SYSTEM_STAFF_ID, user_metadata: { name: 'Tester' } } as never);
    c.set('houzsUser' as never, { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as never);
    await next();
  });
  app.route('/si', salesInvoices as never);
  const res = await app.request('/si/si1/items/l1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, {} as never);
  const { data: saved } = await sb.from('sales_invoice_items').select('*').eq('id', 'l1').maybeSingle();
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, saved: saved as Record<string, unknown> };
}

describe('PATCH /sales-invoices/:id/items/:itemId with only a remark', () => {
  test('saves it on an issued invoice and leaves the money as it is; blank clears it', async () => {
    expect(await patch({ notes: ' L-shape sofa, grey ' })).toMatchObject({ status: 200, saved: { notes: 'L-shape sofa, grey', unit_price_sen: 5_000, line_total_sen: 5_000 } });
    expect(await patch({ notes: null }, { notes: 'old' })).toMatchObject({ status: 200, saved: { notes: null } });
  });

  test('a remark sent with a price is refused on an issued invoice', async () => {
    expect(await patch({ notes: 'x', unitPriceSen: 1 })).toMatchObject({ status: 409, body: { error: 'invoice_issued' }, saved: { notes: null, unit_price_sen: 5_000 } });
  });

  test("refused on a cancelled invoice, on a cleaning invoice's line and on another company's", async () => {
    expect(await patch({ notes: 'x' }, { status: 'CANCELLED' })).toMatchObject({ status: 409, body: { error: 'invoice_cancelled' } });
    expect(await patch({ notes: 'x' }, { notes: 'tasks:12' })).toMatchObject({ status: 409, body: { error: 'remark_locked' }, saved: { notes: 'tasks:12' } });
    expect(await patch({ notes: 'x' }, { company: 2 })).toMatchObject({ status: 404, saved: { notes: null } });
  });
});
