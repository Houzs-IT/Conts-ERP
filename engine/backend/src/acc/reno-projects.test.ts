/* Renovation project status rows (SOP 4.2.3; plan 2026-10-31-renovation-completion-dashboard.md Task 6). Pinned: the
   example contract's money, work, cost and margins; work ahead of money at 20 points; the gaps between instalments by
   invoice and by payment; the old-contract flag passes through; another company's contracts never show; a contract
   AutoCount had billed counts as invoiced, and its next instalment is the sales order page's. */
import { describe, expect, it } from 'vitest';
import { withPoLineProjects } from '../scm/lib/fake-po-line-projects';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { assembleView } from '../scm/lib/renovation-billing';
import { billedBeforeGoLiveOf } from './reno-paid-before-golive';
import { renoProjectRows } from './reno-projects';

const CO = 2;
const SO = 'SO-2611-001';
function world(over: Record<string, Row[]> = {}) {
  return fakeSb(withPoLineProjects<Record<string, Row[]>>({
    acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-11-01' }],
    accounts: [{ company_id: CO, account_code: '620-0010', account_type: 'EXPENSE' }],
    reno_so_contracts: [{ so_doc_no: SO, company_id: CO, project_id: 7, doc_date: '2026-11-03', billed_before_golive_sen: 0, golive_cost_sen: null,
      original_contract_sen: 10_000_000, advance_account_code: '481-S012', customer_name: 'MS LEE' }],
    mfg_sales_orders: [{ doc_no: SO, company_id: CO, status: 'RENO_IN_PROGRESS', project_id: 7, debtor_code: '301-M002', debtor_name: 'MS LEE', agent: 'ALEX' }],
    mfg_sales_order_items: [
      { id: 'a', doc_no: SO, company_id: CO, item_code: 'RN-X', total_sen: 10_000_000, line_cost_sen: 6_500_000, cancelled: false, created_at: '2026-11-03T03:00:00Z' },
      { id: 'vo', doc_no: SO, company_id: CO, item_code: 'RN-VO', total_sen: 1_000_000, line_cost_sen: 600_000, cancelled: false, created_at: '2026-11-20T03:00:00Z' },
    ],
    projects: [{ id: 7, company_id: CO, code: 'P7', name: 'SKYLINE D-25-13', reno_stage: 'CARPENTRY', planned_handover_date: '2026-11-25', salesperson_name: 'ALEX' }],
    journal_entries: [
      { id: 'je1', company_id: CO, entry_date: '2026-11-10', posted: true },
      { id: 'jc', company_id: CO, entry_date: '2026-11-03', posted: true },  // contract posted to the advance
      { id: 'js', company_id: CO, entry_date: '2026-11-13', posted: true },  // invoices moved it to revenue
      { id: 'jd', company_id: CO, entry_date: '2026-12-02', posted: true },  // after the date
    ],
    journal_entry_lines: [
      { id: 'l1', company_id: CO, journal_entry_id: 'je1', account_code: '620-0010', debit_sen: 5_550_000, credit_sen: 0, project_id: 7 },
      { id: 'a1', company_id: CO, journal_entry_id: 'jc', account_code: '481-S012', debit_sen: 0, credit_sen: 11_000_000, project_id: null },
      { id: 'a2', company_id: CO, journal_entry_id: 'js', account_code: '481-S012', debit_sen: 5_000_000, credit_sen: 0, project_id: null },
      { id: 'a3', company_id: CO, journal_entry_id: 'jd', account_code: '481-S012', debit_sen: 1_000_000, credit_sen: 0, project_id: null },
    ],
    reno_doc_instalments: [
      { so_doc_no: SO, seq: 1, label: 'Deposit', pct_bp: 1000, trigger: 'manual' },
      { so_doc_no: SO, seq: 2, label: 'Carpentry', pct_bp: 4000, trigger: 'manual' },
      { so_doc_no: SO, seq: 3, label: 'Handover', pct_bp: 5000, trigger: 'manual' },
    ],
    reno_instalment_bills: [
      { so_doc_no: SO, seq: 1, kind: 'INVOICE', amount_sen: 1_000_000, invoice_date: '2026-11-03' },
      { so_doc_no: SO, seq: 2, kind: 'INVOICE', amount_sen: 4_000_000, invoice_date: '2026-11-13' },
    ],
    sales_invoices: [
      { id: 'si1', company_id: CO, so_doc_no: SO, invoice_date: '2026-11-03', total_sen: 1_000_000, status: 'SENT' },
      { id: 'si2', company_id: CO, so_doc_no: SO, invoice_date: '2026-11-13', total_sen: 4_000_000, status: 'SENT' },
    ],
    mfg_sales_order_payments: [],
    sales_invoice_payments: [
      { id: 'p1', company_id: CO, sales_invoice_id: 'si1', paid_at: '2026-11-05T02:00:00Z', amount_sen: 1_000_000 },
      { id: 'p2', company_id: CO, sales_invoice_id: 'si2', paid_at: '2026-11-25T02:00:00Z', amount_sen: 1_000_000 },
      { id: 'p3', company_id: CO, sales_invoice_id: 'si2', paid_at: '2026-11-28T02:00:00Z', amount_sen: 500_000 }, // not confirmed yet: counts all the same (chew, 17 Nov 2026)
    ],
    acc_official_receipts: [
      { company_id: CO, payment_source: 'SIPAY', payment_id: 'p1', status: 'FORMAL' },
      { company_id: CO, payment_source: 'SIPAY', payment_id: 'p2', status: 'FORMAL' },
    ],
    purchase_orders: [
      { id: 'po1', company_id: CO, supplier_id: 's1', project_id: 7, status: 'SUBMITTED', total_sen: 3_000_000, po_date: '2026-11-05' },
      { id: 'po2', company_id: CO, supplier_id: 's1', project_id: 7, status: 'SUBMITTED', total_sen: 9_000_000, po_date: '2026-12-05' },  // after the date
    ],
    purchase_invoices: [
      { id: 'pi1', company_id: CO, purchase_order_id: 'po1', status: 'POSTED', total_sen: 2_000_000, paid_sen: 2_000_000, invoice_date: '2026-11-08' },
      { id: 'pi2', company_id: CO, purchase_order_id: 'po1', status: 'DRAFT', total_sen: 300_000, paid_sen: 0, invoice_date: '2026-11-09' },  // a draft is not owed
    ],
    /* pi1: 5,000 paid on 10 Nov; the rest on 3 Dec (after the date, so still owed as at 30 Nov). */
    pv_allocations: [
      { company_id: CO, pv_id: 'pv1', pi_id: 'pi1', ap_invoice_id: null, amount_sen: 500_000, applied_sen: 500_000 },
      { company_id: CO, pv_id: 'pv2', pi_id: 'pi1', ap_invoice_id: null, amount_sen: 1_500_000, applied_sen: 1_500_000 },
    ],
    payment_vouchers: [
      { id: 'pv1', company_id: CO, status: 'POSTED', voucher_date: '2026-11-10' },
      { id: 'pv2', company_id: CO, status: 'POSTED', voucher_date: '2026-12-03' },
    ],
    ap_invoice_lines: [{ company_id: CO, invoice_id: 'ap1', project_id: 7, amount_sen: 400_000 }, { company_id: CO, invoice_id: 'ap1', project_id: 9, amount_sen: 600_000 }],
    ap_invoices: [{ id: 'ap1', company_id: CO, supplier_id: 's2', status: 'POSTED', total_sen: 1_000_000, paid_sen: 0, invoice_date: '2026-11-12' }],
    reno_contract_credits: [], acc_credit_notes: [],
    ...over,
  }));
}

