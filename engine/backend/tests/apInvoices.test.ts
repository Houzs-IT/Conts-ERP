/* AP Invoices — the non-stock supplier bill (owner 2026-09-06, AutoCount in
   hand). Pinned:
     • the Finance list shows BOTH kinds — purchase invoices as a read-only
       mirror beside the AP invoices raised here — one table, a `kind`;
     • create mints {co}API-YYMM-NNN and refuses a header / control account
       on a line (父户不记账, 由模块过账) and a foreign currency (first cut);
     • post books Dr each line's own account / Cr the supplier's AP control
       (405 for a 405-x supplier) through the ONE gate, once — a second post
       echoes; cancel writes the contra and refuses a bill with money on it;
     • an AP Payment allocation may name an AP invoice instead of a PI, the
       post settles it through the twin clamp and cancel unwinds it.
   Same fake-PostgREST harness as tests/officialReceipts.test.ts for the
   routes; the PV half copies tests/pvSupplierAdvance.test.ts's harness. */

import { Hono } from 'hono';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from './lib/fake-scm-command';

vi.mock('../src/scm/lib/pg-supabase-transaction', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runScmPgCommand: fakeRunScmPgCommand,
}));
import { withPvAllocationRpcs } from './lib/pv-allocation-rpc-fake';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { computePiSettlement } from '../src/scm/lib/pi-settlement';
import { apInvoices } from '../src/scm/routes/ap-invoices';
import { buildAllocations, postPaymentVoucherHandler, cancelPaymentVoucherHandler } from '../src/scm/routes/payment-vouchers';

const CO = 2;
const PV_KEYS = ['scm.payment_voucher.create', 'scm.payment_voucher.write', 'scm.payment_voucher.post', 'scm.payment_voucher.cancel'];

/* BILL.invoiceDate is 2026-09-01 — a number follows its DOCUMENT date, never
   the day it was keyed (owner 2026-09-07). */
const yymm = '2609';

const acct = (code: string, name: string, type: string, over: Row = {}): Row => ({
  company_id: CO, account_code: code, account_name: name, account_type: type, parent_code: null, is_active: true, special_type: null, ...over,
});
const CHART: Row[] = [
  acct('900-0000', 'Operating Expense', 'EXPENSE'),
  acct('900-A001', 'RENTAL', 'EXPENSE', { parent_code: '900-0000' }),
  acct('900-A002', 'SERVICE FEE', 'EXPENSE', { parent_code: '900-0000' }),
  acct('400-0000', 'ACCOUNT PAYABLE', 'LIABILITY', { special_type: 'SCC' }),
  acct('405-0000', 'OTHER CREDITORS', 'LIABILITY', { special_type: 'SCC' }),
  acct('310-0010', 'MAYBANK', 'ASSET', { acc_money: true }),
];
const SUPPLIERS: Row[] = [
  { id: 'sup-h', company_id: CO, code: '405-H001', name: 'HOUZS VENTURE HOLDING SDN BHD' },
  { id: 'sup-t', company_id: CO, code: '400-T005', name: 'TODERN' },
];

function harness(tables: Record<string, Row[]> = {}, perms: readonly string[] = PV_KEYS) {
  const sb = fakeSb({
    accounts: CHART.map((r) => ({ ...r })),
    suppliers: SUPPLIERS.map((r) => ({ ...r })),
    companies: [{ id: CO, code: '2990' }],
    acc_account_roles: [],
    ap_invoices: [],
    ap_invoice_lines: [],
    journal_entries: [],
    journal_entry_lines: [],
    purchase_invoices: [],
    ...tables,
  });
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, CO as never);
    /* The router carries the supabaseAuth bridge (docs/bugs/0648). The pinned
       system-staff id is the bridge's own "already translated" mark, so it steps
       aside and the supabase + houzsUser set by hand below stay in force. */
    c.set('user' as never, { id: SCM_SYSTEM_STAFF_ID } as never);
    c.set('houzsUser' as never, { name: 'Chew', permissions_set: perms } as never);
    c.set('allowedCompanyIds' as never, [CO] as never);
    c.set('companies' as never, [{ id: CO, code: '2990' }] as never);
    c.set('companyCode' as never, '2990' as never);
    await next();
  });
  app.route('/ap-invoices', apInvoices);
  return { app, sb };
}

const json = (app: Hono, path: string, method: string, body?: unknown) =>
  app.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

const BILL = {
  supplierId: 'sup-h', supplierInvoiceRef: 'HVH-0912', invoiceDate: '2026-09-01', dueDate: '2026-09-30',
  lines: [
    { description: 'Rent Sept', debitAccountCode: '900-A001', amountSen: 400_000 },
    { description: 'Cleaning', debitAccountCode: '900-A002', amountSen: 20_000 },
  ],
};

