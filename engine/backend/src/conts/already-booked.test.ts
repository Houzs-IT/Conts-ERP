/* Has this bill been booked before? (finance, 18 Dec 2026). Pinned, on seven things (company, the bill's own number, its
   photo or file, project or unit, amount, date, items): the same number is the same bill whatever the amount; two different numbers are
   two bills (every Lalamove trip has its own order ID); without a number, the same company and amount need the same day
   or the same items, or, with no items either side, 25 days; withdrawn, rejected and cancelled papers are not; the
   request being sent again is not its own match; a place that cannot be read is skipped. And (chew, 21 Dec 2026) one
   company goes by a long and a short name; a utility bill is both scanned and handed in; a
   supplier's order and its formal invoice are one purchase, and so are a bill, its deposit and its balance; two homes are two
   purchases, one home is one place; a voucher typed by hand; what a voucher is about to pay; and the very same photo or
   file, whatever company or home it names. */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { billColumns, findBooked, papersBooked, readAsk, sameItems, type BookedAsk, type Kept } from './already-booked';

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
  ({ amountSen: 1, wholeSen: null, supplierId: null, name: null, date: '2026-12-18', handed: '2026-12-18', dated: true, invoiceNumber: null, items: null, places: [], lineSens: [], files: [], quotation: null, voucher: false, scanned: false, own: null, ...over });
const nos = (m: Array<{ docNo: string }>) => m.map(x => x.docNo).sort();

describe('has this bill been booked before', () => {
  test('the same company and amount, nothing else known: within 25 days only; not withdrawn, cancelled or another company', async () => {
    const m = await findBooked(world(), CO, ask({ amountSen: 197_500, supplierId: 'S-CLV' }));
    expect(nos(m)).toEqual(['PINV2610015', 'PRQ-2612-010']);
    expect(m.find(x => x.docNo === 'PINV2610015')?.same).toEqual(['company', 'amount']);
  });

  test('the request sent again is not its own match', async () => {
    const m = await findBooked(world(), CO, ask({ amountSen: 197_500, supplierId: 'S-CLV', own: 'R1' }));
    expect(nos(m)).toEqual(['PINV2610015']);
  });

  test('the same number is the same bill, whatever the amount or date (JY5041: the balance asked for again)', async () => {
    const m = await findBooked(world(), CO, ask({ amountSen: 139_000, supplierId: 'S-LB', invoiceNumber: 'jy-5041 pi', date: '2026-12-08' }));
    expect(m).toEqual([expect.objectContaining({ docNo: 'PRQ-2610-390', billNo: 'JY5041 PI', same: ['invoice no.', 'company', 'amount'] })]);
  });

  test('Lalamove: a different order ID is a different trip, however alike; the same order ID is the same trip', async () => {
    const other = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'LALA MOVE', date: '2026-12-03', invoiceNumber: '3415550' }));
    expect(nos(other)).toEqual(['CLM-2612-004']); /* that one has no order ID kept, and is within 25 days */
    const same = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'Lalamove', date: '2026-12-03', invoiceNumber: '3412987' }));
    expect(same[0]).toMatchObject({ docNo: 'CLM-2612-001', same: ['invoice no.', 'company', 'amount', 'date'] });
  });

  test('without numbers: the same day or the same items count; different items do not', async () => {
    const day = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'Lalamove', date: '2026-12-04' }));
    expect(day.find(x => x.docNo === 'CLM-2612-001')?.same).toEqual(['company', 'amount', 'date']);
    const items = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'Lalamove', date: '2027-01-20', items: 'Delivery from Cheras to Mont Kiara' }));
    expect(items.map(x => x.docNo)).toEqual(['CLM-2612-001']);
    const differ = await findBooked(world(), CO, ask({ amountSen: 4_590, name: 'Lalamove', date: '2026-12-20', items: 'Grocery run Puchong' }));
    expect(nos(differ)).toEqual(['CLM-2612-004']); /* no items kept on that one: same company and amount within 25 days */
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
    expect(readAsk({ amountSen: 100, wholeSen: 200 }, '2026-12-18')?.wholeSen).toBe(200);
    expect(readAsk({ amountSen: 100, wholeSen: 100 }, '2026-12-18')?.wholeSen).toBeNull();
    const good = { size: 9, sha256: 'a'.repeat(64) };
    expect(readAsk({ amountSen: 100, lineSens: [60, 40, 'x', -1], files: [good, { size: 9, sha256: 'short' }, { size: 0, sha256: good.sha256 }, null] }, '2026-12-18')).toMatchObject({ lineSens: [60, 40], files: [good] });
    expect(readAsk({ amountSen: 100 }, '2026-12-18')).toMatchObject({ lineSens: [], files: [] });
    expect(readAsk({ amountSen: 100, invoiceNumber: '1', items: ' Sink ' }, '2026-12-18')).toMatchObject({ amountSen: 100, invoiceNumber: null, items: 'Sink', date: '2026-12-18' });
    expect(billColumns({})).toEqual({});
    expect(billColumns({ billNo: 'JY 5041-PI', billDate: '2026-10-20', billItems: 'Sink' }))
      .toEqual({ bill_no: 'JY 5041-PI', bill_no_key: 'JY5041PI', bill_date: '2026-10-20', bill_items: 'Sink' });
  });
});