describe('renovation project status rows', () => {
  it('a row has the SOP 4.2.3 numbers for the example contract', async () => {
    const [r] = await renoProjectRows(world(), CO, '2026-11-30');
    expect(r).toMatchObject({
      soDocNo: SO, projectName: 'SKYLINE D-25-13', customerCode: '301-M002', customerName: 'MS LEE', salesperson: 'ALEX',
      brand: 'The Conts', kind: 'RENOVATION', status: 'RENO_IN_PROGRESS', stage: 'CARPENTRY', handoverDate: '2026-11-25', delayed: true,
      contractSen: 10_000_000, voSen: 1_000_000, revisedContractSen: 11_000_000,
      receivedSen: 2_500_000, outstandingSen: 8_500_000, collectedBp: 2273,
      nextInstalment: { seq: 3, label: 'Handover', amountSen: 6_000_000, trigger: 'manual' },
      invoicedSen: 5_000_000, advanceLeftSen: 6_000_000,
      expectedCostSen: 7_100_000, costSpentSen: 5_550_000, completionBp: 7817, earnedSen: 8_598_592, differenceSen: -3_598_592,
      orderedNotBilledSen: 1_000_000, remainingCostSen: 1_550_000, owedToSuppliersSen: 1_900_000,
      overBudget: false, lossExpected: false, goliveCostMissing: false,
      expectedGpBp: 3545, gpToDateBp: -1100,
    });
  });

  it('a PO petty cash paid is not waiting for a bill; one on a rejected receipt still is (finance, 14 Dec 2026)', async () => {
    const w = world();
    w.tables.purchase_orders.push({ id: 'po3', company_id: CO, supplier_id: 's1', project_id: 7, status: 'SUBMITTED', total_sen: 50_000, po_date: '2026-11-20' });
    w.tables.purchase_orders.push({ id: 'po4', company_id: CO, supplier_id: 's1', project_id: 7, status: 'SUBMITTED', total_sen: 20_000, po_date: '2026-11-21' });
    w.tables.staff_receipts = [
      { id: 'r1', company_id: CO, purchase_order_id: 'po3', amount_sen: 50_000, status: 'CHECKED' },
      { id: 'r2', company_id: CO, purchase_order_id: 'po4', amount_sen: 20_000, status: 'REJECTED' },
    ];
    expect((await renoProjectRows(w, CO, '2026-11-30'))[0]!.orderedNotBilledSen).toBe(1_000_000 + 20_000);
  });

  it('a PO for several projects counts on each only what it buys there (chew, 16 Dec 2026)', async () => {
    const w = world();
    const line = (id: string, po: string, project: number | null, sen: number): Row => ({ id, company_id: CO, purchase_order_id: po, line_no: 1, project_id: project, line_total_sen: sen });
    w.tables.purchase_orders.push({ id: 'po5', company_id: CO, supplier_id: 's1', project_id: 9, status: 'SUBMITTED', total_sen: 60_000, po_date: '2026-11-20' });
    /* po1 is on the project itself, yet three quarters of it is for another: of the RM 10,000 not billed and the RM 15,000 owed, a quarter. */
    w.tables.purchase_order_items = [line('a', 'po1', null, 750_000), line('b', 'po1', 9, 2_250_000), line('c', 'po5', 7, 20_000), line('d', 'po5', null, 40_000)];
    const [r] = await renoProjectRows(w, CO, '2026-11-30');
    expect(r).toMatchObject({ orderedNotBilledSen: 250_000 + 20_000, owedToSuppliersSen: 375_000 + 400_000 });
    /* A claim that pays several POs names po5 on its line: RM 450 of RM 600 paid leaves RM 150, a third of it here. */
    w.tables.staff_receipts = [{ id: 'r1', company_id: CO, purchase_order_id: null, amount_sen: 99_000, status: 'CHECKED' }];
    w.tables.staff_receipt_lines = [{ id: 'l1', receipt_id: 'r1', purchase_order_id: 'po5', amount_sen: 45_000 }];
    expect((await renoProjectRows(w, CO, '2026-11-30'))[0].orderedNotBilledSen).toBe(250_000 + 5_000);
  });

  describe('ordered, not billed: what the books hold from the same supplier on the project is off (19 Dec 2026)', () => {
    const at = async (w: ReturnType<typeof world>) => (await renoProjectRows(w, CO, '2026-11-30'))[0]!.orderedNotBilledSen;
    /** RM 5,000 more ordered from a painter, on top of the RM 10,000 po1 still waits for. */
    const painting = (over: Row = {}): Row => ({ id: 'po6', company_id: CO, supplier_id: 's3', project_id: 7, status: 'SUBMITTED', total_sen: 500_000, po_date: '2026-11-20',
      supplier: { code: '400-M001', name: 'ALI (X0000001) (PAINTING)' }, ...over });
    const bill = (w: ReturnType<typeof world>, id: string, over: Row, sen: number, project = 7) => {
      w.tables.ap_invoices.push({ id, company_id: CO, supplier_id: 's3', status: 'POSTED', total_sen: sen, invoice_date: '2026-11-15', ...over });
      w.tables.ap_invoice_lines.push({ company_id: CO, invoice_id: id, project_id: project, amount_sen: sen });
    };

    it('a bill from the supplier, named on no PO and dated before it or after', async () => {
      const w = world();
      w.tables.purchase_orders.push(painting());
      expect(await at(w)).toBe(1_000_000 + 500_000);
      bill(w, 'deposit', {}, 200_000);
      expect(await at(w)).toBe(1_000_000 + 300_000);
      bill(w, 'balance', { invoice_date: '2026-11-28' }, 300_000);
      expect(await at(w)).toBe(1_000_000);
    });

    it('not a draft, a cancelled or a later bill, another supplier\'s, or one on another project', async () => {
      const w = world();
      w.tables.purchase_orders.push(painting());
      bill(w, 'draft', { status: 'DRAFT' }, 500_000);
      bill(w, 'cancelled', { status: 'CANCELLED' }, 500_000);
      bill(w, 'later', { invoice_date: '2026-12-01' }, 500_000);
      bill(w, 'other-supplier', { supplier_id: 's4' }, 500_000);
      bill(w, 'other-project', {}, 500_000, 9);
      expect(await at(w)).toBe(1_000_000 + 500_000);
    });

    it('a supplier who billed more than was ordered covers nobody else\'s PO', async () => {
      const w = world();
      w.tables.purchase_orders.push(painting());
      bill(w, 'over', {}, 900_000);
      expect(await at(w)).toBe(1_000_000);
    });

    it('a voucher that paid the supplier with no bill: by the supplier on it, on its request, or by the payee\'s name', async () => {
      const w = world();
      w.tables.purchase_orders.push(painting());
      w.tables.payment_requests = [{ id: 'rq', company_id: CO, supplier_id: 's3' }];
      w.tables.payment_voucher_lines = [];
      const pay = (id: string, over: Row, line: Row = {}) => {
        w.tables.payment_vouchers.push({ id, company_id: CO, status: 'POSTED', voucher_date: '2026-11-20', payee_name: 'BALA', ...over });
        w.tables.payment_voucher_lines.push({ id, company_id: CO, pv_id: id, project_id: 7, debit_account_code: '620-0010', amount_sen: 100_000, ...line });
      };
      pay('supplier', { supplier_id: 's3' });
      pay('request', { payment_request_id: 'rq' });
      pay('line-request', {}, { payment_request_id: 'rq' });
      pay('name', { payee_name: 'Ali (X0000001)' });
      expect(await at(w)).toBe(1_000_000 + 100_000);

      /* None of these is the painter's cost in the books by the date. */
      pay('someone-else', {});
      pay('no-name', { payee_name: '(PAID ON BEHALF)' });
      pay('draft', { supplier_id: 's3', status: 'DRAFT' });
      pay('later', { supplier_id: 's3', voucher_date: '2026-12-01' });
      pay('claim', { supplier_id: 's3', staff_receipt_id: 'r1' });
      pay('claim-line', { supplier_id: 's3' }, { staff_receipt_id: 'r1' });
      pay('pays-a-bill', { supplier_id: 's3' }, { debit_account_code: '400-0000' });
      pay('other-project', { supplier_id: 's3' }, { project_id: 9 });
      expect(await at(w)).toBe(1_000_000 + 100_000);
    });

    it('a payee\'s name two suppliers share says nothing', async () => {
      const w = world();
      w.tables.purchase_orders.push(painting(), painting({ id: 'po7', supplier_id: 's5', total_sen: 200_000, supplier: { code: '400-M002', name: 'ALI (TILING)' } }));
      w.tables.payment_vouchers.push({ id: 'pv9', company_id: CO, status: 'POSTED', voucher_date: '2026-11-20', payee_name: 'ALI' });
      w.tables.payment_voucher_lines = [{ id: 'vl9', company_id: CO, pv_id: 'pv9', project_id: 7, debit_account_code: '620-0010', amount_sen: 200_000 }];
      expect(await at(w)).toBe(1_000_000 + 500_000 + 200_000);
    });
  });

  it('a cancelled instalment invoice billed nothing: the next instalment is that one again at its own amount', async () => {
    /* RM 100,000 on 15/50/30/5; instalment 1 invoiced at RM 15,000, then cancelled. */
    const w = world({
      mfg_sales_order_items: [{ id: 'a', doc_no: SO, company_id: CO, item_code: 'RN-X', total_sen: 10_000_000, line_cost_sen: 6_500_000, cancelled: false, created_at: '2026-11-03T03:00:00Z' }],
      reno_doc_instalments: [
        { so_doc_no: SO, seq: 1, label: 'Deposit', pct_bp: 1500, trigger: 'manual' },
        { so_doc_no: SO, seq: 2, label: 'Carpentry', pct_bp: 5000, trigger: 'manual' },
        { so_doc_no: SO, seq: 3, label: 'Fitting', pct_bp: 3000, trigger: 'manual' },
        { so_doc_no: SO, seq: 4, label: 'Handover', pct_bp: 500, trigger: 'manual' },
      ],
      reno_instalment_bills: [{ so_doc_no: SO, seq: 1, kind: 'INVOICE', amount_sen: 1_500_000, invoice_date: '2026-11-03', sales_invoice_id: 'si1' }],
      sales_invoices: [{ id: 'si1', company_id: CO, so_doc_no: SO, invoice_date: '2026-11-03', total_sen: 1_500_000, status: 'CANCELLED' }],
      sales_invoice_payments: [],
    });
    const [r] = await renoProjectRows(w, CO, '2026-11-30');
    expect(r).toMatchObject({ invoicedSen: 0, nextInstalment: { seq: 1, label: 'Deposit', amountSen: 1_500_000, trigger: 'manual' }, gapsByInvoiceDays: [null, null, null] });
  });

  it('a last instalment given back by credit note is billed; once that note is cancelled it is due again', async () => {
    /* RM 50,000 invoiced, then a VO takes the contract down to RM 40,000: the last instalment gives RM 10,000 back. */
    const w = (status: string) => world({
      mfg_sales_order_items: world().tables.mfg_sales_order_items.map((i) => (i.id === 'vo' ? { ...i, total_sen: -6_000_000 } : i)),
      reno_instalment_bills: [...world().tables.reno_instalment_bills,
        { so_doc_no: SO, seq: 3, kind: 'CREDIT_NOTE', amount_sen: -1_000_000, invoice_date: '2026-11-25', sales_invoice_id: null, credit_note_id: 'cn3' }],
      acc_credit_notes: [{ id: 'cn3', company_id: CO, note_date: '2026-11-25', status }],
    });
    expect((await renoProjectRows(w('POSTED'), CO, '2026-11-30'))[0]).toMatchObject({ invoicedSen: 4_000_000, nextInstalment: null });
    expect((await renoProjectRows(w('CANCELLED'), CO, '2026-11-30'))[0]).toMatchObject({ invoicedSen: 5_000_000, nextInstalment: { seq: 3, amountSen: -1_000_000 } });
  });

  it('work ahead of money is flagged at 20 points', async () => {
    const [r] = await renoProjectRows(world(), CO, '2026-11-30');
    expect(r!.workAheadOfMoney).toBe(true); // 78.2% done, 18.2% collected
    const paid = world({ acc_official_receipts: [
      { company_id: CO, payment_source: 'SIPAY', payment_id: 'p1', status: 'FORMAL' }, { company_id: CO, payment_source: 'SIPAY', payment_id: 'p2', status: 'FORMAL' },
      { company_id: CO, payment_source: 'SIPAY', payment_id: 'p3', status: 'FORMAL' },
    ], sales_invoice_payments: [
      { id: 'p1', company_id: CO, sales_invoice_id: 'si1', paid_at: '2026-11-05T02:00:00Z', amount_sen: 1_000_000 },
      { id: 'p2', company_id: CO, sales_invoice_id: 'si2', paid_at: '2026-11-25T02:00:00Z', amount_sen: 4_000_000 },
      { id: 'p3', company_id: CO, sales_invoice_id: 'si2', paid_at: '2026-11-28T02:00:00Z', amount_sen: 2_000_000 },
    ] });
    expect((await renoProjectRows(paid, CO, '2026-11-30'))[0]!.workAheadOfMoney).toBe(false); // 63.6% collected
  });

  it('gaps by invoice and by payment', async () => {
    const [r] = await renoProjectRows(world(), CO, '2026-11-30');
    expect(r!.gapsByInvoiceDays).toEqual([10, null, null]);
    /* Instalment 1 was covered on 5 Nov; instalment 2 (cumulative 50,000) is not covered yet. */
    expect(r!.gapsByPaymentDays).toEqual([null, null, null]);
  });

  it('old contract without baseline is flagged', async () => {
    const old = world({ reno_so_contracts: [{ ...world().tables.reno_so_contracts[0], doc_date: '2026-08-01', golive_cost_sen: null }] });
    expect((await renoProjectRows(old, CO, '2026-11-30'))[0]!.goliveCostMissing).toBe(true);
  });

  it("another company's contracts are not listed", async () => {
    expect(await renoProjectRows(world(), 9, '2026-11-30')).toEqual([]);
  });
});

