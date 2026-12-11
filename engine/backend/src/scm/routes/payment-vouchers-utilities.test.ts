/* The voucher list's Payments / Utility bills split and its Due today count (finance, 11 Dec 2026). */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../lib/fake-postgrest';
import { dueOnHandler, listPaymentVouchersHandler } from './payment-vouchers';

const pv = (id: string, no: string, date: string, over: Record<string, unknown> = {}) => ({
  id, company_id: 1, pv_number: no, voucher_date: date, payee_name: 'Someone', supplier_id: null, credit_account_code: '310-0010', currency: 'MYR',
  exchange_rate: 1, purpose: 'OTHER', notes: null, total_sen: 100, status: 'DRAFT', submitted_at: null, checked_at: null, approved_at: null,
  payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: null, ...over,
});
const line = (pvId: string, code: string, over: Record<string, unknown> = {}) => ({
  id: `${pvId}-l`, company_id: 1, pv_id: pvId, line_no: 1, description: 'x', debit_account_code: code, amount_sen: 100, unit_id: null, project_id: null,
  payment_request_id: null, staff_receipt_id: null, ...over,
});
const world = () => publicTablesOnly(fakeSb({
  payment_vouchers: [
    pv('pv-1', 'TC-PV-1', '2026-12-01', { payment_request_id: 'prq-1' }),   // a supplier payment, due 11 Dec
    pv('pv-2', 'TC-PV-2', '2026-12-02'),                                    // TNB: debits the electricity accrual
    pv('pv-3', 'TC-PV-3', '2026-12-03', { payment_request_id: 'prq-3' }),   // Indah Water: pays a utility request, due 11 Dec
    pv('pv-4', 'TC-PV-4', '2026-12-04', { payment_request_id: 'prq-4', status: 'POSTED' }), // due 11 Dec but already paid
    pv('pv-5', 'TC-PV-5', '2026-12-05', { payment_request_id: 'prq-5', submitted_at: '2026-12-06T01:00:00Z' }), // prepared, due 8 Dec: overdue
    pv('pv-7', 'TC-PV-7', '2026-12-05', { payment_request_id: 'prq-7' }), // due 14 Dec: soon
    pv('pv-8', 'TC-PV-8', '2026-12-05', { payment_request_id: 'prq-8' }), // due 15 Dec: past the 3 days
    pv('pv-6', 'TC-PV-6', '2026-12-05', { payment_request_id: 'prq-6', status: 'POSTED' }), // due 8 Dec but paid
  ],
  payment_voucher_lines: [line('pv-1', '601-0040'), line('pv-2', '420-0010'), line('pv-3', '640-0010'), line('pv-4', '601-0040'), line('pv-5', '601-0040'), line('pv-6', '601-0040'), line('pv-7', '601-0040'), line('pv-8', '601-0040')],
  suppliers: [], acc_supplier_advances: [], pv_allocations: [], ap_invoice_lines: [], petty_cash_floats: [], staff_receipts: [],
  payment_requests: [
    { id: 'prq-1', company_id: 1, request_no: 'PRQ-1', ap_invoice_id: null, wanted_on: '2026-12-11', requester_user_id: 's-1', source_key: null },
    { id: 'prq-3', company_id: 1, request_no: 'PRQ-3', ap_invoice_id: null, wanted_on: '2026-12-11', requester_user_id: 's-1', source_key: 'utility:abc' },
    { id: 'prq-5', company_id: 1, request_no: 'PRQ-5', ap_invoice_id: null, wanted_on: '2026-12-08', requester_user_id: 's-1', source_key: null },
    { id: 'prq-6', company_id: 1, request_no: 'PRQ-6', ap_invoice_id: null, wanted_on: '2026-12-08', requester_user_id: 's-1', source_key: null },
    { id: 'prq-7', company_id: 1, request_no: 'PRQ-7', ap_invoice_id: null, wanted_on: '2026-12-14', requester_user_id: 's-1', source_key: null },
    { id: 'prq-8', company_id: 1, request_no: 'PRQ-8', ap_invoice_id: null, wanted_on: '2026-12-15', requester_user_id: 's-1', source_key: null },
    { id: 'prq-4', company_id: 1, request_no: 'PRQ-4', ap_invoice_id: null, wanted_on: '2026-12-11', requester_user_id: 's-1', source_key: null },
  ],
  staff_bank_details: [], conts_employee_bank: [], conts_staff: [{ id: 's-1', full_name: 'Ivy' }], conts_units: [], conts_maintenance_jobs: [], projects: [],
}), ['conts_staff', 'conts_units', 'conts_maintenance_jobs', 'projects', 'conts_employee_bank']);