describe('one supplier bill is owed once', () => {
  test('a second live AP invoice with the same supplier + bill number is a 409 naming the first; cancelled and another supplier do not block', async () => {
    const { app, sb } = harness();
    expect((await json(app, '/ap-invoices', 'POST', BILL)).status).toBe(201);
    const again = await json(app, '/ap-invoices', 'POST', { ...BILL, supplierInvoiceRef: ' hvh-0912 ' });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: 'duplicate_supplier_bill', existing: { invoiceNumber: `2990-API-${yymm}-001` } });
    expect(sb.tables.ap_invoices).toHaveLength(1);

    expect((await json(app, '/ap-invoices', 'POST', { ...BILL, supplierId: 'sup-t' })).status).toBe(201);

    sb.tables.ap_invoices[0]!.status = 'CANCELLED';
    expect((await json(app, '/ap-invoices', 'POST', BILL)).status).toBe(201);
  });

  test('a quotation and a formal invoice with the same number never pair; two quotations do', async () => {
    const { app } = harness();
    expect((await json(app, '/ap-invoices', 'POST', { ...BILL, provisional: true })).status).toBe(201);
    expect((await json(app, '/ap-invoices', 'POST', BILL)).status).toBe(201);
    const twice = await json(app, '/ap-invoices', 'POST', { ...BILL, provisional: true });
    expect(twice.status).toBe(409);
  });

  test('a quotation replaced by its formal invoice saves; onto a number the supplier already has, it refuses', async () => {
    const { app, sb } = harness();
    await json(app, '/ap-invoices', 'POST', BILL);
    await json(app, '/ap-invoices', 'POST', { ...BILL, supplierInvoiceRef: 'Q-55', provisional: true });
    const quote = sb.tables.ap_invoices[1]!;
    /* Its own quotation number, kept as it turns formal: not a duplicate of itself. */
    expect((await json(app, `/ap-invoices/${quote.id}`, 'PATCH', { provisional: false })).status).toBe(200);
    expect((await json(app, `/ap-invoices/${quote.id}`, 'PATCH', { provisional: true })).status).toBe(200);
    const clash = await json(app, `/ap-invoices/${quote.id}`, 'PATCH', { provisional: false, supplierInvoiceRef: 'HVH-0912' });
    expect(clash.status).toBe(409);
    expect(await clash.json()).toMatchObject({ error: 'duplicate_supplier_bill' });
    expect(sb.tables.ap_invoices[1]!.provisional).toBe(true);
    expect((await json(app, `/ap-invoices/${quote.id}`, 'PATCH', { provisional: false, supplierInvoiceRef: 'HVH-0913' })).status).toBe(200);
  });

  test('editing a bill onto a number that bill\'s supplier already has is refused; keeping its own number is not', async () => {
    const { app, sb } = harness();
    await json(app, '/ap-invoices', 'POST', BILL);
    await json(app, '/ap-invoices', 'POST', { ...BILL, supplierInvoiceRef: 'HVH-0913' });
    const second = sb.tables.ap_invoices[1]!;
    const clash = await json(app, `/ap-invoices/${second.id}`, 'PATCH', { supplierInvoiceRef: 'HVH-0912' });
    expect(clash.status).toBe(409);
    expect(await clash.json()).toMatchObject({ error: 'duplicate_supplier_bill' });
    expect((await json(app, `/ap-invoices/${second.id}`, 'PATCH', { supplierInvoiceRef: 'HVH-0913', notes: 'x' })).status).toBe(200);
  });
});

describe('raising an AP invoice', () => {
  test('mints {co}API-YYMM-NNN, stores the lines, totals them, stays DRAFT', async () => {
    const { app, sb } = harness();
    const res = await json(app, '/ap-invoices', 'POST', BILL);
    expect(res.status).toBe(201);
    const b = await res.json() as { invoice: Row };
    expect(b.invoice.invoice_number).toBe(`2990-API-${yymm}-001`);
    expect(b.invoice).toMatchObject({ status: 'DRAFT', total_sen: 420_000, paid_sen: 0, supplier_id: 'sup-h' });
    expect(sb.tables.ap_invoice_lines).toHaveLength(2);
    /* No journal yet — a draft is not a liability. */
    expect(sb.tables.journal_entries).toHaveLength(0);
  });

  test('a header account, a control account and a foreign currency are refused by name', async () => {
    const { app } = harness();
    const header = await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-0000', amountSen: 100 }] });
    expect(header.status).toBeGreaterThanOrEqual(400);
    expect((await header.json() as { error: string }).error).toBe('not_a_leaf_account');
    const control = await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '400-0000', amountSen: 100 }] });
    expect(control.status).toBeGreaterThanOrEqual(400);
    expect((await control.json() as { error: string }).error).toBe('control_account_locked');
    /* An account the chart does not hold at all (chew, 19 Nov 2026). */
    const unknown = await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-ZZZZ', amountSen: 100 }] });
    expect(unknown.status).toBe(400);
    expect((await unknown.json() as { error: string }).error).toBe('unknown_account');
    const fx = await json(app, '/ap-invoices', 'POST', { ...BILL, currency: 'USD' });
    expect(fx.status).toBe(400);
    expect((await fx.json() as { error: string }).error).toBe('currency_unsupported');
  });

  test('a save teaches vendor memory: the supplier → the first line\'s account, so the next scan of the same vendor pre-fills it', async () => {
    const { app, sb } = harness({ acc_vendor_memory: [] });
    expect((await json(app, '/ap-invoices', 'POST', BILL)).status).toBe(201);
    expect(sb.tables.acc_vendor_memory).toHaveLength(1);
    expect(sb.tables.acc_vendor_memory[0]).toMatchObject({
      company_id: CO, payee_name: 'HOUZS VENTURE HOLDING SDN BHD', debit_account_code: '900-A001', purpose: 'SUPPLIER_PAYMENT', times_seen: 1,
    });
    expect(String(sb.tables.acc_vendor_memory[0]!.vendor_key)).not.toBe('');
    /* The habit is last-saved-wins; times_seen only grows. */
    await json(app, '/ap-invoices', 'POST', { ...BILL, supplierInvoiceRef: 'HVH-1012', lines: [{ debitAccountCode: '900-A002', amountSen: 5_000 }] });
    expect(sb.tables.acc_vendor_memory).toHaveLength(1);
    expect(sb.tables.acc_vendor_memory[0]).toMatchObject({ debit_account_code: '900-A002', times_seen: 2 });
  });
});