describe('GET /reno-projects', () => {
  it('answers the rows as at the date; a bad date is refused', async () => {
    const { Hono } = await import('hono');
    const { renoProjectsHandler } = await import('./reno-projects');
    const a = new Hono();
    a.use('*', async (c, next) => { c.set('supabase' as never, world() as never); c.set('companyId' as never, CO as never); await next(); });
    a.get('/reno-projects', renoProjectsHandler as never);
    const ok = await a.request('/reno-projects?asOf=2026-11-30');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ asOf: '2026-11-30', rows: [{ soDocNo: SO }] });
    expect((await a.request('/reno-projects?asOf=30/11/2026')).status).toBe(400);
  });
});

/* The close-out check on a handed-over project (SOP 4.2.2; plan 2026-11-02-renovation-close-out Task 3). */
describe('close-out', () => {
  const handedOver = (extraJes: Row[] = [], extraLines: Row[] = []) => {
    const w = world();
    w.tables.projects[0]!.handed_over_at = '2026-11-28T04:00:00Z';
    w.tables.journal_entries.push(...extraJes);
    w.tables.journal_entry_lines.push(...extraLines);
    return w;
  };
  const dep = (id: string, je: string, dr: number, cr: number) => ({ id, company_id: CO, journal_entry_id: je, account_code: '330-0040', debit_sen: dr, credit_sen: cr, project_id: 7 });

  it('is null before handover', async () => {
    expect((await renoProjectRows(world(), CO, '2026-11-30'))[0]!.closeOut).toBeNull();
  });

  it('a deposit paid, part returned and the rest kept as cost clears; without the journal it shows', async () => {
    const jes = [
      { id: 'dp', company_id: CO, entry_date: '2026-11-04', posted: true },
      { id: 'dr', company_id: CO, entry_date: '2026-11-29', posted: true },
      { id: 'dk', company_id: CO, entry_date: '2026-11-29', posted: true },
    ];
    const paidAndPart = [dep('d1', 'dp', 100_000, 0), dep('d2', 'dr', 0, 80_000)];
    const open = (await renoProjectRows(handedOver(jes.slice(0, 2), paidAndPart), CO, '2026-11-30'))[0]!.closeOut!;
    expect(open.checks.find((c) => c.key === 'deposit')).toEqual({ key: 'deposit', ok: false, text: 'RM 200.00 deposit not returned' });
    const cleared = (await renoProjectRows(handedOver(jes, [...paidAndPart, dep('d3', 'dk', 0, 20_000)]), CO, '2026-11-30'))[0]!.closeOut!;
    expect(cleared.checks.find((c) => c.key === 'deposit')!.ok).toBe(true);
  });

  it('says what is still open on the example contract', async () => {
    const r = (await renoProjectRows(handedOver(), CO, '2026-11-30'))[0]!.closeOut!;
    expect(r.closed).toBe(false);
    expect(r.checks.map((c) => c.ok)).toEqual([false, false, true, false]);
    expect(r.checks[0]!.text).toContain('not yet received');
  });

  it('a contract signed before go-live: the deposit is unknown until the opening deposits are in', async () => {
    const w = handedOver();
    w.tables.reno_so_contracts[0]!.doc_date = '2026-08-01';
    expect((await renoProjectRows(w, CO, '2026-11-30'))[0]!.closeOut!.checks[2]!.ok).toBeNull();
    w.tables.journal_entries.push({ id: 'od', company_id: CO, source_type: 'OPENING_DEPOSITS', entry_date: '2026-10-31', posted: true });
    expect((await renoProjectRows(w, CO, '2026-11-30'))[0]!.closeOut!.checks[2]!.ok).toBe(true);
  });
});

