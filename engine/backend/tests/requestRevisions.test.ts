/* A supplier's revised quotation or invoice on a request already booked (conts/request-revisions.ts), end to end over
   the routes: the requester sends it, the reviewer puts the PO right, finance accepts it. Pinned:
     • 10,000 → 12,000 with 5,000 paid: the bill is 12,000, only 2,000 is booked, dated today, the balance is 7,000;
     • the first entry is not touched; an edit or a cancel of the bill later takes the change back with it;
     • a deposit nobody paid takes its share of the new total; one asked balance takes what is left;
     • below what was paid, the rest is a supplier credit note;
     • a wrong sum, a missing account, a drafted voucher or a second acceptance changes nothing. */
import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from './lib/fake-scm-command';

const later = vi.hoisted(() => [] as Array<() => unknown>);
vi.mock('../src/scm/lib/pg-supabase-transaction', async (orig) => ({
  ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand,
  deferScmAfterCommit: (_c: unknown, fn: () => unknown) => { later.push(fn); },
}));
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { apInvoices } from '../src/scm/routes/ap-invoices';
import { myClaimsRouter } from '../src/conts/my-claims-routes';
import * as finance from '../src/conts/request-revision-finance';
import { todayMyt } from '../src/scm/lib/my-time';

const CO = 1, BILL = '11111111-1111-4111-8111-111111111111', REQ = '22222222-2222-4222-8222-222222222222', PO = '33333333-3333-4333-8333-333333333333';
const acct = (code: string, name: string, type: string, over: Row = {}): Row => ({ company_id: CO, account_code: code, account_name: name, account_type: type, parent_code: null, is_active: true, special_type: null, ...over });
const PNG = (text: string) => ({ name: `${text}.png`, mime: 'image/png', dataBase64: btoa(text) });

