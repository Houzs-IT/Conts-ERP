/* What a payment voucher's lines are for, changed at any stage (chew, 2 Dec 2026: 我要什么阶段都可以改 — account,
   description and the rest). Pinned:
     • a posted voucher's account, unit and description change IN PLACE: the same journal entry and number (bank
       reconciliation claims an entry by number), its lines rebuilt, the bank credited the same account and amount;
     • an amount, a line not on the voucher, a header account, an account the chart does not hold: refused, nothing moves;
     • a supplier payment and a refund change only their descriptions (their lines sit on a control account);
     • a draft made from a payment request takes line corrections here, though its full edit keeps the lines;
     • a cancelled voucher is left alone; a unit its owner was already charged back for stays;
     • what finance charged owners on its lines (Maintenance spend, Paid by finance, 0440) moves to the rebuilt lines; a
       change that takes a charged line off its account is refused.
   Same fake-PostgREST harness as tests/apInvoiceEdit.test.ts. */

import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from './lib/fake-scm-command';

vi.mock('../src/scm/lib/pg-supabase-transaction', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runScmPgCommand: fakeRunScmPgCommand,
}));
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { updatePaymentVoucherHandler, updatePvLinesHandler } from '../src/scm/routes/payment-vouchers';

const CO = 1;
const KEYS = ['scm.payment_voucher.write'];
const acct = (code: string, name: string, type: string, over: Row = {}): Row => ({
  company_id: CO, account_code: code, account_name: name, account_type: type, parent_code: null, is_active: true, special_type: null, acc_money: false, ...over,
});
const PV_NO = 'HC-PV-2611-050';