/* Review fixes (2 Nov 2026): a contract signed before go-live counts what AutoCount collected, its opening invoices'
   payments, and its AutoCount billing; a deposit is known when the opening balances carry none on 330-0040. */
describe('close-out of a contract signed before go-live', () => {
  const old = () => {
    const w = world();
    w.tables.projects[0]!.handed_over_at = '2026-11-28T04:00:00Z';
    Object.assign(w.tables.reno_so_contracts[0]!, { doc_date: '2026-08-01', billed_before_golive_sen: 5_000_000 });
    /* AutoCount invoiced RM 50,000; RM 10,000 of it was still open at go-live: an opening invoice of the project's customer. */
    w.tables.sales_invoices.push({ id: 'op1', company_id: CO, so_doc_no: null, debtor_code: '301-M002', opening_balance: true, invoice_date: '2026-09-30', total_sen: 1_000_000, status: 'SENT' });
    w.tables.sales_invoice_payments.push({ id: 'p9', company_id: CO, sales_invoice_id: 'op1', paid_at: '2026-11-15T02:00:00Z', amount_sen: 1_000_000 });
    w.tables.acc_official_receipts.push({ company_id: CO, payment_source: 'SIPAY', payment_id: 'p9', status: 'FORMAL' });
    return w;
  };

  it('a contract AutoCount carried counts the ERP\'s payments on top, before go-live too (chew, 23 Nov 2026)', async () => {
    const w = old();
    w.tables.acc_company_settings[0]!.documents_cutover_date = '2026-11-20';
    w.tables.reno_so_contracts[0]!.golive_contract_sen = 5_000_000;
    const r = (await renoProjectRows(w, CO, '2026-11-30'))[0]!;
    /* RM 50,000 seeded less RM 10,000 open = RM 40,000 by go-live (21 Nov); every payment recorded in the ERP on top:
       RM 10,000 on 5 Nov, RM 10,000 on the opening invoice on 15 Nov, then RM 10,000 + RM 5,000 after go-live. */
    expect(r.receivedSen).toBe(7_500_000);
  });

  it('counts AutoCount collection and the opening invoice paid since', async () => {
    const r = (await renoProjectRows(old(), CO, '2026-11-30'))[0]!;
    /* RM 40,000 before go-live + RM 10,000 on the opening invoice + RM 25,000 recorded since on the new invoices. */
    expect(r.receivedSen).toBe(7_500_000);
  });

  it('a deposit is known when the opening balances carry none on 330-0040', async () => {
    const w = old();
    expect((await renoProjectRows(w, CO, '2026-11-30'))[0]!.closeOut!.checks[2]!.ok).toBeNull();
    w.tables.journal_entries.push({ id: 'op', company_id: CO, source_type: 'OPENING', entry_date: '2026-10-31', posted: true });
    w.tables.journal_entry_lines.push({ id: 'o1', company_id: CO, journal_entry_id: 'op', account_code: '310-0001', debit_sen: 100, credit_sen: 0 });
    expect((await renoProjectRows(w, CO, '2026-11-30'))[0]!.closeOut!.checks[2]!.ok).toBe(true);
  });
});

