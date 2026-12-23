/* A formal invoice owed on what staff send finance (chew, 18 Dec 2026: "如果任何人submit 上来没有正单（invoice），我finance
   mark 了后submit 的人要可以看到"; formal-invoice.ts). Pinned:
     · finance marks a request, a claim or a petty cash receipt as owing its formal invoice, with what is wanted; the
       person sees it on My claims, every month, and nobody else's;
     · the person sends it: the files join the request's or receipt's own, flagged, and it waits for finance as sent;
       finance accepts it (gone from both lists) or asks again (back to owed, with the new note);
     · a request paid in full through an AP invoice still a quotation owes it with no mark — not a balance sharing its
       deposit's bill — and is in already when the balance brought papers; finance cannot take that one back, only
       replace the quotation or accept it; replacing the quotation accepts every open mark on the bill;
     · nothing is owed on a withdrawn or rejected request, nor a rejected or replaced receipt; marking needs Ledger edit. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import { formalInvoiceBookedBestEffort, formalInvoiceOpen, noteOf, requestFormalInvoice } from './formal-invoice';
import { financeFormalInvoicesHandler, receiptFormalInvoiceHandler, requestFormalInvoiceHandler } from './formal-invoice-routes';
import { myClaimsRouter } from './my-claims-routes';
import { EDIT_KEY } from './petty-cash-routes';
import type { Staff } from './staff-identity';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

const CO = 1;
const OPS: Staff = { userId: 'u-ops', name: 'Wei Wen', email: 'o@x', departmentId: 'ops', side: 'both', role: 'operations_staff', field: false };
const OTHER: Staff = { ...OPS, userId: 'u-other', name: 'Ah Seng', email: 'a@x' };

const request = (id: string, no: string, extra: Record<string, unknown> = {}) => ({
  id, company_id: CO, request_no: no, type: 'PAYMENT', requester_user_id: 'u-ops', supplier_id: 'S1', payee_name: 'ACE', payee_to_check: false,
  purchase_order_id: null, wanted_on: null, owes_formal_invoice: false, note: null, amount_sen: 10_000, status: 'PAID', ap_invoice_id: null,
  parent_request_id: null, asked_lines: null, created_at: `2026-12-0${no.slice(-1)}T02:00:00Z`, official_doc: null, official_doc_note: null, official_doc_at: null, official_doc_by: null, ...extra,
});
const receipt = (id: string, no: string, extra: Record<string, unknown> = {}) => ({
  id, company_id: CO, receipt_no: no, submitter_user_id: 'u-ops', float_id: null, spend_date: '2026-12-03', amount_sen: 4_500, vendor_name: 'Hardware Sdn Bhd',
  note: null, status: 'CHECKED', reject_reason: null, checked_at: null, checked_by: null, topup_pv_id: null, payback_pv_id: null, replaces_id: null, source: 'claim',
  payee_bank_name: null, payee_account_no: null, payee_account_name: null, supplier_id: null, purchase_order_id: null,
  official_doc: null, official_doc_note: null, official_doc_at: null, official_doc_by: null, ...extra,
});

const world = () => publicTablesOnly(fakeSb({
  payment_requests: [
    /* Paid by voucher, no bill: owes nothing until finance marks it. */
    request('Q1', 'PRQ-2612-001'),
    /* Paid in full through a quotation made from it: owed with no mark. */
    request('Q2', 'PRQ-2612-002', { ap_invoice_id: 'B2' }),
    /* A deposit on a quotation paid in full, whose balance brought the formal invoice. */
    request('D3', 'PRQ-2612-003', { type: 'DEPOSIT', ap_invoice_id: 'B3' }),
    request('K3', 'PRQ-2612-004', { type: 'BALANCE', ap_invoice_id: 'B3', parent_request_id: 'D3', owes_formal_invoice: false, status: 'PAID' }),
    /* Someone else's, marked. */
    request('Q5', 'PRQ-2612-005', { requester_user_id: 'u-other', official_doc: 'OWED', official_doc_note: 'The invoice from ACE', official_doc_at: '2026-12-10T01:00:00Z', official_doc_by: 'Chew' }),
    request('Q6', 'PRQ-2612-006', { status: 'REJECTED' }),
  ],
  payment_request_lines: [
    { id: 'L1', request_id: 'Q1', department: 'supply', sub_department_id: null, unit_id: null, maintenance_issue_id: null, project_id: null, account_code: null, amount_sen: 10_000, description: 'Tiles', sort: 0 },
  ],
  payment_request_files: [{ id: 'F0', request_id: 'Q1', r2_key: 'payment-requests/1/Q1/q.pdf', file_name: 'quote.pdf', mime: 'application/pdf', byte_size: 9, official_doc: false }],
  payment_vouchers: [], payment_voucher_lines: [], pv_allocations: [],
  ap_invoices: [
    { id: 'B2', company_id: CO, invoice_number: 'HCAPI-2612-002', status: 'PAID', provisional: true, total_sen: 10_000, paid_sen: 10_000, payment_request_id: 'Q2' },
    { id: 'B3', company_id: CO, invoice_number: 'HCAPI-2612-003', status: 'PAID', provisional: true, total_sen: 10_000, paid_sen: 10_000, payment_request_id: 'D3' },
  ],
  staff_receipts: [
    receipt('R1', 'CLM-2612-001'),
    receipt('R2', 'PC-2612-002', { float_id: 'FL1', source: 'petty', official_doc: 'OWED', official_doc_at: '2026-12-11T01:00:00Z', official_doc_by: 'Chew' }),
    receipt('R3', 'CLM-2612-003', { status: 'REJECTED' }),
  ],
  staff_receipt_lines: [{ id: 'RL1', receipt_id: 'R1', department: 'supply', unit_id: null, maintenance_issue_id: null, project_id: null, account_code: null, amount_sen: 4_500, description: 'Bolts', sort: 0, purchase_order_id: null }],
  staff_receipt_files: [],
  petty_cash_floats: [{ id: 'FL1', company_id: CO, department_id: 'D-CLEAN', keeper_user_id: 'u-ops', float_sen: 50_000, warn_pct: 20 }],
  conts_departments: [{ id: 'D-CLEAN', name: 'Cleaning' }],
  petty_cash_overrides: [], petty_cash_events: [], staff_bank_details: [], conts_employee_bank: [],
  conts_maintenance_jobs: [], conts_units: [], purchase_orders: [], suppliers: [{ id: 'S1', company_id: CO, code: '400-A001', name: 'ACE', control_account: null }],
  conts_staff: [{ id: 'u-ops', full_name: 'Wei Wen' }, { id: 'u-other', full_name: 'Ah Seng' }],
  projects: [], accounts: [],
}), ['conts_maintenance_jobs', 'conts_units', 'conts_staff', 'conts_departments', 'projects', 'conts_employee_bank']);
type W = ReturnType<typeof world>;

