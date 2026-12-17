/* Finance splits claims over projects on their voucher (chew, 17 Dec 2026: eight of Mr Lim's claims came to RM 1,719.12
   of RM 6,400.72, each to its first line alone, because the lines finance added named no claim). Through the routes:
     · a claim split on its voucher keeps its whole amount and takes each project, also from a page opened before this;
     · on a voucher for several, each added line is the claim's it was added under, and a PO's part stays the PO's;
     · editing that draft: adding lines and taking some off moves no other claim's money; a claim taken off waits to be
       paid again, as it was; a claim the draft never had is refused;
     · cancelled, every claim waits again for its whole amount;
     · the voucher names, per line, the claim it pays. */
import { Hono } from 'hono';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from './lib/fake-scm-command';
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';

const CO = 1;
const claim = (id: string, no: string, sen: number, over: Row = {}): Row => ({
  id, company_id: CO, receipt_no: no, submitter_user_id: 'u-keng', float_id: null, status: 'HANDED_IN', payback_pv_id: null, amount_sen: sen, purchase_order_id: null,
  payee_bank_name: 'Bank', payee_account_no: '000', payee_account_name: 'LIM WEI LIANG', ...over,
});
const asked = (id: string, receipt: string, sen: number, sort: number, text: string, po: string | null = null): Row => ({
  id, receipt_id: receipt, department: 'supply', sub_department_id: null, unit_id: null, maintenance_issue_id: null, project_id: null, account_code: null,
  amount_sen: sen, description: text, sort, purchase_order_id: po,
});
const world = () => fakeSb({
  companies: [{ id: CO, code: 'TC' }], acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-11-01', fiscal_year_end_month: 8, project_limit_pct_bp: 7000, project_limit_check: false }],
  accounts: [
    { company_id: CO, account_code: '310-0010', account_name: 'MAYBANK', parent_code: null, is_active: true, acc_money: true, everyday_expense: false },
    { company_id: CO, account_code: '601-0001', account_name: 'RENOVATION COST', parent_code: null, is_active: true, acc_money: false, everyday_expense: false },
  ],
  projects: [7, 8, 9].map((id) => ({ id, company_id: CO, code: `P${id}`, name: `PROJECT ${id}`, funding: 'customer', internal_department: null, limit_pct_bp: null, budget_sen: null })),
  conts_staff: [{ id: 'u-keng', full_name: 'CHIN SU KENG' }, { id: 'u-siti', full_name: 'SITI' }],
  payment_vouchers: [], payment_voucher_lines: [], pv_allocations: [], payment_requests: [], payment_request_lines: [], staff_receipt_recoveries: [],
  /* R1 paid one PO, named on the claim; R2 two POs, named on its lines; R3 is Siti's own. */
  staff_receipts: [claim('R1', 'CLM-2612-056', 44_330, { purchase_order_id: 'PO1' }), claim('R2', 'CLM-2612-070', 50_000), claim('R3', 'CLM-2612-071', 1_500, { submitter_user_id: 'u-siti', payee_account_name: 'SITI' })],
  staff_receipt_lines: [asked('a1', 'R1', 44_330, 0, 'TC-PO-2612-061'), asked('b1', 'R2', 30_000, 0, 'TC-PO-2612-070', 'PO2'), asked('b2', 'R2', 20_000, 1, 'TC-PO-2612-071', 'PO3'), asked('c1', 'R3', 1_500, 0, 'Detergent')],
});
let db = world();
vi.mock('../src/db/supabase', () => ({ getSupabaseService: () => publicTablesOnly(Object.assign(db, { rpc: async () => ({ data: true, error: null }) }), ['projects', 'conts_staff', 'conts_units']) }));
// The lines' delete-then-insert runs in one transaction: the fake rolls back like the real one.
vi.mock('../src/scm/lib/pg-supabase-transaction', async (orig) => ({ ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand }));
const { paymentVouchers } = await import('../src/scm/routes/payment-vouchers');

