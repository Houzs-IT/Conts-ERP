/* The project limit (Conts, finance phase 1.5; SOP 3.4). Pinned with the SOP's own example — limit RM 7,000:
   A asks RM 3,000 → 4,000 left; B asks RM 2,500 → 1,500 left; C asks RM 2,000 → over by RM 500, refused; B is
   rejected → 4,000 left; C asks again → 2,000 left. And:
     · a customer project's limit is 70% (the company's share, or the project's own) of what the customer paid;
     · what a customer pays past an invoice counts once, when the next invoice takes it too (owner, 29 Dec 2026);
     · an approved extra amount adds to it; an internal project spends against its budget;
     · lines on an everyday-expense account (rent, utilities) do not count;
     · a voucher paying one project's bills names that project; one paying bills of two projects names none and is
       split over them, each bill's amount by its lines (chew 11 Nov 2026). */
import { describe, expect, test } from 'vitest';
import { withPoLineProjects } from '../scm/lib/fake-po-line-projects';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import { billProjectLines, checkVoucherLimit, projectLimit, projectOfBills, projectsOfPurchaseInvoice, projectsOverLimit, settlementProjects } from './project-limit';

const CO = 1;
const pv = (id: string, sen: number, over: Row = {}): Row[] => [
  { id, company_id: CO, status: 'DRAFT', submitted_at: null, total_sen: sen, ...over },
];
const line = (pvId: string, sen: number, project: number | null = 7, account = '601-0001'): Row => ({ id: `${pvId}-l`, pv_id: pvId, company_id: CO, project_id: project, amount_sen: sen, debit_account_code: account });
const world = (over: Record<string, Row[]> = {}) => publicTablesOnly(fakeSb({
  projects: [
    { id: 7, company_id: CO, name: 'SKYLINE A-12-06', funding: 'customer', limit_pct_bp: null, budget_sen: null },
    { id: 8, company_id: CO, name: 'SHOWROOM', funding: 'internal', limit_pct_bp: null, budget_sen: 500_000 },
  ],
  acc_company_settings: [{ company_id: CO, project_limit_pct_bp: 7000 }],
  accounts: [
    { company_id: CO, account_code: '601-0001', everyday_expense: false },
    { company_id: CO, account_code: '903-0001', everyday_expense: true },
  ],
  mfg_sales_orders: [{ doc_no: 'SO-1', company_id: CO, project_id: 7, status: 'RENO_IN_PROGRESS' }],
  mfg_sales_order_payments: [{ id: 'p1', company_id: CO, so_doc_no: 'SO-1', amount_sen: 1_000_000, method: 'transfer' }],
  /* Finance confirmed p1 against the bank (SOP 4.2): only confirmed money counts. */
  acc_official_receipts: [{ id: 1, company_id: CO, payment_source: 'SOPAY', payment_id: 'p1', status: 'FORMAL', channel_account_code: '310-0010' }],
  sales_invoices: [], sales_invoice_payments: [],
  payment_vouchers: [], payment_voucher_lines: [],
  project_limit_requests: [],
  purchase_invoices: [], purchase_orders: [], ap_invoice_lines: [],
  ...over,
}), ['projects', 'project_brands']);