describe('posting and cancelling', () => {
  test('post books Dr each line / Cr 405 for a 405-x supplier, once; cancel writes the contra', async () => {
    const { app, sb } = harness();
    const created = await (await json(app, '/ap-invoices', 'POST', BILL)).json() as { invoice: Row };
    const id = created.invoice.id;
    const post = await json(app, `/ap-invoices/${id}/post`, 'POST');
    expect(post.status).toBe(200);
    const je = sb.tables.journal_entries.find((j) => j.source_type === 'API')!;
    expect(je).toMatchObject({ source_doc_no: `2990-API-${yymm}-001`, entry_date: '2026-09-01', posted: true });
    const lines = sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === je.id);
    expect(lines.map((l) => [l.account_code, Number(l.debit_sen), Number(l.credit_sen)])).toEqual([
      ['900-A001', 400_000, 0], ['900-A002', 20_000, 0], ['405-0000', 0, 420_000],
    ]);
    expect(lines[2]).toMatchObject({ party_type: 'SUPPLIER', party_code: '405-H001' });
    expect(sb.tables.ap_invoices[0]).toMatchObject({ status: 'POSTED' });
    /* A second post echoes — one active entry per document. */
    const again = await json(app, `/ap-invoices/${id}/post`, 'POST');
    expect(again.status).toBe(200);
    expect((await again.json() as { status: string }).status).toBe('already_posted');
    expect(sb.tables.journal_entries.filter((j) => j.source_type === 'API')).toHaveLength(1);

    const cancel = await json(app, `/ap-invoices/${id}/cancel`, 'POST');
    expect(cancel.status).toBe(200);
    expect(sb.tables.journal_entries.some((j) => j.source_type === 'API_REVERSAL')).toBe(true);
    expect(sb.tables.ap_invoices[0]).toMatchObject({ status: 'CANCELLED' });
  });

  test('a 400-x supplier credits the trade control; a bill with money on it refuses to cancel', async () => {
    const { app, sb } = harness();
    const created = await (await json(app, '/ap-invoices', 'POST', { ...BILL, supplierId: 'sup-t' })).json() as { invoice: Row };
    await json(app, `/ap-invoices/${created.invoice.id}/post`, 'POST');
    const je = sb.tables.journal_entries.find((j) => j.source_type === 'API')!;
    const cr = sb.tables.journal_entry_lines.find((l) => l.journal_entry_id === je.id && Number(l.credit_sen) > 0)!;
    expect(cr.account_code).toBe('400-0000');
    sb.tables.ap_invoices[0]!.paid_sen = 100_000;
    const cancel = await json(app, `/ap-invoices/${created.invoice.id}/cancel`, 'POST');
    expect(cancel.status).toBe(409);
    expect((await cancel.json() as { error: string }).error).toBe('has_payments');
  });
});

describe('the Finance list — both kinds', () => {
  test('purchase invoices mirror beside the AP invoices, each with its kind and outstanding', async () => {
    const { app } = harness({
      purchase_invoices: [
        { id: 'pi-1', company_id: CO, invoice_number: '2990-PI-2607-005', supplier_invoice_ref: null, supplier_id: 'sup-t', invoice_date: '2026-07-01', due_date: '2026-07-31', currency: 'MYR', total_sen: 300_000, paid_sen: 100_000, status: 'PARTIALLY_PAID' },
        { id: 'pi-d', company_id: CO, invoice_number: '2990-PI-2609-099', supplier_invoice_ref: null, supplier_id: 'sup-t', invoice_date: '2026-09-05', due_date: null, currency: 'MYR', total_sen: 1, paid_sen: 0, status: 'DRAFT' },
      ],
      ap_invoices: [
        { id: 'api-1', company_id: CO, invoice_number: `2990-API-${yymm}-001`, supplier_id: 'sup-h', supplier_invoice_ref: 'HVH-0912', invoice_date: '2026-09-01', due_date: null, currency: 'MYR', exchange_rate: 1, total_sen: 420_000, paid_sen: 0, status: 'POSTED' },
      ],
    });
    const res = await app.request('/ap-invoices');
    expect(res.status).toBe(200);
    const b = await res.json() as { rows: Array<Row> };
    expect(b.rows.map((r) => [r.kind, r.invoiceNumber, r.outstandingSen])).toEqual([
      ['API', `2990-API-${yymm}-001`, 420_000],
      ['PI', '2990-PI-2607-005', 200_000],
    ]);
    /* Filtered to one kind on request. */
    const only = await (await app.request('/ap-invoices?kind=PI')).json() as { rows: Array<Row> };
    expect(only.rows.map((r) => r.kind)).toEqual(['PI']);
  });
});