function world(over: { paid?: number; depositPaid?: boolean; provisional?: boolean; review?: boolean; po?: boolean } = {}) {
  const paid = over.paid ?? 500_000, depositPaid = over.depositPaid ?? true;
  const sb = publicTablesOnly(fakeSb({
    accounts: [acct('610-0001', 'RENOVATION COST', 'EXPENSE'), acct('610-0002', 'FURNITURE', 'EXPENSE'), acct('400-0000', 'ACCOUNT PAYABLE', 'LIABILITY', { special_type: 'SCC' }), acct('405-0000', 'OTHER CREDITORS', 'LIABILITY', { special_type: 'SCC' })],
    suppliers: [{ id: 'sup', company_id: CO, code: '400-M001', name: 'MATCH CABINET' }], companies: [{ id: CO, code: 'CONTS' }],
    acc_sub_departments: [{ id: 's-dc', company_id: CO, department: 'supply', name: 'Renovation', fixed_key: 'dreamcrafter', staff_department_id: null, active: true, sort: 0, reno_review: over.review ?? true }],
    projects: [{ id: 7, company_id: CO, code: 'RN-7', name: 'Sample Heights' }],
    ap_invoices: [{ id: BILL, company_id: CO, invoice_number: 'API-2611-010', supplier_id: 'sup', supplier_invoice_ref: null, invoice_date: '2026-11-10', due_date: null, notes: null, total_sen: 1_000_000, paid_sen: paid,
      status: paid >= 1_000_000 ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'POSTED', provisional: over.provisional ?? true, payment_request_id: REQ, request_part: null, owner_month: null }],
    ap_invoice_lines: [{ id: 'l1', company_id: CO, invoice_id: BILL, line_no: 1, description: 'Kitchen cabinet', debit_account_code: '610-0001', amount_sen: 1_000_000, department: 'supply', project_id: 7, unit_id: null, source_request_line_id: null, sub_department_id: null }],
    journal_entries: [{ id: 'je1', company_id: CO, je_no: 'JE-1', entry_date: '2026-11-10', source_type: 'API', source_doc_no: 'API-2611-010', posted: true, reversed: false, total_debit_sen: 1_000_000, total_credit_sen: 1_000_000 }],
    journal_entry_lines: [
      { id: 'jl1', company_id: CO, journal_entry_id: 'je1', line_no: 1, account_code: '610-0001', debit_sen: 1_000_000, credit_sen: 0, department: 'supply' },
      { id: 'jl2', company_id: CO, journal_entry_id: 'je1', line_no: 2, account_code: '400-0000', debit_sen: 0, credit_sen: 1_000_000, party_type: 'SUPPLIER', party_code: '400-M001', department: 'supply' },
    ],
    payment_requests: [{ id: REQ, company_id: CO, request_no: 'PRQ-2611-001', type: 'DEPOSIT', requester_user_id: 'u-ops', supplier_id: 'sup', payee_name: 'MATCH CABINET', purchase_order_id: over.po === false ? null : PO, note: 'Deposit 50% of RM 10,000.00', amount_sen: 500_000,
      status: depositPaid ? 'PAID' : 'SUBMITTED', ap_invoice_id: BILL, parent_request_id: null, source_key: null, asked_lines: null, asked_amount_sen: null, created_at: '2026-11-10T00:00:00Z', owes_formal_invoice: false }],
    payment_request_lines: [{ id: 'rl1', request_id: REQ, department: 'supply', sub_department_id: 's-dc', project_id: 7, amount_sen: 500_000, description: 'Kitchen cabinet', sort: 0 }],
    payment_request_files: [], payment_request_revisions: [], conts_staff: [{ id: 'u-ops', full_name: 'Wei Wen' }],
    purchase_orders: [{ id: PO, company_id: CO, po_number: 'PO-2611-005', po_date: '2026-11-09', status: 'SUBMITTED', total_sen: 1_000_000, supplier_id: 'sup', project_id: 7, created_at: '2026-11-09T00:00:00Z' }],
    purchase_order_items: [{ id: 'pl1', purchase_order_id: PO, line_no: 1, item_code: 'K', material_name: 'Kitchen cabinet', description: null, qty: 1, line_total_sen: 1_000_000, project_id: 7 }],
  }), ['conts_staff', 'projects', 'conts_projects']);
  const store = new Map<string, ArrayBuffer>();
  const env = { SLIPS: {
    put: async (k: string, v: ArrayBuffer) => { store.set(k, v.slice(0)); }, delete: async (k: string) => { store.delete(k); },
    get: async (k: string) => (store.has(k) ? { body: store.get(k), arrayBuffer: async () => store.get(k)! } : null),
  } };
  const app = new Hono();
  app.use('*', async (c, next) => {
    const set = (k: string, v: unknown) => c.set(k as never, v as never);
    set('supabase', sb); set('companyId', CO); set('user', { id: SCM_SYSTEM_STAFF_ID }); set('allowedCompanyIds', [CO]); set('companies', [{ id: CO, code: 'CONTS' }]); set('companyCode', 'CONTS');
    set('staff', c.req.header('x-who') === 'reviewer' ? { userId: 'u-rev', name: 'Fong', email: 'f@x', field: false, side: 'both' } : { userId: 'u-ops', name: 'Wei Wen', email: 'o@x', field: false, side: 'both' });
    set('houzsUser', { name: 'Chew', permissions_set: ['scm.payment_voucher.create', 'scm.payment_voucher.write', 'scm.payment_voucher.post', 'scm.payment_voucher.cancel'] });
    await next();
  });
  app.route('/ap-invoices', apInvoices);
  app.route('/claims', myClaimsRouter('forward'));
  app.get('/rev', finance.listRevisionsHandler);
  app.get('/rev/:id', finance.revisionDetailHandler);
  app.post('/rev/:id/accept', finance.acceptRevisionHandler);
  app.post('/rev/:id/reject', finance.rejectRevisionHandler);
  const call = async (path: string, body?: unknown, who = '', method = body === undefined ? 'GET' : 'POST') => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'x-who': who }, body: body === undefined ? undefined : JSON.stringify(body) }, env as never);
    for (const fn of later.splice(0)) await fn();
    return { status: res.status, body: (await res.json()) as Row };
  };
  const send = (over: Row = {}) => call(`/claims/requests/${REQ}/revision`, { kind: 'QUOTATION', newTotalSen: 1_200_000, note: 'Added a wardrobe', files: [PNG('new')], ...over });
  return { sb, call, send, t: sb.tables };
}
const WARDROBE = [
  { description: 'Kitchen cabinet', oldSen: 1_000_000, newSen: 1_000_000, accountCode: '610-0001' }, { description: 'Wardrobe', oldSen: 0, newSen: 200_000, accountCode: '610-0002' },
];
/** Sent and with finance already. */
async function atFinance(over: Parameters<typeof world>[0] = {}, sent: Row = {}) {
  const w = world({ ...over, review: false });
  const { status, body } = await w.send(sent);
  expect([status, body.message]).toEqual([201, undefined]);
  return { ...w, id: String(body.id) };
}
const legs = (t: Record<string, Row[]>, doc: string) => {
  const je = t.journal_entries!.filter((j) => j.source_doc_no === doc && !j.reversed);
  return t.journal_entry_lines!.filter((l) => je.some((j) => j.id === l.journal_entry_id)).map((l) => [l.account_code, l.debit_sen - l.credit_sen]);
};

