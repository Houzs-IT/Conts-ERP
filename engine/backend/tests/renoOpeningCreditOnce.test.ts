/* Money a renovation customer paid ahead in AutoCount counts once (chew, 21 Dec 2026). The ERP holds it twice: as the
   customer's opening credit, and as Received on the contract AutoCount had (paid before go-live). Pinned:
     • a new bill spends none of what the contracts count already, so the contract's Received does not move, and neither
       the order page nor the New Sales Order form offers it;
     • credit from elsewhere (a paid invoice that was cancelled) is still spent, and so is an opening credit no contract
       counts;
     • that money, beyond what AutoCount had billed, pays the instalments billed here, the oldest first: on the invoice,
       the list, the status, and the invoice a receipt names;
     • where the customer still owed part of what AutoCount had billed, money taken on the order pays that first;
     • a read that fails spends nothing and answers "not known", never "nothing was paid". */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { applyCustomerCreditToSi, getCustomerCreditBalance } from '../src/scm/lib/customer-credits';
import { readOrderDepositForInvoice, recomputeSiPaid, recomputeSiPaidForOrder, stampOrderDeposit } from '../src/scm/lib/si-order-deposit';
import { renoInvoiceForPayment } from '../src/acc/receipt-invoice';
import { goLiveMoneyOf } from '../src/acc/reno-paid-before-golive';

const CO = 1;
const SO = 'TC-SO-2609-900';
const WHO = '301-T900';
const RM = (n: number): number => Math.round(n * 100);
const RPC = 'apply_customer_credit_to_si';

/* A contract of RM 10,000 on 10/50/30/10 that AutoCount booked whole: 1,000 of it taken to income there, 9,500 paid. The
   customer's opening invoice is the whole contract and its opening credit the 9,500. Payments 2 to 4 are billed here. */
const bill = (seq: number, sen: number): Row => ({
  id: `si-${seq}`, company_id: CO, invoice_number: `TC-SI-2612-90${seq}`, invoice_date: `2026-12-0${seq}`, so_doc_no: SO, debtor_code: WHO,
  status: 'SENT', total_sen: sen, paid_sen: 0, migrated_no_stock: false,
});
function world(over: Record<string, Row[]> = {}, missing: Record<string, string[]> = {}) {
  return fakeSb({
    mfg_sales_orders: [{ doc_no: SO, company_id: CO, so_kind: 'RENOVATION', status: 'RENO_IN_PROGRESS', debtor_code: WHO, so_date: '2026-09-05', local_total_sen: RM(10_000), total_revenue_sen: RM(10_000), deposit_sen: 0 }],
    reno_so_contracts: [{ so_doc_no: SO, company_id: CO, golive_contract_sen: RM(10_000), billed_before_golive_sen: RM(1_000), autocount_received_sen: null }],
    sales_invoices: [
      { id: 'open-1', company_id: CO, invoice_number: 'OPEN-1', invoice_date: '2026-11-16', so_doc_no: null, debtor_code: WHO, opening_balance: true, status: 'SENT', total_sen: RM(10_000), paid_sen: 0, migrated_no_stock: false },
      bill(2, RM(5_000)), bill(3, RM(3_000)), bill(4, RM(1_000)),
    ],
    customer_credits: [{ id: 'cr-1', company_id: CO, debtor_code: WHO, amount_sen: RM(9_500), source_type: 'OPENING' }],
    reno_instalment_bills: [2, 3, 4].map((seq) => ({ so_doc_no: SO, seq, kind: 'INVOICE', sales_invoice_id: `si-${seq}`, invoice_number: `TC-SI-2612-90${seq}` })),
    sales_invoice_payments: [], mfg_sales_order_payments: [], acc_official_receipts: [], acc_credit_notes: [], acc_credit_note_allocations: [],
    ...over,
  }, missing);
}
type Sb = ReturnType<typeof world>;
const spend = (sb: Sb, seq = 2, due = RM(5_000)) => applyCustomerCreditToSi(sb, { debtorCode: WHO, siId: `si-${seq}`, siNumber: `TC-SI-2612-90${seq}`, remainingDueSen: due });
const list = async (sb: Sb): Promise<Row> => {
  const rows = sb.tables.sales_invoices.map((r) => ({ ...r }));
  await stampOrderDeposit(sb, rows, CO);
  return Object.fromEntries(rows.map((r) => [r.id, r.so_deposit_applied_sen]));
};
const onInvoice = async (sb: Sb, id: string) => {
  const r = await readOrderDepositForInvoice(sb, { id, so_doc_no: SO, company_id: CO });
  return r.ok ? r.deposit : r;
};

