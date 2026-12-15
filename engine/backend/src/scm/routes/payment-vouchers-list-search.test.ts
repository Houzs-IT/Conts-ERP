/* The voucher list's search and sort through the handler (finance, 7 Dec 2026): a claim number finds the voucher paying
 * it, and a worked-out column (Wanted by) sorts the whole list before the page is cut, not the page shown. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../lib/fake-postgrest';
import { listPaymentVouchersHandler } from './payment-vouchers';

const pv = (id: string, no: string, date: string, over: Record<string, unknown> = {}) => ({
  id, company_id: 1, pv_number: no, voucher_date: date, payee_name: 'Someone', supplier_id: null, credit_account_code: '310-0010', currency: 'MYR',
  exchange_rate: 1, purpose: 'OTHER', notes: null, total_sen: 100, status: 'DRAFT', submitted_at: null, checked_at: null, approved_at: null,
  payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: null, ...over,
});
const world = () => publicTablesOnly(fakeSb({
  payment_vouchers: [
    pv('pv-1', 'TC-HPV-2612-001', '2026-12-01', { payment_request_id: 'prq-1' }),
    pv('pv-2', 'TC-HPV-2612-002', '2026-12-02', { staff_receipt_id: 'sr-1' }),
    pv('pv-3', 'TC-HPV-2612-003', '2026-12-03', { payment_request_id: 'prq-3' }),
  ],
  suppliers: [], acc_supplier_advances: [], payment_voucher_lines: [], pv_allocations: [], ap_invoice_lines: [], petty_cash_floats: [],
  payment_requests: [
    { id: 'prq-1', company_id: 1, request_no: 'PRQ-2612-001', ap_invoice_id: null, wanted_on: '2026-12-20', requester_user_id: 's-1' },
    { id: 'prq-3', company_id: 1, request_no: 'PRQ-2612-003', ap_invoice_id: null, wanted_on: '2026-12-04', requester_user_id: 's-1' },
  ],
  staff_receipts: [{ id: 'sr-1', company_id: 1, receipt_no: 'CLM-2611-008', submitter_user_id: 's-2', payback_pv_id: 'pv-2', float_id: null }],
  staff_bank_details: [], conts_employee_bank: [],
  conts_staff: [{ id: 's-1', full_name: 'Ivy' }, { id: 's-2', full_name: 'Alex Goh' }],
  conts_units: [], conts_maintenance_jobs: [], projects: [],
}), ['conts_staff', 'conts_units', 'conts_maintenance_jobs', 'projects', 'conts_employee_bank']);

const list = async (query: string) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', world()); c.set('companyId', 1); await next(); });
  a.get('/', listPaymentVouchersHandler);
  const res = await a.request(`/?${query}`);
  expect(res.status).toBe(200);
  return await res.json() as { paymentVouchers: Array<{ pv_number: string }>; total: number };
};

describe('the voucher list', () => {
  test('a claim number, or the requester, finds the voucher that pays it', async () => {
    expect((await list('page=0&pageSize=50&q=CLM-2611-008')).paymentVouchers.map((v) => v.pv_number)).toEqual(['TC-HPV-2612-002']);
    expect((await list('page=0&pageSize=50&q=alex')).paymentVouchers.map((v) => v.pv_number)).toEqual(['TC-HPV-2612-002']);
  });
  test('Wanted by sorts the whole list, then the page is cut; a voucher with none comes last', async () => {
    const first = await list('page=0&pageSize=2&sort=wanted_on:asc');
    expect(first.total).toBe(3);
    expect(first.paymentVouchers.map((v) => v.pv_number)).toEqual(['TC-HPV-2612-003', 'TC-HPV-2612-001']);
    expect((await list('page=1&pageSize=2&sort=wanted_on:asc')).paymentVouchers.map((v) => v.pv_number)).toEqual(['TC-HPV-2612-002']);
  });
});