describe('the requester', () => {
  test('sends it: it waits for the reviewer, and nothing else moves', async () => {
    const w = world();
    expect((await w.send()).body).toMatchObject({ requestNo: 'PRQ-2611-001', review: true });
    expect(w.t.payment_request_revisions[0]).toMatchObject({ status: 'REVIEW', old_total_sen: 1_000_000, new_total_sen: 1_200_000, po_ids: [PO], ap_invoice_id: BILL });
    expect(w.t.payment_request_files[0]).toMatchObject({ revision_id: w.t.payment_request_revisions[0]!.id });
    expect(w.t.ap_invoices[0]!.total_sen).toBe(1_000_000);
    expect((await w.send({ files: [PNG('newer')] })).body.error).toBe('revision_waiting');
    expect((await w.call(`/claims/requests/${REQ}/balance`, {})).body.error).toBe('revision_waiting');
    expect((await w.call(`/claims/requests/${REQ}/revision/withdraw`, {})).status).toBe(200);
    expect((await w.send()).body.message).toContain('This is the same file you sent on');
  });
  test('is told what is wrong in words', async () => {
    const w = world();
    expect((await w.send({ newTotalSen: 1_000_000 })).body.message).toContain('The total is still RM 10,000.00');
    expect((await w.send({ kind: 'INVOICE', newTotalSen: 1_000_000 })).body.message).toContain('under Invoice owed');
    expect((await w.send({ note: ' ' })).body.message).toContain('Say what changed');
    expect((await w.send({ files: [] })).status).toBeGreaterThanOrEqual(400);
    expect((await world({ provisional: false }).send()).body.message).toContain('Send the revised invoice');
    expect(w.t.payment_request_revisions).toHaveLength(0);
  });
});

