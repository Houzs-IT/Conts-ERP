/* A unit's money on the account its contract gives (chew agreed, 22 Dec 2026; the rule itself is scm/shared/unit-money.ts).
   Pinned here, through the doors money goes in and out by:
     · money received for a unit we only manage is kept for its owner; rent of a unit rented to let on waits for its month;
     · rent of a long-term unit for another month waits too, with an entry on that month that makes it income;
     · an edit moves them, saved lines and all; a void takes them back on their own days; one refused, nothing is saved;
     · cleaning an owner pays for is the Cleaning team's; no unit, or a paper from before November 2026: as typed;
     · an owner of a managed unit is paid from what is kept for them, by a voucher, a request, a claim list or a bill. */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from '../../tests/lib/fake-scm-command';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import { SCM_SYSTEM_STAFF_ID } from '../scm/middleware/auth';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

vi.mock('../scm/lib/pg-supabase-transaction', async (orig) => ({ ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand }));
const { createReceiptHandler, updateReceiptHandler, voidReceiptHandler } = await import('../scm/routes/receipts');
const { createPaymentVoucherHandler, updatePaymentVoucherHandler, updatePvLinesHandler } = await import('../scm/routes/payment-vouchers');
const { createApInvoiceCore } = await import('../scm/routes/ap-invoices');
const { listUnitsHandler } = await import('./units-route');
const { combinedVoucherHandler } = await import('./combined-voucher');
const { claimsDeps, FULL_KEY } = await import('./petty-cash-routes');

const CO = 1;
const acct = (account_code: string, account_type: string, over: Row = {}): Row =>
  ({ account_code, account_name: account_code, account_type, parent_code: null, is_active: true, company_id: CO, special_type: null, acc_money: false, ...over });
const sub = (id: string, name: string, sort: number, fixed_key: string | null = null): Row =>
  ({ id, company_id: CO, department: 'rental', name, fixed_key, staff_department_id: null, active: true, sort });
const contract = (unit_id: string, kind: string | null, starts_on = '2026-01-01', ends_on = '2027-12-31', is_current = true): Row =>
  ({ id: `${unit_id}-${starts_on}`, unit_id, kind, starts_on, ends_on, is_current });

/** u-managed only managed, u-lease rented to let on, u-let let by the month, u-share a share of the income. */
function world(over: Record<string, Row[]> = {}, missing: Record<string, string[]> = {}) {
  const sb = publicTablesOnly(fakeSb({
    accounts: [
      acct('310-0010', 'ASSET', { acc_money: true }), acct('400-0000', 'LIABILITY', { special_type: 'SCC' }), acct('405-0004', 'LIABILITY'), acct('471-0000', 'LIABILITY'), acct('420-0010', 'LIABILITY'),
      acct('550-0060', 'INCOME'), acct('570-0000', 'INCOME'), acct('570-0010', 'INCOME'), acct('650-0020', 'EXPENSE'), acct('651-0000', 'EXPENSE'), acct('652-0000', 'EXPENSE'),
    ],
    conts_units: ['managed', 'lease', 'let', 'share'].map((k) => ({ id: `u-${k}`, building: 'MAPLE', unit_number: `Z-${k}` })),
    conts_unit_contracts: [contract('u-managed', 'managed'), contract('u-lease', 'lease'), contract('u-let', 'let'), contract('u-share', null)],
    acc_sub_departments: [sub('s-general', 'Rental (general)', 0, 'rental_general'), sub('s-clean', 'Cleaning', 1)],
    acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-09-01', fiscal_year_end_month: 8 }], acc_account_roles: [],
    acc_receipts: [], acc_receipt_lines: [], journal_entries: [], journal_entry_lines: [], payment_vouchers: [], payment_voucher_lines: [],
    ap_invoices: [], ap_invoice_lines: [], suppliers: [{ id: 's-1', company_id: CO, code: '400-X001', name: 'AN OWNER', control_account: '400-0000', status: 'ACTIVE' }],
    projects: [], pv_allocations: [], entity_audit_log: [], acc_vendor_memory: [], payment_request_recoveries: [], staff_receipt_recoveries: [],
    payment_requests: [], payment_request_lines: [], staff_receipts: [], petty_cash_floats: [], companies: [{ id: CO, code: 'CONTS' }],
    ...over,
  }, missing), ['conts_units', 'conts_unit_contracts', 'projects']);
  sb.rpcHandlers.entity_audit_writable = () => true;
  let n = 0;
  sb.rpcHandlers.next_doc_no_n = () => { n += 1; return n; };
  return sb;
}
type World = ReturnType<typeof world>;