describe('a project’s limit', () => {
  test('70% of what the customer paid', async () => {
    expect(await projectLimit(world(), CO, 7)).toMatchObject({ ok: true, funding: 'customer', pctBp: 7000, limitSen: 700_000, usedSen: 0, reservedSen: 0, leftSen: 700_000 });
  });

  test('the SOP’s example: reserved on submit, refused when over, given back on reject', async () => {
    const sb = world({
      payment_vouchers: [...pv('A', 300_000, { submitted_at: '2026-11-01T00:00:00Z' }), ...pv('B', 250_000, { submitted_at: '2026-11-02T00:00:00Z' }), ...pv('C', 200_000)],
      payment_voucher_lines: [line('A', 300_000), line('B', 250_000), line('C', 200_000)],
    });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ reservedSen: 550_000, leftSen: 150_000 });
    expect(await checkVoucherLimit(sb, CO, 'C')).toEqual({ ok: false, over: [{ projectId: 7, projectName: 'SKYLINE A-12-06', leftSen: 150_000, overSen: 50_000 }] });
    sb.tables.payment_vouchers.find((v) => v.id === 'B')!.submitted_at = null;
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ leftSen: 400_000 });
    expect(await checkVoucherLimit(sb, CO, 'C')).toEqual({ ok: true });
  });

  /* chew 4 Nov 2026: customer payments are not all in yet, so the limit can be switched off; the figures still show. */
  test('switched off, a voucher over the limit goes through, and the limit left still shows', async () => {
    const sb = world({
      acc_company_settings: [{ company_id: CO, project_limit_pct_bp: 7000, project_limit_check: false }],
      payment_vouchers: pv('C', 900_000), payment_voucher_lines: [line('C', 900_000)],
    });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ checked: false, limitSen: 700_000, leftSen: 700_000 });
    expect(await checkVoucherLimit(sb, CO, 'C')).toEqual({ ok: true });
    sb.tables.acc_company_settings[0].project_limit_check = true;
    expect(await checkVoucherLimit(sb, CO, 'C')).toMatchObject({ ok: false });
  });

  test('a voucher already submitted is not counted against itself; a posted one is used, a cancelled one nothing', async () => {
    const sb = world({
      payment_vouchers: [...pv('A', 600_000, { submitted_at: '2026-11-01T00:00:00Z' }), ...pv('P', 50_000, { status: 'POSTED' }), ...pv('X', 900_000, { status: 'CANCELLED', submitted_at: '2026-11-01T00:00:00Z' })],
      payment_voucher_lines: [line('A', 600_000), line('P', 50_000), line('X', 900_000)],
    });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ usedSen: 50_000, reservedSen: 600_000, leftSen: 50_000 });
    expect(await checkVoucherLimit(sb, CO, 'A')).toEqual({ ok: true });
  });

  test('an approved extra amount adds to the limit; a pending one does not', async () => {
    const sb = world({ project_limit_requests: [
      { id: 'r1', company_id: CO, project_id: 7, kind: 'amount', amount_sen: 100_000, status: 'APPROVED' },
      { id: 'r2', company_id: CO, project_id: 7, kind: 'amount', amount_sen: 900_000, status: 'PENDING' },
    ] });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ limitSen: 800_000 });
  });

  /* SOP 4.2/4.5: 财务核对银行确实收到 → 才算已收，项目额度才增加. Refunds and money moved between orders count as they stand. */
  test('a payment counts only once finance confirms it; a refund and money moved count as they stand', async () => {
    const sb = world({
      mfg_sales_order_payments: [
        { id: 'p1', company_id: CO, so_doc_no: 'SO-1', amount_sen: 1_000_000, method: 'transfer' },
        { id: 'p2', company_id: CO, so_doc_no: 'SO-1', amount_sen: 500_000, method: 'cash' },
        { id: 'p3', company_id: CO, so_doc_no: 'SO-1', amount_sen: 200_000, method: 'converted' },
        { id: 'p4', company_id: CO, so_doc_no: 'SO-1', amount_sen: -100_000, method: 'converted' },
      ],
      sales_invoices: [{ id: 'si-1', company_id: CO, so_doc_no: 'SO-1', status: 'SENT' }],
      sales_invoice_payments: [{ id: 'sp1', company_id: CO, sales_invoice_id: 'si-1', amount_sen: 300_000, method: 'transfer' }],
    });
    /* p2 (cash, still a draft receipt) and sp1 (no receipt confirmed) wait. */
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ receivedSen: 1_100_000, limitSen: 770_000 });
    sb.tables.acc_official_receipts.push(
      { id: 2, company_id: CO, payment_source: 'SOPAY', payment_id: 'p2', status: 'FORMAL', channel_account_code: '310-0010' },
      { id: 3, company_id: CO, payment_source: 'SIPAY', payment_id: 'sp1', status: 'FORMAL', channel_account_code: '310-0010' },
    );
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ receivedSen: 1_900_000, limitSen: 1_330_000 });
  });

  /* RM 10,500 paid on an invoice of RM 10,000; the next invoice takes the RM 500 over as a payment (scm/lib/credit-once). */
  test('what a customer paid past an invoice counts once, and only once finance confirms it', async () => {
    const si = (id: string, over: Row = {}): Row => ({ id, company_id: CO, so_doc_no: 'SO-1', debtor_code: '301-T001', status: 'SENT', total_sen: 1_000_000, ...over });
    const sip = (id: string, on: string, sen: number, method: string): Row => ({ id, company_id: CO, sales_invoice_id: on, paid_at: '2026-12-05', amount_sen: sen, method });
    const sb = world({
      mfg_sales_order_payments: [],
      sales_invoices: [si('i1'), si('i2')],
      sales_invoice_payments: [sip('p1', 'i1', 1_050_000, 'transfer'), sip('c1', 'i2', 50_000, 'credit')],
      customer_credits: [
        { id: 'k1', company_id: CO, debtor_code: '301-T001', source_type: 'OVERPAY', amount_sen: 50_000, entry_date: '2026-12-05' },
        { id: 'k2', company_id: CO, debtor_code: '301-T001', source_type: 'APPLIED_TO_SI', amount_sen: -50_000, entry_date: '2026-12-05' },
      ],
    });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ receivedSen: 0, limitSen: 0 });
    sb.tables.acc_official_receipts.push({ id: 2, company_id: CO, payment_source: 'SIPAY', payment_id: 'p1', status: 'FORMAL' });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ receivedSen: 1_050_000, limitSen: 735_000 });
    /* The second invoice cancelled, the RM 500 is the customer's credit again: still RM 10,500. */
    Object.assign(sb.tables.sales_invoices[1]!, { status: 'CANCELLED' });
    sb.tables.customer_credits.push({ id: 'k3', company_id: CO, debtor_code: '301-T001', source_type: 'SI_CANCEL_REFUND', amount_sen: 50_000, entry_date: '2026-12-06' });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ receivedSen: 1_050_000 });
  });

  test('a project’s own share replaces the company’s', async () => {
    const sb = world();
    sb.tables.projects[0].limit_pct_bp = 8000;
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ pctBp: 8000, limitSen: 800_000 });
  });

  test('an internal project spends against its budget; everyday expense lines are not counted', async () => {
    const sb = world({
      payment_vouchers: [...pv('R', 400_000, { status: 'POSTED' })],
      payment_voucher_lines: [line('R', 300_000, 8, '903-0001'), { ...line('R', 100_000, 8), id: 'R-2' }],
      project_limit_requests: [{ id: 'r1', company_id: CO, project_id: 8, kind: 'budget', amount_sen: 200_000, status: 'APPROVED' }],
    });
    expect(await projectLimit(sb, CO, 8)).toMatchObject({ funding: 'internal', limitSen: 700_000, usedSen: 100_000, leftSen: 600_000 });
  });
});