describe('an AP Payment allocation may name an AP invoice', () => {
  test('buildAllocations: one target per row, either kind', () => {
    const ok = buildAllocations([{ apInvoiceId: 'api-1', amountSen: 100 }, { piId: 'pi-1', amountSen: 50 }]);
    expect(ok).toEqual({ rows: [
      { pi_id: null, ap_invoice_id: 'api-1', amount_sen: 100 },
      { pi_id: 'pi-1', ap_invoice_id: null, amount_sen: 50 },
    ], total: 150 });
    expect(buildAllocations([{ piId: 'pi-1', apInvoiceId: 'api-1', amountSen: 1 }])).toEqual({ error: 'allocation_two_targets' });
    expect(buildAllocations([{ amountSen: 1 }])).toEqual({ error: 'allocation_pi_required' });
  });

  /* The PV half — tests/pvSupplierAdvance.test.ts's harness, with the twin
     settle rpc answering for AP invoices the way the PI one does. */
  class FakeQuery {
    private preds: Array<(r: Row) => boolean> = [];
    private op: 'select' | 'update' | 'delete' | 'insert' = 'select';
    private patch: Row = {};
    private inserted: Row[] = [];
    constructor(private rows: Row[], private table: string) {}
    select() { return this; }
    order() { return this; }
    limit() { return this; }
    like() { return this; }
    update(p: Row) { this.op = 'update'; this.patch = p; return this; }
    delete() { this.op = 'delete'; return this; }
    insert(p: Row | Row[]) { this.op = 'insert'; this.inserted = Array.isArray(p) ? p : [p]; return this; }
    eq(col: string, val: unknown) { this.preds.push((r) => String(r[col]) === String(val)); return this; }
    neq(col: string, val: unknown) { this.preds.push((r) => String(r[col]) !== String(val)); return this; }
    in(col: string, vals: unknown[]) { const s = new Set((vals ?? []).map(String)); this.preds.push((r) => s.has(String(r[col]))); return this; }
    is() { return this; }
    private run(): Row[] {
      if (this.op === 'insert') {
        const withIds = this.inserted.map((r, i) => ({ id: r.id ?? `${this.table}-${this.rows.length + i + 1}`, ...r }));
        this.rows.push(...withIds);
        return withIds;
      }
      const hit = this.rows.filter((r) => this.preds.every((p) => p(r)));
      if (this.op === 'update') for (const r of hit) Object.assign(r, this.patch);
      if (this.op === 'delete') for (const r of hit) this.rows.splice(this.rows.indexOf(r), 1);
      return hit;
    }
    maybeSingle() { const h = this.run(); return Promise.resolve({ data: h[0] ?? null, error: null }); }
    single() { const h = this.run(); return Promise.resolve({ data: h[0] ?? null, error: h.length ? null : { message: 'no rows' } }); }
    then(res: (v: any) => any, rej?: (e: any) => any) { return Promise.resolve({ data: this.run(), error: null }).then(res, rej); }
  }

  function pvHarness(tables: Record<string, Row[]>) {
    const app = new Hono();
    const counters = new Map<string, number>();
    app.use('*', async (c, next) => {
      c.set('supabase' as never, {
        from: (t: string) => new FakeQuery((tables[t] ||= []), t),
        schema(_s: string) { return this; },
        rpc: withPvAllocationRpcs(tables, async (fn: string, args: Row) => {
          if (fn === 'entity_audit_writable') return { data: true, error: null };
          if (fn === 'settle_api_paid_sen') {
            const inv = (tables.ap_invoices ?? []).find((p) => p.id === args.p_id);
            if (!inv) return { data: [{ applied_sen: 0, reason: 'not_found' }], error: null };
            const calc = computePiSettlement({ paidSen: Number(inv.paid_sen ?? 0), totalSen: Number(inv.total_sen ?? 0), status: inv.status, deltaSen: Number(args.p_delta ?? 0) });
            if (!calc.skipped) { inv.paid_sen = calc.newPaidSen; inv.status = calc.newStatus; }
            return { data: [{ applied_sen: calc.skipped ? 0 : calc.appliedSen, new_paid_sen: inv.paid_sen, new_status: inv.status }], error: null };
          }
          if (fn === 'next_doc_no_n') {
            const series = String(args.p_series);
            const n = Math.max(counters.get(series) ?? 0, Math.max(0, Number(args.p_floor ?? 0)) + 1);
            counters.set(series, n + 1);
            return { data: n, error: null };
          }
          return { data: null, error: { message: `unexpected rpc ${fn}` } };
        }),
      } as never);
      c.set('companyId' as never, 1 as never);
      c.set('user' as never, { id: 'u1' } as never);
      c.set('houzsUser' as never, { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as never);
      await next();
    });
    app.post('/payment-vouchers/:id/post', postPaymentVoucherHandler as never);
    app.post('/payment-vouchers/:id/cancel', cancelPaymentVoucherHandler as never);
    return app;
  }

  test('post settles the AP invoice through the twin clamp; cancel unwinds exactly what was applied', async () => {
    const tables: Record<string, Row[]> = {
      payment_vouchers: [{
        id: 'pv-1', pv_number: 'HC-PV-2609-001', company_id: 1, status: 'DRAFT',
        voucher_date: '2026-09-06', payee_name: 'HOUZS VENTURE', supplier_id: 'sup-h',
        credit_account_code: '1000', currency: 'MYR', exchange_rate: 1,
        purpose: 'SUPPLIER_PAYMENT', total_sen: 420_000,
        submitted_at: '2026-09-06T01:00:00Z', submitted_by: 'Tester',
        approved_at: '2026-09-06T02:00:00Z', approved_by: 'Tester',
      }],
      payment_voucher_lines: [{ id: 'pvl-1', pv_id: 'pv-1', line_no: 1, description: 'Settle rent', debit_account_code: '405-0000', amount_sen: 420_000 }],
      pv_allocations: [{ id: 'alloc-1', pv_id: 'pv-1', pi_id: null, ap_invoice_id: 'api-1', amount_sen: 420_000, applied_sen: 0, from_advance: false }],
      ap_invoices: [{ id: 'api-1', company_id: 1, invoice_number: 'API-2609-001', status: 'POSTED', total_sen: 420_000, paid_sen: 0 }],
      purchase_invoices: [], acc_supplier_advances: [],
      journal_entries: [], journal_entry_lines: [], entity_audit_log: [], suppliers: [],
    };
    const app = pvHarness(tables);
    const res = await app.request('/payment-vouchers/pv-1/post', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(tables.ap_invoices[0]).toMatchObject({ paid_sen: 420_000, status: 'PAID' });
    expect(tables.pv_allocations[0]).toMatchObject({ applied_sen: 420_000 });
    /* Exactly paid — nothing recorded as an advance. */
    expect(tables.acc_supplier_advances).toHaveLength(0);

    const cancel = await app.request('/payment-vouchers/pv-1/cancel', { method: 'POST' });
    expect(cancel.status).toBe(200);
    expect(tables.ap_invoices[0]).toMatchObject({ paid_sen: 0, status: 'POSTED' });
  });

  /* Paying a Rental bill is Rental money (Conts, spec 3.5): the AP control and the bank are booked in the
     departments of the AP invoices the payment settles; what it pays beyond them stays Supply chain. */
  test('the payment keeps the departments of the AP invoice it settles', async () => {
    const tables: Record<string, Row[]> = {
      payment_vouchers: [{
        id: 'pv-1', pv_number: 'HC-PV-2609-001', company_id: 1, status: 'DRAFT',
        voucher_date: '2026-09-06', payee_name: 'HOUZS VENTURE', supplier_id: 'sup-h',
        credit_account_code: '310-0010', currency: 'MYR', exchange_rate: 1,
        purpose: 'SUPPLIER_PAYMENT', total_sen: 500_000,
        /* As the route's supplier:suppliers(code, name) join hands it back (this fake does not join). */
        supplier: { code: '405-H001', name: 'HOUZS VENTURE HOLDING SDN BHD' },
        submitted_at: '2026-09-06T01:00:00Z', submitted_by: 'Tester',
        approved_at: '2026-09-06T02:00:00Z', approved_by: 'Tester',
      }],
      payment_voucher_lines: [{ id: 'pvl-1', pv_id: 'pv-1', line_no: 1, description: 'Settle rent', debit_account_code: '405-0000', amount_sen: 500_000 }],
      pv_allocations: [{ id: 'alloc-1', pv_id: 'pv-1', pi_id: null, ap_invoice_id: 'api-1', amount_sen: 420_000, applied_sen: 0, from_advance: false }],
      ap_invoices: [{ id: 'api-1', company_id: 1, invoice_number: 'API-2609-001', status: 'POSTED', total_sen: 420_000, paid_sen: 0 }],
      ap_invoice_lines: [
        { id: 'al-1', company_id: 1, invoice_id: 'api-1', line_no: 1, debit_account_code: '900-A001', amount_sen: 400_000, department: 'rental' },
        { id: 'al-2', company_id: 1, invoice_id: 'api-1', line_no: 2, debit_account_code: '900-A002', amount_sen: 20_000, department: 'shared' },
      ],
      accounts: [
        { company_id: 1, account_code: '405-0000', account_name: 'OTHER CREDITORS', account_type: 'LIABILITY', parent_code: null, is_active: true },
        { company_id: 1, account_code: '310-0010', account_name: 'MAYBANK', account_type: 'ASSET', parent_code: null, is_active: true, acc_money: true },
      ],
      acc_account_roles: [],
      purchase_invoices: [], acc_supplier_advances: [],
      journal_entries: [], journal_entry_lines: [], entity_audit_log: [],
      suppliers: [{ id: 'sup-h', company_id: 1, code: '405-H001', name: 'HOUZS VENTURE HOLDING SDN BHD' }],
    };
    const app = pvHarness(tables);
    const res = await app.request('/payment-vouchers/pv-1/post', { method: 'POST' });
    expect(res.status, await res.clone().text()).toBe(200);
    const je = tables.journal_entries.find((j) => j.source_type === 'PV')!;
    const lines = tables.journal_entry_lines.filter((l) => l.journal_entry_id === je.id);
    expect(lines.map((l) => [l.account_code, Number(l.debit_sen), Number(l.credit_sen), l.department])).toEqual([
      ['405-0000', 400_000, 0, 'rental'], ['405-0000', 20_000, 0, 'shared'], ['405-0000', 80_000, 0, 'supply'],
      ['310-0010', 0, 400_000, 'rental'], ['310-0010', 0, 20_000, 'shared'], ['310-0010', 0, 80_000, 'supply'],
    ]);
  });
});

describe('the number follows the document date (owner 2026-09-07: 要根据文件日期)', () => {
  test('a bill dated 31/03/2026 mints into the MARCH series whatever today is', async () => {
    const { app } = harness();
    const res = await json(app, '/ap-invoices', 'POST', { ...BILL, invoiceDate: '2026-03-31', dueDate: '2026-04-30' });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as { invoice: Row }).invoice.invoice_number).toBe('2990-API-2603-001');
  });
});

