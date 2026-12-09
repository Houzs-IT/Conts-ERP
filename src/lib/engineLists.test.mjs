import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const L = await import('../../functions/_lib/engineLists.ts');

test('an engine sales invoice keeps its owed amount as total less paid', () => {
  const invoice = L.salesInvoiceOfEngine({ id: 'si1', invoice_number: 'IV-0001', debtor_name: 'Ali', invoice_date: '2026-11-01', due_date: '2026-11-30', total_sen: '150000', paid_sen: 50000, status: 'PARTIALLY_PAID', do_number: 'DO-1', so_doc_no: 'SO-1' });
  assert.equal(invoice.customerName, 'Ali');
  assert.equal(invoice.totalSen, 150000);
  assert.equal(invoice.outstandingSen, 100000);
  assert.equal(invoice.doNumber, 'DO-1');
});

test('an engine sales order reads its live balance and delivery date', () => {
  const order = L.salesOrderOfEngine({ doc_no: 'SO-9', debtor_name: 'Siti', local_total_sen: 200000, paid_total_sen: 20000, balance_sen_live: 180000, customer_delivery_date: '2026-12-10', status: 'CONFIRMED' });
  assert.deepEqual([order.docNo, order.targetDate, order.paidSen, order.outstandingSen], ['SO-9', '2026-12-10', 20000, 180000]);
});

test('an engine purchase invoice takes supplier and PO from the embeds', () => {
  const invoice = L.purchaseInvoiceOfEngine({ id: 'pi1', invoice_number: 'PI-1', total_sen: 9000, paid_sen: 0, supplier: { code: 'S1', name: 'Kayu Sdn Bhd' }, purchase_order: { po_number: 'PO-7' }, grn: null });
  assert.deepEqual([invoice.supplierName, invoice.poNumber, invoice.grnNumber, invoice.outstandingSen], ['Kayu Sdn Bhd', 'PO-7', '', 9000]);
});

test('engine list search and supplier filter match the old list filters', () => {
  const orders = [L.purchaseOrderOfEngine({ id: 'a', po_number: 'PO-1', supplier_id: 's1', supplier: { name: 'Alpha' } }), L.purchaseOrderOfEngine({ id: 'b', po_number: 'PO-2', supplier_id: 's2', supplier: { name: 'Beta' } })];
  assert.deepEqual(L.filterShaped(L.PURCHASE_ORDERS_LIST, orders, 'beta', '').map(order => order.id), ['b']);
  assert.deepEqual(L.filterShaped(L.PURCHASE_ORDERS_LIST, orders, '', 's1').map(order => order.id), ['a']);
});
