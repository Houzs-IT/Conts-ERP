/* Has this bill been booked before? (finance, 18 Dec 2026). Pinned, on five things (company, the bill's own number,
   amount, date, items): the same number is the same bill whatever the amount; two different numbers are two bills (every
   Lalamove trip has its own order ID); without a number, the same company and amount need the same day or the same
   items, or, with no items either side, 30 days; withdrawn, rejected and cancelled papers are not; the request being
   sent again is not its own match; a place that cannot be read is skipped. */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { billColumns, findBooked, readAsk, sameItems, type BookedAsk } from './already-booked';

const CO = 1;
const world = (over: Record<string, Row[]> = {}) => fakeSb({
  suppliers: [
    { id: 'S-CLV', company_id: CO, code: '400-C006', name: 'CLV GLASSTECH (M) SDN BHD' },
    { id: 'S-LB', company_id: CO, code: '400-L007', name: 'LITTLE BUILDER CONSTRUCTION SUPPLIES (M) SDN BHD' },
  ],
  payment_requests: [
    { id: 'R1', company_id: CO, request_no: 'PRQ-2612-010', supplier_id: 'S-CLV', payee_name: 'CLV GLASSTECH (M) SDN BHD', amount_sen: 197_500, status: 'SUBMITTED', created_at: '2026-12-01T03:00:00Z' },
    { id: 'R2', company_id: CO, request_no: 'PRQ-2612-011', supplier_id: 'S-CLV', payee_name: 'CLV GLASSTECH (M) SDN BHD', amount_sen: 197_500, status: 'WITHDRAWN', created_at: '2026-12-02T03:00:00Z' },
    { id: 'R3', company_id: CO, request_no: 'PRQ-2612-012', supplier_id: 'S-X', payee_name: 'SOMEONE ELSE', amount_sen: 197_500, status: 'SUBMITTED', created_at: '2026-12-02T03:00:00Z' },
    { id: 'R4', company_id: CO, request_no: 'PRQ-2610-390', supplier_id: 'S-LB', payee_name: 'LITTLE BUILDER CONSTRUCTION SUPPLIES (M) SDN BHD', amount_sen: 139_000, status: 'PAID', created_at: '2026-10-26T03:00:00Z', bill_no: 'JY5041 PI', bill_no_key: 'JY5041PI', bill_date: '2026-10-20', bill_items: 'KPQ008 Sesame white, undermount sink hole' },
  ],
  staff_receipts: [
    { id: 'C1', company_id: CO, receipt_no: 'CLM-2612-001', float_id: null, supplier_id: null, vendor_name: 'Lalamove', amount_sen: 4_590, status: 'PAID', spend_date: '2026-12-03', bill_no: '3412987', bill_no_key: '3412987', bill_items: 'Delivery Cheras to Mont Kiara' },
    { id: 'C2', company_id: CO, receipt_no: 'PC-2612-002', float_id: 'F1', supplier_id: null, vendor_name: 'LALAMOVE', amount_sen: 4_590, status: 'REJECTED', spend_date: '2026-12-03' },
    { id: 'C3', company_id: CO, receipt_no: 'CLM-2612-004', float_id: null, supplier_id: null, vendor_name: 'Lalamove', amount_sen: 4_590, status: 'SUBMITTED', spend_date: '2026-12-16' },
  ],
  ap_invoices: [
    { id: 'A1', company_id: CO, invoice_number: 'TC-API-2612-005', supplier_id: 'S-CLV', supplier_invoice_ref: 'INV2611046', total_sen: 123_110, status: 'POSTED', invoice_date: '2026-12-02', payment_request_id: 'R9' },
  ],
  ap_invoice_lines: [
    { id: 'AL1', invoice_id: 'A1', description: 'Curvo tempered glass panel' },
  ],
  purchase_invoices: [
    { id: 'P1', company_id: CO, invoice_number: 'PINV2610015', supplier_id: 'S-CLV', supplier_invoice_ref: null, total_sen: 197_500, status: 'POSTED', invoice_date: '2026-12-10' },
    { id: 'P2', company_id: CO, invoice_number: 'PINV-OLD', supplier_id: 'S-CLV', supplier_invoice_ref: null, total_sen: 197_500, status: 'CANCELLED', invoice_date: '2026-12-10' },
    { id: 'P3', company_id: CO, invoice_number: 'PINV-AUG', supplier_id: 'S-CLV', supplier_invoice_ref: null, total_sen: 197_500, status: 'POSTED', invoice_date: '2026-10-01' },
  ],
  payment_vouchers: [
    { id: 'V1', company_id: CO, pv_number: 'TC-HPV-2611-158', supplier_id: null, payee_name: 'LIM WEI LIANG', total_sen: 1_720_130, status: 'APPROVED', voucher_date: '2026-11-24' },
  ],
  acc_autocount_pi_lines: [
    { company_id: CO, pi_no: 'PI-002553', doc_date: '2026-10-15', supplier_code: '400-C006', supplier_ref: 'PINV2610015', description: 'Glass panel', debit_sen: 395_000, line_no: 1 },
    { company_id: CO, pi_no: 'PI-002553', doc_date: '2026-10-15', supplier_code: '400-C006', supplier_ref: 'PINV2610015', description: 'Transport', debit_sen: 0, line_no: 2 },
  ],
  ...over,
});
const ask = (over: Partial<BookedAsk>): BookedAsk =>
  ({ amountSen: 1, supplierId: null, name: null, date: '2026-12-18', invoiceNumber: null, items: null, excludeRequestId: null, ...over });
const nos = (m: Array<{ docNo: string }>) => m.map(x => x.docNo).sort();