/* chew, 21 Dec 2026: a supplier's sales order was booked first, then its formal invoice booked beside it; and a request
   whose voucher was copied, then cancelled, was paid a second time. */
describe('one purchase on two papers', () => {
  const SUPPLIERS = [
    { id: 'S-K', company_id: CO, code: '400-K001', name: 'KAYU MAJU SDN BHD' },
    { id: 'S-K2', company_id: CO, code: '400-K009', name: 'Kayu Maju Sdn. Bhd.' },
    { id: 'S-O', company_id: CO, code: '400-O001', name: 'OTHER WOOD SDN BHD' },
  ];
  const api = (id: string, over: Row = {}): Row => ({ id, company_id: CO, invoice_number: `API-${id}`, supplier_id: 'S-K', supplier_invoice_ref: null, total_sen: 100_000, status: 'POSTED',
    invoice_date: '2026-12-01', notes: null, payment_request_id: null, provisional: false, ...over });
  const line = (of: string, over: Row): Row => ({ id: `${of}-l`, invoice_id: of, description: 'Wardrobe', ...over });
  const at = (over: Record<string, Row[]>) => fakeSb({ suppliers: SUPPLIERS, ...over });
  const bill = (over: Partial<BookedAsk> = {}) => ask({ amountSen: 100_000, supplierId: 'S-K', date: '2026-12-18', invoiceNumber: 'IV-2612-0040', places: ['p7'], quotation: false, ...over });

  test('its order booked for the same project, about the same amount, under the order\'s own number: asked about', async () => {
    const sb = at({ ap_invoices: [api('A', { supplier_invoice_ref: 'SO-0912', total_sen: 97_000, provisional: true })], ap_invoice_lines: [line('A', { project_id: 7 })] });
    expect(await findBooked(sb, CO, bill())).toEqual([expect.objectContaining({ id: 'A', docNo: 'API-A', billNo: 'SO-0912', same: ['company', 'project or unit'],
      todo: expect.stringContaining('Replace with formal invoice') })]);
    /* 8% apart is another purchase. */
    expect(await findBooked(sb, CO, bill({ amountSen: 106_000 }))).toEqual([]);
  });

  test('two invoices of one series are two purchases, unless one is known to be the quotation', async () => {
    const sb = at({ ap_invoices: [api('A', { supplier_invoice_ref: 'IV-2612-0012' })], ap_invoice_lines: [line('A', { project_id: 7 })] });
    expect(await findBooked(sb, CO, bill())).toEqual([]);
    expect(nos(await findBooked(sb, CO, bill({ quotation: true })))).toEqual(['API-A']);
  });

  test('the same price for two homes is two purchases; a paper that does not say its home may be either', async () => {
    const lines = (project_id: number | null) => ({ ap_invoices: [api('A', { supplier_invoice_ref: 'SO-0912' })], ap_invoice_lines: [line('A', { project_id })] });
    expect(await findBooked(at(lines(8)), CO, bill())).toEqual([]);
    expect(nos(await findBooked(at(lines(null)), CO, bill()))).toEqual(['API-A']);
  });

  test('the balance of a bill entered as a new bill: asked about, whichever number it has, before the balance is paid and after', async () => {
    const half = (paid_sen: number, payments: number[]) => at({ ap_invoices: [api('A', { supplier_invoice_ref: 'IV-2612-0012', total_sen: 200_000, paid_sen })], ap_invoice_lines: [line('A', { project_id: 7 })],
      pv_allocations: payments.map((applied_sen, i) => ({ id: `x${i}`, pv_id: `V${i}`, ap_invoice_id: 'A', pi_id: null, applied_sen })) });
    expect(await findBooked(half(100_000, [100_000]), CO, bill())).toEqual([expect.objectContaining({ docNo: 'API-A', amountSen: 200_000, same: ['company', 'project or unit', 'part of the amount'],
      todo: expect.stringMatching(/^RM 1,000\.00 of it is still to be paid/) })]);
    expect((await findBooked(half(200_000, [100_000, 100_000]), CO, bill()))[0]?.todo).toMatch(/^RM 1,000\.00 of it is in already/);
    /* Another home's, and a bill nothing was paid on yet. */
    expect(await findBooked(half(100_000, [100_000]), CO, bill({ places: ['p8'] }))).toEqual([]);
    expect(await findBooked(half(0, []), CO, bill())).toEqual([]);
    /* A voucher typed by hand for the balance pays the bill. */
    expect(await findBooked(half(100_000, [100_000]), CO, bill({ voucher: true }))).toEqual([expect.objectContaining({ docNo: 'API-A', todo: expect.stringContaining('AP Payment') })]);
  });

  test('a deposit asked for on a purchase that is in for the whole, or whose deposit was asked for before', async () => {
    const request: Row = { id: 'R', company_id: CO, request_no: 'PRQ-1', supplier_id: 'S-K', payee_name: 'KAYU MAJU SDN BHD', amount_sen: 50_000, status: 'SUBMITTED', created_at: '2026-12-02T03:00:00Z',
      note: 'Deposit 50% of RM 1,000.00 · Wardrobe', bill_no: null, bill_no_key: null, bill_date: null, bill_items: null, ap_invoice_id: null, parent_request_id: null, owes_formal_invoice: false, source_key: null };
    const whole = { ap_invoices: [api('A', { supplier_invoice_ref: 'SO-0912' })], ap_invoice_lines: [line('A', { project_id: 7 })] };
    const deposit = bill({ amountSen: 50_000, invoiceNumber: null });
    expect(await findBooked(at(whole), CO, deposit)).toEqual([]);
    expect(await findBooked(at(whole), CO, { ...deposit, wholeSen: 100_000 })).toEqual([expect.objectContaining({ docNo: 'API-A', same: ['company', 'project or unit', 'amount'], todo: expect.stringContaining('Booked for the whole') })]);
    /* The first deposit's request became that bill, and nothing is paid yet. */
    const billed = { ...whole, ap_invoices: [api('A', { payment_request_id: 'R' })], payment_requests: [{ ...request, ap_invoice_id: 'A' }] };
    expect(await findBooked(at(billed), CO, deposit)).toEqual([expect.objectContaining({ docNo: 'API-A', same: ['company', 'project or unit', 'part of the amount'] })]);
    /* About to pay a deposit: its note says the whole. Its own bill is not a match. */
    const lines = { payment_request_lines: [{ id: 'l', request_id: 'R', project_id: 7, unit_id: null, description: 'Wardrobe' }] };
    const paying = async (t: Record<string, Row[]>) => nos(await papersBooked(at({ ...t, ...lines }), CO, { requestIds: ['R'] }, '2026-12-21'));
    expect(await paying({ ...whole, payment_requests: [request] })).toEqual(['API-A']);
    expect(await paying(billed)).toEqual([]);
    expect(await paying({ ...whole, payment_requests: [{ ...request, ap_invoice_id: 'A' }] })).toEqual([]);
  });

  test('one home is one place: its second project, or the rental unit on the other paper', async () => {
    const homes = { projects: [{ id: 7, building: 'ELM', unit_no: 'A-01-02' }, { id: 9, building: 'Elm Residence', unit_no: 'A01-02' }, { id: 10, building: 'ELM', unit_no: 'A-01-03' }, { id: 11, building: 'OAK', unit_no: 'A-01-02' }],
      conts_units: [{ id: 'u-1', building: 'ELM', unit_number: 'A-01-02' }] };
    const sb = at({ ...homes, ap_invoices: [api('A', { supplier_invoice_ref: 'SO-0912' })], ap_invoice_lines: [line('A', { project_id: 7 })] });
    const found = async (places: string[]) => (await findBooked(sb, CO, bill({ places }))).map(m => m.same);
    expect(await found(['p9'])).toEqual([['company', 'project or unit', 'amount']]);
    expect(await found(['u-1'])).toEqual([['company', 'project or unit', 'amount']]);
    expect(await found(['p10'])).toEqual([]);
    expect(await found(['p11'])).toEqual([]);
  });

  test('the same company under two supplier records is one company', async () => {
    const sb = (other: Row = {}) => at({ ap_invoices: [api('A', { supplier_id: 'S-K2', supplier_invoice_ref: 'IV 2612 40' }), api('B', { supplier_id: 'S-O', supplier_invoice_ref: 'IV-2612-0040', ...other })] });
    expect(await findBooked(sb({ total_sen: 70_000 }), CO, bill())).toEqual([expect.objectContaining({ docNo: 'API-A', same: ['invoice no.', 'company', 'amount'] })]);
    /* The same number and the same amount: the bill may be booked under the wrong supplier. */
    expect((await findBooked(sb(), CO, bill())).map(m => [m.docNo, m.same])).toEqual([['API-A', ['invoice no.', 'company', 'amount']], ['API-B', ['invoice no.', 'amount']]]);
  });

  test('two numbers of one kind are two bills; an order\'s number beside a receipt\'s says nothing', async () => {
    const sb = (bill_no: string) => at({ staff_receipts: [{ id: 'C', company_id: CO, receipt_no: 'CLM-9', float_id: null, supplier_id: null, vendor_name: 'Corner Shop', amount_sen: 8_800, status: 'PAID_BACK', spend_date: '2026-12-17', note: null, bill_no }] });
    const again = ask({ amountSen: 8_800, name: 'CORNER SHOP', invoiceNumber: 'CS-20117' });
    expect(await findBooked(sb('CS-20118'), CO, again)).toEqual([]);
    expect(await findBooked(sb('880012345'), CO, again)).toEqual([expect.objectContaining({ docNo: 'CLM-9', same: ['company', 'amount', 'date'] })]);
    expect(await findBooked(sb('880012345'), CO, { ...again, invoiceNumber: '880012399' })).toEqual([]);
  });

  /* AutoCount's own lines are kept for reading; the bills still open there came over as purchase invoices. */
  const acLine = (pi_no: string, over: Row = {}): Row => ({ company_id: CO, pi_no, line_no: 1, doc_date: '2026-11-02', supplier_code: '400-K001', supplier_ref: 'SO-0912', description: 'Wardrobe', debit_sen: 100_000, ...over });
  const acEntry = (doc: string, project_id: number, reversed = false) => ({
    journal_entries: [{ id: `J-${doc}`, company_id: CO, source_type: 'ACJ', source_doc_no: doc, reversed }],
    journal_entry_lines: [{ id: `J-${doc}-1`, journal_entry_id: `J-${doc}`, project_id, unit_id: null }],
  });

  test('a bill brought from AutoCount is listed once, with what AutoCount had, not with what was left to pay', async () => {
    const sb = at({ ...acEntry('PI-000301', 7), acc_autocount_pi_lines: [acLine('PI-000301')],
      purchase_invoices: [{ id: 'P', company_id: CO, invoice_number: 'SO-0912', supplier_id: 'S-K', supplier_invoice_ref: null, opening_balance: true, linked_ac_docno: 'SO-0912', autocount_pi_no: 'PI-000301',
        total_sen: 40_000, status: 'POSTED', invoice_date: '2026-11-02', notes: null }] });
    expect(await findBooked(sb, CO, bill())).toEqual([expect.objectContaining({ source: 'Purchase invoice', id: 'P', amountSen: 100_000, same: ['company', 'project or unit', 'amount'],
      todo: expect.stringContaining('Brought from AutoCount') })]);
    /* What was left to pay when it came over, billed again: that same bill. */
    expect(await findBooked(sb, CO, bill({ amountSen: 40_000 }))).toEqual([expect.objectContaining({ id: 'P', amountSen: 100_000, same: ['company', 'project or unit', 'part of the amount'],
      todo: expect.stringMatching(/^RM 400\.00 of it is still to be paid/) })]);
    expect(await findBooked(sb, CO, bill({ amountSen: 40_000, places: ['p8'] }))).toEqual([]);
  });

  test('one AutoCount had and finished paying is listed; one taken back as a copy is not', async () => {
    const lines = { acc_autocount_pi_lines: [acLine('PI-000301')] };
    expect(await findBooked(at({ ...lines, ...acEntry('PI-000301', 7) }), CO, bill())).toEqual([expect.objectContaining({ source: 'AutoCount purchase invoice', id: null, docNo: 'PI-000301' })]);
    expect(await findBooked(at({ ...lines, ...acEntry('PI-000301', 7, true) }), CO, bill({ invoiceNumber: 'SO-0912' }))).toEqual([]);
  });

  test('a receipt whose money was given back pays nothing', async () => {
    const claim = (status: string) => at({ staff_receipts: [{ id: 'C', company_id: CO, receipt_no: 'CLM-9', float_id: 'F', supplier_id: null, vendor_name: 'Kayu Maju Sdn Bhd', amount_sen: 100_000, status, spend_date: '2026-12-18', note: null }] });
    expect(nos(await findBooked(claim('TOPPED_UP'), CO, bill()))).toEqual(['CLM-9']);
    expect(await findBooked(claim('REPAID'), CO, bill())).toEqual([]);
  });
});

