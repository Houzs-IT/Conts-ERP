import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const sb = fakeSb({
  purchase_invoices: [],
  purchase_invoice_items: [],
  grns: [{
    id: 'grn-1', grn_number: 'HC-GRN-2608-002', company_id: 1,
    purchase_order_id: 'po-1', supplier_id: 'sup-1', currency: 'MYR',
    exchange_rate: 1, migrated_no_stock: false, status: 'POSTED',
  }],
  grn_items: [
    { id: 'gi-1', grn_id: 'grn-1', item_code: '9028-1A(LHF)', material_kind: 'mfg_product', material_name: 'Sofa module', qty_accepted: 1, invoiced_qty: 0, returned_qty: 0, unit_price_sen: 0, allocated_charge_sen: 0, company_id: 1 },
    { id: 'gi-2', grn_id: 'grn-1', item_code: '9028-1A(RHF)', material_kind: 'mfg_product', material_name: 'Sofa module', qty_accepted: 1, invoiced_qty: 0, returned_qty: 0, unit_price_sen: 0, allocated_charge_sen: 0, company_id: 1 },
    { id: 'gi-3', grn_id: 'grn-1', item_code: '9028-1NA', material_kind: 'mfg_product', material_name: 'Sofa module', qty_accepted: 1, invoiced_qty: 0, returned_qty: 0, unit_price_sen: 0, allocated_charge_sen: 0, company_id: 1 },
  ],
  purchase_orders: [{ id: 'po-1', po_number: 'HC-PO-2608-002', company_id: 1 }],
  suppliers: [{ id: 'sup-1', name: 'S', company_id: 1 }],
  mfg_products: [], currencies: [], app_config: [], autocount_outbox: [],
  entity_audit_log: [], inventory_lots: [], inventory_movements: [],
  inventory_lot_consumptions: [], companies: [{ id: 1, code: 'HOUZS' }],
});

vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));

const CALLER = {
  id: 7, email: 'buyer@houzs.test', app_metadata: {},
  user_metadata: { name: 'Buyer' }, aud: 'authenticated', created_at: '',
} as unknown as User;

const { purchaseInvoices } = await import('./purchase-invoices');

async function post(body: Record<string, unknown>) {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('user', CALLER);
    c.set('companyId', 1);
    c.set('companyCode', 'HOUZS');
    await next();
  });
  app.route('/', purchaseInvoices);
  return app.request('/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const line = (grnItemId: string, itemCode: string) => ({
  grnItemId, materialKind: 'mfg_product', itemCode, materialName: itemCode,
  qty: 1, unitPriceSen: 0, itemGroup: 'sofa',
  variants: { fabric_code: 'F1', seat_height: '18"', leg_height: '4"' },
});

const items = (): Row[] => sb.tables.purchase_invoice_items;

describe('POST /purchase-invoices — every line at RM 0.00', () => {
  it('saves, and the zero survives onto the lines and the header', async () => {
    const res = await post({
      supplierId: 'sup-1', purchaseOrderId: 'po-1', grnId: 'grn-1',
      invoiceDate: '2026-08-19', currency: 'MYR', exchangeRate: 1,
      allocationMethod: 'QTY', asDraft: false,
      items: [line('gi-1', '9028-1A(LHF)'), line('gi-2', '9028-1A(RHF)'), line('gi-3', '9028-1NA')],
    });

    expect(res.status).toBe(201);
    const header = sb.tables.purchase_invoices[0]!;
    expect(header.subtotal_sen).toBe(0);
    expect(header.total_sen).toBe(0);
    expect(items()).toHaveLength(3);
    for (const it of items()) {
      expect(it.unit_price_sen).toBe(0);
      expect(it.line_total_sen).toBe(0);
      expect(it.allocated_charge_sen ?? 0).toBe(0);
    }
  });

  it('consumes the receipt lines it billed', async () => {
    for (const g of sb.tables.grn_items) g.invoiced_qty = 0;
    sb.tables.purchase_invoices.length = 0;
    sb.tables.purchase_invoice_items.length = 0;

    await post({
      supplierId: 'sup-1', grnId: 'grn-1', invoiceDate: '2026-08-19',
      currency: 'MYR', exchangeRate: 1, allocationMethod: 'QTY',
      items: [line('gi-1', '9028-1A(LHF)')],
    });

    expect(sb.tables.grn_items.find((g) => g.id === 'gi-1')!.invoiced_qty).toBe(1);
    expect(sb.tables.grn_items.find((g) => g.id === 'gi-2')!.invoiced_qty).toBe(0);
  });
});
