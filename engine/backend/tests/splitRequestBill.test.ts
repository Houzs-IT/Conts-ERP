/* One payment request booked as two AP invoices (finance, 24 Dec 2026: "provide me the option to split bill"; migration
   0546, src/conts/request-bills.ts). Pinned:
     · both bills are made or neither; each takes its own papers; the request follows both;
     · part paid when one is paid, paid when both are;
     · one cancelled: the request keeps the other and its amount, and the missing one can be made again; both cancelled:
       the request is what was first asked;
     · every reader finds the request from either bill, and either bill from the request;
     · a half that was not kept leaves who made it and why it went. */
import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from './lib/fake-scm-command';

vi.mock('../src/scm/lib/pg-supabase-transaction', async (orig) => ({ ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand }));
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { apInvoices } from '../src/scm/routes/ap-invoices';
import { pvIdsDueOn, voucherSources } from '../src/scm/routes/payment-vouchers-listing';
import { settleRequestsOfBillBestEffort } from '../src/conts/claims-voucher-hooks';
import { REQ_COLS, views } from '../src/conts/payment-request-routes';
import { projectLimit } from '../src/conts/project-limit';

const CO = 1;
const acct = (code: string, over: Row = {}): Row => ({ company_id: CO, account_code: code, account_name: code, account_type: 'EXPENSE', parent_code: null, is_active: true, special_type: null, ...over });
const reqRow = (over: Row = {}): Row => ({
  id: 'Q1', company_id: CO, request_no: 'PRQ-2612-001', type: 'PAYMENT', requester_user_id: 'u-ops', supplier_id: 'S1', payee_name: 'A&A', payee_to_check: false, purchase_order_id: null,
  wanted_on: '2026-12-30', owes_formal_invoice: false, note: null, amount_sen: 97_000, status: 'SUBMITTED', ap_invoice_id: null, ap_paid_before_sen: 0, parent_request_id: null,
  asked_lines: null, asked_amount_sen: null, created_at: '2026-12-24T00:00:00Z', ...over });