function harness(over: { pv?: Row; lines?: Row[]; journal?: boolean } = {}) {
  const sb = fakeSb({
    accounts: [
      acct('330-0000', 'MAYBANK', 'ASSET', { acc_money: true }), acct('601-0001', 'REPAIR', 'EXPENSE'), acct('601-0002', 'CLEANING', 'EXPENSE'),
      acct('600-0000', 'OTHER EXPENSES', 'EXPENSE'), acct('600-0001', 'POSTAGE', 'EXPENSE', { parent_code: '600-0000' }),
    ],
    payment_vouchers: [{
      id: 'pv-1', pv_number: PV_NO, company_id: CO, status: 'POSTED', voucher_date: '2026-11-20', payee_name: 'Ah Seng', supplier_id: null,
      credit_account_code: '330-0000', currency: 'MYR', exchange_rate: 1, purpose: 'OTHER', total_sen: 30_000, notes: null,
      submitted_at: '2026-11-20T01:00:00Z', checked_at: '2026-11-20T02:00:00Z', approved_at: '2026-11-20T03:00:00Z', ...over.pv,
    }],
    payment_voucher_lines: over.lines ?? [
      { id: 'l1', pv_id: 'pv-1', company_id: CO, line_no: 1, description: 'Fix tap', debit_account_code: '601-0001', amount_sen: 20_000, department: 'rental', project_id: null, unit_id: 'UNIT-A', sub_department_id: null },
      { id: 'l2', pv_id: 'pv-1', company_id: CO, line_no: 2, description: 'Wash', debit_account_code: '601-0002', amount_sen: 10_000, department: 'rental', project_id: null, unit_id: null, sub_department_id: null },
    ],
    journal_entries: over.journal === false ? [] : [{
      id: 'je-1', je_no: 'JE-2611-0100', company_id: CO, source_type: 'PV', source_doc_no: PV_NO, entry_date: '2026-11-20',
      total_debit_sen: 30_000, total_credit_sen: 30_000, reversed: false, posted: true,
    }],
    journal_entry_lines: over.journal === false ? [] : [
      { id: 'jl1', journal_entry_id: 'je-1', company_id: CO, line_no: 1, account_code: '601-0001', debit_sen: 20_000, credit_sen: 0, notes: `Fix tap — ${PV_NO}`, department: 'rental', unit_id: 'UNIT-A' },
      { id: 'jl2', journal_entry_id: 'je-1', company_id: CO, line_no: 2, account_code: '601-0002', debit_sen: 10_000, credit_sen: 0, notes: `Wash — ${PV_NO}`, department: 'rental' },
      { id: 'jl3', journal_entry_id: 'je-1', company_id: CO, line_no: 3, account_code: '330-0000', debit_sen: 0, credit_sen: 30_000, notes: `Payment to Ah Seng — ${PV_NO}`, department: 'rental' },
    ],
    payment_request_recoveries: [], staff_receipt_recoveries: [], entity_audit_log: [], acc_vendor_memory: [], acc_account_roles: [], pv_allocations: [],
    conts_units: [{ id: 'UNIT-A' }, { id: 'UNIT-B' }],
  });
  sb.rpcHandlers.entity_audit_writable = () => true;
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never);
    c.set('companyId' as never, CO as never);
    c.set('user' as never, { id: SCM_SYSTEM_STAFF_ID } as never);
    c.set('houzsUser' as never, { name: 'Yuan Min', permissions_set: KEYS } as never);
    c.set('allowedCompanyIds' as never, [CO] as never);
    c.set('companies' as never, [{ id: CO, code: 'HC' }] as never);
    c.set('companyCode' as never, 'HC' as never);
    await next();
  });
  app.patch('/pv/:id/lines', updatePvLinesHandler as never);
  app.patch('/pv/:id', updatePaymentVoucherHandler as never);
  return { app, sb, t: sb.tables as Record<string, Row[]> };
}
const patch = (app: Hono, path: string, body: unknown) => app.request(path, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const jeLines = (t: Record<string, Row[]>) => t.journal_entry_lines!.filter((l) => l.journal_entry_id === 'je-1').sort((a, b) => a.line_no - b.line_no);

describe('a posted voucher', () => {
  test('its account, unit and description change in place: the same entry and number, the bank as it was', async () => {
    const { app, t } = harness();
    const res = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, debitAccountCode: '601-0002', unitId: 'UNIT-B', description: 'Fix tap (B)' }] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, changed: 1, journal: { id: 'je-1', jeNo: 'JE-2611-0100', rewritten: true } });
    expect(t.payment_voucher_lines!.find((l) => l.line_no === 1)).toMatchObject({ debit_account_code: '601-0002', unit_id: 'UNIT-B', description: 'Fix tap (B)', amount_sen: 20_000 });
    expect(t.journal_entries).toHaveLength(1);
    expect(t.journal_entries![0]).toMatchObject({ id: 'je-1', je_no: 'JE-2611-0100', reversed: false });
    const lines = jeLines(t);
    expect(lines.map((l) => [l.account_code, l.debit_sen, l.credit_sen])).toEqual([['601-0002', 20_000, 0], ['601-0002', 10_000, 0], ['330-0000', 0, 30_000]]);
    expect(lines[0]).toMatchObject({ unit_id: 'UNIT-B', notes: `Fix tap (B) — ${PV_NO}` });
    const audit = t.entity_audit_log!.find((a) => a.entity_id === 'pv-1');
    expect(String(audit?.note ?? '')).toMatch(/JE-2611-0100 rewritten in place/);
  });

  test('an amount, a line it does not have, a header account and an account not in the chart are refused; nothing moves', async () => {
    const { app, t } = harness();
    const was = JSON.stringify([t.payment_voucher_lines, jeLines(t)]);
    expect((await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, amountSen: 25_000 }] })).status).toBe(400);
    expect((await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 9, description: 'x' }] })).status).toBe(400);
    const header = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, debitAccountCode: '600-0000' }] });
    expect(header.status).toBe(400);
    expect((await header.json() as { error: string }).error).toBe('not_a_leaf_account');
    const unknown = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, debitAccountCode: '999-9999' }] });
    expect((await unknown.json() as { error: string }).error).toBe('unknown_account');
    expect((await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 2, debitAccountCode: '330-0000' }] })).status).toBe(400);
    expect(JSON.stringify([t.payment_voucher_lines, jeLines(t)])).toBe(was);
  });

  test('nothing changed is answered so, and writes nothing', async () => {
    const { app, t } = harness();
    const res = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, debitAccountCode: '601-0001', description: 'Fix tap', amountSen: 20_000 }] });
    expect(await res.json()).toEqual({ ok: true, changed: 0 });
    expect(t.entity_audit_log).toHaveLength(0);
  });

  test("a unit its owner was already charged back for stays; the owner's statement takes the correction", async () => {
    const lines = [
      { id: 'l1', pv_id: 'pv-1', company_id: CO, line_no: 1, description: 'Fix tap', debit_account_code: '601-0001', amount_sen: 20_000, department: 'rental', project_id: null, unit_id: 'UNIT-A', sub_department_id: null, payment_request_id: 'req-1' },
      { id: 'l2', pv_id: 'pv-1', company_id: CO, line_no: 2, description: 'Wash', debit_account_code: '601-0002', amount_sen: 10_000, department: 'rental', project_id: null, unit_id: null, sub_department_id: null },
    ];
    const { app, t } = harness({ lines });
    t.payment_request_recoveries!.push({ request_id: 'req-1', unit_id: 'UNIT-A', amount_sen: 20_000, adjustment_id: 'adj-1' });
    const res = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, unitId: 'UNIT-B' }] });
    expect(res.status).toBe(409);
    expect((await res.json() as { error: string }).error).toBe('unit_charged');
    /* Its account may still change. */
    expect((await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, debitAccountCode: '601-0002' }] })).status).toBe(200);
  });
});

