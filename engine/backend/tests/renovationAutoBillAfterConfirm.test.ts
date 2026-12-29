/* A renovation payment finance confirms invoices the instalments it completes (owner, 29 Dec 2026). Which instalments, on
   which day, and the invoices themselves are checked on a real database (scripts/api-checks/renovation-auto-bill). Here:
     · Official receipts waits for the invoice and names it, and then offers no next instalment to bill by hand; one that takes
       too long follows the answer;
     · receipts confirmed together each name the invoice they paid;
     · every other way of confirming money (bank reconciliation, card settlement) answers first, and the invoice follows;
     · with the company's switch off, or before its migration, nothing is invoiced and the offer is made as before;
     · a confirm never fails over an invoice. */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import type { AutoBillRun, IssuedInvoice } from '../src/scm/lib/renovation-auto-bill-run';

const { billPaidStages, asked } = vi.hoisted(() => ({ billPaidStages: vi.fn(), asked: { sql: [] as unknown[][] } }));
vi.mock('../src/scm/lib/renovation-auto-bill-run', async (orig) => ({ ...(await orig<Record<string, unknown>>()), billPaidStages }));
/* The one query of its own: which contract each receipt is for. */
vi.mock('../src/scm/lib/renovation-db', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sqlFor: () => ({
    unsafe: async (_text: string, params: unknown[]) => { asked.sql.push(params); return [{ receipt_id: 1, so_doc_no: 'TC-SO-2612-900', payment_source: 'SOPAY', payment_id: 'p-1' }]; },
    begin: async () => { throw new Error('billing is not run here'); },
  }),
}));
const { receiptFormalise } = await import('../src/scm/routes/accounting-receipts');
const { billPaidAfterConfirm } = await import('../src/scm/routes/renovation-auto-bill');
const { formaliseReceipt } = await import('../src/acc/receipts');

const CO = 2;
const SO = 'TC-SO-2612-900';
const invoice = (over: Partial<IssuedInvoice> = {}): IssuedInvoice => ({
  soDocNo: SO, seq: 2, label: 'Carpentry', invoiceNumber: 'TC-SI-2612-001', amountSen: 400_000, invoiceDate: '2026-12-05', notPosted: null, ...over,
});
const issues = (...issued: IssuedInvoice[]) => billPaidStages.mockResolvedValue({ issued, left: [] } satisfies AutoBillRun);