const PDF = { name: 'invoice.pdf', mime: 'application/pdf', dataBase64: 'JVBERi0xLjQK' };
const put: string[] = [];
const env = { SLIPS: { put: async (k: string) => { put.push(k); }, get: async () => null, delete: async () => {} } };
const send = (a: Hono<any>, method: string, path: string, body?: unknown) =>
  a.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }, env);
const finance = (sb: W, perms: string[] = [EDIT_KEY]) => {
  const fin = new Hono<{ Variables: Record<string, unknown> }>();
  fin.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Chew', permissions_set: new Set(perms) }); await next(); });
  fin.get('/fi', financeFormalInvoicesHandler);
  fin.post('/r/:id/fi', requestFormalInvoiceHandler);
  fin.post('/c/:id/fi', receiptFormalInvoiceHandler);
  return fin;
};
const staffApp = (sb: W, who: Staff = OPS) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('staff', who); await next(); });
  a.route('/', myClaimsRouter('session'));
  return a;
};
const mine = async (sb: W, who: Staff = OPS) => (await (await send(staffApp(sb, who), 'GET', '/formal-invoices')).json()) as { requests: any[]; receipts: any[] };
const all = async (sb: W) => (await (await send(finance(sb), 'GET', '/fi')).json()) as { requests: any[]; receipts: any[] };
const nos = (x: { requests: any[]; receipts: any[] }) => [...x.requests.map(r => `${r.requestNo}:${r.formalInvoice.state}`), ...x.receipts.map(r => `${r.receiptNo}:${r.formalInvoice.state}`)];
const row = (sb: W, table: string, id: string) => (sb.tables as any)[table].find((r: any) => r.id === id);

