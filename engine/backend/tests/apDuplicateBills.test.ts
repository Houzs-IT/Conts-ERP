/* GET /ap-invoices/duplicate-bills — the supplier bills booked twice before
   the save refused it (ported from Houzs). Pinned: what pairs is what the save refuses (company, supplier, the same
   bill number, quotation or formal invoice, on either page), a cancelled copy never forms a
   group, another company's copy never joins one, the read needs a supplier-bill
   key, and each copy carries what paid it so a double payment shows. */

import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { apInvoices } from '../src/scm/routes/ap-invoices';
import { groupDuplicateBills, type BillRow } from '../src/scm/lib/duplicate-supplier-bill-groups';

const CO = 1;
const OTHER = 2;

const pi = (id: string, ref: string | null, over: Row = {}): Row => ({
  id, company_id: CO, invoice_number: `HC-PI-${id}`, supplier_id: 'sup-a', supplier_invoice_ref: ref,
  invoice_date: '2026-09-01', currency: 'MYR', total_sen: 350000, paid_sen: 0, status: 'POSTED', ...over,
});
const api = (id: string, ref: string | null, over: Row = {}): Row => ({ ...pi(id, ref, over), invoice_number: `HCAPI-${id}`, provisional: false, ...over });

function harness(tables: Record<string, Row[]>, perms: readonly string[] = ['scm.payment_voucher.create']) {
  const sb = fakeSb({
    suppliers: [
      { id: 'sup-a', company_id: CO, code: '400-A001', name: 'ALPHA' },
      { id: 'sup-b', company_id: CO, code: '400-B001', name: 'BETA' },
    ],
    purchase_invoices: [], ap_invoices: [], pv_allocations: [], acc_credit_note_allocations: [],
    payment_vouchers: [], acc_credit_notes: [],
    ...tables,
  });
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, CO as never);
    c.set('user' as never, { id: SCM_SYSTEM_STAFF_ID } as never);
    c.set('houzsUser' as never, { name: 'Chew', permissions_set: perms } as never);
    c.set('allowedCompanyIds' as never, [CO] as never);
    c.set('companies' as never, [{ id: CO, code: 'HC' }] as never);
    c.set('companyCode' as never, 'HC' as never);
    await next();
  });
  app.route('/ap-invoices', apInvoices);
  return app;
}

const get = async (app: Hono) => {
  const res = await app.request('/ap-invoices/duplicate-bills');
  return { status: res.status, body: (await res.json()) as any };
};

describe('groupDuplicateBills', () => {
  const row = (over: Partial<BillRow>): BillRow => ({
    table: 'purchase_invoices', id: 'x', companyId: CO, supplierId: 'sup-a', numbers: ['SB-001'], quotation: false, status: 'POSTED', ...over,
  });

  test('spacing and case are one bill, the same key the refusal uses', () => {
    const g = groupDuplicateBills([row({ id: '1', numbers: ['sb 001'] }), row({ id: '2', numbers: [' SB001 '] })]);
    expect(g).toHaveLength(1);
    expect(g[0].billKey).toBe('SB001');
  });

  test('a cancelled copy, another supplier, company, or a quotation beside a formal invoice never pairs; the other page does', () => {
    const base = row({ id: '1' });
    expect(groupDuplicateBills([base, row({ id: '2', status: 'CANCELLED' })])).toEqual([]);
    expect(groupDuplicateBills([base, row({ id: '2', supplierId: 'sup-b' })])).toEqual([]);
    expect(groupDuplicateBills([base, row({ id: '2', companyId: OTHER })])).toEqual([]);
    expect(groupDuplicateBills([base, row({ id: '2', table: 'ap_invoices' })])).toHaveLength(1);
    /* A quotation replaced by its formal invoice is not a duplicate (Conts). */
    expect(groupDuplicateBills([row({ id: '1', table: 'ap_invoices' }), row({ id: '2', table: 'ap_invoices', quotation: true })])).toEqual([]);
    /* Two live quotations of one number are. */
    expect(groupDuplicateBills([row({ id: '1', table: 'ap_invoices', quotation: true }), row({ id: '2', table: 'ap_invoices', quotation: true })])).toHaveLength(1);
  });

  test('a blank bill number is not a bill number', () => {
    expect(groupDuplicateBills([row({ id: '1', numbers: [] }), row({ id: '2', numbers: [] })])).toEqual([]);
  });

  test('one brought from AutoCount pairs with a quotation and a formal invoice, whatever the order they are read in', () => {
    const three = [row({ id: 'q', quotation: true }), row({ id: 'f' }), row({ id: 'ac', numbers: ['SO-9', 'SB-001'], quotation: null })];
    for (const rows of [three, [...three].reverse()]) {
      expect(groupDuplicateBills(rows).map((g) => g.rows.map((r) => r.id).sort())).toEqual([['ac', 'f', 'q']]);
    }
  });
});