/* The department on each line (Conts, finance phase 1, spec 3.5; finance 21 Oct: AP invoices too). Each line keeps
   its department on the bill and in the journal; the supplier's AP is credited per department, so each balances. */
describe('departments on an AP invoice', () => {
  test('each line keeps its department; the AP side is split by department', async () => {
    const { app, sb } = harness();
    const created = await (await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [
      { description: 'Rent Sept', debitAccountCode: '900-A001', amountSen: 400_000, department: 'rental' },
      { description: 'Cleaning', debitAccountCode: '900-A002', amountSen: 20_000, department: 'shared' },
    ] })).json() as { invoice: Row };
    expect(sb.tables.ap_invoice_lines.map((l) => l.department)).toEqual(['rental', 'shared']);
    expect((await json(app, `/ap-invoices/${created.invoice.id}/post`, 'POST')).status).toBe(200);
    const je = sb.tables.journal_entries.find((j) => j.source_type === 'API')!;
    const lines = sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === je.id);
    expect(lines.map((l) => [l.account_code, Number(l.debit_sen), Number(l.credit_sen), l.department])).toEqual([
      ['900-A001', 400_000, 0, 'rental'], ['900-A002', 20_000, 0, 'shared'],
      ['405-0000', 0, 400_000, 'rental'], ['405-0000', 0, 20_000, 'shared'],
    ]);
  });

  test('a line without one is Supply chain; an unknown one is refused', async () => {
    const { app, sb } = harness();
    const bad = await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-A001', amountSen: 100, department: 'hq' }] });
    expect(bad.status).toBe(400);
    expect(sb.tables.ap_invoices).toHaveLength(0);
    expect((await json(app, '/ap-invoices', 'POST', BILL)).status).toBe(201);
    expect(sb.tables.ap_invoice_lines.map((l) => l.department)).toEqual(['supply', 'supply']);
  });
});