describe('what finance charged owners on its lines (Maintenance spend, Paid by finance)', () => {
  const charge = (lineId: string, unitId: string, amountSen: number): Row => ({
    line_id: lineId, unit_id: unitId, amount_sen: amountSen, placement: 'o2', lands_in: '2026-11', adjustment_id: `adj-${unitId}`,
  });

  test('moves to the rebuilt lines, on the same account for the same amount; the O2 charges stay as they were', async () => {
    const { app, t } = harness();
    t.ledger_owner_charges = [charge('jl1', 'UNIT-A', 15_000), charge('jl1', 'UNIT-B', 5_000), charge('jl2', 'UNIT-A', 10_000)];
    const res = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, unitId: 'UNIT-B', description: 'Fix tap (B)' }, { lineNo: 2, description: 'Wash, Nov' }] });
    expect(res.status).toBe(200);
    const lines = jeLines(t);
    expect(lines.map((l) => l.id)).not.toContain('jl1');
    expect(t.ledger_owner_charges.map((c) => [c.line_id, c.unit_id, c.amount_sen, c.adjustment_id])).toEqual([
      [lines[0]!.id, 'UNIT-A', 15_000, 'adj-UNIT-A'], [lines[0]!.id, 'UNIT-B', 5_000, 'adj-UNIT-B'], [lines[1]!.id, 'UNIT-A', 10_000, 'adj-UNIT-A'],
    ]);
    const audit = t.entity_audit_log!.find((a) => a.entity_id === 'pv-1');
    expect(String(audit?.note ?? '')).toMatch(/the owner charges on its lines kept on the rebuilt lines/);
  });

  test('a change that takes a charged line off its account is refused, and nothing moves; the other lines still change', async () => {
    const { app, t } = harness();
    t.ledger_owner_charges = [charge('jl1', 'UNIT-A', 20_000)];
    const was = JSON.stringify([t.payment_voucher_lines, jeLines(t), t.ledger_owner_charges]);
    const res = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, debitAccountCode: '601-0002' }] });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: 'owner_charged', message: expect.stringContaining('Journal line 1, RM 200.00 on 601-0001, has owners charged for it on Maintenance spend') as unknown,
    });
    expect(JSON.stringify([t.payment_voucher_lines, jeLines(t), t.ledger_owner_charges])).toBe(was);
    expect((await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 2, debitAccountCode: '601-0001' }] })).status).toBe(200);
    expect(t.ledger_owner_charges[0]!.line_id).toBe(jeLines(t)[0]!.id);
  });
});

describe('lines on a control account', () => {
  test('a supplier payment changes only its descriptions', async () => {
    const { app, t } = harness({ pv: { purpose: 'SUPPLIER_PAYMENT' } });
    const moved = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, debitAccountCode: '601-0002' }] });
    expect(moved.status).toBe(400);
    expect((await moved.json() as { error: string }).error).toBe('description_only');
    expect((await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 2, description: 'Wash, Nov' }] })).status).toBe(200);
    expect(jeLines(t)[1]).toMatchObject({ account_code: '601-0002', notes: `Wash, Nov — ${PV_NO}` });
  });
  test("a refund's entry stays as its refund wrote it", async () => {
    const { app, t } = harness({ pv: { purpose: 'CUSTOMER_REFUND' } });
    const before = JSON.stringify(jeLines(t));
    const res = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, description: 'Refund, booking cancelled' }] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ journal: null });
    expect(JSON.stringify(jeLines(t))).toBe(before);
  });
});

describe('a draft', () => {
  test("one made from a payment request takes line corrections here; its full edit changes only the accounts (chew, 7 Dec 2026)", async () => {
    const { app, t } = harness({ pv: { status: 'DRAFT', approved_at: null, payment_request_id: 'req-1' }, journal: false });
    const amount = await patch(app, '/pv/pv-1', { lines: [{ description: 'Fix tap', debitAccountCode: '601-0001', amountSen: 25_000 }, { description: 'Wash', debitAccountCode: '601-0002', amountSen: 10_000 }] });
    expect(amount.status).toBe(409);
    const account = await patch(app, '/pv/pv-1', { lines: [{ description: 'Fix tap', debitAccountCode: '601-0002', amountSen: 20_000 }, { description: 'Wash', debitAccountCode: '601-0002', amountSen: 10_000 }] });
    expect(account.status).toBe(200);
    expect(t.payment_voucher_lines!.find((l) => l.line_no === 1)).toMatchObject({ debit_account_code: '601-0002', unit_id: 'UNIT-A', amount_sen: 20_000 });
    const res = await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, debitAccountCode: '601-0001' }] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, changed: 1, journal: null });
    expect(t.payment_voucher_lines!.find((l) => l.line_no === 1)!.debit_account_code).toBe('601-0001');
  });
  test('a cancelled voucher is left alone', async () => {
    const { app } = harness({ pv: { status: 'CANCELLED' } });
    expect((await patch(app, '/pv/pv-1/lines', { lines: [{ lineNo: 1, description: 'x' }] })).status).toBe(409);
  });
});