describe('a voucher', () => {
  const pv = (id: string, over: Row = {}): Row => ({ id, company_id: CO, pv_number: `PV-${id}`, supplier_id: null, payee_name: 'FAST NET SDN BHD', total_sen: 20_000, status: 'POSTED', voucher_date: '2026-11-30', notes: null,
    payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: null, ...over });
  const request = (id: string, over: Row = {}): Row => ({ id, company_id: CO, request_no: `PRQ-${id}`, supplier_id: null, payee_name: 'Fast Net Sdn Bhd', amount_sen: 20_000, status: 'SUBMITTED', created_at: '2026-11-19T03:00:00Z',
    note: 'Internet', bill_no: null, bill_no_key: null, bill_date: null, bill_items: null, ap_invoice_id: null, parent_request_id: null, owes_formal_invoice: false, source_key: null, ...over });
  const typed = (over: Partial<BookedAsk> = {}) => ask({ amountSen: 20_000, name: 'FAST NET SDN BHD', date: '2026-12-10', places: ['unit-1'], voucher: true, ...over });

  test('typed by hand: the same payee and amount within 20 days, never next month\'s fee', async () => {
    const sb = fakeSb({ payment_vouchers: [pv('1')], payment_voucher_lines: [{ id: 'l', pv_id: '1', project_id: null, unit_id: 'unit-1', description: 'Internet' }] });
    expect(await findBooked(sb, CO, typed())).toEqual([expect.objectContaining({ source: 'Payment voucher', docNo: 'PV-1', same: ['company', 'project or unit', 'amount'] })]);
    expect(await findBooked(sb, CO, typed({ date: '2026-12-30' }))).toEqual([]);
    /* Two units' fee, paid on one day. */
    expect(await findBooked(sb, CO, typed({ places: ['unit-2'] }))).toEqual([]);
  });

  test('typed by hand for a request: the request is named, not the voucher that pays it; one still open says how to pay it', async () => {
    const world = (status: string) => fakeSb({ payment_requests: [request('1', { status, created_at: '2026-11-25T03:00:00Z' })], payment_vouchers: [pv('1', { payment_request_id: '1' }), pv('2')],
      payment_voucher_lines: [{ id: 'l', pv_id: '2', payment_request_id: '1', staff_receipt_id: null }] });
    expect(await findBooked(world('PAID'), CO, typed())).toEqual([expect.objectContaining({ docNo: 'PRQ-1', status: 'PAID', todo: null })]);
    expect(await findBooked(world('SUBMITTED'), CO, typed())).toEqual([expect.objectContaining({ docNo: 'PRQ-1', todo: expect.stringContaining('Make voucher') })]);
  });

  test('typed by hand for a bill still to be paid: pay the bill instead, however old it is', async () => {
    const sb = fakeSb({ suppliers: [{ id: 'S', company_id: CO, code: '400-F001', name: 'Fast Net Sdn Bhd' }],
      ap_invoices: [{ id: 'A', company_id: CO, invoice_number: 'API-1', supplier_id: 'S', supplier_invoice_ref: 'FN-1', total_sen: 20_000, status: 'POSTED', invoice_date: '2026-10-05', provisional: false },
        { id: 'B', company_id: CO, invoice_number: 'API-2', supplier_id: 'S', supplier_invoice_ref: 'FN-2', total_sen: 20_000, status: 'PAID', invoice_date: '2026-10-05', provisional: false }] });
    expect(await findBooked(sb, CO, typed())).toEqual([expect.objectContaining({ docNo: 'API-1', todo: expect.stringContaining('AP Payment') })]);
  });

  test('about to pay a request: what else already pays it, and not the request, its balance or its own bill', async () => {
    const sb = fakeSb({
      payment_requests: [request('1'), request('1b', { parent_request_id: '1', created_at: '2026-11-20T03:00:00Z' })],
      ap_invoices: [{ id: 'A', company_id: CO, invoice_number: 'API-1', supplier_id: 'S', supplier_invoice_ref: null, total_sen: 20_000, status: 'POSTED', invoice_date: '2026-11-19', payment_request_id: '1', provisional: false }],
      suppliers: [{ id: 'S', company_id: CO, code: '400-F001', name: 'Fast Net Sdn Bhd' }],
      /* The voucher that paid it was copied, then cancelled: the copy pays the money and names no request. */
      payment_vouchers: [pv('1', { status: 'CANCELLED', payment_request_id: '1' }), pv('2', { notes: 'PRQ-1 Fast Net, Internet' })],
    });
    const paying = (requestIds: string[]) => papersBooked(sb, CO, { requestIds }, '2026-12-21');
    expect(await paying(['1'])).toEqual([expect.objectContaining({ paper: 'PRQ-1', docNo: 'PV-2', same: ['company', 'amount', 'items'] })]);
    expect((await paying(['1b'])).map(m => m.docNo)).toEqual(['PV-2']);
    expect(await paying(['none'])).toEqual([]);
  });

  test('two on one voucher that look like one bill are said once, each with its own number', async () => {
    const receipt: Row = { id: 'C', company_id: CO, receipt_no: 'CLM-1', float_id: null, supplier_id: null, vendor_name: 'FAST NET', amount_sen: 20_000, status: 'HANDED_IN', spend_date: '2026-11-19', note: null };
    const sb = fakeSb({ payment_requests: [request('1', { payee_name: 'Fast Net' })], staff_receipts: [receipt] });
    expect(await papersBooked(sb, CO, { requestIds: ['1'], receiptIds: ['C'] }, '2026-12-21')).toEqual([expect.objectContaining({ paper: 'PRQ-1', docNo: 'CLM-1' })]);
    expect(await papersBooked(sb, CO, { receiptIds: ['C'] }, '2026-12-21')).toEqual([expect.objectContaining({ paper: 'CLM-1', docNo: 'PRQ-1' })]);
  });

  test('two utility bills of one unit at the same amount are two months: Property OS takes each month once', async () => {
    const of = (id: string, unit_id = 'unit-1'): Row => ({ id: `${id}-l`, request_id: id, project_id: null, unit_id, description: 'Internet' });
    const sb = (key: string | null) => fakeSb({ payment_requests: [request('1', { source_key: 'utility:x1' }), request('2', { source_key: key })], payment_request_lines: [of('1'), of('2')] });
    const found = async (key: string | null) => nos(await papersBooked(sb(key), CO, { requestIds: ['1'] }, '2026-12-21'));
    expect(await found('utility:x2')).toEqual([]);
    expect(await found(null)).toEqual(['PRQ-2']);
  });

  /* Finance scans a utility bill (Utility bills > Scan bills) and staff hands the same one in on My claims. */
  test('a scanned utility bill handed in as well: by its number, or by the amount, the unit and the day it came in', async () => {
    const scan = (over: Row = {}) => request('S', { payee_name: 'Fast Net (FN Broadband Sdn Bhd)', source_key: 'utility:x1', note: '1 Fast Net bills from a scan on the Utility bills screen.', created_at: '2026-12-11T03:00:00Z', ...over });
    const lines = [{ id: 'S-l', request_id: 'S', project_id: null, unit_id: 'unit-1', description: 'Internet 2026-12 7011', amount_sen: 20_000, bill_date: '2027-01-06' }];
    const sb = (over: Row = {}) => fakeSb({ payment_requests: [scan(over)], payment_request_lines: lines });
    const mine = (over: Partial<BookedAsk> = {}) => ask({ amountSen: 20_000, name: 'FN BROADBAND SDN BHD', items: 'Internet plan, monthly fee', places: ['unit-1'], date: '2026-12-07', handed: '2026-12-15', ...over });
    const found = async (a: BookedAsk, over: Row = {}) => (await findBooked(sb(over), CO, a)).map(m => [m.docNo, m.date, m.same]);
    /* Shown with the day it came in: its period ends next month. */
    expect(await found(mine())).toEqual([['PRQ-S', '2026-12-11', ['company', 'project or unit', 'amount']]]);
    expect(await found(mine({ places: ['unit-2'] }))).toEqual([]);
    expect(await found(mine({ handed: '2027-01-12', date: '2027-01-07' }), { created_at: '2026-12-01T03:00:00Z' })).toEqual([['PRQ-S', '2026-12-01', ['company', 'project or unit', 'amount']]]);
    expect(await found(mine({ handed: '2027-02-12', date: '2027-02-07' }))).toEqual([]);
    /* What is due with last month's arrears on it is another amount: the number says it. Next month's bill has its own. */
    expect(await found(mine({ amountSen: 31_500, invoiceNumber: 'INV0077120' }), { bill_no: 'INV0077120', bill_no_key: 'INV0077120' })).toEqual([['PRQ-S', '2026-12-11', ['invoice no.', 'company', 'project or unit']]]);
    expect(await found(mine({ invoiceNumber: 'INV0077120' }), { bill_no: 'INV0088001', bill_no_key: 'INV0088001' })).toEqual([]);

    /* The other way round: finance is about to pay the scan's request, and staff's claim is in. */
    const claim: Row = { id: 'C', company_id: CO, receipt_no: 'CLM-1', float_id: null, supplier_id: null, vendor_name: 'FN Broadband Sdn Bhd', amount_sen: 20_000, status: 'PAID_BACK', spend_date: '2026-12-07', note: null, created_at: '2026-12-09T03:00:00Z' };
    const both = fakeSb({ payment_requests: [scan()], payment_request_lines: lines, staff_receipts: [claim], staff_receipt_lines: [{ id: 'C-l', receipt_id: 'C', project_id: null, unit_id: 'unit-1', description: 'Internet', amount_sen: 20_000 }] });
    expect(await papersBooked(both, CO, { requestIds: ['S'] }, '2026-12-21')).toEqual([expect.objectContaining({ paper: 'PRQ-S', docNo: 'CLM-1', same: ['company', 'project or unit', 'amount'] })]);
  });
});

