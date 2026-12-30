/* Renovation's performance (owner, 29 Dec 2026). Pinned:
     · an order counts in the month it was signed: its signed day, else its own date; AutoCount's contracts with no signed
       day, orders signed in another month and ordinary orders are listed with why, and not counted;
     · a The Conts contract is one package at one share; a Dream Crafter contract goes line by line by the product's income
       account, a lump sum on the lines inside it, and its discount lowers the sales and not the cost;
     · each month at its own shares, and nothing before the first month that has them; each month's own figures too, which
       add up to the period's;
     · a product no income account speaks for counts as a fee and is named;
     · the shares are saved six together and a signed day is a real one, not after today; both by whoever posts to the
       ledger, with the change kept. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import {
  performanceOf, putRenoCostRatesHandler, putSignedOnHandler, renoPerformance, renoPerformanceHandler,
  type OrderPart, type RateSet, type RenoOrder,
} from '../src/acc/reno-performance';
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';

const CO = 1;
const NOV: RateSet = { fromMonth: '2026-11', package: 5000, fixture: 2500, carpentry: 6000, furniture: 3000, setup: 1000, fee: 0 };
const order = (docNo: string, orderDate: string, parts: OrderPart[], over: Partial<RenoOrder> = {}): RenoOrder & { parts: OrderPart[] } => ({
  docNo, name: docNo, brand: 'theconts', orderDate, signedOn: null, isContract: true, wasInAutocount: false, parts, ...over,
});
const packageOf = (amountSen: number): OrderPart[] => [{ kind: 'package', amountSen }];

describe('which orders count', () => {
  const whyOf = (o: Partial<RenoOrder>, orderDate = '2026-11-10') =>
    performanceOf([order('A', orderDate, packageOf(100_000), o)], [NOV], '2026-11-01', '2026-11-30').orders.map((x) => x.why);

  test('one signed in the period, by its signed day or its own date', () => {
    expect(whyOf({})).toEqual([null]);
    expect(whyOf({ signedOn: '2026-11-02' }, '2026-12-05')).toEqual([null]);
    expect(whyOf({}, '2026-12-05')).toEqual([]);
  });

  test("AutoCount's, one signed in another month and an ordinary order are listed with why, and add nothing", () => {
    expect(whyOf({ wasInAutocount: true })).toEqual(['autocount']);
    expect(whyOf({ signedOn: '2026-07-01' })).toEqual(['other_month']);
    expect(whyOf({ isContract: false, brand: null })).toEqual(['not_contract']);
    const r = performanceOf([order('A', '2026-11-10', packageOf(100_000), { wasInAutocount: true })], [NOV], '2026-11-01', '2026-11-30');
    expect(r).toMatchObject({ kinds: [], discountSen: 0, orders: [{ docNo: 'A', salesSen: 100_000, why: 'autocount' }] });
  });

  test("AutoCount's contract counts in the month finance says it was signed", () => {
    expect(whyOf({ wasInAutocount: true, signedOn: '2026-11-03' })).toEqual([null]);
    expect(whyOf({ wasInAutocount: true, signedOn: '2026-08-03' })).toEqual(['other_month']);
  });
});

describe('what they are expected to cost', () => {
  test("The Conts' package, and Dream Crafter by kind with the discount apart", () => {
    const r = performanceOf([
      order('A', '2026-11-03', packageOf(100_001)),
      order('B', '2026-11-09', [
        { kind: 'fixture', amountSen: 40_000 }, { kind: 'carpentry', amountSen: 80_000 }, { kind: 'carpentry', amountSen: 20_000 },
        { kind: 'fee', amountSen: 9_000, unsorted: 'X-9' }, { kind: 'discount', amountSen: -5_000 },
      ], { brand: 'dreamcrafter' }),
    ], [NOV], '2026-11-01', '2026-11-30');
    expect(r).toMatchObject({
      startMonth: '2026-11',
      kinds: [
        { kind: 'package', salesSen: 100_001, costSen: 50_001, ratesBp: [5000] },
        { kind: 'fixture', salesSen: 40_000, costSen: 10_000, ratesBp: [2500] },
        { kind: 'carpentry', salesSen: 100_000, costSen: 60_000, ratesBp: [6000] },
        { kind: 'fee', salesSen: 9_000, costSen: 0, ratesBp: [0] },
      ],
      discountSen: -5_000,
      unsorted: ['X-9'],
    });
    expect(r.orders.map((o) => [o.docNo, o.salesSen])).toEqual([['A', 100_001], ['B', 144_000]]);
  });

  test('each month at its own shares; the months before the first are not shown', () => {
    const orders = ['2026-10-20', '2026-11-20', '2026-12-20', '2027-01-20'].map((day) => order(day, day, packageOf(100_000)));
    const rates = [{ ...NOV, fromMonth: '2027-01', package: 7000 }, NOV];
    const r = performanceOf(orders, rates, '2026-10-01', '2027-01-31');
    expect(r.startMonth).toBe('2026-11');
    expect(r.kinds).toEqual([{ kind: 'package', salesSen: 300_000, costSen: 170_000, ratesBp: [5000, 7000] }]);
    expect(r.months.map((m) => [m.month, m.kinds])).toEqual([
      ['2026-11', [{ kind: 'package', salesSen: 100_000, costSen: 50_000, ratesBp: [5000] }]],
      ['2026-12', [{ kind: 'package', salesSen: 100_000, costSen: 50_000, ratesBp: [5000] }]],
      ['2027-01', [{ kind: 'package', salesSen: 100_000, costSen: 70_000, ratesBp: [7000] }]],
    ]);
    expect(r.orders.map((o) => o.docNo)).toEqual(['2026-11-20', '2026-12-20', '2027-01-20']);
    expect(performanceOf(orders, rates, '2026-10-01', '2026-10-31')).toMatchObject({ startMonth: '2026-11', kinds: [], orders: [] });
    expect(performanceOf(orders, [], '2026-11-01', '2026-11-30')).toMatchObject({ startMonth: null, kinds: [], orders: [] });
  });

  test("each month's own orders: by the day they were signed, a discount in its own month, and a month with none left out", () => {
    const r = performanceOf([
      order('A', '2026-11-03', packageOf(33_333)),
      order('B', '2027-01-09', [{ kind: 'carpentry', amountSen: 50_000 }, { kind: 'discount', amountSen: -2_000 }], { brand: 'dreamcrafter' }),
      order('C', '2027-01-20', [{ kind: 'carpentry', amountSen: 10_000 }, { kind: 'discount', amountSen: -500 }], { brand: 'dreamcrafter', signedOn: '2026-11-28' }),
    ], [NOV], '2026-11-01', '2027-01-31');
    expect(r.months).toEqual([
      {
        month: '2026-11', discountSen: -500,
        kinds: [{ kind: 'package', salesSen: 33_333, costSen: 16_667, ratesBp: [5000] }, { kind: 'carpentry', salesSen: 10_000, costSen: 6_000, ratesBp: [6000] }],
      },
      { month: '2027-01', discountSen: -2_000, kinds: [{ kind: 'carpentry', salesSen: 50_000, costSen: 30_000, ratesBp: [6000] }] },
    ]);
    expect(r).toMatchObject({
      discountSen: -2_500,
      kinds: [{ kind: 'package', salesSen: 33_333, costSen: 16_667, ratesBp: [5000] }, { kind: 'carpentry', salesSen: 60_000, costSen: 36_000, ratesBp: [6000] }],
    });
  });

  test('one entered in the first month but signed before it is listed, not counted', () => {
    const r = performanceOf([order('A', '2026-11-05', packageOf(1_000), { signedOn: '2026-10-20' })], [NOV], '2026-10-01', '2026-11-30');
    expect(r).toMatchObject({ kinds: [], orders: [{ docNo: 'A', why: 'other_month' }] });
  });
});

const item = (id: string, doc_no: string, item_code: string, total_sen: number, over: Row = {}): Row => ({ id, doc_no, company_id: CO, item_code, total_sen, cancelled: false, ...over });
const so = (doc_no: string, so_date: string, over: Row = {}): Row => ({ doc_no, company_id: CO, so_date, so_kind: 'RENOVATION', status: 'RENO_CONFIRMED', project_id: null, debtor_name: `Customer of ${doc_no}`, ...over });
const contract = (so_doc_no: string, advance_account_code: string, over: Row = {}): Row => ({ so_doc_no, company_id: CO, advance_account_code, golive_contract_sen: null, signed_on: null, ...over });
const inside = (id: string, so_item_id: string | null, unit_price_sen: number): Row => ({ id, section_id: 'sec', so_item_id, qty: 1, measure: null, unit_price_sen, amount_override_sen: null, is_foc: false });
const ratesRow = (from_month: string, over: Row = {}): Row => ({
  company_id: CO, from_month, package_bp: 5000, fixture_bp: 2500, carpentry_bp: 6000, furniture_bp: 3000, setup_bp: 1000, fee_bp: 0, set_by: 'Finance One', set_at: '2026-12-01T00:00:00Z', ...over,
});

const world = (over: Record<string, Row[]> = {}) => publicTablesOnly(fakeSb({
  reno_cost_rates: [ratesRow('2026-11'), ratesRow('2026-11', { company_id: 9, package_bp: 9000 })],
  reno_so_contracts: [
    contract('SO-1', '481-A001'), contract('SO-2', '480-A001'), contract('SO-3', '480-A002', { golive_contract_sen: 5_000 }),
    contract('SO-4', '481-A002'), contract('SO-5', '481-A003', { signed_on: '2026-07-02' }), contract('SO-9', '481-A009', { company_id: 9 }),
  ],
  mfg_sales_orders: [
    so('SO-1', '2026-11-04', { project_id: 7 }), so('SO-2', '2026-11-20'), so('SO-3', '2026-11-21'), so('SO-4', '2026-11-22', { status: 'CANCELLED' }),
    so('SO-5', '2026-11-23'), so('SO-9', '2026-11-04', { company_id: 9 }),
    so('SO-6', '2026-11-24', { so_kind: 'STANDARD', status: 'CONFIRMED', project_id: 8 }),
    so('SO-7', '2026-11-24', { so_kind: 'STANDARD', status: 'DRAFT', project_id: 8 }),
    so('SO-8', '2026-11-24', { so_kind: 'STANDARD', status: 'CONFIRMED' }),
  ],
  mfg_sales_order_items: [
    item('a1', 'SO-1', 'PACK', 90_000), item('a2', 'SO-1', 'RENO-DISCOUNT', -10_000), item('a3', 'SO-1', 'EXTRA', 5_000, { cancelled: true }),
    item('b1', 'SO-2', 'LAMP', 20_000), item('b2', 'SO-2', 'CABINET', 0), item('b3', 'SO-2', 'SOFA', 0), item('b4', 'SO-2', 'RENO-ADJUST', 40_000),
    item('b5', 'SO-2', 'RENO-DISCOUNT', -3_000), item('b6', 'SO-2', 'RENO-PROGRESS', 57_000), item('b7', 'SO-2', 'ODD', 700), item('b8', 'SO-2', 'ODD-2', 0),
    item('c1', 'SO-3', 'LAMP', 5_000), item('e1', 'SO-5', 'PACK', 8_000), item('f1', 'SO-6', 'PACK', 7_000), item('i1', 'SO-9', 'PACK', 1_000, { company_id: 9 }),
  ],
  mfg_products: [
    { id: 'p1', company_id: CO, code: 'LAMP', category_group: 'RENO', sub_category: 'Lighting', status: 'ACTIVE' },
    { id: 'p2', company_id: CO, code: 'CABINET', category_group: 'RENO', sub_category: 'Built in', status: 'ACTIVE' },
    { id: 'p3', company_id: CO, code: 'SOFA', category_group: 'LOOSE', sub_category: null, status: 'ACTIVE' },
    { id: 'p4', company_id: CO, code: 'LAMP', category_group: 'LOOSE', sub_category: null, status: 'INACTIVE' },
    { id: 'p5', company_id: CO, code: 'ODD', category_group: 'NONE', sub_category: null, status: 'ACTIVE' },
  ],
  acc_sub_category_accounts: [
    { company_id: CO, sub_category_code: 'LIGHTING', sales_account: '501-0001' }, { company_id: CO, sub_category_code: 'BUILT IN', sales_account: '502-0001' },
  ],
  acc_item_group_accounts: [{ company_id: CO, group_code: 'LOOSE', sales_account: '503-0001' }],
  reno_doc_sections: [{ id: 'sec', so_item_id: 'b4' }],
  reno_doc_lines: [inside('l1', 'b2', 3_000), inside('l2', 'b3', 1_000), inside('l3', null, 9_000)],
  projects: [{ id: 7, company_id: CO, name: 'Project One' }, { id: 8, company_id: CO, name: 'Project Two' }],
  entity_audit_log: [], mfg_so_audit_log: [], staff: [],
  ...over,
}), ['projects']);

describe('read from the orders', () => {
  test("each contract by its brand's rule; billing rows and cancelled lines are no sales", async () => {
    const r = await renoPerformance(world(), CO, '2026-11-01', '2026-11-30');
    expect(r.kinds).toEqual([
      { kind: 'package', salesSen: 80_000, costSen: 40_000, ratesBp: [5000] },
      { kind: 'fixture', salesSen: 20_000, costSen: 5_000, ratesBp: [2500] },
      { kind: 'carpentry', salesSen: 30_000, costSen: 18_000, ratesBp: [6000] },
      { kind: 'furniture', salesSen: 10_000, costSen: 3_000, ratesBp: [3000] },
      { kind: 'fee', salesSen: 700, costSen: 0, ratesBp: [0] },
    ]);
    expect(r).toMatchObject({ from: '2026-11-01', to: '2026-11-30', startMonth: '2026-11', discountSen: -3_000, unsorted: ['ODD'] });
    expect(r.rates).toEqual([{ ...NOV, setBy: 'Finance One', setAt: '2026-12-01T00:00:00Z' }]);
  });

  test('every order of the company in the period, by its project, with why it is not counted', async () => {
    const r = await renoPerformance(world(), CO, '2026-11-01', '2026-11-30');
    expect(r.orders).toEqual([
      { docNo: 'SO-5', name: 'Customer of SO-5', brand: 'theconts', orderDate: '2026-11-23', signedOn: '2026-07-02', salesSen: 8_000, why: 'other_month' },
      { docNo: 'SO-1', name: 'Project One', brand: 'theconts', orderDate: '2026-11-04', signedOn: null, salesSen: 80_000, why: null },
      { docNo: 'SO-2', name: 'Customer of SO-2', brand: 'dreamcrafter', orderDate: '2026-11-20', signedOn: null, salesSen: 57_700, why: null },
      { docNo: 'SO-3', name: 'Customer of SO-3', brand: 'dreamcrafter', orderDate: '2026-11-21', signedOn: null, salesSen: 5_000, why: 'autocount' },
      { docNo: 'SO-6', name: 'Project Two', brand: null, orderDate: '2026-11-24', signedOn: null, salesSen: 7_000, why: 'not_contract' },
    ]);
  });

  test('a lump sum with no product inside it goes over the priced lines; with none, it is a fee and named', async () => {
    const r = await renoPerformance(world({ reno_doc_lines: [] }), CO, '2026-11-01', '2026-11-30');
    /* 40,000 over 20,000 and 700. */
    expect(r.kinds.filter((k) => k.kind !== 'package').map((k) => [k.kind, k.salesSen])).toEqual([['fixture', 58_647], ['fee', 2_053]]);
    expect(r.unsorted).toEqual(['ODD']);
    const alone = await renoPerformance(world({ reno_doc_lines: [], mfg_sales_order_items: [item('b4', 'SO-2', 'RENO-ADJUST', 40_000)] }), CO, '2026-11-01', '2026-11-30');
    expect(alone.kinds.find((k) => k.kind === 'fee')).toMatchObject({ salesSen: 40_000 });
    expect(alone.unsorted).toEqual(['RENO-ADJUST']);
  });

  test('no percentages set: nothing to show', async () => {
    expect(await renoPerformance(world({ reno_cost_rates: [] }), CO, '2026-11-01', '2026-11-30'))
      .toEqual({ from: '2026-11-01', to: '2026-11-30', startMonth: null, kinds: [], discountSen: 0, months: [], orders: [], unsorted: [], rates: [] });
  });
});

