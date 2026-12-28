/* The Check button on the Formal invoices tab (finance, 28 Dec 2026; formal-invoice-check.ts). Pinned:
     · one press turns the quotation into the formal invoice: its number and date, the ledger re-posted on that date, the
       request off the list, the invoice's papers on the bill and the quotation's copy off it, the request's own kept; the
       AP invoice's history says who pressed it;
     · a paper attached to the bill by hand stays, and nothing comes off when the invoice could not be copied;
     · refused when the total differs, the paper is not an invoice, it was read from other papers, or by who may not edit;
     · each paper is read once; trouble at the reader keeps nothing;
     · asked for again, what was sent no longer counts as the formal invoice. */
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */
import { Hono } from 'hono';
import { afterEach, describe, expect, test, vi } from 'vitest';
const effects: Array<() => Promise<void>> = [];
vi.mock('../scm/lib/pg-supabase-transaction', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  deferScmAfterCommit: (_c: unknown, e: () => Promise<void>) => { effects.push(e); },
  runScmPgCommand: async (c: any, cmd: (sb: unknown) => Promise<Response>) => {
    const res = await cmd(c.get('supabase'));
    for (const e of effects.splice(0)) if (res.ok) await e();
    return res;
  },
}));
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { keptReads, readFormalInvoiceHandler, readProblem, replaceQuotationHandler, type FormalReading } from './formal-invoice-check';
import { formalInvoicePapersHandler } from './formal-invoice-files';
import { requestFormalInvoiceHandler } from './formal-invoice-routes';

const CO = 1;
const KEYS = ['scm.payment_voucher.create', 'scm.payment_voucher.write', 'scm.payment_voucher.post'];
const good: FormalReading = { files: ['F-inv'], kind: 'invoice', number: 'INV-9', date: '2026-12-11', totalSen: 21_600, currency: 'MYR' };
const acct = (code: string, type: string, over: Row = {}): Row => ({ company_id: CO, account_code: code, account_name: code, account_type: type, parent_code: null, is_active: true, special_type: null, ...over });
const paper = (id: string, name: string, official: boolean): Row => ({ id, request_id: 'Q1', r2_key: `k/${id}`, file_name: name, mime: 'application/pdf', byte_size: 4, official_doc: official });