/* The project on each line (Conts, renovation completion %; plan 2026-10-31 Task 2): a subcontractor's bill names the
   project its cost belongs to, and the posting carries it on the expense leg. */
describe('projects on an AP invoice', () => {
  test('a line keeps its project on the bill and on its expense leg; a line without one has none', async () => {
    const { app, sb } = harness({ projects: [{ id: 7, company_id: CO, name: 'SKYLINE' }] });
    const created = await (await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [
      { description: 'Tiling labour', debitAccountCode: '900-A001', amountSen: 50_000, projectId: 7 },
      { description: 'Cleaning', debitAccountCode: '900-A002', amountSen: 2_000 },
    ] })).json() as { invoice: Row };
    expect(sb.tables.ap_invoice_lines.map((l) => l.project_id)).toEqual([7, null]);
    expect((await json(app, `/ap-invoices/${created.invoice.id}/post`, 'POST')).status).toBe(200);
    const je = sb.tables.journal_entries.find((j) => j.source_type === 'API')!;
    expect(sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === je.id).map((l) => [l.account_code, l.project_id ?? null]))
      .toEqual([['900-A001', 7], ['900-A002', null], ['405-0000', null]]);
  });

  test('a line keeps its stock group (blank for none); a group that is not a code is refused', async () => {
    const { app, sb } = harness();
    expect((await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [
      { debitAccountCode: '900-A001', amountSen: 1_000, itemGroup: 'works' },
      { debitAccountCode: '900-A002', amountSen: 2_000 },
    ] })).status).toBe(201);
    expect(sb.tables.ap_invoice_lines.map((l) => l.item_group ?? null)).toEqual(['WORKS', null]);
    expect((await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-A001', amountSen: 1_000, itemGroup: 'not a group!' }] })).status).toBe(400);
  });

  test('a project that is not a number, or not one of this company’s, is refused', async () => {
    const { app, sb } = harness({ projects: [{ id: 7, company_id: 99, name: 'OTHER' }] });
    const bad = await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-A001', amountSen: 100, projectId: 'skyline' }] });
    expect(bad.status).toBe(400);
    const other = await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-A001', amountSen: 100, projectId: 7 }] });
    expect(other.status).toBe(400);
    expect(sb.tables.ap_invoices).toHaveLength(0);
  });
});

/* The unit on each line (chew, 4 Dec 2026: the General Ledger shows the unit a bill's line was for). A Rental line's
   unit rides to its expense leg, as a voucher's does (pvLines); a line on another department carries none. */
describe('units on an AP invoice', () => {
  test('a Rental line carries its unit to the ledger; a Renovation line and the AP side carry none', async () => {
    const { app, sb } = harness();
    const created = await (await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [
      { description: 'Service A/C 1HP', debitAccountCode: '900-A001', amountSen: 12_000, department: 'rental', unitId: 'u-b2203a' },
      { description: 'Top up gas', debitAccountCode: '900-A002', amountSen: 10_000, department: 'supply', unitId: 'u-b2203a' },
    ] })).json() as { invoice: Row };
    expect(sb.tables.ap_invoice_lines.map((l) => l.unit_id ?? null)).toEqual(['u-b2203a', 'u-b2203a']);
    expect((await json(app, `/ap-invoices/${created.invoice.id}/post`, 'POST')).status).toBe(200);
    const je = sb.tables.journal_entries.find((j) => j.source_type === 'API')!;
    const legs = sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === je.id);
    expect(legs.find((l) => l.account_code === '900-A001')!.unit_id).toBe('u-b2203a');
    expect(legs.find((l) => l.account_code === '900-A002')!.unit_id ?? null).toBeNull();
    expect(legs.filter((l) => Number(l.credit_sen) > 0).map((l) => l.unit_id ?? null)).toEqual(legs.filter((l) => Number(l.credit_sen) > 0).map(() => null));
  });
});