describe('the project a voucher pays', () => {
  const bills = () => world({
    purchase_orders: [{ id: 'po-1', company_id: CO, project_id: 7 }, { id: 'po-2', company_id: CO, project_id: 9 }],
    purchase_invoices: [{ id: 'pi-1', company_id: CO, purchase_order_id: 'po-1' }, { id: 'pi-2', company_id: CO, purchase_order_id: 'po-2' }, { id: 'pi-3', company_id: CO, purchase_order_id: null }],
    ap_invoice_lines: [{ id: 'al-1', invoice_id: 'ap-1', project_id: 7, amount_sen: 10 }],
  });

  test('bills of one project name it; bills of no project name none', async () => {
    expect(await projectOfBills(bills(), CO, { piIds: ['pi-1'], apInvoiceIds: ['ap-1'] })).toEqual({ ok: true, projectId: 7, projects: [7] });
    expect(await projectOfBills(bills(), CO, { piIds: ['pi-3'], apInvoiceIds: [] })).toEqual({ ok: true, projectId: null, projects: [] });
  });

  test('bills of two projects name none and list both', async () => {
    expect(await projectOfBills(bills(), CO, { piIds: ['pi-1', 'pi-2'], apInvoiceIds: [] })).toEqual({ ok: true, projectId: null, projects: [7, 9] });
  });

  test('what each allocation pays, with its bill’s projects: an AP invoice by its lines, a purchase invoice its PO’s', async () => {
    const sb = world({
      purchase_orders: [{ id: 'po-1', company_id: CO, project_id: 7 }],
      purchase_invoices: [{ id: 'pi-1', company_id: CO, purchase_order_id: 'po-1' }],
      ap_invoice_lines: [
        { id: 'l1', invoice_id: 'ap-9', project_id: 175, amount_sen: 18_000 },
        { id: 'l2', invoice_id: 'ap-9', project_id: 175, amount_sen: 9_000 },
        { id: 'l3', invoice_id: 'ap-9', project_id: 324, amount_sen: 4_200 },
      ],
    });
    expect(await billProjectLines(sb, CO, [{ pi_id: null, ap_invoice_id: 'ap-9', amount_sen: 31_200 }, { pi_id: 'pi-1', ap_invoice_id: null, amount_sen: 5_000 }])).toEqual({
      ok: true,
      bills: [
        { sen: 31_200, lines: [{ projectId: 175, sen: 18_000 }, { projectId: 175, sen: 9_000 }, { projectId: 324, sen: 4_200 }] },
        { sen: 5_000, lines: [{ projectId: 7, sen: 1 }] },
      ],
    });
  });

  test('a PO whose lines are for two projects puts its invoice on both, by what it buys for each (chew, 16 Dec 2026)', async () => {
    const sb = world(withPoLineProjects<Record<string, Row[]>>({
      purchase_orders: [{ id: 'po-1', company_id: CO, project_id: 7 }, { id: 'po-2', company_id: CO, project_id: null }],
      purchase_order_items: [
        { id: 'i1', company_id: CO, purchase_order_id: 'po-1', project_id: null, line_total_sen: 30_000 },
        { id: 'i2', company_id: CO, purchase_order_id: 'po-1', project_id: 9, line_total_sen: 10_000 },
        { id: 'i3', company_id: CO, purchase_order_id: 'po-2', project_id: null, line_total_sen: 10_000 },
      ],
      purchase_invoices: [{ id: 'pi-1', company_id: CO, purchase_order_id: 'po-1' }],
      grns: [{ id: 'gr-1', company_id: CO, project_id: 8 }],
    }));
    const both = [{ projectId: 7, sen: 30_000 }, { projectId: 9, sen: 10_000 }];
    expect(await projectOfBills(sb, CO, { piIds: ['pi-1'], apInvoiceIds: [] })).toEqual({ ok: true, projectId: null, projects: [7, 9] });
    expect(await billProjectLines(sb, CO, [{ pi_id: 'pi-1', ap_invoice_id: null, amount_sen: 8_000 }])).toEqual({ ok: true, bills: [{ sen: 8_000, lines: both }] });
    expect(await projectsOfPurchaseInvoice(sb, CO, { purchase_order_id: 'po-1', grn_id: 'gr-1' })).toEqual(both);
    expect(await projectsOfPurchaseInvoice(sb, CO, { purchase_order_id: 'po-2', grn_id: 'gr-1' })).toEqual([{ projectId: 8, sen: 1 }]);
    expect(await projectsOfPurchaseInvoice(sb, CO, { purchase_order_id: 'po-2' })).toEqual([]);
  });
});

