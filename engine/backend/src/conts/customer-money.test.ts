// Customer money has one source of rows. Money received showed 4 payments "Received" (RM 8,890.00) while Official
// receipts showed 5 "Draft" (RM 9,754.00) for the same month: the fifth was a payment recorded on an invoice, which
// the first list never read (walk findings W5-36, W5-39).
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { CUSTOMER_MONEY_STATUS, loadCustomerMoney, unconfirmedCustomerMoney } from './customer-money';

const NOV = { from: '2026-11-01', to: '2026-11-30' };
const or = (id: number, over: Row): Row => ({
  id, company_id: 1, or_number: `TCDraftOR-2611-00${id}`, status: 'DRAFT', payment_source: 'SOPAY', payment_id: `p${id}`,
  doc_no: `TC-SO-2611-00${id}`, customer_name: `CUSTOMER ${id}`, method: 'transfer', amount_sen: 100_000, paid_at: '2026-11-10', channel_account_code: null, ...over,
});

const world = () => fakeSb({
  acc_official_receipts: [
    or(1, { amount_sen: 300_000 }),
    or(2, { amount_sen: 250_000, status: 'FORMAL', or_number: 'TCOR-2611-001', channel_account_code: '310-0010' }),
    or(3, { amount_sen: 200_000 }),
    or(4, { amount_sen: 139_000, customer_name: null }),
    // The payment on an invoice: the row Money received used to miss.
    or(5, { amount_sen: 86_400, payment_source: 'SIPAY', payment_id: 'ip1', doc_no: 'TC-SI-2611-005', customer_name: 'MS LEE' }),
    or(6, { amount_sen: 70_000, paid_at: '2026-12-02' }),
    or(7, { amount_sen: 999_900, company_id: 2 }),
  ],
  mfg_sales_order_payments: [
    ...[1, 2, 3, 4].map((n) => ({ id: `p${n}`, company_id: 1, so_doc_no: `TC-SO-2611-00${n}`, paid_at: '2026-11-10', method: 'transfer', amount_sen: [0, 300_000, 250_000, 200_000, 139_000][n] })),
    { id: 'p6', company_id: 1, so_doc_no: 'TC-SO-2611-006', paid_at: '2026-11-30', method: 'transfer', amount_sen: 70_000 },
    // Recorded before receipts existed: money that came in and has no receipt at all.
    { id: 'p8', company_id: 1, so_doc_no: 'TC-SO-2611-008', paid_at: '2026-11-12', method: 'cash', amount_sen: 12_300 },
    // Not money that arrived: moved from another order, and money that left.
    { id: 'p9', company_id: 1, so_doc_no: 'TC-SO-2611-009', paid_at: '2026-11-13', method: 'converted', amount_sen: 50_000 },
    { id: 'p10', company_id: 1, so_doc_no: 'TC-SO-2611-001', paid_at: '2026-11-14', method: 'transfer', amount_sen: -20_000 },
  ],
  sales_invoice_payments: [
    { id: 'ip1', company_id: 1, sales_invoice_id: 'si-5', paid_at: '2026-11-11', method: 'transfer', amount_sen: 86_400 },
    // Nor is a customer's credit an invoice took: it came in with an earlier payment.
    { id: 'ip2', company_id: 1, sales_invoice_id: 'si-5', paid_at: '2026-11-15', method: 'credit', amount_sen: 5_000 },
  ],
  sales_invoices: [{ id: 'si-5', company_id: 1, invoice_number: 'TC-SI-2611-005', so_doc_no: null, debtor_code: '301-L001' }],
  mfg_sales_orders: [
    { doc_no: 'TC-SO-2611-001', company_id: 1, ref: 'REF-1', customer_so_no: null, debtor_code: '301-A001', customer_id: 'c1' },
    { doc_no: 'TC-SO-2611-003', company_id: 1, ref: null, customer_so_no: null, debtor_code: null, customer_id: 'c3' },
    { doc_no: 'TC-SO-2611-004', company_id: 1, ref: null, customer_so_no: null, debtor_code: '301-A001', customer_id: 'c1' },
  ],
});