/* Each line's sub-department (SOP 1.1; chew 4 Nov 2026): it sets the department, rides to the journal's cost line. */
describe('sub-departments on an AP invoice', () => {
  test('a Maintenance line saves Rental and its sub-department, and the journal carries it', async () => {
    const { app, sb } = harness({ acc_sub_departments: [
      { id: 's-gen', company_id: CO, department: 'rental', name: 'Rental (general)', fixed_key: 'rental_general', staff_department_id: null, active: true, sort: 10 },
      { id: 's-mnt', company_id: CO, department: 'rental', name: 'Maintenance', fixed_key: null, staff_department_id: null, active: true, sort: 20 },
      { id: 's-dc', company_id: CO, department: 'supply', name: 'Renovation (Dream Crafter)', fixed_key: 'dreamcrafter', staff_department_id: null, active: true, sort: 10 },
      { id: 's-co', company_id: CO, department: 'shared', name: 'Company', fixed_key: 'company', staff_department_id: null, active: true, sort: 10 },
    ] });
    const created = await (await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [
      { description: 'Pipe fittings', debitAccountCode: '900-A001', amountSen: 30_000, department: 'supply', subDepartmentId: 's-mnt' },
    ] })).json() as { invoice: Row };
    expect(sb.tables.ap_invoice_lines.map((l) => [l.department, l.sub_department_id])).toEqual([['rental', 's-mnt']]);
    expect((await json(app, `/ap-invoices/${created.invoice.id}/post`, 'POST')).status).toBe(200);
    const je = sb.tables.journal_entries.find((j) => j.source_type === 'API')!;
    const cost = sb.tables.journal_entry_lines.find((l) => l.journal_entry_id === je.id && l.account_code === '900-A001')!;
    expect(cost).toMatchObject({ department: 'rental', sub_department_id: 's-mnt' });
  });

  test('an unknown sub-department is refused and nothing is saved', async () => {
    const { app, sb } = harness({ acc_sub_departments: [
      { id: 's-gen', company_id: CO, department: 'rental', name: 'Rental (general)', fixed_key: 'rental_general', staff_department_id: null, active: true, sort: 10 },
      { id: 's-mnt', company_id: CO, department: 'rental', name: 'Maintenance', fixed_key: null, staff_department_id: null, active: true, sort: 20 },
      { id: 's-dc', company_id: CO, department: 'supply', name: 'Renovation (Dream Crafter)', fixed_key: 'dreamcrafter', staff_department_id: null, active: true, sort: 10 },
      { id: 's-co', company_id: CO, department: 'shared', name: 'Company', fixed_key: 'company', staff_department_id: null, active: true, sort: 10 },
    ] });
    const r = await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-A001', amountSen: 100, subDepartmentId: 'nope' }] });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe('sub_department_invalid');
    expect(sb.tables.ap_invoices).toHaveLength(0);
  });
});

/* Final review: the project must fit the line's sub-department on an AP invoice too (SOP 1.1). */
describe('a project on an AP invoice line fits its sub-department', () => {
  test('a Maintenance line on a renovation project, or The Conts on a Dream Crafter one, is refused', async () => {
    const { app, sb } = harness({ acc_sub_departments: [
      { id: 's-gen', company_id: CO, department: 'rental', name: 'Rental (general)', fixed_key: 'rental_general', staff_department_id: null, active: true, sort: 10 },
      { id: 's-mnt', company_id: CO, department: 'rental', name: 'Maintenance', fixed_key: null, staff_department_id: null, active: true, sort: 20 },
      { id: 's-dc', company_id: CO, department: 'supply', name: 'Renovation (Dream Crafter)', fixed_key: 'dreamcrafter', staff_department_id: null, active: true, sort: 10 },
      { id: 's-tc', company_id: CO, department: 'supply', name: 'In-house Reno (The Conts)', fixed_key: 'theconts', staff_department_id: null, active: true, sort: 20 },
      { id: 's-co', company_id: CO, department: 'shared', name: 'Company', fixed_key: 'company', staff_department_id: null, active: true, sort: 10 },
    ], projects: [{ id: 7, company_id: CO, name: 'SKYLINE', funding: 'customer', internal_department: null, finance_kind: 'RENOVATION', brand: null }] });
    const mnt = await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-A001', amountSen: 100, subDepartmentId: 's-mnt', projectId: 7 }] });
    expect(mnt.status).toBe(400);
    expect(((await mnt.json()) as { message: string }).message).toBe('Line 1: SKYLINE is a Renovation project.');
    const tc = await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-A001', amountSen: 100, subDepartmentId: 's-tc', projectId: 7 }] });
    expect(((await tc.json()) as { message: string }).message).toBe('Line 1: SKYLINE is a Dream Crafter project.');
    expect(sb.tables.ap_invoices).toHaveLength(0);
    expect((await json(app, '/ap-invoices', 'POST', { ...BILL, lines: [{ debitAccountCode: '900-A001', amountSen: 100, subDepartmentId: 's-dc', projectId: 7 }] })).status).toBe(201);
  });
});

/* Finance, 15 Dec 2026: the list's filters could only reach the 50 bills on screen — nothing before 30/11. The Date,
   Supplier and Status funnels now list every bill (GET /facets) and their ticks filter on the server. */