describe('the reviewer', () => {
  test('changes the PO on its page; the change is detected, and only then it goes to finance', async () => {
    const w = world();
    const id = (await w.send()).body.id as string;
    const listed = (await w.call('/claims/revisions', undefined, 'reviewer')).body.revisions;
    expect(listed[0]).toMatchObject({ requestNo: 'PRQ-2611-001', gate: { state: 'OFF', gapSen: 200_000 }, pos: [{ poNumber: 'PO-2611-005', edited: false }] });
    expect((await w.call(`/claims/revisions/${id}/send`, {}, 'reviewer')).body).toMatchObject({ error: 'po_differs' });
    w.t.purchase_order_items.push({ id: 'pl2', purchase_order_id: PO, line_no: 2, item_code: 'W', material_name: 'Wardrobe', description: null, qty: 1, line_total_sen: 200_000, project_id: 7 });
    w.t.purchase_orders[0]!.total_sen = 1_200_000;
    const { revision } = (await w.call(`/claims/revisions/${id}`, undefined, 'reviewer')).body;
    expect(revision.pos).toMatchObject({ gate: { state: 'AGREES' }, linked: [{ wasTotalSen: 1_000_000, changes: [{ name: 'Wardrobe', beforeSen: 0, nowSen: 200_000 }] }] });
    expect((await w.call(`/claims/revisions/${id}/send`, {}, 'reviewer')).status).toBe(200);
    expect(w.t.payment_request_revisions[0]).toMatchObject({ status: 'FINANCE', reviewed_by: 'Fong', po_changes: [{ poNumber: 'PO-2611-005', wasTotalSen: 1_000_000, totalSen: 1_200_000 }] });
  });
  test('a request that named no PO: the one found is linked', async () => {
    const w = world({ po: false });
    const id = (await w.send()).body.id as string;
    expect((await w.call(`/claims/revisions/${id}`, undefined, 'reviewer')).body.revision.pos.suggested).toMatchObject([{ poNumber: 'PO-2611-005' }]);
    expect((await w.call(`/claims/revisions/${id}/po`, { purchaseOrderId: PO }, 'reviewer')).body.revision.pos.linked).toMatchObject([{ poNumber: 'PO-2611-005' }]);
    expect(w.t.payment_requests[0]!.purchase_order_id).toBe(PO);
  });
  test('sends it back with a reason, and finance cannot accept it before', async () => {
    const w = world();
    const id = (await w.send()).body.id as string;
    expect((await w.call(`/rev/${id}/accept`, { lines: WARDROBE, newTotalSen: 1_200_000 })).body.error).toBe('not_waiting');
    expect((await w.call(`/claims/revisions/${id}/reject`, { reason: ' ' }, 'reviewer')).status).toBe(422);
    expect((await w.call(`/claims/revisions/${id}/reject`, { reason: 'Wrong paper' }, 'reviewer')).status).toBe(200);
    expect(w.t.payment_request_revisions[0]).toMatchObject({ status: 'RETURNED', reason: 'Wrong paper', decided_by: 'Fong' });
  });
});