function world(request: Row = {}) {
  const sb = publicTablesOnly(fakeSb({
    accounts: [acct('900-A001'), acct('900-A002'), acct('400-0000', { account_type: 'LIABILITY', special_type: 'SCC' })],
    suppliers: [{ id: 'S1', company_id: CO, code: '400-A001', name: 'A&A', control_account: null }],
    acc_account_roles: [], purchase_invoices: [], purchase_orders: [], journal_entries: [], journal_entry_lines: [],
    ap_invoices: [], ap_invoice_lines: [], acc_ap_invoice_files: [],
    payment_requests: [reqRow(request)],
    payment_request_lines: [{ id: 'L1', request_id: 'Q1', department: 'supply', sub_department_id: null, unit_id: null, maintenance_issue_id: 'M1', project_id: 7, account_code: null, amount_sen: 97_000, description: 'Inspection', sort: 0 }],
    payment_request_files: ['F1', 'F2'].map((id) => ({ id, request_id: 'Q1', r2_key: `k/${id}`, file_name: `${id}.pdf`, mime: 'application/pdf', created_at: '2026-12-24' })),
    payment_request_recoveries: [], payment_vouchers: [], payment_voucher_lines: [], pv_allocations: [], staff_receipts: [], staff_receipt_lines: [], petty_cash_floats: [],
    projects: [{ id: 7, company_id: CO, code: 'P7', name: 'ASTRUM', funding: 'internal', limit_pct_bp: null, budget_sen: 1_000_000 }],
    project_limit_requests: [], acc_company_settings: [{ company_id: CO, project_limit_pct_bp: 7000 }],
    conts_staff: [{ id: 'u-ops', full_name: 'Wei Wen' }], conts_units: [], conts_maintenance_jobs: [], conts_employee_bank: [],
  }), ['conts_maintenance_jobs', 'conts_units', 'conts_staff', 'projects', 'conts_employee_bank']);
  const app = new Hono();
  app.use('*', async (c, next) => {
    const set = (k: string, v: unknown) => c.set(k as never, v as never);
    set('supabase', sb); set('companyId', CO); set('user', { id: SCM_SYSTEM_STAFF_ID }); set('allowedCompanyIds', [CO]); set('companies', [{ id: CO, code: 'HC' }]); set('companyCode', 'HC');
    set('houzsUser', { name: 'Aina', permissions_set: ['create', 'write', 'post', 'cancel'].map((k) => `scm.payment_voucher.${k}`) });
    await next();
  });
  app.route('/ap-invoices', apInvoices);
  const env = { SLIPS: { put: async () => {}, delete: async () => {}, get: async () => ({ arrayBuffer: async () => new ArrayBuffer(4) }) } };
  const send = (path: string, body: unknown = {}) => app.request(`/ap-invoices${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, env);
  return { sb, app, env, send, req: () => sb.tables.payment_requests[0]!, bill: (part: number) => sb.tables.ap_invoices.filter((b) => b.request_part === part && b.status !== 'CANCELLED')[0]! };
}
const half = (ref: string, amountSen: number, fileIds: string[], over: Row = {}) => ({ supplierInvoiceRef: ref, invoiceDate: '2026-12-20', fileIds,
  lines: [{ description: ref, debitAccountCode: '900-A001', amountSen, department: 'supply', projectId: 7, ...over }] });
const split = (a = half('A-1', 50_000, ['F1'], { sourceRequestLineId: '11111111-1111-4111-8111-111111111111' }), b = half('A-2', 47_000, ['F2'])) =>
  ({ supplierId: 'S1', paymentRequestId: 'Q1', splitBills: [a, b] });
const kept = (w: ReturnType<typeof world>) => (w.sb.tables.entity_audit_log ?? []).map((r) => [r.actor_name_snapshot, r.action, String(r.entity_doc_no).slice(-3), r.note]);
const linesOf = (w: ReturnType<typeof world>) => w.sb.tables.payment_request_lines.slice().sort((a, b) => a.sort - b.sort).map((l) => [l.description, l.amount_sen]);

describe('splitting', () => {
  test('two drafts, a paper each, both of the request, which follows both', async () => {
    const w = world();
    const res = await w.send('', split());
    expect(res.status).toBe(201);
    expect(((await res.json()) as { invoices: unknown[] }).invoices).toHaveLength(2);
    expect(w.sb.tables.ap_invoices.map((b) => [b.request_part, b.payment_request_id, b.status, b.total_sen, b.supplier_invoice_ref])).toEqual([[1, 'Q1', 'DRAFT', 50_000, 'A-1'], [2, 'Q1', 'DRAFT', 47_000, 'A-2']]);
    expect(w.sb.tables.acc_ap_invoice_files.map((f) => [f.ap_invoice_id, f.file_name])).toEqual([[w.bill(1).id, 'F1.pdf'], [w.bill(2).id, 'F2.pdf']]);
    expect(w.req()).toMatchObject({ ap_invoice_id: w.bill(1).id, amount_sen: 97_000, status: 'SUBMITTED', asked_amount_sen: 97_000 });
    expect(linesOf(w)).toEqual([['A-1', 50_000], ['A-2', 47_000]]);
    /* Once only: not again, and no ordinary bill either. */
    expect((await w.send('', split())).status).toBe(409);
    expect((await w.send('', { ...half('A-9', 100, []), supplierId: 'S1', paymentRequestId: 'Q1', secondBill: true })).status).toBe(409);
    expect(w.sb.tables.ap_invoices).toHaveLength(2);
  });
  test('neither is made when the second is refused: the same supplier number, or no account', async () => {
    for (const bad of [half('A-1', 47_000, []), half('A-2', 47_000, [], { debitAccountCode: '' })]) {
      const w = world();
      const res = await w.send('', split(undefined, bad));
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(((await res.json()) as { message: string }).message).toMatch(/^Invoice 2: /);
      expect([w.sb.tables.ap_invoices, w.sb.tables.ap_invoice_lines].map((t) => t.length)).toEqual([0, 0]);
      expect(w.req()).toMatchObject({ ap_invoice_id: null, amount_sen: 97_000 });
      expect(kept(w)).toEqual([['Aina', 'CREATE', '001', 'Made from a payment request'], ['Aina', 'DELETE', '001', 'The other invoice of the split was not saved']]);
    }
  });
  test('the request is given an invoice while both are being made: both are cancelled, and say why', async () => {
    const w = world();
    const from = w.sb.from;
    w.sb.from = (t: string) => {
      if (t === 'ap_invoice_lines' && w.sb.tables.ap_invoices.length === 2) w.sb.tables.payment_requests[0] = { ...w.req(), ap_invoice_id: 'made-elsewhere' };
      return from(t);
    };
    expect((await w.send('', split())).status).toBe(409);
    expect(w.sb.tables.ap_invoices.map((b) => b.status)).toEqual(['CANCELLED', 'CANCELLED']);
    const why = 'The payment request already had an AP invoice';
    expect(kept(w).slice(2)).toEqual([['Aina', 'CANCEL', '001', why], ['Aina', 'CANCEL', '002', why]]);
  });
  test('two halves exactly; a deposit is not split', async () => {
    expect((await world().send('', { ...split(), splitBills: [half('A-1', 1, [])] })).status).toBe(400);
    expect((await world({ type: 'DEPOSIT' }).send('', split())).status).toBe(409);
  });
});

describe('after it is split', () => {
  const paid = async (w: ReturnType<typeof world>, part: number) => {
    Object.assign(w.bill(part), { status: 'PAID', paid_sen: w.bill(part).total_sen });
    await settleRequestsOfBillBestEffort(w.sb, String(w.bill(part).id));
  };
  test('part paid with either paid, paid with both', async () => {
    for (const order of [[1, 2], [2, 1]] as const) {
      const w = world();
      await w.send('', split());
      await paid(w, order[0]);
      expect(w.req().status).toBe('PART_PAID');
      await paid(w, order[1]);
      expect(w.req().status).toBe('PAID');
    }
  });
  test('either one cancelled: the other stays with its amount, and the missing one is made again; both: as first asked', async () => {
    for (const gone of [1, 2]) {
      const w = world();
      await w.send('', split());
      const kept = w.bill(3 - gone);
      expect((await w.send(`/${w.bill(gone).id}/cancel`)).status).toBe(200);
      expect(w.req()).toMatchObject({ ap_invoice_id: kept.id, amount_sen: kept.total_sen, asked_amount_sen: 97_000 });
      const again = await w.send('', { ...half('A-3', 40_000, ['F2']), supplierId: 'other', paymentRequestId: 'Q1', secondBill: true });
      expect(again.status).toBe(201);
      expect(w.bill(gone)).toMatchObject({ supplier_id: 'S1', supplier_invoice_ref: 'A-3', total_sen: 40_000 });
      expect(w.req().amount_sen).toBe(Number(kept.total_sen) + 40_000);
      await w.send(`/${w.bill(gone).id}/cancel`);
      await w.send(`/${kept.id}/cancel`);
      expect(w.req()).toMatchObject({ ap_invoice_id: null, amount_sen: 97_000, asked_lines: null, status: 'SUBMITTED' });
      expect(linesOf(w)).toEqual([['Inspection', 97_000]]);
      expect(w.sb.tables.payment_request_lines[0]!.maintenance_issue_id).toBe('M1');
    }
  });
  test('either bill names the request; the list shows both; a voucher on the second is found by the request', async () => {
    const w = world();
    await w.send('', split());
    for (const part of [1, 2]) {
      const d = (await (await w.app.request(`/ap-invoices/${w.bill(part).id}`, {}, w.env)).json()) as { requests: Array<{ requestNo: string }> };
      expect(d.requests.map((r) => r.requestNo)).toEqual(['PRQ-2612-001']);
    }
    expect(REQ_COLS).not.toContain('request_part');
    const [v] = await views(w.sb, CO, [w.req()] as never);
    expect(v!.splitInvoices.map((b) => b.totalSen)).toEqual([50_000, 47_000]);
    w.sb.tables.payment_vouchers.push({ id: 'PV1', company_id: CO, pv_number: 'PV-1', status: 'DRAFT', submitted_at: '2026-12-24T00:00:00Z', payment_request_id: null });
    w.sb.tables.pv_allocations.push({ id: 'AL1', company_id: CO, pv_id: 'PV1', ap_invoice_id: w.bill(2).id, amount_sen: 47_000, from_advance: false, created_at: '2026-12-24' });
    const c = { get: (k: string) => (k === 'companyId' ? CO : undefined) } as never;
    expect((await voucherSources(w.sb, c, [{ id: 'PV1' }])).get('PV1')).toMatchObject({ wantedOn: '2026-12-30', requesters: ['Wei Wen'] });
    expect(await pvIdsDueOn(w.sb, c, '2026-12-30')).toEqual({ ids: ['PV1'], error: null });
    expect((await views(w.sb, CO, [w.req()] as never))[0]!.splitInvoices.map((b) => b.draftVouchers.length)).toEqual([0, 1]);
  });
  test('a submitted voucher on the second takes over its share of the project reservation', async () => {
    const w = world();
    await w.send('', split());
    expect(await projectLimit(w.sb, CO, 7)).toMatchObject({ reservedSen: 97_000 });
    w.sb.tables.payment_vouchers.push({ id: 'PV1', company_id: CO, status: 'DRAFT', submitted_at: '2026-12-24T00:00:00Z', payment_request_id: null });
    w.sb.tables.pv_allocations.push({ pv_id: 'PV1', company_id: CO, ap_invoice_id: w.bill(2).id, amount_sen: 47_000 });
    w.sb.tables.payment_voucher_lines.push({ pv_id: 'PV1', company_id: CO, project_id: 7, amount_sen: 47_000, debit_account_code: '400-0000' });
    expect(await projectLimit(w.sb, CO, 7)).toMatchObject({ reservedSen: 97_000 });
  });
});