describe('a payment over bills of two projects, split (chew 11 Nov 2026)', () => {
  // TC-API-2611-004: RM 180 + RM 90 for one project, RM 42 for another.
  const bill = (sen: number) => ({ sen, lines: [{ projectId: 175, sen: 18_000 }, { projectId: 175, sen: 9_000 }, { projectId: 324, sen: 4_200 }] });

  test('paid in full: each project its lines', () => {
    expect(settlementProjects(31_200, [bill(31_200)])).toEqual([{ projectId: 175, sen: 27_000 }, { projectId: 324, sen: 4_200 }]);
  });

  test('paid in part: in proportion, to the sen, adding up to what is paid', () => {
    expect(settlementProjects(15_600, [bill(15_600)])).toEqual([{ projectId: 175, sen: 13_500 }, { projectId: 324, sen: 2_100 }]);
    const odd = settlementProjects(10_001, [bill(10_001)]);
    expect(odd.reduce((s, p) => s + p.sen, 0)).toBe(10_001);
    expect(odd.map((p) => p.projectId)).toEqual([175, 324]);
  });

  test('an advance paid beyond the bills names no project, last', () => {
    expect(settlementProjects(41_200, [bill(31_200)])).toEqual([{ projectId: 175, sen: 27_000 }, { projectId: 324, sen: 4_200 }, { projectId: null, sen: 10_000 }]);
  });

  test('a bill line with no project, and a bill with no lines, name none', () => {
    expect(settlementProjects(3_000, [{ sen: 2_000, lines: [{ projectId: 7, sen: 1 }, { projectId: null, sen: 1 }] }, { sen: 1_000, lines: [] }]))
      .toEqual([{ projectId: 7, sen: 1_000 }, { projectId: null, sen: 2_000 }]);
  });
});