/** RM 10,000 in 30/40/30, the first instalment invoiced; RM 7,000 is paid and waits for finance on receipt 1. */
function world(settings: Row) {
  return fakeSb({
    accounts: [['300-0000', 'ACCOUNT RECEIVABLE'], ['310-0010', 'A BANK']].map(([account_code, account_name]) => ({
      company_id: CO, account_code, account_name, account_type: 'ASSET', parent_code: null, is_active: true, special_type: account_code === '300-0000' ? 'SDC' : null, acc_money: account_code === '310-0010',
    })),
    companies: [{ id: CO, code: '2990', name: '2990' }],
    acc_company_settings: [{ company_id: CO, ...settings }],
    acc_bank_letters: [{ company_id: CO, account_code: '310-0010', letter: 'H' }],
    debtors: [{ company_id: CO, code: 'cust-1', name: 'MS LEE', control_account: '300-0000', is_active: true }],
    mfg_sales_orders: [{ doc_no: SO, company_id: CO, so_kind: 'RENOVATION', status: 'RENO_IN_PROGRESS', debtor_code: 'cust-1', debtor_name: 'MS LEE', customer_id: 'cust-1' }],
    mfg_sales_order_items: [{ id: 'i1', doc_no: SO, company_id: CO, item_code: 'RN-WORKS', total_sen: 1_000_000, cancelled: false }],
    mfg_sales_order_payments: [{ id: 'p-1', so_doc_no: SO, paid_at: '2026-12-05', method: 'transfer', merchant_provider: null, amount_sen: 700_000, company_id: CO }],
    reno_so_contracts: [{ so_doc_no: SO, company_id: CO, advance_account_code: '480-S012', billed_before_golive_sen: 0 }],
    reno_doc_instalments: [[1, 3000], [2, 4000], [3, 3000]].map(([seq, pct_bp]) => ({ id: `inst-${seq}`, so_doc_no: SO, seq, label: `Payment ${seq}`, pct_bp })),
    reno_instalment_bills: [{ id: 'b-1', company_id: CO, so_doc_no: SO, instalment_id: 'inst-1', seq: 1, kind: 'INVOICE', amount_sen: 300_000, sales_invoice_id: 'si-1', credit_note_id: null }],
    sales_invoices: [{ id: 'si-1', company_id: CO, invoice_number: 'TC-SI-2612-000', so_doc_no: SO, status: 'SENT', total_sen: 300_000, debtor_code: 'cust-1', debtor_name: 'MS LEE' }],
    acc_official_receipts: [{ id: 1, company_id: CO, or_number: '2990-DraftOR-2612-001', status: 'DRAFT', payment_source: 'SOPAY', payment_id: 'p-1', doc_no: SO, amount_sen: 700_000, sales_invoice_id: null, invoice_no: null }],
    acc_account_roles: [], acc_acquirers: [], acc_deposit_invoices: [], acc_numbering: [], customer_credits: [], journal_entries: [], journal_entry_lines: [], petty_cash_floats: [],
    reno_contract_credits: [], acc_credit_notes: [], sales_invoice_payments: [],
  }, 'reno_auto_bill' in settings ? {} : { acc_company_settings: ['reno_auto_bill'] }, [], ['acc_official_receipts', 'journal_entry_lines']);
}

/** The confirm on Official receipts, and one of the ways that answer first, as finance calls them. */
function requests(sb: ReturnType<typeof world>) {
  const app = new Hono<{ Bindings: { DATABASE_URL: string } }>();
  app.use('*', async (c, next) => {
    for (const [k, v] of Object.entries({ supabase: sb, companyId: CO, allowedCompanyIds: [CO], companyCode: '2990', houzsUser: { name: 'Finance', permissions_set: ['scm.payment_voucher.post', 'scm.renovation.bill'] } })) c.set(k as never, v as never);
    await next();
  });
  app.use('*', billPaidAfterConfirm as never);
  app.post('/receipts/:id/formalise', receiptFormalise as never);
  app.post('/bank/match', async (c) => {
    const r = await formaliseReceipt(sb, { companyId: CO, companyCode: '2990', receiptId: 1, accountCode: '310-0010', actor: 'Finance' });
    return c.json({ ok: r.ok, answeredBeforeBilling: billPaidStages.mock.calls.length === 0 });
  });
  app.get('/anything', (c) => c.json({ ok: true }));
  return async (method: string, path: string, body?: unknown) => {
    const left: Array<Promise<unknown>> = [];
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }, { DATABASE_URL: 'postgres://unused' }, {
      waitUntil: (p: Promise<unknown>) => { left.push(p); }, passThroughOnException: () => {}, props: {},
    } as never);
    const answer = { status: res.status, body: (await res.json()) as Record<string, unknown> };
    return { ...answer, left: await Promise.all(left) };
  };
}
const confirm = (sb: ReturnType<typeof world>) => requests(sb)('POST', '/receipts/1/formalise', { accountCode: '310-0010' });

beforeEach(() => { billPaidStages.mockReset(); issues(); asked.sql.length = 0; });
afterEach(() => { vi.useRealTimers(); });