function call(sb: World, method: 'POST' | 'PATCH' | 'GET', path: string, body?: unknown) {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => {
    for (const [k, v] of Object.entries({ supabase: sb, companyId: CO, companyCode: 'CONTS', allowedCompanyIds: [CO], companies: [{ id: CO, code: 'CONTS' }], user: { id: SCM_SYSTEM_STAFF_ID },
      houzsUser: { id: 9, name: 'Mei', permissions_set: new Set(['*', FULL_KEY]) } })) c.set(k, v);
    await next();
  });
  a.post('/receipts', createReceiptHandler);
  a.post('/receipts/:id/void', voidReceiptHandler);
  a.patch('/receipts/:id', updateReceiptHandler);
  a.post('/vouchers', createPaymentVoucherHandler);
  a.patch('/vouchers/:id', updatePaymentVoucherHandler);
  a.patch('/vouchers/:id/lines', updatePvLinesHandler);
  a.post('/combined', combinedVoucherHandler);
  a.post('/bills', async (c) => createApInvoiceCore(c, await c.req.json()));
  a.get('/units', listUnitsHandler);
  return a.request(path, method === 'GET' ? {} : { method, body: JSON.stringify(body ?? {}), headers: { 'content-type': 'application/json' } });
}
const json = async (res: Response | Promise<Response>) => { const r = await res; return { status: r.status, ...((await r.json()) as any) }; };

/** A source's live entries: the document, its day, and each line as "account side amount unit". */
const books = (sb: World, source: string) => sb.tables.journal_entries.filter((j) => j.source_type === source && j.posted && !j.reversed).map((j) => ({
  doc: j.source_doc_no, day: j.entry_date,
  lines: sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === j.id).map((l) => `${l.account_code} ${l.debit_sen ? 'dr' : 'cr'} ${l.debit_sen || l.credit_sen} ${l.unit_id ?? '-'}`),
}));
/** What an account came to in a month, every entry counted, reversals too: credits less debits. */
const moved = (sb: World, account: string, month: string): number => {
  const at = new Set(sb.tables.journal_entries.filter((j) => j.posted && String(j.entry_date).startsWith(month)).map((j) => j.id));
  return sb.tables.journal_entry_lines.filter((l) => l.account_code === account && at.has(l.journal_entry_id)).reduce((s, l) => s + l.credit_sen - l.debit_sen, 0);
};

const NO = 'CONTS-OR-2611-001';
const line = (unit: string | null, creditAccountCode: string, description: string, amountSen = 100_000, over: Row = {}): Row =>
  ({ creditAccountCode, description, amountSen, department: 'rental', ...(unit ? { unitId: `u-${unit}` } : {}), ...over });