describe('the same photo or file', () => {
  const bytesOf = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
  const mark = async (s: string) => ({ size: s.length, sha256: [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytesOf(s)))].map(n => n.toString(16).padStart(2, '0')).join('') });
  /* What is in the bucket, by key. Two photos of one size, as a supplier's system makes PDFs. */
  const PHOTO = 'photo-one'; const SAME_SIZE = 'photo-two';
  const keptWith = (files: Record<string, string>) => {
    const reads: string[] = [];
    const kept: Kept = { get: async key => { reads.push(key); return key in files ? { arrayBuffer: async () => bytesOf(files[key]!) } : null; } };
    return { kept, reads };
  };
  const receipt = (id: string, over: Row = {}): Row => ({ id, company_id: CO, receipt_no: `CLM-${id}`, float_id: 'F', supplier_id: null, vendor_name: null, amount_sen: 1_290, status: 'HANDED_IN', spend_date: '2026-12-10', note: null, ...over });
  const receiptFile = (of: string, key: string, size = PHOTO.length): Row => ({ id: `f-${key}`, receipt_id: of, r2_key: key, byte_size: size, created_at: '2026-12-10T03:00:00Z' });
  const request = (id: string, over: Row = {}): Row => ({ id, company_id: CO, request_no: `PRQ-${id}`, supplier_id: null, payee_name: 'SOMEONE', amount_sen: 90_000, status: 'PAID', created_at: '2026-12-10T03:00:00Z',
    note: null, bill_no: null, bill_no_key: null, bill_date: null, bill_items: null, ap_invoice_id: null, parent_request_id: null, owes_formal_invoice: false, source_key: null, ...over });
  const requestFile = (of: string, key: string): Row => ({ id: `f-${key}`, request_id: of, r2_key: key, byte_size: PHOTO.length, created_at: '2026-12-10T03:00:00Z' });
  const requestLines = (of: string, project_id: number, sens: number[]): Row[] => sens.map((amount_sen, i) => ({ id: `${of}-${i}`, request_id: of, project_id, unit_id: null, description: 'Dining set', amount_sen }));

  test('one photo handed in twice on the phone, where no shop is named: asked about; another photo of that size, or none to read, is not', async () => {
    const sb = () => fakeSb({ staff_receipts: [receipt('1')], staff_receipt_files: [receiptFile('1', 'k1')] });
    const again = async (what: string, more: Partial<BookedAsk> = {}) => ask({ amountSen: 1_290, date: '2026-12-10', files: [await mark(what)], ...more });
    const { kept } = keptWith({ k1: PHOTO });
    expect(await findBooked(sb(), CO, await again(PHOTO), { kept })).toEqual([expect.objectContaining({ source: 'Petty cash', docNo: 'CLM-1', same: ['photo or file', 'amount', 'date'] })]);
    expect(await findBooked(sb(), CO, await again(SAME_SIZE), { kept })).toEqual([]);
    expect(await findBooked(sb(), CO, await again(PHOTO), { kept: keptWith({}).kept })).toEqual([]);
    expect(await findBooked(sb(), CO, await again(PHOTO))).toEqual([]);
    /* Sent again after a lost reply: the receipt is this one. Rejected: it may be handed in again. */
    expect(await findBooked(sb(), CO, await again(PHOTO, { own: '1' }), { kept })).toEqual([]);
    expect(await findBooked(fakeSb({ staff_receipts: [receipt('1', { status: 'REJECTED' })], staff_receipt_files: [receiptFile('1', 'k1')] }), CO, await again(PHOTO), { kept })).toEqual([]);
  });

  test('only files of the same size are read, the newest first', async () => {
    const sb = fakeSb({ staff_receipts: [receipt('1'), receipt('2')], staff_receipt_files: [receiptFile('1', 'k1', 500), receiptFile('2', 'k2')],
      payment_requests: [request('3')], payment_request_files: [{ ...requestFile('3', 'k3'), created_at: '2026-12-09T03:00:00Z' }] });
    const { kept, reads } = keptWith({ k1: 'x', k2: PHOTO, k3: SAME_SIZE });
    await findBooked(sb, CO, ask({ amountSen: 1_290, files: [await mark(PHOTO)] }), { kept });
    expect(reads).toEqual(['k2', 'k3']);
  });

  test('another shop\'s name on it: the same photo, or the same number for the same amount, is the same bill; the number alone is not', async () => {
    const sb = fakeSb({ payment_requests: [request('1', { payee_name: 'ONLINE SHOP', bill_no: 'ORD-77120', bill_no_key: 'ORD77120' })], payment_request_files: [requestFile('1', 'k1')] });
    const { kept } = keptWith({ k1: PHOTO });
    const found = async (over: Partial<BookedAsk>) => (await findBooked(sb, CO, ask({ amountSen: 90_000, name: 'KAYU MAJU', ...over }), { kept })).map(m => [m.docNo, m.same]);
    expect(await found({ files: [await mark(PHOTO)] })).toEqual([['PRQ-1', ['photo or file', 'amount']]]);
    expect(await found({ invoiceNumber: 'ORD-77120' })).toEqual([['PRQ-1', ['invoice no.', 'amount']]]);
    expect(await found({ invoiceNumber: 'ORD-77120', amountSen: 50_000 })).toEqual([]);
    expect(await found({ files: [await mark(SAME_SIZE)] })).toEqual([]);
  });

  test('one order\'s photo on two homes\' requests: asked about, the smaller after the larger and the larger after the smaller; for another amount it is a deposit and its balance', async () => {
    const files = [await mark(PHOTO)];
    const { kept } = keptWith({ k1: PHOTO });
    const three = fakeSb({ payment_requests: [request('1')], payment_request_files: [requestFile('1', 'k1')], payment_request_lines: requestLines('1', 7, [25_000, 60_000, 5_000]) });
    const one = { date: '2026-12-10', name: 'A SHOP', places: ['p8'], files };
    expect(await findBooked(three, CO, ask({ ...one, amountSen: 60_000 }), { kept })).toEqual([expect.objectContaining({ docNo: 'PRQ-1', amountSen: 90_000, same: ['photo or file', 'part of the amount', 'date'],
      todo: expect.stringMatching(/^RM 600\.00 of it is in already/) })]);
    expect(await findBooked(three, CO, ask({ ...one, amountSen: 30_000 }), { kept })).toEqual([]);

    const single = fakeSb({ payment_requests: [request('1', { amount_sen: 60_000 })], payment_request_files: [requestFile('1', 'k1')], payment_request_lines: requestLines('1', 7, [60_000]) });
    expect(await findBooked(single, CO, ask({ ...one, amountSen: 90_000, lineSens: [25_000, 60_000, 5_000] }), { kept })).toEqual([expect.objectContaining({ docNo: 'PRQ-1', same: ['photo or file', 'part of the amount', 'date'],
      todo: expect.stringMatching(/^This bill has a line of RM 600\.00/) })]);
    expect(await findBooked(single, CO, ask({ ...one, amountSen: 90_000, lineSens: [45_000, 45_000] }), { kept })).toEqual([]);
  });

  test('about to pay a request, or to make its bill: its own files are looked for on other papers, not on its own bill', async () => {
    const sb = fakeSb({
      payment_requests: [request('1', { amount_sen: 60_000, status: 'SUBMITTED' }), request('2', { amount_sen: 60_000, payee_name: 'ANOTHER SHOP' })],
      payment_request_files: [requestFile('1', 'k1'), requestFile('2', 'k2')], payment_request_lines: [...requestLines('1', 7, [60_000]), ...requestLines('2', 8, [60_000])],
      ap_invoices: [{ id: 'A', company_id: CO, invoice_number: 'API-1', supplier_id: 'S', supplier_invoice_ref: null, total_sen: 60_000, status: 'POSTED', invoice_date: '2026-12-10', payment_request_id: '1', provisional: false },
        { id: 'B', company_id: CO, invoice_number: 'API-2', supplier_id: 'S', supplier_invoice_ref: null, total_sen: 60_000, status: 'POSTED', invoice_date: '2026-12-10', payment_request_id: null, provisional: false }],
      acc_ap_invoice_files: [{ id: 'fa', ap_invoice_id: 'A', file_key: 'k1b', size_bytes: PHOTO.length, created_at: '2026-12-11T03:00:00Z' }, { id: 'fb', ap_invoice_id: 'B', file_key: 'k3', size_bytes: PHOTO.length, created_at: '2026-12-11T03:00:00Z' }],
    });
    const { kept } = keptWith({ k1: PHOTO, k1b: PHOTO, k2: PHOTO, k3: SAME_SIZE });
    expect((await papersBooked(sb, CO, { requestIds: ['1'] }, '2026-12-21', kept)).map(m => [m.paper, m.docNo, m.same])).toEqual([['PRQ-1', 'PRQ-2', ['photo or file', 'amount', 'date']]]);
    expect(nos(await findBooked(sb, CO, ask({ amountSen: 60_000, supplierId: 'S9', date: '2026-12-12', own: '1' }), { kept }))).toEqual(['PRQ-2']);
  });

  test('a voucher typed by hand with a bill\'s own PDF names the bill or the request it is on', async () => {
    const pv = (id: string, over: Row = {}): Row => ({ id, company_id: CO, pv_number: `PV-${id}`, supplier_id: null, payee_name: 'SOMEONE', total_sen: 60_000, status: 'POSTED', voucher_date: '2026-10-10', notes: null,
      payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: null, ...over });
    const pvFile = (of: string): Row => ({ id: `f${of}`, pv_id: of, file_key: 'k1', size_bytes: PHOTO.length, created_at: '2026-10-10T03:00:00Z' });
    const sb = fakeSb({ payment_requests: [request('1', { amount_sen: 60_000 })], payment_vouchers: [pv('1', { payment_request_id: '1' }), pv('2'), pv('3', { status: 'CANCELLED' })], acc_pv_files: [pvFile('1'), pvFile('2'), pvFile('3')],
      payment_request_files: [requestFile('1', 'k1')] });
    const m = await findBooked(sb, CO, ask({ amountSen: 60_000, name: 'A SHOP', date: '2026-12-12', voucher: true, files: [await mark(PHOTO)] }), { kept: keptWith({ k1: PHOTO }).kept });
    expect(nos(m)).toEqual(['PRQ-1', 'PV-2']);
  });
});