describe('GET /ap-invoices/duplicate-bills', () => {
  test('lists both kinds of copies with what paid each, and flags a bill paid twice first', async () => {
    const app = harness({
      purchase_invoices: [pi('p1', 'SB-001', { paid_sen: 350000 }), pi('p2', 'sb - 001', { invoice_date: '2026-09-05', paid_sen: 350000 }), pi('p3', 'OTHER-9')],
      ap_invoices: [api('a1', 'R7', { supplier_id: 'sup-b' }), api('a2', 'r 7', { supplier_id: 'sup-b' })],
      pv_allocations: [
        { id: 'al1', company_id: CO, pv_id: 'pv1', pi_id: 'p1', ap_invoice_id: null, amount_sen: 350000 },
        { id: 'al2', company_id: CO, pv_id: 'pv2', pi_id: 'p2', ap_invoice_id: null, amount_sen: 350000 },
        { id: 'al3', company_id: CO, pv_id: 'pv3', pi_id: null, ap_invoice_id: 'a1', amount_sen: 100 },
      ],
      payment_vouchers: [
        { id: 'pv1', company_id: CO, pv_number: 'HC-PV-1', status: 'POSTED' },
        { id: 'pv2', company_id: CO, pv_number: 'HC-PV-2', status: 'POSTED' },
        { id: 'pv3', company_id: CO, pv_number: 'HC-PV-3', status: 'CANCELLED' },
      ],
    });
    const { status, body } = await get(app);
    expect(status).toBe(200);
    expect(body.groups).toHaveLength(2);
    const [first, second] = body.groups;
    expect(first).toMatchObject({ supplierName: 'ALPHA', billKey: 'SB-001', paidMoreThanOnce: true });
    expect(first.copies.map((r: any) => r.kind)).toEqual(['PI', 'PI']);
    expect(first.copies.map((r: any) => r.invoiceNumber)).toEqual(['HC-PI-p1', 'HC-PI-p2']);
    expect(first.copies[0].settlements).toEqual([{ kind: 'PV', id: 'pv1', number: 'HC-PV-1', status: 'POSTED', amountSen: 350000 }]);
    expect(second).toMatchObject({ supplierName: 'BETA', billKey: 'R7', paidMoreThanOnce: false });
    expect(second.copies[0]).toMatchObject({ kind: 'API', quotation: false, fromAutoCount: false });
    expect(second.copies.every((r: any) => r.settlements.length === 0)).toBe(true);
  });

  test('a bill brought from AutoCount shows beside the AP invoice entered for it, each as what it is', async () => {
    const app = harness({
      purchase_invoices: [pi('ac', null, { invoice_number: 'SB/2609/0077', linked_ac_docno: 'SB/2609/0077', opening_balance: true, paid_sen: 100 })],
      ap_invoices: [api('a1', 'sb-2609-77', { provisional: true, invoice_date: '2026-09-09' })],
    });
    const { body } = await get(app);
    expect(body.groups).toHaveLength(1);
    expect(body.groups[0].copies).toMatchObject([
      { id: 'ac', kind: 'PI', quotation: false, fromAutoCount: true, supplierInvoiceRef: 'SB/2609/0077' },
      { id: 'a1', kind: 'API', quotation: true, fromAutoCount: false },
    ]);
  });

  test('a credit note knock-off counts as money against the copy', async () => {
    const app = harness({
      ap_invoices: [api('a1', 'K-1'), api('a2', 'K-1', { paid_sen: 500 })],
      acc_credit_note_allocations: [{ id: 'k1', company_id: CO, note_id: 'n1', purchase_invoice_id: null, ap_invoice_id: 'a1', amount_sen: 900, applied_sen: 700 }],
      acc_credit_notes: [{ id: 'n1', company_id: CO, note_number: 'HC-SCN-1', status: 'POSTED' }],
    });
    const { body } = await get(app);
    expect(body.groups[0].paidMoreThanOnce).toBe(true);
    expect(body.groups[0].copies[0].settlements).toEqual([{ kind: 'CN', id: 'n1', number: 'HC-SCN-1', status: 'POSTED', amountSen: 700 }]);
  });

  test('another company\'s copy and a cancelled copy never make a group', async () => {
    const app = harness({
      purchase_invoices: [pi('p1', 'SB-001'), pi('p2', 'SB-001', { company_id: OTHER }), pi('p3', 'SB-001', { status: 'CANCELLED' })],
    });
    const { status, body } = await get(app);
    expect(status).toBe(200);
    expect(body.groups).toEqual([]);
  });

  test('without a supplier-bill key the read is refused', async () => {
    const app = harness({ purchase_invoices: [pi('p1', 'SB-001'), pi('p2', 'SB-001')] }, ['scm.access']);
    const { status } = await get(app);
    expect(status).toBe(403);
  });

  test('any of the supplier-bill keys opens it', async () => {
    const app = harness({ purchase_invoices: [pi('p1', 'SB-001'), pi('p2', 'SB-001')] }, ['scm.payment_voucher.cancel']);
    const { status, body } = await get(app);
    expect(status).toBe(200);
    expect(body.groups).toHaveLength(1);
  });
});