const receive = (sb: World, receiptDate: string, ...lines: Row[]) => json(call(sb, 'POST', '/receipts', { payerName: 'TENANT', receiptDate, bankAccountCode: '310-0010', lines }));
const kept = (sb: World) => sb.tables.acc_receipt_lines.map((l) => l.credit_account_code);
const first = (sb: World) => sb.tables.acc_receipts[0]!.id as string;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-09T03:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('money received', () => {
  test('for a unit we only manage: the rent, the fee and a bill paid back are kept for its owner', async () => {
    const sb = world();
    const out = await receive(sb, '2026-11-03', line('managed', '550-0060', 'RENTAL NOV26'), line('managed', '420-0010', 'TNB NOV26', 2_000), line('share', '420-0010', 'TNB NOV26', 3_000));
    expect(out).toMatchObject({ status: 201, moved: [{ line: 1, typed: '550-0060', kept: '405-0004' }, { line: 2, typed: '420-0010', kept: '405-0004' }] });
    expect(kept(sb)).toEqual(['405-0004', '405-0004', '420-0010']);
    expect(books(sb, 'RCT')).toEqual([{ doc: NO, day: '2026-11-03', lines: ['310-0010 dr 105000 -', '405-0004 cr 100000 u-managed', '405-0004 cr 2000 u-managed', '420-0010 cr 3000 u-share'] }]);
    expect(books(sb, 'RNT')).toEqual([]);
  });

  test('rent of a unit rented to let on waits for its month to be recorded, whatever month it names', async () => {
    const sb = world();
    await receive(sb, '2026-11-03', line('lease', '550-0060', 'NOV26'), line('lease', '550-0060', 'DEC26'));
    expect(kept(sb)).toEqual(['471-0000', '471-0000']);
    expect(books(sb, 'RNT')).toEqual([]);
  });

  test('rent of a long-term unit: its own month is income at once; another waits, and is income on that month', async () => {
    const sb = world();
    expect(await receive(sb, '2026-11-26', line('let', '550-0060', 'ROOM 6 NOV26'), line('let', '550-0060', 'NO MONTH', 5_000))).not.toHaveProperty('moved');
    expect([kept(sb), books(sb, 'RNT')]).toEqual([['550-0060', '550-0060'], []]);

    const ahead = world();
    await receive(ahead, '2026-11-26', line('let', '550-0060', 'RENTAL DEC26'), line('let', '550-0060', 'NOV - DEC 26', 7_001));
    expect(kept(ahead)).toEqual(['471-0000', '471-0000']);
    expect(books(ahead, 'RNT')).toEqual([
      { doc: `${NO}/2026-11`, day: '2026-11-26', lines: ['471-0000 dr 3500 u-let', '550-0060 cr 3500 u-let'] },
      { doc: `${NO}/2026-12`, day: '2026-12-01', lines: ['471-0000 dr 100000 u-let', '550-0060 cr 100000 u-let', '471-0000 dr 3501 u-let', '550-0060 cr 3501 u-let'] },
    ]);
    expect([moved(ahead, '550-0060', '2026-11'), moved(ahead, '550-0060', '2026-12')]).toEqual([3_500, 103_501]);
  });

  test('cleaning an owner pays for is the Cleaning team’s; sold to a customer it stays', async () => {
    const sb = world();
    await receive(sb, '2026-11-05', line('share', '570-0000', 'CLEANING FEE', 10_000), line(null, '570-0000', 'CLEANING', 20_000));
    expect(sb.tables.acc_receipt_lines.map((l) => [l.credit_account_code, l.sub_department_id ?? null])).toEqual([['570-0010', 's-clean'], ['570-0000', null]]);
    expect(sb.tables.journal_entry_lines.find((l) => l.account_code === '570-0010')).toMatchObject({ department: 'rental', sub_department_id: 's-clean', unit_id: 'u-share' });
  });

  test('a receipt from before November 2026 keeps what was typed', async () => {
    const sb = world();
    await receive(sb, '2026-10-28', line('managed', '550-0060', 'NOV26'), line('lease', '550-0060', 'NOV26'), line('let', '550-0060', 'NOV26'));
    expect([kept(sb), books(sb, 'RNT')]).toEqual([['550-0060', '550-0060', '550-0060'], []]);
  });

  test('its words changed, the rent moves to the month they name; changed back, nothing is left', async () => {
    const sb = world();
    await receive(sb, '2026-11-26', line('let', '550-0060', 'RENTAL DEC26'));
    const save = (description: string, code = '471-0000') => json(call(sb, 'PATCH', `/receipts/${first(sb)}`, { lines: [line('let', code, description)] }));
    expect(await save('RENTAL JAN27')).toMatchObject({ status: 200, reposted: true });
    expect(books(sb, 'RNT').map((b) => [b.doc, b.day])).toEqual([[`${NO}/2027-01`, '2027-01-01']]);
    expect(await save('RENTAL NOV26')).toMatchObject({ status: 200, moved: [{ line: 1, typed: '471-0000', kept: '550-0060' }] });
    expect([kept(sb), books(sb, 'RNT')]).toEqual([['550-0060'], []]);
    expect(['2026-11', '2026-12', '2027-01'].map((m) => moved(sb, '550-0060', m))).toEqual([100_000, 0, 0]);
    expect(['2026-11', '2026-12', '2027-01'].map((m) => moved(sb, '471-0000', m))).toEqual([0, 0, 0]);
  });

  test('only its date changed: the saved lines are kept again by the new one', async () => {
    const sb = world();
    await receive(sb, '2026-11-26', line('let', '550-0060', 'RENTAL DEC26'));
    expect(await json(call(sb, 'PATCH', `/receipts/${first(sb)}`, { receiptDate: '2026-12-02' }))).toMatchObject({ status: 200, reposted: true });
    expect([kept(sb), books(sb, 'RNT')]).toEqual([['550-0060'], []]);
    expect(books(sb, 'RCT')).toEqual([{ doc: NO, day: '2026-12-02', lines: ['310-0010 dr 100000 -', '550-0060 cr 100000 u-let'] }]);
  });

  test('another payer, the same rent: its month’s entry stays as it is', async () => {
    const sb = world();
    await receive(sb, '2026-11-26', line('let', '550-0060', 'RENTAL DEC26'));
    const was = sb.tables.journal_entries.find((j) => j.source_type === 'RNT')!.je_no;
    expect(await json(call(sb, 'PATCH', `/receipts/${first(sb)}`, { payerName: 'ANOTHER' }))).toMatchObject({ status: 200 });
    expect(sb.tables.journal_entries.filter((j) => String(j.source_type).startsWith('RNT')).map((j) => [j.je_no, j.reversed ?? false])).toEqual([[was, false]]);
  });

  test('void: the rent is taken back on the day it was booked on', async () => {
    const sb = world();
    await receive(sb, '2026-11-26', line('let', '550-0060', 'RENTAL JAN27'));
    expect((await call(sb, 'POST', `/receipts/${first(sb)}/void`)).status).toBe(200);
    expect(books(sb, 'RNT')).toEqual([]);
    expect(moved(sb, '550-0060', '2027-01')).toBe(0);
    expect(['2026-11', '2026-12', '2027-01'].reduce((s, m) => s + moved(sb, '471-0000', m), 0)).toBe(0);
  });

  test('a rent the ledger refuses, or contracts that cannot be read: nothing is saved', async () => {
    const sb = world();
    sb.tables.accounts.splice(sb.tables.accounts.findIndex((a) => a.account_code === '550-0060'), 1);
    expect((await receive(sb, '2026-11-26', line('let', '471-0000', 'RENTAL DEC26'))).status).toBe(500);
    expect([sb.tables.acc_receipts, sb.tables.acc_receipt_lines, sb.tables.journal_entries]).toEqual([[], [], []]);

    const blind = world({}, { conts_unit_contracts: ['kind'] });
    expect((await call(blind, 'POST', '/receipts', { payerName: 'X', receiptDate: '2026-11-03', bankAccountCode: '310-0010', lines: [line('let', '550-0060', 'NOV26')] })).status).toBe(500);
    expect(blind.tables.acc_receipts).toEqual([]);
  });
});