const app = new Hono();
app.use('*', async (c, next) => {
  c.set('companyId' as never, CO as never);
  c.set('companyCode' as never, 'TC' as never);
  c.set('allowedCompanyIds' as never, [CO] as never);
  c.set('companies' as never, [{ id: CO, code: 'TC' }] as never);
  c.set('user' as never, { id: 7, email: 'finance@example.test', name: 'Finance', permissions: ['*'] } as never);
  await next();
});
app.route('/', paymentVouchers as never);
const send = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};
type Sent = { amountSen: number; description: string; projectId: number | null; pays: string | null };
const sent = (amountSen: number, description: string, projectId: number | null, pays: string | null): Sent => ({ amountSen, description, projectId, pays });
const bodyOf = (lines: Sent[]) => ({
  lines: lines.map(({ pays: _p, ...l }) => ({ ...l, debitAccountCode: '601-0001', department: 'supply', unitId: null })),
  claimLinks: lines.map((l) => ({ paymentRequestId: null, staffReceiptId: l.pays })),
});
const make = (payeeName: string, lines: Sent[]) => send('POST', '/', { payeeName, creditAccountCode: '310-0010', voucherDate: '2026-12-17', purpose: 'OTHER', ...bodyOf(lines) });

const receipt = (id: string) => db.tables.staff_receipts.find((r) => r.id === id)!;
const linesOf = (id: string) => db.tables.staff_receipt_lines.filter((l) => l.receipt_id === id).sort((a, b) => a.sort - b.sort);
const paidFor = (id: string) => linesOf(id).map((l) => [l.amount_sen, l.project_id, l.description, l.purchase_order_id]);
const whole = () => db.tables.staff_receipts.map((r) => [r.id, r.status, r.payback_pv_id != null, r.amount_sen, linesOf(r.id).reduce((n, l) => n + l.amount_sen, 0)]);
beforeEach(() => { db = world(); });

describe('one claim split over projects on its voucher', () => {
  test('keeps its whole amount, a line for each project; the voucher and its lines name it', async () => {
    /* A page opened before this: the added lines say nothing of what they pay. */
    const made = await make('LIM WEI LIANG', [sent(12_000, 'TC-PO-2612-061', 7, 'R1'), sent(20_000, 'TC-PO-2612-061', 8, null), sent(12_330, '', 9, null)]);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(whole()[0]).toEqual(['R1', 'CHECKED', true, 44_330, 44_330]);
    expect(paidFor('R1')).toEqual([[12_000, 7, 'TC-PO-2612-061', null], [20_000, 8, 'TC-PO-2612-061', null], [12_330, 9, null, null]]);
    expect(db.tables.payment_vouchers[0]).toMatchObject({ staff_receipt_id: 'R1', total_sen: 44_330 });
    expect(db.tables.payment_voucher_lines.map((l) => l.staff_receipt_id)).toEqual(['R1', 'R1', 'R1']);
  });
});