function world(read: FormalReading | null = good, perms = KEYS, canCopy = true) {
  const bucket = new Map<string, ArrayBuffer>([['k/F-quo', new Uint8Array([1, 2, 3, 4]).buffer], ['bill/quo', new ArrayBuffer(4)], ['bill/hand', new ArrayBuffer(9)]]);
  if (canCopy) bucket.set('k/F-inv', new Uint8Array([5, 6, 7, 8]).buffer);
  const sb = fakeSb({
    accounts: [acct('900-0000', 'EXPENSE'), acct('900-W002', 'EXPENSE', { parent_code: '900-0000' }), acct('400-0000', 'LIABILITY', { special_type: 'SCC' }), acct('405-0000', 'LIABILITY', { special_type: 'SCC' })],
    suppliers: [{ id: 'S1', company_id: CO, code: '400-H007', name: 'HOST' }], companies: [{ id: CO, code: 'TC' }],
    acc_account_roles: [], journal_entries: [], journal_entry_lines: [], purchase_invoices: [], acc_vendor_memory: [], pv_allocations: [], payment_vouchers: [], payment_voucher_lines: [],
    ap_invoices: [{ id: 'B1', company_id: CO, invoice_number: 'TC-API-1', supplier_id: 'S1', supplier_invoice_ref: null, invoice_date: '2026-12-07', status: 'PAID', provisional: true, total_sen: 21_600, paid_sen: 21_600, payment_request_id: 'Q1', request_part: null, owner_month: null }],
    ap_invoice_lines: [{ id: 'BL1', company_id: CO, invoice_id: 'B1', line_no: 1, description: 'API', debit_account_code: '900-W002', amount_sen: 21_600, department: 'shared', project_id: null, sub_department_id: null, unit_id: null, source_request_line_id: 'L1' }],
    payment_requests: [{ id: 'Q1', company_id: CO, request_no: 'PRQ-1', type: 'PAYMENT', status: 'PAID', amount_sen: 21_600, ap_invoice_id: 'B1', parent_request_id: null, official_doc: 'RECEIVED', official_doc_at: '2026-12-28T01:00:00Z', official_doc_read: read }],
    payment_request_lines: [{ id: 'L1', request_id: 'Q1', department: 'shared', amount_sen: 21_600, description: 'API', sort: 0 }],
    payment_request_files: [paper('F-quo', 'quote.pdf', false), paper('F-inv', 'invoice.pdf', true)],
    acc_ap_invoice_files: [
      { id: 'A1', company_id: CO, ap_invoice_id: 'B1', file_key: 'bill/quo', file_name: 'quote.pdf', mime: 'application/pdf', size_bytes: 4, sort_no: 1 },
      { id: 'A2', company_id: CO, ap_invoice_id: 'B1', file_key: 'bill/hand', file_name: 'delivery.pdf', mime: 'application/pdf', size_bytes: 9, sort_no: 2 },
    ],
  });
  const app = new Hono<{ Variables: Record<string, unknown> }>();
  app.use('*', async (c, next) => {
    c.set('supabase', sb); c.set('companyId', CO); c.set('allowedCompanyIds', [CO]); c.set('companies', [{ id: CO, code: 'TC' }]); c.set('companyCode', 'TC');
    c.set('houzsUser', { id: 7, name: 'Finance', permissions_set: new Set(perms) });
    await next();
  });
  app.post('/:id/read', readFormalInvoiceHandler);
  app.post('/:id/replace', replaceQuotationHandler);
  app.post('/:id/fi', requestFormalInvoiceHandler);
  app.post('/bill/:id/papers', formalInvoicePapersHandler);
  const env = { ANTHROPIC_API_KEY: 'k', SLIPS: {
    get: async (k: string) => { const b = bucket.get(k); return b ? { arrayBuffer: async () => b } : null; },
    put: async (k: string, v: ArrayBuffer) => { bucket.set(k, v); }, delete: async (k: string) => { bucket.delete(k); },
  } };
  const post = async (path: string, body: unknown = {}) => {
    const res = await app.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, env);
    return { status: res.status, body: (await res.json()) as any };
  };
  const t = (sb as any).tables as Record<string, Row[]>;
  return { sb, t, bucket, post };
}
const press = { invoiceNumber: 'INV-9', invoiceDate: '2026-12-11' };
const names = (t: Record<string, Row[]>) => t.acc_ap_invoice_files!.map(f => f.file_name).sort();
afterEach(() => { vi.unstubAllGlobals(); effects.length = 0; });