describe('money paid out', () => {
  const pay = (unit: string | null, debitAccountCode: string, description: string, amountSen = 100_000): Row => ({ debitAccountCode, description, amountSen, department: 'rental', ...(unit ? { unitId: `u-${unit}` } : {}) });
  const voucher = (sb: World, voucherDate: string, ...lines: Row[]) => json(call(sb, 'POST', '/vouchers', { payeeName: 'AN OWNER', creditAccountCode: '310-0010', purpose: 'OTHER', voucherDate, lines }));
  const debits = (sb: World) => sb.tables.payment_voucher_lines.map((l) => l.debit_account_code);

  test('the owner of a managed unit is paid from what is kept for them; its bills, and other units, as typed', async () => {
    const sb = world();
    const out = await voucher(sb, '2026-12-04', pay('managed', '550-0060', 'RENTAL DEC 2026'), pay('managed', '651-0000', 'RENTAL DEC 2026'), pay('managed', '650-0020', 'TNB NOV26'),
      pay('lease', '550-0060', 'RENTAL BACK'), pay('lease', '651-0000', 'RENTAL DEC26'), pay('let', '651-0000', 'RENTAL DEC26'), pay('share', '652-0000', 'NOV26'), pay(null, '550-0060', 'X'));
    expect(out.status).toBe(201);
    expect(debits(sb)).toEqual(['405-0004', '405-0004', '650-0020', '471-0000', '651-0000', '651-0000', '652-0000', '550-0060']);
    const old = world();
    await voucher(old, '2026-10-05', pay('managed', '550-0060', 'RENTAL OCT 2026'));
    expect(debits(old)).toEqual(['550-0060']);
  });

  test('a draft edited: by the unit a line names, or the one it had', async () => {
    const sb = world();
    const { id } = await voucher(sb, '2026-12-04', pay('share', '650-0020', 'TNB', 1_000), pay('managed', '650-0020', 'TNB', 2_000));
    const edit = (...lines: Row[]) => json(call(sb, 'PATCH', `/vouchers/${id}`, { lines }));
    expect((await edit(pay('managed', '550-0060', 'RENTAL DEC26', 1_000), pay(null, '652-0000', 'RENTAL DEC26', 2_000))).status).toBe(200);
    expect(sb.tables.payment_voucher_lines.map((l) => [l.debit_account_code, l.unit_id])).toEqual([['405-0004', 'u-managed'], ['405-0004', 'u-managed']]);
  });

  test('made from a request: only its accounts change, and those by the unit the request names', async () => {
    const sb = world();
    const { id } = await voucher(sb, '2026-12-04', pay('managed', '650-0020', 'RENTAL DEC26'));
    sb.tables.payment_vouchers[0]!.payment_request_id = 'q-1';
    expect((await json(call(sb, 'PATCH', `/vouchers/${id}`, { lines: [pay(null, '550-0060', 'RENTAL DEC26')] }))).status).toBe(200);
    expect(debits(sb)).toEqual(['405-0004']);
  });

  test('a posted voucher’s lines changed: its entry takes the account too', async () => {
    const sb = world();
    const { id, pvNumber } = await voucher(sb, '2026-12-04', pay('managed', '650-0020', 'RENTAL DEC26'));
    Object.assign(sb.tables.payment_vouchers[0]!, { status: 'POSTED' });
    sb.tables.journal_entries.push({ id: 'je-1', je_no: 'JE-1', company_id: CO, source_type: 'PV', source_doc_no: pvNumber, entry_date: '2026-12-04', total_debit_sen: 100_000, total_credit_sen: 100_000, reversed: false, posted: true });
    expect(await json(call(sb, 'PATCH', `/vouchers/${id}/lines`, { lines: [{ lineNo: 1, debitAccountCode: '550-0060' }] }))).toMatchObject({ status: 200, changed: 1 });
    expect(books(sb, 'PV')[0]!.lines).toEqual(['405-0004 dr 100000 u-managed', '310-0010 cr 100000 -']);
  });

  test('payment requests put on one voucher, and a bill', async () => {
    const sb = world({
      payment_requests: [{ id: 'q-1', company_id: CO, request_no: 'PRQ-1', type: 'PAYMENT', requester_user_id: 'u1', supplier_id: null, payee_name: 'AN OWNER', payee_to_check: false, note: null, amount_sen: 100_000, status: 'SUBMITTED', ap_invoice_id: null, ap_paid_before_sen: 0, source_key: null }],
      payment_request_lines: [{ id: 'l-1', request_id: 'q-1', department: 'rental', unit_id: 'u-managed', maintenance_issue_id: null, project_id: null, account_code: '550-0060', amount_sen: 100_000, description: 'RENTAL DEC 2026', sort: 0 }],
    });
    const real = claimsDeps.createVoucher, sent: Array<Record<string, any>> = [];
    claimsDeps.createVoucher = async (_c, b) => { sent.push(b); return { ok: false, status: 409, body: { error: 'stop' } }; };
    try { await call(sb, 'POST', '/combined', { requestIds: ['q-1'], bankAccountCode: '310-0010' }); }
    finally { claimsDeps.createVoucher = real; }
    expect(sent[0]!.lines.map((l: Row) => l.debitAccountCode)).toEqual(['405-0004']);

    const bill = await json(call(sb, 'POST', '/bills', { supplierId: 's-1', supplierInvoiceRef: 'DEC', invoiceDate: '2026-12-01', lines: [pay('managed', '550-0060', 'RENTAL DEC 2026'), pay('let', '651-0000', 'RENTAL DEC 2026')] }));
    expect(bill.status).toBe(201);
    expect(sb.tables.ap_invoice_lines.map((l) => l.debit_account_code)).toEqual(['405-0004', '651-0000']);
  });
});

test('the unit list says which contracts a line will go by; a unit with none of them says nothing', async () => {
  const sb = world();
  const { units } = await json(call(sb, 'GET', '/units'));
  expect(units.find((u: Row) => u.id === 'u-managed').contracts).toEqual([{ kind: 'managed', startsOn: '2026-01-01', endsOn: '2027-12-31', current: true }]);
  expect(units.find((u: Row) => u.id === 'u-share')).not.toHaveProperty('contracts');
});