describe('one voucher for several claims, finance naming its payee', () => {
  const three = [
    sent(14_330, 'LIM WEI LIANG · TC-PO-2612-061', 7, 'R1'), sent(30_000, 'rest of 061', 8, 'R1'),
    sent(10_000, 'LIM WEI LIANG · TC-PO-2612-070', 7, 'R2'), sent(20_000, 'LIM WEI LIANG · TC-PO-2612-071', 9, 'R2'), sent(20_000, 'rest of 070', 8, 'R2'),
    sent(1_500, 'SITI · Detergent', null, 'R3'),
  ];
  const id = () => String(db.tables.payment_vouchers[0]!.id);

  test('each comes to all its lines, its own payee left off them, each PO to its own money', async () => {
    expect((await make('Mr Lim and Siti', three)).status).toBe(201);
    expect(whole()).toEqual([['R1', 'CHECKED', true, 44_330, 44_330], ['R2', 'CHECKED', true, 50_000, 50_000], ['R3', 'CHECKED', true, 1_500, 1_500]]);
    expect(paidFor('R1')).toEqual([[14_330, 7, 'TC-PO-2612-061', null], [30_000, 8, 'rest of 061', null]]);
    expect(paidFor('R2')).toEqual([[10_000, 7, 'TC-PO-2612-070', 'PO2'], [20_000, 9, 'TC-PO-2612-071', 'PO3'], [20_000, 8, 'rest of 070', 'PO2']]);
    const got = await send('GET', `/${db.tables.payment_vouchers[0]!.pv_number}`);
    const numbers = got.body.lines.map((l: Row) => got.body.lineSources[l.id]);
    expect(numbers).toEqual(['CLM-2612-056', 'CLM-2612-056', 'CLM-2612-070', 'CLM-2612-070', 'CLM-2612-070', 'CLM-2612-071']);
  });

  test('its draft edited: a line split, one added at the end, a claim taken off', async () => {
    await make('Mr Lim and Siti', three);
    /* R1's first line split in two, its second as it was; R2 into one line for each PO and one below them; R3 gone. */
    const edit = await send('PATCH', `/${id()}`, bodyOf([
      sent(4_330, 'TC-PO-2612-061', 7, 'R1'), sent(10_000, 'TC-PO-2612-061', 9, 'R1'), sent(30_000, 'rest of 061', 8, 'R1'),
      sent(30_000, 'TC-PO-2612-070', 7, 'R2'), sent(15_000, 'TC-PO-2612-071', 9, 'R2'), sent(5_000, 'TC-PO-2612-071', 8, 'R2'),
    ]));
    expect(edit.status, JSON.stringify(edit.body)).toBe(200);
    expect(whole()).toEqual([['R1', 'CHECKED', true, 44_330, 44_330], ['R2', 'CHECKED', true, 50_000, 50_000], ['R3', 'CHECKED', false, 1_500, 1_500]]);
    expect(paidFor('R1').map((l) => l.slice(0, 2))).toEqual([[4_330, 7], [10_000, 9], [30_000, 8]]);
    expect(paidFor('R2').map((l) => [l[0], l[3]])).toEqual([[30_000, 'PO2'], [15_000, 'PO3'], [5_000, 'PO3']]);
    expect(db.tables.payment_vouchers[0]!.total_sen).toBe(94_330);
    /* R3 waits again: another voucher takes it. */
    expect((await make('SITI', [sent(1_500, 'Detergent', null, 'R3')])).status).toBe(201);
    expect(receipt('R3').payback_pv_id).toBe(db.tables.payment_vouchers[1]!.id);
  });

  test('a page opened before this says nothing: each line is what the line it came from was', async () => {
    await make('Mr Lim and Siti', three);
    const { claimLinks: _l, ...edit } = bodyOf([
      sent(4_330, 'LIM WEI LIANG · TC-PO-2612-061', 7, null), three[1]!, three[2]!, three[3]!, three[4]!, three[5]!, sent(10_000, 'more of 061', 9, null),
    ]);
    expect((await send('PATCH', `/${id()}`, edit)).status).toBe(200);
    expect(whole().map((r) => r.slice(2))).toEqual([[true, 44_330, 44_330], [true, 50_000, 50_000], [true, 1_500, 1_500]]);
  });

  test('a claim this draft does not pay is refused, and nothing changes', async () => {
    await make('LIM WEI LIANG', three.slice(0, 5));
    const before = JSON.stringify(db.tables);
    const edit = await send('PATCH', `/${id()}`, bodyOf([...three.slice(0, 5), sent(1_500, 'Detergent', null, 'R3')]));
    expect([edit.status, edit.body.error]).toEqual([400, 'claim_links_invalid']);
    expect(JSON.stringify(db.tables)).toBe(before);
  });

  test('cancelled, every claim waits again for its whole amount', async () => {
    await make('Mr Lim and Siti', three);
    expect((await send('POST', `/${id()}/cancel`)).status).toBe(200);
    expect(whole()).toEqual([['R1', 'CHECKED', false, 44_330, 44_330], ['R2', 'CHECKED', false, 50_000, 50_000], ['R3', 'CHECKED', false, 1_500, 1_500]]);
  });
});

test('an ordinary voucher pays no claim, however it is edited', async () => {
  const { claimLinks: _l, ...plain } = bodyOf([sent(1_000, 'Courier', null, null)]);
  expect((await send('POST', '/', { payeeName: 'Courier', creditAccountCode: '310-0010', voucherDate: '2026-12-17', purpose: 'OTHER', ...plain })).status).toBe(201);
  const id = String(db.tables.payment_vouchers[0]!.id);
  const { claimLinks: _m, ...edit } = bodyOf([sent(1_000, 'Courier', null, null), sent(200, 'Box', null, null)]);
  expect((await send('PATCH', `/${id}`, edit)).status).toBe(200);
  expect(db.tables.payment_voucher_lines.map((l) => [l.amount_sen, l.staff_receipt_id ?? null, l.payment_request_id ?? null])).toEqual([[1_000, null, null], [200, null, null]]);
  expect((await send('GET', `/${db.tables.payment_vouchers[0]!.pv_number}`)).body.lineSources).toEqual({});
});