describe('an opening credit the contract counts as paid', () => {
  test('is not offered and not spent: no payment, no ledger row', async () => {
    const sb = world();
    expect(await getCustomerCreditBalance(sb, WHO, CO)).toBe(0);
    expect(await spend(sb)).toEqual({ applied: 0, reason: 'no_balance' });
    expect(sb.tables.sales_invoice_payments).toHaveLength(0);
    expect(sb.tables.customer_credits).toHaveLength(1);
    expect(sb.rpcCalls).toHaveLength(0);
  });

  test("a cancelled invoice's money is still spent, and only that", async () => {
    const refund: Row = { id: 'cr-2', company_id: CO, debtor_code: WHO, amount_sen: RM(700), source_type: 'SI_CANCEL_REFUND', source_doc_no: 'TC-SI-2612-899' };
    const sb = world();
    sb.tables.customer_credits.push({ ...refund });
    expect(await getCustomerCreditBalance(sb, WHO, CO)).toBe(RM(700));
    expect(await spend(sb)).toEqual({ applied: RM(700) });
    expect(sb.tables.sales_invoice_payments).toMatchObject([{ sales_invoice_id: 'si-2', method: 'credit', amount_sen: RM(700) }]);
    expect(await getCustomerCreditBalance(sb, WHO, CO)).toBe(0);

    /* The database's own function sums the whole ledger: it is asked for no more than that. */
    const atomic = world();
    atomic.tables.customer_credits.push({ ...refund });
    atomic.rpcHandlers[RPC] = (a) => [{ applied_sen: a.p_remaining_due_sen, reason: null }];
    expect(await spend(atomic)).toEqual({ applied: RM(700) });
  });

  test('what no contract counts is spent as before', async () => {
    /* No contract AutoCount had; a contract that was cancelled; and paid ahead beyond the whole contract. */
    const none = world({ reno_so_contracts: [] });
    expect(await getCustomerCreditBalance(none, WHO, CO)).toBe(RM(9_500));
    expect(await spend(none)).toEqual({ applied: RM(5_000) });
    const cancelled = world();
    cancelled.tables.mfg_sales_orders[0].status = 'CANCELLED';
    expect(await getCustomerCreditBalance(cancelled, WHO, CO)).toBe(RM(9_500));
    const beyond = world({ customer_credits: [{ company_id: CO, debtor_code: WHO, amount_sen: RM(10_300), source_type: 'OPENING' }] });
    expect(await getCustomerCreditBalance(beyond, WHO, CO)).toBe(RM(300));
  });

  test("paid beside AutoCount's own collection of the contract, or more than the contract now is: spent as before", async () => {
    /* 10,000 collected on the contract's invoices, and 2,000 paid ahead of anything. */
    const beside = world({ customer_credits: [{ company_id: CO, debtor_code: WHO, amount_sen: RM(2_000), source_type: 'OPENING' }] });
    beside.tables.reno_so_contracts[0].autocount_received_sen = RM(10_000);
    beside.tables.sales_invoices = beside.tables.sales_invoices.filter((r) => r.id !== 'open-1');
    expect(await getCustomerCreditBalance(beside, WHO, CO)).toBe(RM(2_000));
    expect(await list(beside)).toEqual({ 'si-2': RM(5_000), 'si-3': RM(3_000), 'si-4': RM(1_000) });
    /* A VO took 2,500 off: the contract counts 7,500 of the 9,500. */
    const less = world();
    less.tables.mfg_sales_orders[0].local_total_sen = RM(7_500);
    expect(await getCustomerCreditBalance(less, WHO, CO)).toBe(RM(2_000));
    expect(await onInvoice(less, 'si-2')).toMatchObject({ order_collected_sen: RM(6_500), autocount_sen: RM(6_500) });
  });

  test('whatever was paid there, the contract and the credit still offered hold it once between them', async () => {
    for (const owed of [0, 4_000, 10_000]) for (const ahead of [500, 4_000, 12_000]) {
      const onInvoices = 10_000 - owed;
      /* The contract as it was booked, with a VO since, with work taken off since; and AutoCount's own collection given,
         the money paid ahead in it or not. */
      for (const [contract, collected] of [[10_000, null], [12_000, null], [Math.max(onInvoices, 7_000), null], [10_000, onInvoices + ahead], [10_000, onInvoices]] as const) {
        const sb = world({ customer_credits: [{ company_id: CO, debtor_code: WHO, amount_sen: RM(ahead), source_type: 'OPENING' }] });
        sb.tables.mfg_sales_orders[0].local_total_sen = RM(contract);
        sb.tables.sales_invoices[0].total_sen = RM(owed);
        sb.tables.reno_so_contracts[0].autocount_received_sen = collected === null ? null : RM(collected);
        const counted = (await goLiveMoneyOf(sb, CO, [SO])).get(SO)?.paidSen ?? 0;
        expect({ owed, ahead, contract, collected, sen: counted + await getCustomerCreditBalance(sb, WHO, CO) }).toEqual({ owed, ahead, contract, collected, sen: RM(onInvoices + ahead) });
      }
    }
  });

  test("another company's contract says nothing of this company's credit", async () => {
    const sb = world();
    sb.tables.mfg_sales_orders[0].company_id = 2;
    expect(await getCustomerCreditBalance(sb, WHO, CO)).toBe(RM(9_500));
  });

  test('a read that fails spends nothing', async () => {
    const sb = world({}, { reno_so_contracts: ['golive_contract_sen'] });
    expect((await spend(sb)).reason).toMatch(/^credit_read_failed/);
    expect(sb.tables.sales_invoice_payments).toHaveLength(0);
    await expect(getCustomerCreditBalance(sb, WHO, CO)).rejects.toThrow(/contracts/);
  });
});