describe('Official receipts', () => {
  test('waits for the invoice, names it, and offers no instalment to bill by hand', async () => {
    issues(invoice());
    const r = await confirm(world({ reno_auto_bill: true }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, invoices: [{ invoiceNumber: 'TC-SI-2612-001', label: 'Carpentry', amountSen: 400_000, invoiceDate: '2026-12-05' }] });
    expect(r.body).not.toHaveProperty('billNext');
    /* Asked for before the wait: a page closed meanwhile does not cut the invoice off from its journal. */
    expect(r.left).toEqual([{ on: true, issued: [invoice()] }]);
    /* Its own receipt, its own contract, and nobody's name but the system's. */
    expect(asked.sql).toEqual([[CO, '[1]']]);
    expect(billPaidStages).toHaveBeenCalledTimes(1);
    expect(billPaidStages.mock.calls[0]![1]).toMatchObject({ actor: { name: 'System (paid in full)', companyId: CO }, soDocNos: [SO] });
    expect(billPaidStages.mock.calls[0]![1]).not.toHaveProperty('person');
  });

  /* The page gives up after 30 seconds and would read as not confirmed, though the receipt is formal. */
  test('does not wait for ever: it answers that the money is confirmed, and the invoice follows', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let finish = (_run: AutoBillRun): void => undefined;
    billPaidStages.mockImplementation(() => { setTimeout(() => { finish({ issued: [invoice()], left: [] }); }, 25_000); return new Promise<AutoBillRun>((resolve) => { finish = resolve; }); });
    const asking = confirm(world({ reno_auto_bill: true }));
    await vi.waitFor(() => { expect(billPaidStages).toHaveBeenCalled(); });
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(15_000);
    const r = await asking;
    expect(r.body).toMatchObject({ ok: true, invoicesFollow: true });
    expect(r.body).not.toHaveProperty('invoices');
    expect(r.body).not.toHaveProperty('billNext');
    expect(r.left).toEqual([{ on: true, issued: [invoice()] }]);
  });

  test('a receipt that is formal already invoices nothing', async () => {
    const sb = world({ reno_auto_bill: true });
    await confirm(sb);
    billPaidStages.mockClear();
    expect((await confirm(sb)).body).toMatchObject({ ok: true, already: true });
    expect(billPaidStages).not.toHaveBeenCalled();
  });

  test.each([['switched off', { reno_auto_bill: false }], ['before its migration', {}]])('%s: nothing is invoiced and the next instalment is offered as before', async (_when, settings) => {
    const r = await confirm(world(settings));
    expect(billPaidStages).not.toHaveBeenCalled();
    expect(r.body).toMatchObject({ ok: true, billNext: { soDocNo: SO, seq: 2, amountSen: 400_000 } });
    expect(r.body).not.toHaveProperty('invoices');
    expect(r.body).not.toHaveProperty('invoicesFollow');
    expect(r.left).toEqual([]);
  });

  test('is confirmed even when the invoice cannot be made', async () => {
    billPaidStages.mockRejectedValue(new Error('no connection'));
    const sb = world({ reno_auto_bill: true });
    expect((await confirm(sb)).body).toMatchObject({ ok: true, billNext: { seq: 2 } });
    expect(sb.tables.acc_official_receipts[0]!.status).toBe('FORMAL');
  });
});

describe('every other confirm', () => {
  test('answers first, and the invoice follows', async () => {
    issues(invoice());
    const r = await requests(world({ reno_auto_bill: true }))('POST', '/bank/match');
    expect(r.body).toEqual({ ok: true, answeredBeforeBilling: true });
    expect(r.left).toEqual([{ on: true, issued: [invoice()] }]);
  });

  test('switched off, nothing follows', async () => {
    const r = await requests(world({ reno_auto_bill: false }))('POST', '/bank/match');
    expect(r.body).toEqual({ ok: true, answeredBeforeBilling: true });
    expect([r.left, billPaidStages.mock.calls.length]).toEqual([[null], 0]);
  });

  test('a request that confirms no money leaves nothing behind', async () => {
    const r = await requests(world({ reno_auto_bill: true }))('GET', '/anything');
    expect(r.left).toEqual([]);
    expect(billPaidStages).not.toHaveBeenCalled();
  });
});