const get = async (path: string) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', world()); c.set('companyId', 1); await next(); });
  a.get('/', listPaymentVouchersHandler);
  a.get('/due-on', dueOnHandler);
  const res = await a.request(path);
  expect(res.status).toBe(200);
  return await res.json() as { paymentVouchers: Array<{ pv_number: string }>; total: number; groupCounts?: { payments: number; utilities: number }; count?: number };
};
const nos = (b: { paymentVouchers: Array<{ pv_number: string }> }) => b.paymentVouchers.map((v) => v.pv_number).sort();

describe('Payments and Utility bills', () => {
  test('a voucher debiting a utility accrual, or paying a utility request, is under Utility bills; the rest under Payments', async () => {
    const utilities = await get('/?page=0&pageSize=50&group=utilities');
    expect(nos(utilities)).toEqual(['TC-PV-2', 'TC-PV-3']);
    expect(utilities.total).toBe(2);
    expect(utilities.groupCounts).toEqual({ payments: 6, utilities: 2 });
    const payments = await get('/?page=0&pageSize=50&group=payments');
    expect(nos(payments)).toEqual(['TC-PV-1', 'TC-PV-4', 'TC-PV-5', 'TC-PV-6', 'TC-PV-7', 'TC-PV-8']);
  });
  test('the page is cut after the split', async () => {
    const first = await get('/?page=0&pageSize=1&group=utilities&sort=voucher_date:asc');
    expect(first.paymentVouchers.map((v) => v.pv_number)).toEqual(['TC-PV-2']);
    expect(first.total).toBe(2);
    expect((await get('/?page=1&pageSize=1&group=utilities&sort=voucher_date:asc')).paymentVouchers.map((v) => v.pv_number)).toEqual(['TC-PV-3']);
  });
  test('with no group asked, the list is every voucher, as before', async () => {
    expect((await get('/?page=0&pageSize=50')).total).toBe(8);
  });
});

describe('Due today', () => {
  test('counts the vouchers still to pay whose Wanted by is the day, payments and utilities alike', async () => {
    const today = await get('/due-on?on=2026-12-11');
    expect(today.count).toBe(2);
    expect((today as { overdue?: number }).overdue).toBe(1);
    expect((today as { soon?: number }).soon).toBe(1);
    expect((await get('/due-on?on=2026-12-12')).count).toBe(0);
  });
  test('due= lists them, whatever the tab', async () => {
    expect(nos(await get('/?page=0&pageSize=50&due=2026-12-11&group=payments'))).toEqual(['TC-PV-1', 'TC-PV-3']);
  });
});

describe('Overdue', () => {
  test('overdue= lists the vouchers still to pay whose Wanted by has passed; a paid one is not', async () => {
    expect(nos(await get('/?page=0&pageSize=50&overdue=2026-12-11&group=utilities'))).toEqual(['TC-PV-5']);
  });
});

describe('Due soon', () => {
  test('soon= lists the vouchers still to pay due in the next 3 days, not today and not later', async () => {
    expect(nos(await get('/?page=0&pageSize=50&soon=2026-12-11'))).toEqual(['TC-PV-7']);
  });
});