describe('the rules', () => {
  const bill = { status: 'PAID', provisional: true, payment_request_id: 'Q2' };
  test('a mark wins; else owed on a quotation paid in full, made from the request', () => {
    expect(requestFormalInvoice({ id: 'Q2' }, bill, false)).toEqual({ state: 'OWED', note: null, at: null, by: null, auto: true });
    expect(requestFormalInvoice({ id: 'Q2', official_doc: 'CHECKED', official_doc_by: 'Chew' }, bill, false)?.state).toBe('CHECKED');
    /* A balance shares its deposit's bill: the deposit owes it, not the balance. */
    expect(requestFormalInvoice({ id: 'K3' }, { ...bill, payment_request_id: 'D3' }, false)).toBeNull();
    expect(requestFormalInvoice({ id: 'Q2' }, { ...bill, status: 'PART_PAID' }, false)).toBeNull();
    expect(requestFormalInvoice({ id: 'Q2' }, { ...bill, provisional: false }, false)).toBeNull();
    expect(requestFormalInvoice({ id: 'Q2' }, bill, true)?.state).toBe('RECEIVED');
    expect(requestFormalInvoice({ id: 'Q1' }, null, false)).toBeNull();
    expect(formalInvoiceOpen({ state: 'CHECKED', note: null, at: null, by: null, auto: false })).toBe(false);
    expect(noteOf('  the   invoice\nfrom ACE ')).toBe('the invoice from ACE');
    expect(noteOf('   ')).toBeNull();
  });
});