describe('what was paid in AutoCount beyond what AutoCount had billed (9,500 less 1,000)', () => {
  test('pays the instalments billed here, the oldest first, on the list and on the invoice', async () => {
    const sb = world();
    expect(await list(sb)).toEqual({ 'open-1': 0, 'si-2': RM(5_000), 'si-3': RM(3_000), 'si-4': RM(500) });
    expect(await onInvoice(sb, 'si-4')).toEqual({ so_doc_no: SO, order_collected_sen: RM(8_500), autocount_sen: RM(8_500), applied_sen: RM(500), transactions: [] });
  });

  test('beside the money taken on the order since', async () => {
    const sb = world({ mfg_sales_order_payments: [{ id: 'p-1', so_doc_no: SO, company_id: CO, paid_at: '2026-12-10', method: 'transfer', amount_sen: RM(500), account_sheet: null, note: null, is_deposit: false }] });
    expect((await list(sb))['si-4']).toBe(RM(1_000));
    expect(await onInvoice(sb, 'si-4')).toMatchObject({ order_collected_sen: RM(9_000), autocount_sen: RM(8_500), applied_sen: RM(1_000), transactions: [{ id: 'p-1' }] });
  });

  test('and says so in the status, with no receipt on the invoice', async () => {
    const sb = world();
    await recomputeSiPaid(sb, 'si-2');
    const of = (id: string) => sb.tables.sales_invoices.find((r) => r.id === id);
    expect(of('si-2')).toMatchObject({ status: 'PAID', paid_sen: 0 });
    expect(of('si-3')).toMatchObject({ status: 'PAID', paid_sen: 0 });
    expect(of('si-4')).toMatchObject({ status: 'PARTIALLY_PAID', paid_sen: 0 });
  });

  test('a cancelled contract gives it back to the customer, so its invoices are not paid by it', async () => {
    const sb = world();
    await recomputeSiPaidForOrder(sb, SO, CO);
    const statuses = () => [2, 3, 4].map((seq) => sb.tables.sales_invoices.find((r) => r.id === `si-${seq}`)?.status);
    expect(statuses()).toEqual(['PAID', 'PAID', 'PARTIALLY_PAID']);
    sb.tables.mfg_sales_orders[0].status = 'CANCELLED';
    await recomputeSiPaidForOrder(sb, SO, CO);
    expect(statuses()).toEqual(['SENT', 'SENT', 'SENT']);
    expect(await getCustomerCreditBalance(sb, WHO, CO)).toBe(RM(9_500));
  });

  test("the customer's next payment is for the first instalment it does not cover", async () => {
    const pays = [{ id: 'p-1', so_doc_no: SO, company_id: CO, method: 'transfer', amount_sen: RM(500), paid_at: '2026-12-10' }];
    expect(await renoInvoiceForPayment(world({ mfg_sales_order_payments: pays }), CO, SO, 'p-1')).toEqual({ ok: true, renovation: true, invoice: { salesInvoiceId: 'si-4', invoiceNo: 'TC-SI-2612-904' } });
    /* Not billed yet: the receipt names the order alone, not an invoice that is paid. */
    const two = world({ mfg_sales_order_payments: pays });
    two.tables.reno_instalment_bills = two.tables.reno_instalment_bills.filter((b) => b.seq !== 4);
    expect(await renoInvoiceForPayment(two, CO, SO, 'p-1')).toMatchObject({ renovation: true, invoice: null });
  });

  test('nothing is left over when AutoCount had billed what was paid, or never had the contract', async () => {
    const billed = world();
    billed.tables.reno_so_contracts[0].billed_before_golive_sen = RM(9_500);
    expect(await list(billed)).toMatchObject({ 'si-2': 0, 'si-3': 0, 'si-4': 0 });
    const here = world({ reno_so_contracts: [], sales_invoices: [bill(2, RM(5_000))], customer_credits: [] });
    expect(await list(here)).toEqual({ 'si-2': 0 });
    expect(await onInvoice(here, 'si-2')).toBeNull();
  });

  test("what AutoCount had billed and was not paid comes first: the last instalment is not paid by that money", async () => {
    /* 9,000 billed there and 6,000 paid; the 4th payment is billed here. */
    const owing = (...paid: number[]): Sb => {
      const sb = world({
        customer_credits: [{ id: 'cr-1', company_id: CO, debtor_code: WHO, amount_sen: RM(6_000), source_type: 'OPENING' }],
        mfg_sales_order_payments: paid.map((sen, i) => ({ id: `p-${i + 1}`, so_doc_no: SO, company_id: CO, method: 'transfer', amount_sen: RM(sen), paid_at: `2026-12-1${i}` })),
        acc_official_receipts: paid.map((sen, i) => ({ company_id: CO, payment_source: 'SOPAY', payment_id: `p-${i + 1}`, status: 'FORMAL', amount_sen: RM(sen) })),
      });
      sb.tables.reno_so_contracts[0].billed_before_golive_sen = RM(9_000);
      sb.tables.sales_invoices = sb.tables.sales_invoices.filter((r) => r.id === 'open-1' || r.id === 'si-4');
      sb.tables.reno_instalment_bills = sb.tables.reno_instalment_bills.filter((b) => b.seq === 4);
      return sb;
    };
    const status = async (sb: Sb) => { await recomputeSiPaid(sb, 'si-4'); return sb.tables.sales_invoices.find((r) => r.id === 'si-4')?.status; };

    /* All of it goes there. The order's payment still shows, so it does not look lost. */
    expect(await list(owing(2_500))).toMatchObject({ 'si-4': 0 });
    expect(await onInvoice(owing(2_500), 'si-4')).toMatchObject({ order_collected_sen: 0, autocount_sen: -RM(3_000), applied_sen: 0, transactions: [{ id: 'p-1' }] });
    expect(await status(owing(2_500))).toBe('SENT');
    expect(await onInvoice(owing(), 'si-4')).toBeNull();
    /* The rest comes here. */
    expect(await list(owing(2_500, 900))).toMatchObject({ 'si-4': RM(400) });
    expect(await onInvoice(owing(2_500, 900), 'si-4')).toMatchObject({ order_collected_sen: RM(400), autocount_sen: -RM(3_000), applied_sen: RM(400) });
    expect(await status(owing(2_500, 900))).toBe('PARTIALLY_PAID');
    expect(await status(owing(4_000))).toBe('PAID');

    /* A receipt names the invoice only when some of its money reaches it. */
    const names = async (id: string, ...paid: number[]) => { const r = await renoInvoiceForPayment(owing(...paid), CO, SO, id); return r.ok && r.renovation ? r.invoice?.invoiceNo ?? null : r; };
    expect(await names('p-1', 2_500, 900)).toBe('TC-SI-2612-904');
    expect(await names('p-1', 2_500)).toBeNull();
    expect(await names('p-1', 3_000)).toBeNull();
    expect(await names('p-2', 2_500, 900)).toBe('TC-SI-2612-904');
  });

  test('unread, it is "not known", and other orders are not held up', async () => {
    const sb = world({}, { reno_so_contracts: ['golive_contract_sen'] });
    sb.tables.mfg_sales_orders.push({ doc_no: 'TC-SO-2612-901', company_id: CO, so_kind: null, status: 'CONFIRMED', debtor_code: '301-T901', total_revenue_sen: RM(100), deposit_sen: RM(40) });
    sb.tables.sales_invoices.push({ ...bill(9, RM(100)), so_doc_no: 'TC-SO-2612-901', debtor_code: '301-T901' });
    expect(await list(sb)).toEqual({ 'open-1': 0, 'si-2': null, 'si-3': null, 'si-4': null, 'si-9': RM(40) });
    expect(await onInvoice(sb, 'si-2')).toMatchObject({ ok: false });
  });
});
