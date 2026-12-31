import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import { financeFormalInvoicesHandler } from './formal-invoice-routes';
import { FULL_KEY, financeReceiptsHandler } from './petty-cash-routes';
import { requestPayments } from './request-vouchers';
/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the routes under test */

/* What the finance lists cost in reads: nothing that stands alone waits for another, and nothing is read twice. */
const CO = 1;
type Read = { table: string; asked: number; answered: number };

/** The fake, noting when each read is asked and answered. Every answer takes one timer turn, as a round trip does. */
function watched(sb: any, reads: Read[]) {
  let clock = 0;
  const wrap = (b: any, table: string): any => new Proxy(b, {
    get(t, p) {
      const v = t[p];
      if (p === 'then') {
        return (ok: any, bad: any) => {
          const r: Read = { table, asked: ++clock, answered: 0 };
          reads.push(r);
          return new Promise((done) => setTimeout(done, 1)).then(() => { r.answered = ++clock; return new Promise(v.bind(t)); }).then(ok, bad);
        };
      }
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => { const out = v.apply(t, args); return out && typeof out === 'object' ? wrap(out, table) : out; };
    },
  });
  const client = (inner: any): any => ({ ...inner, from: (name: string) => wrap(inner.from(name), name), schema: (s: string) => client(inner.schema(s)) });
  return client(sb);
}

const world = () => publicTablesOnly(fakeSb({
  payment_requests: [{ id: 'Q1', company_id: CO, request_no: 'PRQ-1', type: 'PAYMENT', requester_user_id: 'u', supplier_id: null, payee_name: 'ACE', amount_sen: 100, status: 'SUBMITTED', official_doc: 'OWED', created_at: '2026-12-01T00:00:00Z', source_key: null }],
  payment_request_lines: [], payment_request_files: [], payment_request_recoveries: [], payment_request_revisions: [],
  payment_vouchers: [], payment_voucher_lines: [], pv_allocations: [], ap_invoices: [], purchase_orders: [], production_orders: [],
  staff_receipts: [1, 2].map((n) => ({ id: `C${n}`, company_id: CO, receipt_no: `CLM-${n}`, submitter_user_id: 'u', float_id: null, spend_date: '2026-12-01', amount_sen: 100, status: 'HANDED_IN', official_doc: 'OWED', payback_pv_id: null, payee_account_no: null, purchase_order_id: null, reno_reviewed_by: null })),
  staff_receipt_lines: [1, 2].map((n) => ({ id: `L${n}`, receipt_id: `C${n}`, department: 'supply', project_id: n, amount_sen: 100, account_code: null, sort: 0 })),
  staff_receipt_files: [], staff_receipt_recoveries: [], staff_receipt_split_drafts: [], staff_bank_details: [], conts_employee_bank: [], petty_cash_floats: [],
  conts_staff: [{ id: 'u', full_name: 'Wei Wen' }], conts_departments: [], conts_units: [], conts_maintenance_jobs: [],
  projects: [1, 2].map((id) => ({ id, company_id: CO, code: `P${id}`, name: 'ROOM', funding: 'internal', limit_pct_bp: null, budget_sen: 10 })),
  project_limit_requests: [], acc_company_settings: [{ company_id: CO, project_limit_pct_bp: 7000 }], accounts: [],
}), ['conts_maintenance_jobs', 'conts_units', 'conts_staff', 'projects', 'conts_employee_bank', 'conts_departments']);

async function get(handler: (c: any) => Promise<Response>) {
  const reads: Read[] = [];
  const sb = watched(world(), reads);
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Chew', permissions_set: new Set([FULL_KEY]) }); await next(); });
  a.get('/x', handler);
  const res = await a.request('/x');
  expect(res.status).toBe(200);
  return { reads, body: (await res.json()) as any, of: (t: string) => reads.filter((r) => r.table === t) };
}

describe('what a finance list reads', () => {
  test('formal invoices: the claims are being read before the requests have finished', async () => {
    const { of, body } = await get(financeFormalInvoicesHandler);
    expect([body.requests.length, body.receipts.length]).toEqual([1, 2]);
    expect(of('staff_receipt_lines')[0]!.asked).toBeLessThan(of('payment_request_lines')[0]!.answered);
  });

  test('claims: the staff names and the limit settings are read once, however many projects', async () => {
    const { of, body } = await get(financeReceiptsHandler);
    expect(body.receipts.map((r: any) => r.overLimit)).toEqual([true, true]);
    expect(of('projects').length).toBeGreaterThanOrEqual(2);
    expect(of('conts_staff')).toHaveLength(1);
    expect(of('acc_company_settings')).toHaveLength(1);
  });

  test('a long list of requests: the parts of their vouchers are read side by side', async () => {
    const reads: Read[] = [];
    await requestPayments(watched(world(), reads), Array.from({ length: 400 }, (_, i) => `q${i}`));
    const named = reads.filter((r) => r.table === 'payment_vouchers');
    expect(named).toHaveLength(3);
    expect(named[2]!.asked).toBeLessThan(named[0]!.answered);
  });
});
