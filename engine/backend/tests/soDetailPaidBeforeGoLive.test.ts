/* What an order's page, its print and the phone are told was paid (GET /mfg-sales-orders/:docNo). Owner, 29 Dec 2026:
   the page added money paid in AutoCount before go-live by itself, and the print, reading the header, listed the
   payments without it and asked the customer for it again. Pinned, on the REAL route:
     • it is in paid_sen_total and off balance_sen, on a line of its own, never inside "outside the ledger", which a
       print adds to its rows;
     • the AutoCount receipts it is made of come with it, oldest first, only while they add up to it;
     • an order that is not a contract gives what finance entered for it, as its instalment cards read it too;
     • one that could not be read is null, never 0: the print refuses on it. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { mfgSalesOrders } from '../src/scm/routes/mfg-sales-orders';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';

const CO = 1;
const DOC = 'TC-SO-2608-910';
const RM = (n: number): number => Math.round(n * 100);

/** An order of RM 20,000 with RM 5,000 paid on it here. */
const order = (over: Row): Row => ({
  doc_no: DOC, company_id: CO, status: 'RENO_CONFIRMED', debtor_code: '301-T910', so_date: '2026-08-05', version: 1, open_to_all: true, currency: 'MYR',
  local_total_sen: RM(20_000), total_revenue_sen: RM(20_000), deposit_sen: 0, ...over,
});

/* The order's amendments, read with a filter the stand-in database does not have: none. */
const nothing: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(done) };
for (const step of ['select', 'eq', 'not', 'or', 'order', 'limit', 'in']) nothing[step] = () => nothing;

async function open(tables: Record<string, Row[]>, missing: Record<string, string[]> = {}): Promise<Row> {
  const sb = fakeSb({
    mfg_sales_order_payments: [{ id: 'p1', so_doc_no: DOC, company_id: CO, amount_sen: RM(5_000), is_deposit: false }],
    ...tables,
  }, missing);
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, { from: (t: string) => (t === 'so_amendments' ? nothing : sb.from(t)), rpc: async () => ({ data: null, error: null }) } as never);
    c.set('companyId' as never, CO as never);
    c.set('companyCode' as never, 'TC' as never);
    c.set('user' as never, { id: SCM_SYSTEM_STAFF_ID, user_metadata: { name: 'Tester' } } as never);
    c.set('houzsUser' as never, { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as never);
    await next();
  });
  app.route('/mfg-sales-orders', mfgSalesOrders as never);
  const none = { bind: () => none, all: async () => ({ results: [] }), first: async () => null };
  const res = await app.request(`/mfg-sales-orders/${DOC}`, {}, { DB: { prepare: () => none } } as never, { waitUntil: () => undefined, passThroughOnException: () => undefined } as never);
  expect(res.status, await res.clone().text()).toBe(200);
  return ((await res.json()) as { salesOrder: Row }).salesOrder;
}

/** AutoCount had all of it, and its customer still owed RM 17,000 at go-live: RM 3,000 was paid there. */
const contract = {
  mfg_sales_orders: [order({ so_kind: 'RENOVATION' })],
  reno_so_contracts: [{ so_doc_no: DOC, company_id: CO, golive_contract_sen: RM(20_000), billed_before_golive_sen: RM(6_000), autocount_received_sen: null }],
  sales_invoices: [{ id: 'open-1', company_id: CO, debtor_code: '301-T910', opening_balance: true, so_doc_no: null, status: 'SENT', total_sen: RM(17_000), paid_sen: 0 }],
};

describe('GET /mfg-sales-orders/:docNo — paid before go-live', () => {
  test('a contract: paid RM 8,000 and RM 12,000 to collect, RM 3,000 of it on a line of its own', async () => {
    const so = await open(contract);
    expect(so).toMatchObject({ paid_sen_total: RM(8_000), balance_sen: RM(12_000), paid_before_golive_sen: RM(3_000), paid_outside_ledger_sen: 0, paid_on_invoices_sen: 0 });
    /* Its instalment cards hold it already (the billing view). */
    expect(so.autocount_received_sen).toBeNull();
  });

  test('comes with its receipts while they add up to it, else with none', async () => {
    const receipt = (receipt_no: string, received_on: string, amount: number, method: string | null) => ({ so_doc_no: DOC, company_id: CO, receipt_no, received_on, method, amount_sen: RM(amount), set_by: 'Finance' });
    const so = await open({ ...contract, so_autocount_receipts: [receipt('OR-009002', '2026-10-05', 1_000, 'Bank'), receipt('OR-009001', '2026-08-20', 2_000, null)] });
    expect(so.paid_before_golive_receipts).toEqual([
      { received_on: '2026-08-20', receipt_no: 'OR-009001', method: null, amount_sen: RM(2_000) },
      { received_on: '2026-10-05', receipt_no: 'OR-009002', method: 'Bank', amount_sen: RM(1_000) },
    ]);
    const short = await open({ ...contract, so_autocount_receipts: [receipt('OR-009002', '2026-10-05', 1_000, 'Bank')] });
    expect(short).toMatchObject({ paid_before_golive_sen: RM(3_000), paid_before_golive_receipts: null, balance_sen: RM(12_000) });
  });

  test('an order with no contract: what finance entered', async () => {
    const so = await open({ mfg_sales_orders: [order({ status: 'CONFIRMED' })], so_autocount_received: [{ so_doc_no: DOC, company_id: CO, received_sen: RM(450) }] });
    expect(so).toMatchObject({ paid_sen_total: RM(5_450), balance_sen: RM(14_550), paid_before_golive_sen: RM(450), autocount_received_sen: RM(450), paid_outside_ledger_sen: 0 });
  });

  test('none: 0, and a legacy header deposit stays what it was', async () => {
    const so = await open({ mfg_sales_orders: [order({ status: 'CONFIRMED', deposit_sen: RM(1_000) })] });
    expect(so).toMatchObject({ paid_sen_total: RM(6_000), balance_sen: RM(14_000), paid_before_golive_sen: 0, autocount_received_sen: null, paid_outside_ledger_sen: RM(1_000) });
  });

  test('not readable: null, never 0', async () => {
    const so = await open(contract, { reno_so_contracts: ['golive_contract_sen'] });
    expect(so.paid_before_golive_sen).toBeNull();
    expect(so).toMatchObject({ paid_sen_total: RM(5_000), paid_outside_ledger_sen: 0, autocount_received_sen: null });
  });
});
