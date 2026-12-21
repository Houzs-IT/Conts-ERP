/* A purchase invoice line's account and description, changed at any stage (chew, 2 Dec 2026: 我要什么阶段都可以改).
   Pinned:
     • a line's account and description change on a posted invoice, and the trail keeps the before and after;
     • on a PAID invoice too, but its money (qty, price) stays locked;
     • a header account or one the chart does not hold is refused; a cancelled invoice is left alone;
     • a bill brought from AutoCount takes its formal invoice's number (chew, 21 Dec 2026), but keeps its supplier and
       currency, and nothing about it is posted again.
   Same fake-PostgREST harness as tests/apInvoiceEdit.test.ts, through the router. */

import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { purchaseInvoices } from '../src/scm/routes/purchase-invoices';

const CO = 1;
const acct = (code: string, name: string, type: string, over: Row = {}): Row => ({
  company_id: CO, account_code: code, account_name: name, account_type: type, parent_code: null, is_active: true, special_type: null, ...over,
});

function harness(pi: Row = {}) {
  const sb = fakeSb({
    accounts: [
      acct('500-0000', 'PURCHASES', 'EXPENSE'), acct('500-0001', 'PURCHASE - TILES', 'EXPENSE', { parent_code: '500-0000' }),
      acct('500-0002', 'PURCHASE - PAINT', 'EXPENSE', { parent_code: '500-0000' }),
    ],
    purchase_invoices: [{ id: 'pi-1', company_id: CO, invoice_number: 'PI-2611-001', status: 'POSTED', paid_sen: 0, opening_balance: false, total_sen: 10_000, ...pi }],
    purchase_invoice_items: [{
      id: 'it-1', purchase_invoice_id: 'pi-1', company_id: CO, item_code: 'TILE-60', material_name: null, item_group: 'others', description: 'Tiles',
      uom: 'PCS', notes: null, account_code: null, qty: 2, unit_price_sen: 5_000, discount_sen: 0, unit_cost_sen: 5_000, line_total_sen: 10_000, grn_item_id: null, variants: null,
    }],
    journal_entries: [], journal_entry_lines: [], entity_audit_log: [],
  });
  sb.rpcHandlers.entity_audit_writable = () => true;
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, CO as never);
    c.set('user' as never, { id: SCM_SYSTEM_STAFF_ID } as never);
    c.set('houzsUser' as never, { name: 'Yuan Min', permissions_set: ['scm.purchase_invoice.write'] } as never);
    c.set('allowedCompanyIds' as never, [CO] as never);
    c.set('companies' as never, [{ id: CO, code: 'HC' }] as never);
    c.set('companyCode' as never, 'HC' as never);
    await next();
  });
  app.route('/purchase-invoices', purchaseInvoices);
  return { app, t: sb.tables as Record<string, Row[]> };
}
const patch = (app: Hono, body: unknown) => app.request('/purchase-invoices/pi-1/items/it-1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe("a purchase invoice line's account and description", () => {
  test('change on a posted invoice, and the trail keeps the before and after', async () => {
    const { app, t } = harness();
    const res = await patch(app, { accountCode: '500-0001', description: 'Floor tiles 60x60' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, changed: 2 });
    expect(t.purchase_invoice_items![0]).toMatchObject({ account_code: '500-0001', description: 'Floor tiles 60x60', qty: 2, line_total_sen: 10_000 });
    const audit = t.entity_audit_log!.find((a) => a.entity_id === 'pi-1');
    expect(JSON.stringify(audit?.field_changes ?? audit)).toMatch(/500-0001/);
  });

  test('change on a paid invoice too; its money stays locked', async () => {
    const { app, t } = harness({ paid_sen: 10_000, status: 'PAID' });
    expect((await patch(app, { accountCode: '500-0002' })).status).toBe(200);
    expect(t.purchase_invoice_items![0]!.account_code).toBe('500-0002');
    const money = await patch(app, { qty: 3 });
    expect(money.status).toBe(409);
    expect((await money.json() as { error: string }).error).toBe('pi_locked');
    expect(t.purchase_invoice_items![0]!.qty).toBe(2);
  });

  test('a header account or one the chart does not hold is refused; a cancelled invoice is left alone', async () => {
    const { app, t } = harness();
    expect((await patch(app, { accountCode: '500-0000' })).status).toBe(400);
    expect((await patch(app, { accountCode: '999-9999' })).status).toBe(400);
    expect(t.purchase_invoice_items![0]!.account_code).toBeNull();
    const gone = harness({ status: 'CANCELLED' });
    expect((await patch(gone.app, { description: 'x' })).status).toBe(409);
  });

  test('nothing changed is answered so', async () => {
    const { app, t } = harness();
    expect(await (await patch(app, { description: 'Tiles' })).json()).toEqual({ ok: true, changed: 0 });
    expect(t.entity_audit_log).toHaveLength(0);
  });
});

describe('a bill brought from AutoCount', () => {
  const opening = { invoice_number: 'SO/2609/00722', linked_ac_docno: 'SO/2609/00722', opening_balance: true, supplier_id: 'S1', supplier_invoice_ref: null, currency: 'MYR', exchange_rate: 1, invoice_date: '2026-09-21', notes: null };
  const save = (app: Hono, body: unknown) => app.request('/purchase-invoices/pi-1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  /* The page sends its whole header on every save. */
  const header = { supplierId: 'S1', supplierInvoiceRef: 'AB/2610/00657', invoiceDate: '2026-09-21', dueDate: '', currency: 'MYR', notes: '' };

  test("takes its formal invoice's number from the page, which sends the whole header", async () => {
    const { app, t } = harness(opening);
    expect((await save(app, header)).status).toBe(200);
    expect(t.purchase_invoices![0]).toMatchObject({ supplier_invoice_ref: 'AB/2610/00657', currency: 'MYR', exchange_rate: 1 });
    expect(t.journal_entries).toHaveLength(0);
  });

  test('keeps its supplier and currency', async () => {
    for (const change of [{ currency: 'USD' }, { exchangeRate: 4.2 }, { supplierId: 'S2' }]) {
      const { app, t } = harness(opening);
      const res = await save(app, { ...header, ...change });
      expect(res.status).toBe(409);
      expect((await res.json() as { error: string }).error).toBe('pi_opening_balance');
      expect(t.purchase_invoices![0]!.supplier_invoice_ref).toBeNull();
    }
  });

  test('a number an AP invoice of the supplier already has is refused, naming that one', async () => {
    const { app, t } = harness(opening);
    t.ap_invoices = [{ id: 'a1', company_id: CO, supplier_id: 'S1', invoice_number: 'HC-API-2611-004', supplier_invoice_ref: 'ab-2610-657', provisional: false, status: 'POSTED' }];
    const res = await save(app, header);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'duplicate_supplier_bill', existing: { kind: 'API', invoiceNumber: 'HC-API-2611-004' } });
  });
});