describe('finance accepts', () => {
  test('10,000 → 12,000 with 5,000 paid: 12,000 owed in all, 7,000 left, only 2,000 booked, today', async () => {
    const w = await atFinance();
    const { status, body } = await w.call(`/rev/${w.id}/accept`, { lines: WARDROBE, newTotalSen: 1_200_000 });
    expect([status, body.message]).toEqual([200, undefined]);
    expect(w.t.ap_invoices[0]).toMatchObject({ total_sen: 1_200_000, paid_sen: 500_000, status: 'PARTIALLY_PAID', provisional: true });
    expect(w.t.ap_invoice_lines.map((l) => [l.description, l.debit_account_code, l.amount_sen, l.project_id])).toEqual([['Kitchen cabinet', '610-0001', 1_000_000, 7], ['Wardrobe', '610-0002', 200_000, 7]]);
    expect(legs(w.t, 'API-2611-010-C1')).toEqual([['610-0002', 200_000], ['400-0000', -200_000]]);
    expect(w.t.journal_entries.find((j) => j.source_doc_no === 'API-2611-010-C1')).toMatchObject({ entry_date: todayMyt() });
    expect(w.t.journal_entries[0]).toMatchObject({ reversed: false, total_debit_sen: 1_000_000 });
    expect(w.t.payment_request_revisions[0]).toMatchObject({ status: 'ACCEPTED', accepted_result: { changeNo: 'API-2611-010-C1', billTotalSen: 1_200_000 } });
    expect(w.t.payment_requests[0]).toMatchObject({ amount_sen: 500_000, status: 'PAID' });
    /* Pressed twice. */
    expect((await w.call(`/rev/${w.id}/accept`, { lines: WARDROBE, newTotalSen: 1_200_000 })).status).toBe(409);
    expect(w.t.ap_invoices[0]!.total_sen).toBe(1_200_000);
    /* The balance is then asked for on the new total. */
    expect((await w.call(`/claims/requests/${REQ}/balance`, {})).body).toMatchObject({ amountSen: 700_000 });
  });
  test('a second one after it is numbered C2', async () => {
    const w = await atFinance();
    await w.call(`/rev/${w.id}/accept`, { lines: WARDROBE, newTotalSen: 1_200_000 });
    const id = (await w.send({ newTotalSen: 1_100_000, files: [PNG('third')], note: 'Smaller wardrobe' })).body.id as string;
    const r = await w.call(`/rev/${id}/accept`, { newTotalSen: 1_100_000, lines: [WARDROBE[0], { ...WARDROBE[1]!, oldSen: 200_000, newSen: 100_000 }] });
    expect(r.body.result).toMatchObject({ changeNo: 'API-2611-010-C2', billTotalSen: 1_100_000 });
    expect(legs(w.t, 'API-2611-010-C2')).toEqual([['610-0002', -100_000], ['400-0000', 100_000]]);
  });
  test('the deposit nobody paid becomes half of the new total', async () => {
    const w = await atFinance({ paid: 0, depositPaid: false });
    const r = await w.call(`/rev/${w.id}/accept`, { lines: WARDROBE, newTotalSen: 1_200_000 });
    expect(r.body.result).toMatchObject({ deposit: { wasSen: 500_000, nowSen: 600_000 } });
    expect(w.t.payment_requests[0]).toMatchObject({ amount_sen: 600_000, asked_amount_sen: 500_000, status: 'SUBMITTED', note: 'Deposit 50% of RM 12,000.00' });
    expect(w.t.payment_request_lines.reduce((n, l) => n + l.amount_sen, 0)).toBe(600_000);
  });
  test('a balance already asked for takes what is left', async () => {
    const w = world({ review: false });
    expect((await w.call(`/claims/requests/${REQ}/balance`, {})).body).toMatchObject({ amountSen: 500_000 });
    const id = (await w.send()).body.id as string;
    const r = await w.call(`/rev/${id}/accept`, { lines: WARDROBE, newTotalSen: 1_200_000 });
    expect(r.body.result).toMatchObject({ balance: { wasSen: 500_000, nowSen: 700_000 } });
    const bal = w.t.payment_requests.find((q) => q.parent_request_id === REQ)!;
    expect(bal).toMatchObject({ amount_sen: 700_000, asked_amount_sen: 500_000, status: 'SUBMITTED' });
    expect(bal.note).toContain('12,000.00');
    expect(w.t.payment_request_lines.filter((l) => l.request_id === bal.id).reduce((n, l) => n + l.amount_sen, 0)).toBe(700_000);
  });
  test('below what was paid: the bill stops at what was paid, the rest is a supplier credit note', async () => {
    const w = await atFinance({}, { newTotalSen: 400_000, note: 'Kitchen only' });
    const r = await w.call(`/rev/${w.id}/accept`, { newTotalSen: 400_000, lines: [{ description: 'Kitchen cabinet', oldSen: 1_000_000, newSen: 400_000, accountCode: '610-0001' }] });
    expect([r.status, r.body.message, r.body.reason]).toEqual([200, undefined, undefined]);
    expect(r.body.result).toMatchObject({ billTotalSen: 500_000, creditSen: 100_000, creditNoteNo: expect.any(String) });
    expect(w.t.ap_invoices[0]).toMatchObject({ total_sen: 500_000, status: 'PAID' });
    expect(legs(w.t, 'API-2611-010-C1')).toEqual([['610-0001', -500_000], ['400-0000', 500_000]]);
    const supplier = w.t.journal_entry_lines.filter((l) => l.party_type === 'SUPPLIER').reduce((n, l) => n + l.credit_sen - l.debit_sen, 0);
    expect(supplier - 500_000).toBe(-100_000);
    /* The next one on the same bill waits until that credit note is cancelled, or it would count twice. */
    const id = (await w.send({ newTotalSen: 600_000, files: [PNG('third')], note: 'Sink added' })).body.id as string;
    const again = () => w.call(`/rev/${id}/accept`, { newTotalSen: 600_000, lines: [{ description: 'Kitchen cabinet', oldSen: 500_000, newSen: 600_000, accountCode: '610-0001' }] });
    expect((await again()).body).toMatchObject({ error: 'credit_note', message: expect.stringContaining(r.body.result.creditNoteNo) });
    for (const n of w.t.acc_credit_notes!) n.status = 'CANCELLED';
    expect((await again()).body.result).toMatchObject({ billTotalSen: 600_000, creditSen: 0 });
  });
  test('an invoice in place of a quotation is the formal invoice', async () => {
    const w = await atFinance({}, { kind: 'INVOICE' });
    expect((await w.call(`/rev/${w.id}/accept`, { lines: WARDROBE, newTotalSen: 1_200_000, invoiceNumber: 'inv-88' })).status).toBe(200);
    expect(w.t.ap_invoices[0]).toMatchObject({ provisional: false, supplier_invoice_ref: 'INV-88', invoice_date: '2026-11-10' });
    expect(w.t.payment_request_files[0]).toMatchObject({ official_doc: true });
  });
  test('what does not add up, has no account, or is drafted changes nothing', async () => {
    const w = await atFinance();
    const before = JSON.stringify(w.t);
    const bad = async (lines: Row[], total = 1_200_000) => (await w.call(`/rev/${w.id}/accept`, { lines, newTotalSen: total })).body.message as string;
    expect(await bad([WARDROBE[0]!])).toContain('new lines do not add up');
    expect(await bad([WARDROBE[1]!])).toContain('old lines do not add up');
    expect(await bad([WARDROBE[0]!, { ...WARDROBE[1]!, accountCode: '' }])).toContain('Choose the account');
    expect((await w.call(`/rev/${w.id}/accept`, { lines: [WARDROBE[0], { ...WARDROBE[1]!, accountCode: '999-9999' }], newTotalSen: 1_200_000 })).status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(w.t)).toBe(before);
  });
});