/* What AutoCount had taken of a contract before go-live (acc/reno-paid-before-golive billedBeforeGoLiveOf; 21 Dec 2026).
   A contract whose figure is blank, one AutoCount had finished, showed 0.00 invoiced, no GP to date, "not yet invoiced"
   on Close-out and its first instalment as the next to bill. The sales order page counts the whole of it. */
describe('a contract AutoCount had billed before go-live', () => {
  /** RM 100,000 on 10/40/50, signed before go-live, RM 65,500 spent, nothing invoiced here. */
  const carried = (contract: Row, over: Record<string, Row[]> = {}) => {
    const t = world().tables;
    return world({
      reno_so_contracts: [{ ...t.reno_so_contracts[0], doc_date: '2026-08-01', golive_contract_sen: 10_000_000, billed_before_golive_sen: null, golive_cost_sen: 1_000_000, ...contract }],
      mfg_sales_order_items: [{ ...t.mfg_sales_order_items[0], created_at: '2026-08-01T03:00:00Z' }],
      reno_instalment_bills: [], sales_invoices: [], sales_invoice_payments: [],
      ...over,
    });
  };
  const row = async (w: ReturnType<typeof world>, asOf = '2026-11-30') => (await renoProjectRows(w, CO, asOf))[0]!;
  const nextOf = async (w: ReturnType<typeof world>, asOf?: string) => { const n = (await row(w, asOf)).nextInstalment; return n && [n.seq, n.amountSen]; };
  const vo = (total: number, on: string): Row => ({ id: 'vo', doc_no: SO, company_id: CO, item_code: 'RN-VO', total_sen: total, line_cost_sen: 0, cancelled: false, created_at: `${on}T03:00:00Z` });

  it('blank: the whole contract is invoiced, its GP to date shows, and nothing is left to bill', async () => {
    expect(await row(carried({}))).toMatchObject({ invoicedSen: 10_000_000, nextInstalment: null, gpToDateBp: 3450 });
  });

  it('blank and handed over: Close-out says it is invoiced', async () => {
    const w = carried({});
    w.tables.projects[0]!.handed_over_at = '2026-11-28T04:00:00Z';
    expect((await row(w)).closeOut!.checks.find((c) => c.key === 'billed')).toEqual({ key: 'billed', ok: true, text: 'Done' });
  });

  it('a figure given covers the instalments it reaches: the next one bills what is left of it', async () => {
    const cases: Array<[number, [number, number] | null]> = [
      [0, [1, 1_000_000]],            // none of it: from the start
      [1_000_000, [2, 4_000_000]],    // the 1st, to the sen
      [2_500_000, [2, 2_500_000]],    // part of the 2nd: the rest of the 2nd
      [5_000_000, [3, 5_000_000]],    // the 1st and the 2nd
      [10_000_000, null],
    ];
    for (const [sen, want] of cases) expect(await nextOf(carried({ billed_before_golive_sen: sen }))).toEqual(want);
  });

  it('a VO after go-live on a finished contract is all that is left to bill, from its own day', async () => {
    const w = () => carried({}, { mfg_sales_order_items: [...carried({}).tables.mfg_sales_order_items, vo(1_000_000, '2026-11-20')] });
    expect(await nextOf(w(), '2026-11-19')).toBeNull();
    expect(await nextOf(w())).toEqual([3, 1_000_000]);
    expect(await row(w())).toMatchObject({ invoicedSen: 10_000_000, revisedContractSen: 11_000_000 });
  });

  it('carries on from the invoices issued here; one cancelled is due again', async () => {
    const billed = (status: string) => carried({ billed_before_golive_sen: 1_000_000 }, {
      reno_instalment_bills: [{ so_doc_no: SO, seq: 2, kind: 'INVOICE', amount_sen: 4_000_000, invoice_date: '2026-11-13', sales_invoice_id: 'si2' }],
      sales_invoices: [{ id: 'si2', company_id: CO, so_doc_no: SO, invoice_date: '2026-11-13', total_sen: 4_000_000, status }],
    });
    expect(await nextOf(billed('SENT'))).toEqual([3, 5_000_000]);
    expect(await nextOf(billed('CANCELLED'))).toEqual([2, 4_000_000]);
  });

  it('a credit note comes off what counts as billed', async () => {
    const w = carried({ billed_before_golive_sen: 1_000_000 }, {
      mfg_sales_order_items: [...carried({}).tables.mfg_sales_order_items, { ...vo(-200_000, '2026-11-24'), item_code: 'RENO-CREDIT' }],
      reno_contract_credits: [{ so_doc_no: SO, credit_note_id: 'cn1', amount_sen: 200_000 }],
      acc_credit_notes: [{ id: 'cn1', company_id: CO, note_date: '2026-11-24', status: 'POSTED' }],
    });
    /* Half of RM 98,000 is due by the 2nd: RM 49,000 less the RM 8,000 still billed. */
    expect(await nextOf(w)).toEqual([2, 4_100_000]);
  });

  it('is the sales order page\'s next instalment, whatever was billed where', async () => {
    const schedule = world().tables.reno_doc_instalments.map((i) => ({ id: `i${i.seq}`, seq: i.seq, label: i.label, pctBp: i.pct_bp, description: '', stageCode: null, trigger: i.trigger }));
    const amounts: Record<number, number> = { 1: 1_000_000, 2: 4_000_000, 3: 5_000_000 };
    for (const before of [null, 0, 600_000, 1_000_000, 2_500_000, 5_000_000, 9_999_999, 10_000_000]) {
      for (const here of [[], [1], [2], [1, 2], [2, 3]]) {
        for (const change of [0, 1_000_000, -1_000_000]) {
          const contract = { golive_contract_sen: 10_000_000, billed_before_golive_sen: before };
          const w = carried(contract, {
            mfg_sales_order_items: [...carried({}).tables.mfg_sales_order_items, vo(change, '2026-11-20')],
            reno_instalment_bills: here.map((seq) => ({ so_doc_no: SO, seq, kind: 'INVOICE', amount_sen: amounts[seq], invoice_date: '2026-11-13', sales_invoice_id: `si${seq}` })),
            sales_invoices: here.map((seq) => ({ id: `si${seq}`, company_id: CO, so_doc_no: SO, invoice_date: '2026-11-13', total_sen: amounts[seq], status: 'SENT' })),
          });
          const view = assembleView(SO, 'RENO_CONFIRMED', null, 10_000_000 + change, schedule, here.map((seq) => ({
            instalment_id: `i${seq}`, seq, kind: 'INVOICE' as const, amount_sen: amounts[seq]!, invoice_date: '2026-11-13', invoice_number: null, sales_invoice_id: `si${seq}`,
            note_number: null, credit_note_id: null, paid_sen: 0, si_status: 'SENT', cn_status: null,
          })), 0, [], billedBeforeGoLiveOf(contract));
          const r = await row(w);
          const want = view.nextSeq == null ? null : [view.nextSeq, view.instalments.find((i) => i.seq === view.nextSeq)!.amountSen];
          expect([before, here, change, r.nextInstalment && [r.nextInstalment.seq, r.nextInstalment.amountSen], r.invoicedSen]).toEqual([before, here, change, want, view.billedSen]);
        }
      }
    }
  });
});