describe('Check', () => {
  test('the quotation becomes the invoice, its papers follow, the ledger is re-posted on the invoice date', async () => {
    const { t, bucket, post } = world();
    const r = await post('/Q1/replace', press);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(t.ap_invoices![0]).toMatchObject({ provisional: false, supplier_invoice_ref: 'INV-9', invoice_date: '2026-12-11', status: 'PAID', total_sen: 21_600, paid_sen: 21_600 });
    expect(t.payment_requests![0]).toMatchObject({ official_doc: 'CHECKED', official_doc_by: 'Finance', status: 'PAID' });
    expect(names(t)).toEqual(['delivery.pdf', 'invoice.pdf']);
    expect(bucket.has('bill/quo')).toBe(false);
    expect([bucket.has('k/F-quo'), t.payment_request_files!.length]).toEqual([true, 2]);
    expect(t.journal_entries!.some(j => j.entry_date === '2026-12-11')).toBe(true);
    expect((await post('/Q1/replace', press)).status).toBe(409);
    expect(t.entity_audit_log!.map(h => [h.actor_name_snapshot, h.entity_type, h.entity_doc_no, h.action])).toEqual([['Finance', 'AP_INVOICE', 'TC-API-1', 'UPDATE']]);
    expect(t.entity_audit_log![0]!.field_changes).toEqual(expect.arrayContaining([
      { field: 'kind', from: 'Quotation', to: 'Formal invoice' }, { field: 'supplierInvoiceRef', from: null, to: 'INV-9' }, { field: 'invoiceDate', from: '2026-12-07', to: '2026-12-11' },
    ]));
  });
  test('replaced on the AP invoice itself: its papers follow by their own call, not while it is a quotation', async () => {
    const { t, post } = world();
    expect((await post('/bill/B1/papers')).status).toBe(409);
    t.ap_invoices![0]!.provisional = false;
    expect((await post('/bill/B1/papers')).status).toBe(200);
    expect(names(t)).toEqual(['delivery.pdf', 'invoice.pdf']);
    await post('/bill/B1/papers');
    expect(names(t)).toEqual(['delivery.pdf', 'invoice.pdf']);
    expect((await world(good, []).post('/bill/B1/papers')).status).toBe(403);
  });
  test('the quotation stays among the papers when the invoice cannot be copied', async () => {
    const { t, post } = world(good, KEYS, false);
    expect((await post('/Q1/replace', press)).status).toBe(200);
    expect(names(t)).toEqual(['delivery.pdf', 'quote.pdf']);
  });
  test.each([
    ['another total', { ...good, totalSen: 21_000 }, press],
    ['a proforma', { ...good, kind: 'proforma' as const }, press],
    ['read from other papers', { ...good, files: ['F-old'] }, press],
    ['not read yet', null, press],
    ['another number on screen', good, { ...press, invoiceNumber: 'INV-8' }],
  ])('refused, nothing changed: %s', async (_n, read, body) => {
    const { t, post } = world(read);
    expect((await post('/Q1/replace', body)).status).toBe(409);
    expect(t.ap_invoices![0]).toMatchObject({ provisional: true, supplier_invoice_ref: null });
    expect(names(t)).toEqual(['delivery.pdf', 'quote.pdf']);
  });
  test('needs Ledger edit', async () => {
    const { post } = world(good, []);
    expect((await post('/Q1/replace', press)).status).toBe(403);
    expect((await post('/Q1/read')).status).toBe(403);
  });
});

describe('reading', () => {
  const answer = (o: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(o) }] }), { status }));
  test('once per paper, kept on the request, and listed', async () => {
    const { sb, post } = world(null);
    const f = answer({ documentKind: 'invoice', invoiceNumber: 'inv-9 ', invoiceDate: '2026-12-11', totalRm: 216, currency: 'MYR' });
    vi.stubGlobal('fetch', f);
    const want = { number: 'INV-9', date: '2026-12-11', totalSen: 21_600, problem: null };
    expect((await post('/Q1/read')).body.read).toEqual(want);
    expect((await post('/Q1/read')).body.read).toEqual(want);
    expect(f).toHaveBeenCalledTimes(1);
    expect((await keptReads(sb as any, ['Q1'])).get('Q1')).toEqual(want);
  });
  test('trouble at the reader keeps nothing', async () => {
    const { t, post } = world(null);
    vi.stubGlobal('fetch', answer({}, 500));
    expect((await post('/Q1/read')).status).toBe(502);
    expect(t.payment_requests![0]!.official_doc_read).toBeNull();
  });
  test('what needs a person', () => {
    const p = (o: Partial<FormalReading>) => readProblem({ ...good, ...o }, 21_600, '2026-12-28');
    expect(p({})).toBeNull();
    expect(p({ kind: 'receipt' })).toBeNull();
    expect(p({ number: null, date: null, totalSen: null })).toBe('Could not be read');
    expect(p({ totalSen: 139_000 })).toMatch(/^Total is .*1,390\.00, not .*216\.00$/);
    for (const o of [{ number: null }, { date: null }, { date: '2026-12-29' }, { currency: 'USD' }, { kind: 'quotation' as const }]) expect(p(o)).toBeTruthy();
  });
});

test('asked for again: what was sent is not the formal invoice any more', async () => {
  const { t, post } = world();
  expect((await post('/Q1/fi', { action: 'owed', note: 'Wrong invoice' })).status).toBe(200);
  expect(t.payment_request_files!.map(f => f.official_doc)).toEqual([false, false]);
});