describe('customer money, one source', () => {
  test('the customer rows of a month are that month\'s official receipts: same rows, same total', async () => {
    const sb = world();
    const got = await loadCustomerMoney(sb, 1, NOV);
    if (!got.ok) throw new Error(got.reason);
    const receipted = got.rows.filter((r) => r.receiptId != null);
    // What GET /accounting/receipts?month=2026-11 lists: the company's receipts paid in the month.
    const official = (await sb.from('acc_official_receipts').select('id, or_number, amount_sen').eq('company_id', 1).gte('paid_at', NOV.from).lte('paid_at', NOV.to)).data as Row[];
    expect(receipted.map((r) => r.number).sort()).toEqual(official.map((r) => String(r.or_number)).sort());
    expect(receipted.reduce((s, r) => s + r.totalSen, 0)).toBe(official.reduce((s, r) => s + Number(r.amount_sen), 0));
    expect(receipted).toHaveLength(5);
    expect(receipted.reduce((s, r) => s + r.totalSen, 0)).toBe(975_400);
  });

  test('a payment recorded on an invoice is listed, with its customer and what it opens', async () => {
    const got = await loadCustomerMoney(world(), 1, NOV);
    if (!got.ok) throw new Error(got.reason);
    const invoicePayment = got.rows.find((r) => r.paymentSource === 'SIPAY');
    expect(invoicePayment).toMatchObject({ number: 'TCDraftOR-2611-005', payer: 'MS LEE', totalSen: 86_400, docNo: 'TC-SI-2611-005', soDocNo: null, invoiceId: 'si-5' });
    expect(got.rows.find((r) => r.number === 'TCDraftOR-2611-001')).toMatchObject({ payer: 'CUSTOMER 1', soDocNo: 'TC-SO-2611-001', soRef: 'REF-1' });
    expect(got.rows.find((r) => r.number === 'TCDraftOR-2611-004')?.payer).toBe('Customer');
  });

  test('one pair of status words: waiting for finance, or confirmed', async () => {
    const got = await loadCustomerMoney(world(), 1, NOV);
    if (!got.ok) throw new Error(got.reason);
    const words = new Map(got.rows.map((r) => [r.number, r.statusLabel]));
    expect(words.get('TCDraftOR-2611-001')).toBe('Received - waiting for finance to confirm');
    expect(words.get('TCOR-2611-001')).toBe('Confirmed');
    expect(got.rows.every((r) => r.statusLabel === CUSTOMER_MONEY_STATUS[r.status])).toBe(true);
  });

  test('money that came in with no receipt is still listed and marked; a receipt dated in another month is not "missing"', async () => {
    const got = await loadCustomerMoney(world(), 1, NOV);
    if (!got.ok) throw new Error(got.reason);
    const bare = got.rows.filter((r) => r.receiptId == null);
    // p8 has no receipt. p6 was paid on 30 Nov and its receipt is dated 2 Dec: it has one, so it is not repeated here.
    expect(bare.map((r) => [r.number, r.totalSen, r.status])).toEqual([['TC-SO-2611-008', 12_300, 'NO_RECEIPT']]);
    expect(got.rows.some((r) => r.totalSen <= 0 || r.docNo === 'TC-SO-2611-009')).toBe(false);
  });

  test('every month at once, and never another company\'s money', async () => {
    const got = await loadCustomerMoney(world(), 1, null);
    if (!got.ok) throw new Error(got.reason);
    expect(got.rows.filter((r) => r.receiptId != null)).toHaveLength(6);
    expect(got.rows.some((r) => r.totalSen === 999_900)).toBe(false);
  });

  test('the Debtor aging figure: received up to the day and not yet confirmed', async () => {
    // Drafts paid by 30 Nov: 3,000 + 2,000 + 1,390 + 864. The confirmed 2,500 and December's 700 are not in it.
    expect(await unconfirmedCustomerMoney(world(), 1, '2026-11-30')).toEqual({ ok: true, unconfirmed: { count: 4, sen: 725_400 } });
    expect(await unconfirmedCustomerMoney(world(), 1, '2026-12-31')).toEqual({ ok: true, unconfirmed: { count: 5, sen: 795_400 } });
  });

  test('the Customer ledger figure: one customer\'s, by debtor code or by the order\'s customer', async () => {
    // 301-A001 holds orders 001 and 004; the invoice payment is 301-L001's; order 003 names only a customer id.
    expect(await unconfirmedCustomerMoney(world(), 1, '2026-11-30', ['301-A001', 'c1'])).toEqual({ ok: true, unconfirmed: { count: 2, sen: 439_000 } });
    expect(await unconfirmedCustomerMoney(world(), 1, '2026-11-30', ['301-L001'])).toEqual({ ok: true, unconfirmed: { count: 1, sen: 86_400 } });
    expect(await unconfirmedCustomerMoney(world(), 1, '2026-11-30', ['301-X999', 'c3'])).toEqual({ ok: true, unconfirmed: { count: 1, sen: 200_000 } });
    expect(await unconfirmedCustomerMoney(world(), 1, '2026-11-30', ['301-NONE'])).toEqual({ ok: true, unconfirmed: { count: 0, sen: 0 } });
  });

  test('a failed read is reported, never read as "no money"', async () => {
    const sb = fakeSb({ acc_official_receipts: [or(1, {})], mfg_sales_order_payments: [], sales_invoice_payments: [] }, { acc_official_receipts: ['amount_sen'] });
    expect((await loadCustomerMoney(sb, 1, NOV)).ok).toBe(false);
    expect((await unconfirmedCustomerMoney(sb, 1, '2026-11-30')).ok).toBe(false);
  });
});