describe('a new project’s funding', () => {
  test('customer by default; internal needs its department and budget', async () => {
    const { fundingFrom } = await import('./project-limit');
    expect(fundingFrom({})).toEqual({ ok: true, funding: 'customer', department: null, budgetSen: null, financeKind: null });
    /* SOP 1.1 (chew 4 Nov 2026): an internal Renovation project names its brand; an internal Rental one has none. */
    expect(fundingFrom({ funding: 'internal', internalDepartment: 'supply', budgetSen: 5_000_000 })).toEqual({ ok: false, error: 'brand_required' });
    expect(fundingFrom({ funding: 'internal', internalDepartment: 'supply', budgetSen: 5_000_000, financeKind: 'INHOUSE_RENOVATION' })).toEqual({ ok: true, funding: 'internal', department: 'supply', budgetSen: 5_000_000, financeKind: 'INHOUSE_RENOVATION' });
    expect(fundingFrom({ funding: 'internal', internalDepartment: 'supply', budgetSen: 5_000_000, financeKind: 'OTHER' })).toEqual({ ok: false, error: 'brand_required' });
    expect(fundingFrom({ funding: 'internal', internalDepartment: 'rental', budgetSen: 5_000_000, financeKind: 'RENOVATION' })).toEqual({ ok: true, funding: 'internal', department: 'rental', budgetSen: 5_000_000, financeKind: null });
    expect(fundingFrom({ funding: 'internal', budgetSen: 5_000_000 })).toEqual({ ok: false, error: 'department_required' });
    expect(fundingFrom({ funding: 'internal', internalDepartment: 'rental' })).toEqual({ ok: false, error: 'budget_required' });
    expect(fundingFrom({ funding: 'owner' })).toEqual({ ok: false, error: 'funding_invalid' });
  });
});

/* Staff receipts and payment requests (design 2026-10-28 §4.5-4.6): a receipt counts as used from the moment it is
   handed in, until its own pay-back voucher takes over; a request reserves only what its vouchers do not yet carry. */