describe('the list filters reach every bill', () => {
  /* The fake PostgREST does not join: each row carries the supplier the real read embeds. */
  const tables = () => ({
    purchase_invoices: [
      { id: 'pi-1', company_id: CO, invoice_number: '2990-PI-2508-001', supplier_invoice_ref: 'SO/2608/001396', supplier_id: 'sup-t', invoice_date: '2025-08-28', due_date: null, currency: 'MYR', total_sen: 58_050, paid_sen: 0, status: 'POSTED', supplier: { name: 'TODERN' } },
      { id: 'pi-d', company_id: CO, invoice_number: '2990-PI-2609-099', supplier_invoice_ref: null, supplier_id: 'sup-t', invoice_date: '2026-09-05', due_date: null, currency: 'MYR', total_sen: 1, paid_sen: 0, status: 'DRAFT', supplier: { name: 'TODERN' } },
    ],
    ap_invoices: [
      { id: 'api-1', company_id: CO, invoice_number: '2990-API-2611-001', supplier_id: 'sup-h', supplier_invoice_ref: 'A', invoice_date: '2026-11-30', due_date: null, currency: 'MYR', exchange_rate: 1, total_sen: 100, paid_sen: 0, status: 'POSTED', supplier: { name: 'HOUZS VENTURE HOLDING SDN BHD' } },
      { id: 'api-2', company_id: CO, invoice_number: '2990-API-2611-002', supplier_id: 'sup-h', supplier_invoice_ref: 'B', invoice_date: '2026-11-30', due_date: null, currency: 'MYR', exchange_rate: 1, total_sen: 200, paid_sen: 0, status: 'DRAFT', supplier: { name: 'HOUZS VENTURE HOLDING SDN BHD' } },
    ],
  });

  test('the funnels count every bill of both kinds, a draft purchase invoice left out as the list leaves it', async () => {
    const { app } = harness(tables());
    const res = await app.request('/ap-invoices/facets?kind=ALL');
    expect(res.status).toBe(200);
    const { facets } = await res.json() as { facets: Record<string, Array<[string, number]>> };
    expect(Object.fromEntries(facets.date!)).toEqual({ '2026-11-30': 2, '2025-08-28': 1 });
    expect(Object.fromEntries(facets.supplier!)).toEqual({ 'HOUZS VENTURE HOLDING SDN BHD': 2, TODERN: 1 });
    expect(Object.fromEntries(facets.status!)).toEqual({ POSTED: 2, DRAFT: 1 });
  });

  test('a column is counted without its own filter, under the others', async () => {
    const { app } = harness(tables());
    const { facets } = await (await app.request('/ap-invoices/facets?kind=ALL&dates=2026-11-30')).json() as { facets: Record<string, Array<[string, number]>> };
    expect(Object.fromEntries(facets.date!)).toEqual({ '2026-11-30': 2, '2025-08-28': 1 });
    expect(Object.fromEntries(facets.supplier!)).toEqual({ 'HOUZS VENTURE HOLDING SDN BHD': 2 });
  });

  test('a ticked date or supplier filters the paged list on the server', async () => {
    const { app } = harness(tables());
    const byDate = await (await app.request('/ap-invoices?kind=ALL&page=0&pageSize=1&dates=2025-08-28')).json() as { rows: Row[]; total: number };
    expect(byDate.total).toBe(1);
    expect(byDate.rows.map((r) => r.supplierInvoiceRef)).toEqual(['SO/2608/001396']);
    const bySupplier = await (await app.request(`/ap-invoices?kind=ALL&page=0&pageSize=50&supplierName=${encodeURIComponent('TODERN')}`)).json() as { rows: Row[]; total: number };
    expect(bySupplier.rows.map((r) => r.invoiceNumber)).toEqual(['2990-PI-2508-001']);
    const nobody = await (await app.request('/ap-invoices?kind=ALL&page=0&pageSize=50&supplierName=NOBODY')).json() as { rows: Row[]; total: number };
    expect(nobody.total).toBe(0);
  });
});

/* Conts (chew, 21 Dec 2026): New AP invoice and New payment voucher ask before they save (conts/already-booked.ts). */
describe('POST /ap-invoices/already-booked', () => {
  const ask = async (tables: Record<string, Row[]>, body: Row, perms?: readonly string[]) => {
    const h = harness({ suppliers: SUPPLIERS.map((r) => ({ ...r })), ...tables }, perms);
    const res = await h.app.request('/ap-invoices/already-booked', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as { matches?: Array<{ docNo: string; same: string[] }>; error?: string } };
  };
  const order: Row = { id: 'api-1', company_id: CO, invoice_number: 'API-2609-001', supplier_id: 'sup-t', supplier_invoice_ref: 'SO-88', total_sen: 50_000, status: 'POSTED', invoice_date: '2026-09-02', provisional: true };

  test('the bill on the form: its supplier\'s order booked before is named', async () => {
    const bill = { supplierId: 'sup-t', invoiceNumber: 'IV-901', amountSen: 50_000, date: '2026-09-20', projects: [7], quotation: false };
    const lines = [{ id: 'l1', invoice_id: 'api-1', description: 'Cabinet', project_id: 7 }];
    const { status, body } = await ask({ ap_invoices: [order], ap_invoice_lines: lines }, bill);
    expect(status).toBe(200);
    expect(body.matches).toEqual([expect.objectContaining({ docNo: 'API-2609-001', same: ['company', 'project or unit', 'amount'] })]);
    expect((await ask({ ap_invoices: [order], ap_invoice_lines: lines }, { ...bill, projects: [8] })).body.matches).toEqual([]);
  });

  test('requests about to be paid are asked about by their ids; nothing to go by is refused', async () => {
    const request = { id: 'rq-1', company_id: CO, request_no: 'PRQ-1', supplier_id: null, payee_name: 'FAST NET', amount_sen: 9_900, status: 'SUBMITTED', created_at: '2026-09-10T02:00:00Z' };
    const paid = { id: 'pv-1', company_id: CO, pv_number: 'HPV-1', supplier_id: null, payee_name: 'FAST NET', total_sen: 9_900, status: 'POSTED', voucher_date: '2026-09-12' };
    const { body } = await ask({ payment_requests: [request], payment_vouchers: [paid] }, { requestIds: ['rq-1', 'gone'], receiptIds: [] });
    expect(body.matches).toEqual([expect.objectContaining({ paper: 'PRQ-1', docNo: 'HPV-1' })]);
    expect((await ask({}, { supplierId: 'sup-t' })).status).toBe(422);
  });

  test('only someone who may raise a bill or a voucher', async () => {
    expect((await ask({}, { amountSen: 1 }, [])).status).toBe(403);
    expect((await ask({}, { amountSen: 1 }, ['scm.payment_voucher.create'])).status).toBe(200);
  });
});