describe('has this bill been booked before', () => {
  test('the same company and amount, nothing else known: within 30 days only; not withdrawn, cancelled or another company', async () => {
    const m = await findBooked(world(), CO, ask({ amountSen: 197_500, supplierId: 'S-CLV' }));
    expect(nos(m)).toEqual(['PINV2610015', 'PRQ-2612-010']);
    expect(m.find(x => x.docNo === 'PINV2610015')?.same).toEqual(['company', 'amount']);
  });

  test('the request sent again is not its own match', async () => {
    const m = await findBooked(world(), CO, ask({ amountSen: 197_500, supplierId: 'S-CLV', excludeRequestId: 'R1' }));
    expect(nos(m)).toEqual(['PINV2610015']);
  });

  test('the same number is the same bill, whatever the amount or date (JY5041: the balance asked for again)', async () => {
    const m = await findBooked(world(), CO, ask({ amountSen: 139_000, supplierId: 'S-LB', invoiceNumber: 'jy-5041 pi', date: '2026-12-08' }));
    expect(m).toEqual([expect.objectContaining({ docNo: 'PRQ-2610-390', billNo: 'JY5041 PI', same: ['invoice no.', 'company', 'amount'] })]);
  });

  test('Lalamove: a different order ID is a different trip, however alike; the same order ID is the same trip', async () => {
    const other = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'LALA MOVE', date: '2026-12-03', invoiceNumber: '3415550' }));
    expect(nos(other)).toEqual(['CLM-2612-004']); /* that one has no order ID kept, and is within 30 days */
    const same = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'Lalamove', date: '2026-12-03', invoiceNumber: '3412987' }));
    expect(same[0]).toMatchObject({ docNo: 'CLM-2612-001', same: ['invoice no.', 'company', 'amount', 'date'] });
  });

  test('without numbers: the same day or the same items count; different items do not', async () => {
    const day = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'Lalamove', date: '2026-12-04' }));
    expect(day.find(x => x.docNo === 'CLM-2612-001')?.same).toEqual(['company', 'amount', 'date']);
    const items = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'Lalamove', date: '2027-01-20', items: 'Delivery from Cheras to Mont Kiara' }));
    expect(items.map(x => x.docNo)).toEqual(['CLM-2612-001']);
    const differ = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'Lalamove', date: '2026-12-20', items: 'Grocery run Puchong' }));
    expect(nos(differ)).toEqual(['CLM-2612-004']); /* no items kept on that one: same company and amount within 30 days */
  });

  test('an AP invoice from another month is the same bill when its lines list the same items', async () => {
    const far = { amountSen: 123_110, supplierId: 'S-CLV', date: '2027-03-01' };
    expect((await findBooked(world(), CO, ask({ ...far, items: 'Tempered glass panel, Curvo' })))[0]).toMatchObject({ docNo: 'TC-API-2612-005' });
    expect(await findBooked(world(), CO, ask({ ...far, items: 'Grocery run Puchong' }))).toEqual([]);
  });

  test('a voucher to the same payee for the same amount, close in time', async () => {
    const m = await findBooked(world(), CO, ask({ amountSen: 1_720_130, name: 'Lim Wei Liang', date: '2026-11-25' }));
    expect(m).toEqual([expect.objectContaining({ source: 'Payment voucher', docNo: 'TC-HPV-2611-158', same: ['company', 'amount', 'date'] })]);
  });

  test('the bill\'s own number on an AP invoice whatever the amount, and on an AutoCount purchase invoice with no supplier picked', async () => {
    const m = await findBooked(world(), CO, ask({ amountSen: 50_000, supplierId: 'S-CLV', invoiceNumber: 'inv 2611046' }));
    expect(m).toEqual([expect.objectContaining({ source: 'AP invoice', docNo: 'TC-API-2612-005', same: ['invoice no.', 'company'] })]);
    const ac = await findBooked(world(), CO, ask({ amountSen: 50_000, invoiceNumber: 'PINV2610015' }));
    expect(ac).toEqual([expect.objectContaining({ source: 'AutoCount purchase invoice', docNo: 'PI-002553', amountSen: 395_000, status: 'In the ledger' })]);
  });

  test('a place that cannot be read is skipped, the rest still answer', async () => {
    const sb = world();
    const broken = { ...sb, from: (t: string) => (t === 'payment_requests' ? { select: () => { throw new Error('down'); } } : sb.from(t)) };
    const m = await findBooked(broken, CO, ask({ amountSen: 197_500, supplierId: 'S-CLV' }));
    expect(nos(m)).toEqual(['PINV2610015']);
  });

  test('the same items: half the words of the shorter list, ignoring filler and numbers', () => {
    expect(sameItems('KPQ008 Sesame White 8 FR', 'sesame white table top')).toBe(true);
    expect(sameItems('Delivery Cheras', 'Grocery Puchong')).toBe(false);
    expect(sameItems('', 'anything')).toBeNull();
  });

  test('the ask and the kept bill: an amount is needed; a short number is not a number', () => {
    expect(readAsk({}, '2026-12-18')).toBeNull();
    expect(readAsk({ amountSen: 100, invoiceNumber: '1', items: ' Sink ' }, '2026-12-18')).toMatchObject({ amountSen: 100, invoiceNumber: null, items: 'Sink', date: '2026-12-18' });
    expect(billColumns({})).toEqual({});
    expect(billColumns({ billNo: 'JY 5041-PI', billDate: '2026-10-20', billItems: 'Sink' }))
      .toEqual({ bill_no: 'JY 5041-PI', bill_no_key: 'JY5041PI', bill_date: '2026-10-20', bill_items: 'Sink' });
  });
});