describe('receipts and requests', () => {
  const rc = (id: string, status: string, payback: string | null = null, floatId: string | null = 'F1'): Row => ({ id, company_id: CO, status, payback_pv_id: payback, float_id: floatId });
  const rl = (receipt: string, sen: number, account = '601-0001'): Row => ({ id: `${receipt}-l`, receipt_id: receipt, project_id: 7, amount_sen: sen, account_code: account });

  test('a receipt handed in is used at once; a replaced, repaid or written-off one is not; an everyday one never', async () => {
    const sb = world({
      staff_receipts: [rc('R1', 'HANDED_IN'), rc('R2', 'REPLACED'), rc('R3', 'REJECTED'), rc('R4', 'REPAID'), rc('R5', 'CHECKED')],
      staff_receipt_lines: [rl('R1', 5000), rl('R2', 9000), rl('R3', 1000), rl('R4', 7000), rl('R5', 2000, '903-0001')],
    });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ usedSen: 6000, reservedSen: 0 });
  });

  test('a pay-back voucher not yet posted leaves the receipt counting, and is not counted itself', async () => {
    const sb = world({
      staff_receipts: [rc('R1', 'CHECKED', 'PB', null)],
      staff_receipt_lines: [rl('R1', 5000)],
      payment_vouchers: pv('PB', 5000, { submitted_at: '2026-11-01T00:00:00Z', staff_receipt_id: 'R1' }),
      payment_voucher_lines: [line('PB', 5000)],
    });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ usedSen: 5000, reservedSen: 0 });
    expect(await checkVoucherLimit(sb, CO, 'PB')).toEqual({ ok: true });
  });

  test('on a voucher for several receipts too: each counts once, and paying them back is never refused', async () => {
    const mine = (receipt: string, sen: number): Row => ({ ...line('PB', sen), staff_receipt_id: receipt });
    /* RM 8,000 already spent on a project whose limit is RM 7,000. */
    const at = (status: string, receiptStatus: string, more: Row[] = []) => world({
      staff_receipts: [rc('R1', receiptStatus, 'PB', null), rc('R2', receiptStatus, 'PB', null)],
      staff_receipt_lines: [rl('R1', 500_000), rl('R2', 300_000)],
      payment_vouchers: pv('PB', 800_000, { submitted_at: '2026-11-01T00:00:00Z', status }),
      payment_voucher_lines: [mine('R1', 500_000), mine('R2', 300_000), ...more],
    });
    expect(await projectLimit(at('DRAFT', 'CHECKED'), CO, 7)).toMatchObject({ usedSen: 800_000, reservedSen: 0 });
    expect(await checkVoucherLimit(at('DRAFT', 'CHECKED'), CO, 'PB')).toEqual({ ok: true });
    expect(await projectLimit(at('POSTED', 'PAID_BACK'), CO, 7)).toMatchObject({ usedSen: 800_000, reservedSen: 0 });
    /* A payment request beside them is new money, and is held to the limit as ever. */
    const request: Row = { ...line('PB', 1_000), id: 'PB-q', payment_request_id: 'Q1' };
    expect(await checkVoucherLimit(at('DRAFT', 'CHECKED', [request]), CO, 'PB')).toMatchObject({ ok: false, over: [{ projectId: 7, overSen: 101_000 }] });
  });

  test('a rejected receipt finance never paid does not count', async () => {
    const sb = world({ staff_receipts: [rc('R1', 'REJECTED', null, null)], staff_receipt_lines: [rl('R1', 5000)] });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ usedSen: 0 });
  });

  test('once its pay-back voucher exists, that voucher counts instead, never both', async () => {
    const sb = world({
      staff_receipts: [rc('R1', 'PAID_BACK', 'PB')],
      staff_receipt_lines: [rl('R1', 5000)],
      payment_vouchers: pv('PB', 5000, { status: 'POSTED' }),
      payment_voucher_lines: [line('PB', 5000)],
    });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ usedSen: 5000 });
  });

  test('a request reserves what its vouchers do not carry; a closed one reserves nothing', async () => {
    const sb = world({
      payment_requests: [{ id: 'Q1', company_id: CO, status: 'PART_PAID' }, { id: 'Q2', company_id: CO, status: 'CLOSED' }],
      payment_request_lines: [{ request_id: 'Q1', project_id: 7, amount_sen: 10_000, account_code: '601-0001' }, { request_id: 'Q2', project_id: 7, amount_sen: 50_000, account_code: '601-0001' }],
      payment_vouchers: pv('PQ', 4000, { status: 'POSTED', payment_request_id: 'Q1' }),
      payment_voucher_lines: [line('PQ', 4000)],
    });
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ usedSen: 4000, reservedSen: 6000 });
  });
});

describe('the projects past their limit, for a list', () => {
  const over = { payment_vouchers: pv('P', 900_000, { status: 'POSTED' }), payment_voucher_lines: [line('P', 900_000)] };
  /* Every table read, in order. */
  const watched = (sb: ReturnType<typeof world>) => {
    const reads: string[] = [];
    const from = sb.from.bind(sb);
    sb.from = ((table: string) => { reads.push(table); return from(table); }) as typeof sb.from;
    return reads;
  };

  test('flags the one past it, not the one within it nor one that is not found', async () => {
    expect([...await projectsOverLimit(world(over), CO, [7, 8, 7, 99])]).toEqual([7]);
  });

  test('with the check switched off nothing is flagged and no project is read', async () => {
    const sb = world({ ...over, acc_company_settings: [{ company_id: CO, project_limit_pct_bp: 7000, project_limit_check: false }] });
    const reads = watched(sb);
    expect([...await projectsOverLimit(sb, CO, [7, 8])]).toEqual([]);
    expect(reads).toEqual(['acc_company_settings']);
  });

  test('a list naming no project reads nothing', async () => {
    const sb = world(over);
    const reads = watched(sb);
    expect([...await projectsOverLimit(sb, CO, [])]).toEqual([]);
    expect(reads).toEqual([]);
  });
});