const appOn = (sb: ReturnType<typeof world>, perms: string[]) => {
  const a = new Hono();
  a.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, CO as never);
    c.set('houzsUser' as never, { name: 'Finance Two', permissions_set: new Set(perms) } as never);
    await next();
  });
  a.get('/r', renoPerformanceHandler as never);
  a.put('/rates', putRenoCostRatesHandler as never);
  a.put('/contracts/:docNo/signed-on', putSignedOnHandler as never);
  return a;
};
const put = (a: Hono, path: string, body: unknown) => a.request(path, { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const FINANCE = ['scm.payment_voucher.post'];
const READER = ['scm.ledger.reports'];

describe('who reads and changes it', () => {
  test("read with the statements' key, for a period of whole days", async () => {
    expect((await appOn(world(), []).request('/r?from=2026-11-01&to=2026-11-30')).status).toBe(403);
    expect((await appOn(world(), READER).request('/r?from=2026-11&to=2026-11-30')).status).toBe(400);
    const ok = await appOn(world(), READER).request('/r?from=2026-11-01&to=2026-11-30');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ startMonth: '2026-11', discountSen: -3_000 });
  });

  const RATES = { package: 5500, fixture: 2500, carpentry: 6000, furniture: 3000, setup: 1000, fee: 0 };

  test("a month's six percentages are saved together, by whoever posts, with what changed", async () => {
    const sb = world();
    expect((await put(appOn(sb, READER), '/rates', { fromMonth: '2026-11', rates: RATES })).status).toBe(403);
    const a = appOn(sb, FINANCE);
    for (const bad of [
      { fromMonth: '2026-13', rates: RATES }, { fromMonth: '2026-11' }, { fromMonth: '2026-11', rates: { ...RATES, fee: undefined } },
      { fromMonth: '2026-11', rates: { ...RATES, fee: 10_001 } }, { fromMonth: '2026-11', rates: { ...RATES, fee: -1 } }, { fromMonth: '2026-11', rates: { ...RATES, fee: 0.5 } },
    ]) expect((await put(a, '/rates', bad)).status).toBe(400);

    const changed = await put(a, '/rates', { fromMonth: '2026-11', rates: RATES });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({ rates: [{ fromMonth: '2026-11', ...RATES, setBy: 'Finance Two' }] });
    expect(sb.tables.reno_cost_rates.filter((r) => r.company_id === 9)).toMatchObject([{ package_bp: 9000 }]);
    expect(sb.tables.entity_audit_log).toMatchObject([{ entity_type: 'LEDGER_SETTINGS', action: 'UPDATE', field_changes: [{ field: 'reno_cost_rates 2026-11 package', from: 5000, to: 5500 }] }]);

    const later = await put(a, '/rates', { fromMonth: '2027-01', rates: { ...RATES, package: 7000 } });
    expect(((await later.json()) as { rates: RateSet[] }).rates.map((r) => [r.fromMonth, r.package])).toEqual([['2027-01', 7000], ['2026-11', 5500]]);
    const back = await put(a, '/rates', { fromMonth: '2027-01', rates: null });
    expect(((await back.json()) as { rates: RateSet[] }).rates.map((r) => r.fromMonth)).toEqual(['2026-11']);
  });

  test('the day an order was signed: a real day, not after today, on a contract; null goes back to its own date', async () => {
    const sb = world();
    const path = '/contracts/SO-3/signed-on';
    expect((await put(appOn(sb, READER), path, { signedOn: '2026-11-02' })).status).toBe(403);
    const a = appOn(sb, FINANCE);
    expect((await put(a, path, { signedOn: '2026-11-31' })).status).toBe(400);
    expect((await put(a, path, { signedOn: '2999-01-01' })).status).toBe(400);
    expect((await put(a, '/contracts/SO-6/signed-on', { signedOn: '2026-11-02' })).status).toBe(404);
    expect((await put(a, '/contracts/SO-9/signed-on', { signedOn: '2026-11-02' })).status).toBe(404);

    expect((await put(a, path, { signedOn: '2026-11-02' })).status).toBe(200);
    expect((await renoPerformance(sb, CO, '2026-11-01', '2026-11-30')).orders.find((o) => o.docNo === 'SO-3')).toMatchObject({ signedOn: '2026-11-02', why: null });
    expect((await put(a, path, { signedOn: null })).status).toBe(200);
    expect(sb.tables.reno_so_contracts.find((k) => k.so_doc_no === 'SO-3')).toMatchObject({ signed_on: null });
    expect(sb.tables.mfg_so_audit_log).toMatchObject([
      { so_doc_no: 'SO-3', action: 'UPDATE_DETAILS', actor_name_snapshot: 'Finance Two', field_changes: [{ field: 'signedOn', from: null, to: '2026-11-02' }] },
      { so_doc_no: 'SO-3', field_changes: [{ field: 'signedOn', from: '2026-11-02', to: null }] },
    ]);
  });
});