describe('on My claims and on Payment requests', () => {
  test('each person sees their own, every state still open; finance sees them all', async () => {
    const sb = world();
    expect(nos(await mine(sb))).toEqual(['PRQ-2612-003:RECEIVED', 'PRQ-2612-002:OWED', 'PC-2612-002:OWED']);
    expect(nos(await mine(sb, OTHER))).toEqual(['PRQ-2612-005:OWED']);
    const fin = await all(sb);
    expect(nos(fin)).toEqual(['PRQ-2612-005:OWED', 'PRQ-2612-003:RECEIVED', 'PRQ-2612-002:OWED', 'PC-2612-002:OWED']);
    expect(fin.requests.find(r => r.requestNo === 'PRQ-2612-005').formalInvoice).toMatchObject({ note: 'The invoice from ACE', by: 'Chew', auto: false });
    expect(fin.receipts[0].floatName).toBe('Cleaning');
  });

  test('finance marks one; the person sends it; finance accepts it', async () => {
    const sb = world();
    const fin = finance(sb), me = staffApp(sb);
    const marked = await send(fin, 'POST', '/r/Q1/fi', { action: 'owed', note: '  The tax invoice,\nnot the quote ' });
    expect(marked.status).toBe(200);
    expect(row(sb, 'payment_requests', 'Q1')).toMatchObject({ official_doc: 'OWED', official_doc_note: 'The tax invoice, not the quote', official_doc_by: 'Chew' });
    expect((await mine(sb)).requests.find(r => r.id === 'Q1').formalInvoice).toMatchObject({ state: 'OWED', note: 'The tax invoice, not the quote' });

    /* Not someone else's. */
    expect((await send(staffApp(sb, OTHER), 'POST', '/requests/Q1/formal-invoice', { files: [PDF] })).status).toBe(404);
    expect((await send(me, 'POST', '/requests/Q1/formal-invoice', { files: [] })).status).toBe(422);
    const sent = await send(me, 'POST', '/requests/Q1/formal-invoice', { files: [PDF] });
    expect(sent.status).toBe(200);
    expect(row(sb, 'payment_requests', 'Q1')).toMatchObject({ official_doc: 'RECEIVED', official_doc_by: 'Wei Wen', official_doc_note: 'The tax invoice, not the quote' });
    const files = sb.tables.payment_request_files.filter((f: any) => f.request_id === 'Q1');
    expect(files.map((f: any) => [f.file_name, f.official_doc])).toEqual([['quote.pdf', false], ['invoice.pdf', true]]);
    expect(put.some(k => k.startsWith('payment-requests/1/Q1/'))).toBe(true);
    const seen = (await all(sb)).requests.find(r => r.id === 'Q1');
    expect(seen.formalInvoice.state).toBe('RECEIVED');
    expect(seen.files.map((f: any) => f.officialDoc)).toEqual([false, true]);

    /* Not it: asked again, with what is wanted; back on the person's tab as owed. */
    expect((await send(fin, 'POST', '/r/Q1/fi', { action: 'owed', note: 'This is the DO' })).status).toBe(200);
    expect((await mine(sb)).requests.find(r => r.id === 'Q1').formalInvoice).toMatchObject({ state: 'OWED', note: 'This is the DO' });
    expect((await send(me, 'POST', '/requests/Q1/formal-invoice', { files: [PDF] })).status).toBe(200);

    const ok = await send(fin, 'POST', '/r/Q1/fi', { action: 'checked' });
    expect(ok.status).toBe(200);
    expect(row(sb, 'payment_requests', 'Q1')).toMatchObject({ official_doc: 'CHECKED', official_doc_by: 'Chew' });
    expect((await mine(sb)).requests.some(r => r.id === 'Q1')).toBe(false);
    expect((await all(sb)).requests.some(r => r.id === 'Q1')).toBe(false);
    /* Accepted: nothing more to send. */
    expect((await send(me, 'POST', '/requests/Q1/formal-invoice', { files: [PDF] })).status).toBe(409);
  });

  test('a claim the same way', async () => {
    const sb = world();
    const fin = finance(sb), me = staffApp(sb);
    expect((await send(me, 'POST', '/receipts/R1/formal-invoice', { files: [PDF] })).status).toBe(409);
    expect((await send(fin, 'POST', '/c/R1/fi', { action: 'owed' })).status).toBe(200);
    expect(nos(await mine(sb))).toContain('CLM-2612-001:OWED');
    expect((await send(me, 'POST', '/receipts/R1/formal-invoice', { files: [PDF] })).status).toBe(200);
    expect(row(sb, 'staff_receipts', 'R1').official_doc).toBe('RECEIVED');
    expect(sb.tables.staff_receipt_files.filter((f: any) => f.receipt_id === 'R1').map((f: any) => f.official_doc)).toEqual([true]);
    const seen = (await all(sb)).receipts.find(r => r.id === 'R1');
    expect(seen.formalInvoice.state).toBe('RECEIVED');
    expect(seen.files.map((f: any) => f.officialDoc)).toEqual([true]);
    expect((await send(fin, 'POST', '/c/R1/fi', { action: 'checked' })).status).toBe(200);
    expect((await mine(sb)).receipts.some(r => r.id === 'R1')).toBe(false);
  });

  test('a mark nobody answered can be taken back; one on a quotation cannot', async () => {
    const sb = world();
    const fin = finance(sb);
    expect((await send(fin, 'POST', '/c/R2/fi', { action: 'clear' })).status).toBe(200);
    expect(row(sb, 'staff_receipts', 'R2').official_doc).toBeNull();
    const refused = await send(fin, 'POST', '/r/Q2/fi', { action: 'clear' });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as any).message).toContain('HCAPI-2612-002');
    /* Accepting it marks it, and the mark wins over the quotation. */
    expect((await send(fin, 'POST', '/r/Q2/fi', { action: 'checked' })).status).toBe(200);
    expect((await mine(sb)).requests.some(r => r.id === 'Q2')).toBe(false);
    expect(row(sb, 'payment_requests', 'Q2').official_doc).toBe('CHECKED');
    /* Sent already: taking back is refused, accepting or asking again is the way. */
    expect((await send(fin, 'POST', '/r/D3/fi', { action: 'clear' })).status).toBe(409);
  });

  test('nothing is owed on a rejected one; marking needs Ledger edit', async () => {
    const sb = world();
    expect((await send(finance(sb), 'POST', '/r/Q6/fi', { action: 'owed' })).status).toBe(409);
    expect((await send(finance(sb), 'POST', '/c/R3/fi', { action: 'owed' })).status).toBe(409);
    expect((await send(finance(sb, []), 'POST', '/r/Q1/fi', { action: 'owed' })).status).toBe(403);
    expect((await send(finance(sb), 'POST', '/r/Q1/fi', { action: 'maybe' })).status).toBe(422);
    expect(row(sb, 'payment_requests', 'Q1').official_doc).toBeNull();
  });

  test('a quotation replaced by its formal invoice accepts the open marks on the bill', async () => {
    const sb = world();
    row(sb, 'payment_requests', 'Q2').official_doc = 'RECEIVED';
    row(sb, 'payment_requests', 'Q1').official_doc = 'OWED';
    await formalInvoiceBookedBestEffort(sb, 'B2', 'Chew');
    expect(row(sb, 'payment_requests', 'Q2')).toMatchObject({ official_doc: 'CHECKED', official_doc_by: 'Chew' });
    expect(row(sb, 'payment_requests', 'Q1').official_doc).toBe('OWED');
  });
});