describe('the bill afterwards', () => {
  const accepted = async () => { const w = await atFinance({ paid: 0, depositPaid: false }); await w.call(`/rev/${w.id}/accept`, { lines: WARDROBE, newTotalSen: 1_200_000 }); return w; };
  const active = (t: Record<string, Row[]>) => t.journal_entries!.filter((j) => j.source_type === 'API' && !j.reversed).map((j) => j.source_doc_no);
  const owed = (t: Record<string, Row[]>) => t.journal_entry_lines!.filter((l) => l.party_type === 'SUPPLIER' || l.account_code === '400-0000').reduce((n, l) => n + l.credit_sen - l.debit_sen, 0);
  test('an edit that moves no money leaves both entries', async () => {
    const w = await accepted();
    const n = w.t.journal_entries.length;
    const r = await w.call(`/ap-invoices/${BILL}`, { notes: 'x' }, '', 'PATCH');
    expect([r.status, r.body.reposted]).toEqual([200, false]);
    expect(w.t.journal_entries).toHaveLength(n);
  });
  test('an edit of the lines books the whole bill once', async () => {
    const w = await accepted();
    const r = await w.call(`/ap-invoices/${BILL}`, { lines: [{ description: 'All', debitAccountCode: '610-0001', amountSen: 1_300_000, department: 'supply', projectId: 7 }] }, '', 'PATCH');
    expect([r.status, r.body.message]).toEqual([200, undefined]);
    expect(active(w.t).filter((d) => String(d).includes('-C'))).toEqual([]);
    expect(owed(w.t)).toBe(1_300_000);
  });
  test('a cancel takes both back', async () => {
    const w = await accepted();
    expect((await w.call(`/ap-invoices/${BILL}/cancel`, {})).status).toBe(200);
    expect(owed(w.t)).toBe(0);
  });
});
