import { describe, expect, it } from 'vitest';
import {
  CONSIGNMENT_NOTE_DOC,
  CONSIGNMENT_RETURN_DOC,
  DELIVERY_ORDER_DOC,
  DELIVERY_RETURN_DOC,
  GOODS_RECEIVED_DOC,
  PAYMENT_VOUCHER_DOC,
  PRODUCTION_ORDER_DOC,
  PURCHASE_CONSIGNMENT_ORDER_DOC,
  PURCHASE_CONSIGNMENT_RECEIVE_DOC,
  PURCHASE_CONSIGNMENT_RETURN_DOC,
  PURCHASE_INVOICE_DOC,
  PURCHASE_ORDER_DOC,
  PURCHASE_RETURN_DOC,
  SALES_INVOICE_DOC,
  STOCK_TAKE_DOC,
  STOCK_TRANSFER_DOC,
  resolveDocId,
} from './doc-ref';

function fakeSupabase(rows: Array<{ id: string; po_number: string }>, fail = false) {
  const calls: string[] = [];
  const supabase = {
    from(table: string) {
      calls.push(table);
      let match: string | null = null;
      const q = {
        select: () => q,
        eq: (col: string, v: string) => { if (col === 'po_number') match = v; return q; },
        limit: () => q,
        maybeSingle: async () => (fail
          ? { data: null, error: { message: 'boom' } }
          : { data: rows.find((r) => r.po_number === match) ?? null, error: null }),
      };
      return q;
    },
  };
  return { supabase, calls };
}
const scope = <T,>(q: T) => q;

describe('resolveDocId for a purchase order', () => {
  it('passes a uuid straight through without a lookup', async () => {
    const { supabase, calls } = fakeSupabase([]);
    const id = '0f6c2c1e-3d1b-4a51-9a0e-6c7f5f1f2a10';
    expect(await resolveDocId(PURCHASE_ORDER_DOC, id, scope, supabase)).toEqual({ ok: true, id });
    expect(calls).toEqual([]);
  });

  it('finds a PO by its number', async () => {
    const { supabase } = fakeSupabase([{ id: 'abc-uuid', po_number: 'TC-PO-2611-104' }]);
    expect(await resolveDocId(PURCHASE_ORDER_DOC, 'TC-PO-2611-104', scope, supabase)).toEqual({ ok: true, id: 'abc-uuid' });
  });

  it('answers 404 not found for an unknown number', async () => {
    const { supabase } = fakeSupabase([]);
    const r = await resolveDocId(PURCHASE_ORDER_DOC, 'TC-PO-2611-999', scope, supabase);
    expect(r).toMatchObject({ ok: false, status: 404, body: { error: 'not_found' } });
  });

  it('answers 500 only when the lookup itself fails', async () => {
    const { supabase } = fakeSupabase([], true);
    expect(await resolveDocId(PURCHASE_ORDER_DOC, 'TC-PO-2611-104', scope, supabase)).toMatchObject({ ok: false, status: 500 });
  });
});

describe('resolveDocId for other documents', () => {
  it.each([
    { doc: GOODS_RECEIVED_DOC, table: 'grns', numberColumn: 'grn_number', docNumber: 'TC-GRN-2612-004' },
    { doc: PURCHASE_INVOICE_DOC, table: 'purchase_invoices', numberColumn: 'invoice_number', docNumber: 'TC-PI-2612-011' },
    { doc: DELIVERY_ORDER_DOC, table: 'delivery_orders', numberColumn: 'do_number', docNumber: 'TC-DO-2612-020' },
    { doc: PRODUCTION_ORDER_DOC, table: 'production_orders', numberColumn: 'po_number', docNumber: 'TC-PD-2612-003' },
    { doc: PAYMENT_VOUCHER_DOC, table: 'payment_vouchers', numberColumn: 'pv_number', docNumber: 'TC-PV-2612-007' },
    { doc: STOCK_TRANSFER_DOC, table: 'stock_transfers', numberColumn: 'transfer_no', docNumber: 'TC-ST-2612-001' },
    { doc: STOCK_TAKE_DOC, table: 'stock_takes', numberColumn: 'take_no', docNumber: 'TC-SK-2612-001' },
    { doc: PURCHASE_RETURN_DOC, table: 'purchase_returns', numberColumn: 'return_number', docNumber: 'TC-PR-2612-002' },
    { doc: SALES_INVOICE_DOC, table: 'sales_invoices', numberColumn: 'invoice_number', docNumber: 'TC-IV-2612-015' },
    { doc: DELIVERY_RETURN_DOC, table: 'delivery_returns', numberColumn: 'return_number', docNumber: 'TC-DR-2612-004' },
    { doc: CONSIGNMENT_NOTE_DOC, table: 'consignment_delivery_orders', numberColumn: 'do_number', docNumber: 'TC-CN-2612-001' },
    { doc: CONSIGNMENT_RETURN_DOC, table: 'consignment_delivery_returns', numberColumn: 'return_number', docNumber: 'TC-CR-2612-001' },
    { doc: PURCHASE_CONSIGNMENT_ORDER_DOC, table: 'purchase_consignment_orders', numberColumn: 'pc_number', docNumber: 'TC-PC-2612-001' },
    { doc: PURCHASE_CONSIGNMENT_RECEIVE_DOC, table: 'purchase_consignment_receives', numberColumn: 'receive_number', docNumber: 'TC-PCR-2612-001' },
    { doc: PURCHASE_CONSIGNMENT_RETURN_DOC, table: 'purchase_consignment_returns', numberColumn: 'return_number', docNumber: 'TC-PCT-2612-001' },
  ])('a $doc.label number is looked up in $table by $numberColumn', async ({ doc, table, numberColumn, docNumber }) => {
    const lookups: string[] = [];
    const lookupQuery = {
      select: () => lookupQuery,
      eq: (column: string, value: string) => { lookups.push(`${column}=${value}`); return lookupQuery; },
      limit: () => lookupQuery,
      maybeSingle: async () => ({ data: { id: 'doc-uuid' }, error: null }),
    };
    const supabase = { from: (name: string) => { lookups.push(name); return lookupQuery; } };
    expect(await resolveDocId(doc, docNumber, scope, supabase)).toEqual({ ok: true, id: 'doc-uuid' });
    expect(lookups).toEqual([table, `${numberColumn}=${docNumber}`]);
  });
});
