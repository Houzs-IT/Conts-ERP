import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import { listRequestsHandler } from './payment-request-routes';
import { FULL_KEY, financeReceiptsHandler } from './petty-cash-routes';

/* A request or claim opened on its own page reads that one alone (`?id=`): it says exactly what the list says of it, and
   nothing at all of one the list would not have shown. */
const CO = 1;
const request = (id: string, more: Record<string, unknown> = {}) => ({
  id, company_id: CO, request_no: `PRQ-${id}`, type: 'PAYMENT', requester_user_id: 'u-ops', supplier_id: 'S1', payee_name: 'ACE', payee_to_check: false,
  purchase_order_id: null, wanted_on: null, owes_formal_invoice: false, note: null, amount_sen: 10_000, status: 'SUBMITTED', created_at: '2026-12-01T00:00:00Z',
  ap_invoice_id: null, parent_request_id: null, asked_lines: null, source_key: null, ...more,
});
const receipt = (id: string, more: Record<string, unknown> = {}) => ({
  id, company_id: CO, receipt_no: `CLM-${id}`, submitter_user_id: 'u-ops', float_id: null, spend_date: '2026-12-01', amount_sen: 5_000, vendor_name: 'SHOP', note: null,
  status: 'HANDED_IN', payback_pv_id: null, topup_pv_id: null, source: 'web', payee_bank_name: 'Maybank', payee_account_no: '112233445566', payee_account_name: 'Wei Wen',
  supplier_id: null, purchase_order_id: null, reno_reviewed_by: null, ...more,
});
const world = () => publicTablesOnly(fakeSb({
  payment_requests: [
    request('Q1'), request('Q2', { type: 'DEPOSIT', status: 'PAID', ap_invoice_id: 'B1' }), request('Q3', { parent_request_id: 'Q2', ap_invoice_id: 'B1' }),
    request('QT', { source_key: 'pettycash-topup:F1:1' }), request('QX', { company_id: 2 }),
  ],
  payment_request_lines: ['Q1', 'Q2', 'Q3', 'QT', 'QX'].map((q) => ({ id: `L-${q}`, request_id: q, department: 'supply', unit_id: 'U1', maintenance_issue_id: null, project_id: 7, account_code: null, amount_sen: 10_000, description: 'Tiles', sort: 0 })),
  payment_request_files: [{ id: 'f1', request_id: 'Q1', file_name: 'a.pdf', mime: 'application/pdf', official_doc: false }],
  payment_request_recoveries: [],
  payment_vouchers: [{ id: 'PV1', company_id: CO, pv_number: 'PV-1', status: 'POSTED', payment_request_id: 'Q2', petty_cash_float_id: null }],
  payment_voucher_lines: [{ pv_id: 'PV1', payment_request_id: 'Q2', amount_sen: 10_000, project_id: 7 }],
  pv_allocations: [], ap_invoice_lines: [],
  ap_invoices: [{ id: 'B1', company_id: CO, invoice_number: 'API-1', status: 'POSTED', provisional: true, total_sen: 30_000, paid_sen: 10_000, payment_request_id: 'Q2' }],
  petty_cash_floats: [{ id: 'F1', company_id: CO, department_id: 'd1', keeper_user_id: 'u-ops', account_code: '315-0101', opening_sen: 0, float_sen: 50_000, warn_pct: 20, active: true }],
  petty_cash_events: [], departments: [{ id: 'd1', name: 'Maintenance' }],
  staff_receipts: [receipt('C1'), receipt('C2', { status: 'PAID_BACK' }), receipt('CF', { float_id: 'F1' }), receipt('CX', { company_id: 2 })],
  staff_receipt_lines: [], staff_receipt_files: [], staff_receipt_recoveries: [], staff_bank_details: [], conts_employee_bank: [],
  conts_staff: [{ id: 'u-ops', full_name: 'Wei Wen' }], conts_departments: [{ id: 'd1', name: 'Maintenance' }],
  conts_units: [{ id: 'U1', building: 'Agile', unit_number: 'A-1', unit_code: null }], conts_maintenance_jobs: [], purchase_orders: [],
  projects: [{ id: 7, company_id: CO, code: 'P7', name: 'SHOWROOM', funding: 'internal', limit_pct_bp: null, budget_sen: 100_000 }],
  project_limit_requests: [], acc_company_settings: [{ company_id: CO, project_limit_pct_bp: 7000 }],
}), ['conts_maintenance_jobs', 'conts_units', 'conts_staff', 'projects', 'conts_employee_bank', 'conts_departments']);

const app = (perms: string[]) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', world()); c.set('companyId', CO); c.set('houzsUser', { name: 'Chew', permissions_set: new Set(perms) }); await next(); });
  a.get('/requests', listRequestsHandler);
  a.get('/receipts', financeReceiptsHandler);
  return async (path: string) => {
    const res = await a.request(path);
    expect(res.status).toBe(200);
    return Object.values((await res.json()) as Record<string, Array<{ id: string }>>)[0]!;
  };
};

describe.each([['requests', ['Q1', 'Q2', 'Q3', 'QT'], ['QX', 'nobody']], ['receipts', ['C1', 'C2'], ['CX', 'CF', 'nobody']]] as const)('one of the %s', (list, shown, hidden) => {
  test.each([['Ledger full', [FULL_KEY]], ['view only', []]])('is what the list shows of it (%s)', async (_who, perms) => {
    const get = app(perms);
    const all = await get(`/${list}`);
    expect(all.map((r) => r.id).sort()).toEqual([...shown].sort());
    for (const id of shown) expect(await get(`/${list}?id=${id}`)).toEqual(all.filter((r) => r.id === id));
  });
  test('is nothing when the list hides it: another company, or a petty cash receipt among the claims', async () => {
    const get = app([FULL_KEY]);
    for (const id of hidden) expect(await get(`/${list}?id=${id}`)).toEqual([]);
  });
});
