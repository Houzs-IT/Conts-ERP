/* Finance's petty cash (Conts; SOP 6; design 2026-10-28 §4.5). Pinned:
     · the overview balance follows the float's events and receipts; a department or keeper has one active float;
     · checking a float receipt posts one CLM journal; a receipt finance pays back posts none at check;
     · a rejection needs a reason; a write-off needs full access; a repayment adds the cash back once;
     · a top-up drafts a voucher of float − balance on the float; paying a person back needs their bank details;
     · each float books to its own cash-in-hand account (chew 29 Oct 2026), one float per account. */
import { Hono } from 'hono';
import { afterEach, describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import {
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */
  changeReceiptAccountsHandler, checkReceiptsHandler, claimsDeps, createFloatHandler, financeReceiptsHandler, listFloatsHandler, optionsHandler, receiptVoucherHandler, rejectReceiptHandler,
  floatReceiptsHandler, repaidReceiptHandler, saveSplitDraftHandler, setReceiptRecoveryHandler, undoCheckHandler, topUpHandler, updateFloatHandler, writeOffReceiptHandler, EDIT_KEY, FULL_KEY,
} from './petty-cash-routes';

const CO = 1;
const CHART = [
  ...['905-0000', '305-0100', '906-0000'].map(code => ({ account_code: code, account_name: code, account_type: 'ASSET', parent_code: null, is_active: true, company_id: CO })),
  { account_code: '310-0010', account_name: 'MAYBANK', account_type: 'ASSET', parent_code: null, is_active: true, acc_money: true, special_type: 'SBK', company_id: CO },
  { account_code: '315-0100', account_name: 'PETTY CASH - ALEX (RENO)', account_type: 'ASSET', parent_code: null, is_active: true, acc_money: true, special_type: 'SCH', company_id: CO },
  { account_code: '315-0101', account_name: 'PETTY CASH - AMIN', account_type: 'ASSET', parent_code: null, is_active: true, acc_money: true, special_type: 'SCH', company_id: CO },
];
const receipt = (over: Record<string, unknown>) => ({
  company_id: CO, receipt_no: 'CLM-2611-001', submitter_user_id: 'u-tech', float_id: 'F1', spend_date: '2026-11-03', amount_sen: 4500,
  vendor_name: null, note: null, status: 'HANDED_IN', reject_reason: null, checked_at: null, checked_by: null, topup_pv_id: null,
  payback_pv_id: null, replaces_id: null, source: 'field_app', created_at: '2026-11-03T00:00:00Z', ...over,
});
const world = () => publicTablesOnly(fakeSb({
  petty_cash_floats: [{ id: 'F1', company_id: CO, department_id: 'maint', keeper_user_id: 'u-keeper', float_sen: 100000, warn_pct: 20, active: true, topup_requested_at: null, account_code: '315-0101', opening_sen: 0, opening_on: null }],
  petty_cash_events: [{ id: 'E1', float_id: 'F1', kind: 'PAID_IN', amount_sen: 100000, event_date: '2026-11-01' }],
  staff_receipts: [receipt({ id: 'R1' }), receipt({ id: 'R2', receipt_no: 'CLM-2611-002', float_id: null, submitter_user_id: 'u-ops', amount_sen: 3000 })],
  staff_receipt_lines: [
    { id: 'L1', receipt_id: 'R1', department: 'rental', unit_id: null, maintenance_issue_id: 'M1', project_id: null, account_code: '905-0000', amount_sen: 4500, description: 'Tap', sort: 0 },
    { id: 'L2', receipt_id: 'R2', department: 'shared', unit_id: null, maintenance_issue_id: null, project_id: null, account_code: '905-0000', amount_sen: 3000, description: 'Paper', sort: 0 },
  ],
  staff_receipt_files: [], staff_receipt_split_drafts: [], staff_receipt_recoveries: [], staff_bank_details: [], payment_vouchers: [],
  accounts: CHART, journal_entries: [], journal_entry_lines: [],
  acc_account_roles: [],
  acc_company_settings: [{ company_id: CO, ledger_start_date: null, fiscal_year_end_month: 8 }],
  conts_staff: [{ id: 'u-keeper', full_name: 'Ah Keong' }, { id: 'u-tech', full_name: 'Ah Wai' }, { id: 'u-ops', full_name: 'Wei Wen' }],
  conts_departments: [{ id: 'maint', name: 'Maintenance', kind: 'team', side: 'rental' }, { id: 'reno', name: 'Renovation', kind: 'team', side: 'supply' }],
  conts_employee_bank: [],
}), ['conts_staff', 'conts_departments', 'conts_employee_bank', 'projects']);

const app = (sb: ReturnType<typeof world>, perms: string[]) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => {
    c.set('supabase', sb);
    c.set('companyId', CO);
    c.set('houzsUser', { name: 'Chew', permissions_set: new Set(perms) });
    await next();
  });
  a.get('/floats', listFloatsHandler);
  a.post('/floats', createFloatHandler);
  a.patch('/floats/:id', updateFloatHandler);
  a.get('/options', optionsHandler);
  a.post('/floats/:id/top-up', topUpHandler);
  a.post('/receipts/check', checkReceiptsHandler);
  a.post('/receipts/:id/accounts', changeReceiptAccountsHandler);
  a.post('/receipts/:id/undo-check', undoCheckHandler);
  a.put('/receipts/:id/split-draft', saveSplitDraftHandler);
  a.get('/floats/:id/receipts', floatReceiptsHandler);
  a.post('/receipts/:id/reject', rejectReceiptHandler);
  a.post('/receipts/:id/repaid', repaidReceiptHandler);
  a.post('/receipts/:id/write-off', writeOffReceiptHandler);
  a.post('/receipts/:id/voucher', receiptVoucherHandler);
  a.get('/receipts', financeReceiptsHandler);
  a.put('/receipts/:id/recoveries', setReceiptRecoveryHandler);
  return a;
};
const post = (a: Hono<{ Variables: Record<string, unknown> }>, path: string, body: unknown = {}) => a.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const made: Array<Record<string, unknown>> = [];
const realCreate = claimsDeps.createVoucher;
const fakeVoucher = (sb: ReturnType<typeof world>) => {
  claimsDeps.createVoucher = async (_c, body) => {
    made.push(body);
    sb.tables.payment_vouchers.push({ id: `PV${made.length}`, company_id: CO, pv_number: `HCDraft-2611-00${made.length}`, status: 'DRAFT' });
    return { ok: true, id: `PV${made.length}`, pvNumber: `HCDraft-2611-00${made.length}` };
  };
};
afterEach(() => { claimsDeps.createVoucher = realCreate; made.length = 0; });

describe('the overview', () => {
  test('balance is money paid in less receipts handed in on the float', async () => {
    const res = await (await app(world(), []).request('/floats')).json() as any;
    expect(res.floats[0]).toMatchObject({ keeperName: 'Ah Keong', departmentName: 'Maintenance', accountCode: '315-0101', accountName: 'PETTY CASH - AMIN', floatSen: 100000, balanceSen: 95500, waitingCheckSen: 4500, waitingCheckCount: 1, low: false });
    expect(res.totals).toMatchObject({ floatSen: 100000, balanceSen: 95500 });
  });
  test('a department or a keeper has one active float', async () => {
    const a = app(world(), [FULL_KEY]);
    expect((await post(a, '/floats', { departmentId: 'maint', keeperUserId: 'u-x', floatSen: 50000, accountCode: '315-0100' })).status).toBe(409);
    expect((await post(a, '/floats', { departmentId: 'reno', keeperUserId: 'u-keeper', floatSen: 50000, accountCode: '315-0100' })).status).toBe(409);
    expect((await post(a, '/floats', { departmentId: 'reno', keeperUserId: 'u-x', floatSen: 50000, accountCode: '315-0100' })).status).toBe(201);
    expect((await post(app(world(), [EDIT_KEY]), '/floats', { departmentId: 'reno', keeperUserId: 'u-x', floatSen: 1, accountCode: '315-0100' })).status).toBe(403);
  });
  test("a float needs its own cash-in-hand account: not a bank, not an expense, not another float's", async () => {
    const a = app(world(), [FULL_KEY]);
    const body = { departmentId: 'reno', keeperUserId: 'u-x', floatSen: 50000 };
    expect((await post(a, '/floats', body)).status).toBe(422);
    expect(await (await post(a, '/floats', { ...body, accountCode: '905-0000' })).json()).toMatchObject({ error: 'account_not_petty_cash' });
    expect(await (await post(a, '/floats', { ...body, accountCode: '310-0010' })).json()).toMatchObject({ error: 'account_not_petty_cash' });
    expect(await (await post(a, '/floats', { ...body, accountCode: '315-0101' })).json()).toMatchObject({ error: 'account_has_float' });
    const ok = await post(a, '/floats', { ...body, accountCode: '315-0100' });
    expect(ok.status).toBe(201);
    expect((await ok.json() as any).float).toMatchObject({ account_code: '315-0100' });
  });
  test('a float can start with the cash its keeper already holds; the top-up makes up the rest', async () => {
    const sb = world();
    fakeVoucher(sb);
    const made1 = await post(app(sb, [FULL_KEY]), '/floats', { departmentId: 'reno', keeperUserId: 'u-x', floatSen: 200000, accountCode: '315-0100', openingSen: 165000, openingOn: '2026-11-01' });
    expect(made1.status).toBe(201);
    const id = (await made1.json() as any).float.id;
    expect(sb.tables.petty_cash_floats.find(f => f.id === id)).toMatchObject({ opening_sen: 165000, opening_on: '2026-11-01' });
    const listed = (await (await app(sb, []).request('/floats')).json() as any).floats.find((f: any) => f.id === id);
    expect(listed).toMatchObject({ balanceSen: 165000, openingSen: 165000, openingOn: '2026-11-01' });
    expect(await (await post(app(sb, [FULL_KEY]), `/floats/${id}/top-up`, { bankAccountCode: '310-0010' })).json()).toMatchObject({ amountSen: 35000 });
    expect(sb.tables.journal_entries).toHaveLength(0); // the account's balance comes in with the opening balances, not from here
  });
  test('the starting cash is checked, and can be corrected only before anything happens on the float', async () => {
    const sb = world();
    const a = app(sb, [FULL_KEY]);
    expect((await post(a, '/floats', { departmentId: 'reno', keeperUserId: 'u-x', floatSen: 1000, accountCode: '315-0100', openingSen: -5 })).status).toBe(422);
    const patch = (body: unknown) => a.request('/floats/F1', { method: 'PATCH', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    expect(await (await patch({ openingSen: 50000 })).json()).toMatchObject({ error: 'opening_locked' }); // F1 has money paid in and a receipt
    sb.tables.petty_cash_events.length = 0;
    sb.tables.staff_receipts.splice(0, 1);
    sb.tables.payment_vouchers.push({ id: 'PV9', company_id: CO, status: 'DRAFT', petty_cash_float_id: 'F1' }); // a top-up drafted from the balance
    expect(await (await patch({ openingSen: 50000 })).json()).toMatchObject({ error: 'opening_locked' });
    sb.tables.payment_vouchers[0].status = 'CANCELLED';
    expect((await patch({ openingSen: 50000, openingOn: '2026-02-30' })).status).toBe(422);
    expect((await patch({ openingSen: '' })).status).toBe(422);
    expect((await patch({ openingSen: 50000, openingOn: '2026-11-01' })).status).toBe(200);
    expect(sb.tables.petty_cash_floats[0]).toMatchObject({ opening_sen: 50000, opening_on: '2026-11-01' });
  });
  test('the account can be changed until something is booked to it', async () => {
    const sb = world();
    const patch = (body: unknown) => app(sb, [FULL_KEY]).request('/floats/F1', { method: 'PATCH', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    expect((await patch({ accountCode: '315-0100' })).status).toBe(200);
    expect(sb.tables.petty_cash_floats[0].account_code).toBe('315-0100');
    await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1' }] });
    expect(sb.tables.journal_entry_lines.find(l => Number(l.credit_sen) > 0)?.account_code).toBe('315-0100');
    expect(await (await patch({ accountCode: '315-0101' })).json()).toMatchObject({ error: 'account_in_use' });
    expect(sb.tables.petty_cash_floats[0].account_code).toBe('315-0100');
  });
  test("options: the cash-in-hand accounts to pick from, and banks without the floats' accounts", async () => {
    const res = await (await app(world(), []).request('/options')).json() as any;
    expect(res.floatAccounts).toEqual([
      { code: '315-0100', name: 'PETTY CASH - ALEX (RENO)', floatId: null },
      { code: '315-0101', name: 'PETTY CASH - AMIN', floatId: 'F1' },
    ]);
    expect(res.banks.map((b: any) => b.code)).toEqual(['310-0010', '315-0100']);
  });
});

describe('checking', () => {
  test('a float receipt posts one CLM journal; a receipt finance pays back posts none', async () => {
    const sb = world();
    const res = await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1' }, { id: 'R2' }] });
    expect(res.status).toBe(200);
    expect(sb.tables.journal_entries.map(j => j.source_doc_no)).toEqual(['CLM-2611-001']);
    expect(sb.tables.staff_receipts.map(r => r.status)).toEqual(['CHECKED', 'CHECKED']);
  });
  test('a corrected amount moves the single line and the balance', async () => {
    const sb = world();
    await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1', amountSen: 5400 }] });
    expect(sb.tables.staff_receipts[0].amount_sen).toBe(5400);
    expect(sb.tables.staff_receipt_lines.filter(l => l.receipt_id === 'R1').map(l => l.amount_sen)).toEqual([5400]);
    const res = await (await app(sb, []).request('/floats')).json() as any;
    expect(res.floats[0].balanceSen).toBe(94600);
  });
  test('the PO each line paid for stays on it when finance chooses the accounts (chew, 16 Dec 2026)', async () => {
    const sb = world();
    const line = { department: 'shared', unitId: null, projectId: null, accountCode: '905-0000' };
    sb.tables.staff_receipt_lines = ['PO1', 'PO2'].map((po, i) => ({ id: `L${i}`, receipt_id: 'R1', department: 'shared', unit_id: null, maintenance_issue_id: null, project_id: null, account_code: null,
      amount_sen: 2000 + i, description: po, sort: i, purchase_order_id: po }));
    const res = await (await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1', lines: [{ ...line, amountSen: 2000 }, { ...line, amountSen: 2001 }] }] })).json() as any;
    expect(res.results).toEqual([{ id: 'R1', ok: true }]);
    expect(sb.tables.staff_receipt_lines.map(l => [l.purchase_order_id, l.account_code])).toEqual([['PO1', '905-0000'], ['PO2', '905-0000']]);
  });
  test('a claim split into its receipts keeps the PO of the line each came from (finance, 29 Dec 2026)', async () => {
    const line = { department: 'shared', unitId: null, projectId: null, accountCode: '905-0000' };
    const split = async (pos: string[], lines: Array<Record<string, unknown>>) => {
      const sb = world();
      sb.tables.staff_receipt_lines = pos.map((po, i) => ({ id: `L${i}`, receipt_id: 'R1', department: 'shared', unit_id: null, maintenance_issue_id: null, project_id: null, account_code: null,
        amount_sen: 2000, description: po, sort: i, purchase_order_id: po }));
      const res = await (await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1', lines: lines.map(l => ({ ...line, ...l })) }] })).json() as any;
      expect(res.results).toEqual([{ id: 'R1', ok: true }]);
      return sb.tables.staff_receipt_lines.map(l => [l.purchase_order_id, l.amount_sen, l.description]);
    };
    expect(await split(['PO1', 'PO2'], [{ id: 'L0', amountSen: 500, description: 'A' }, { id: 'L0', amountSen: 1500, description: 'B' }, { id: 'L1', amountSen: 2000, description: 'C' }]))
      .toEqual([['PO1', 500, 'A'], ['PO1', 1500, 'B'], ['PO2', 2000, 'C']]);
    expect(await split(['PO1'], [{ amountSen: 500 }, { amountSen: 1500 }])).toEqual([['PO1', 500, null], ['PO1', 1500, null]]);
    expect(await split(['PO1', 'PO2'], [{ amountSen: 1 }, { amountSen: 2 }, { amountSen: 3997 }]).then(l => l.map(x => x[0]))).toEqual([null, null, null]);
  });
  test('lines read before the receipt went with its PO to another project are not put back (chew, 16 Dec 2026)', async () => {
    const sb = world();
    const line = { department: 'shared', unitId: null, projectId: null, accountCode: '905-0000', amountSen: 4500 };
    const check = async (id: string) => (await (await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1', lines: [{ ...line, id }] }] })).json() as any).results[0];
    expect(await check('L0')).toMatchObject({ ok: false, error: 'lines_changed' });
    expect(sb.tables.staff_receipts[0].status).toBe('HANDED_IN');
    expect(await check('L1')).toEqual({ id: 'R1', ok: true });
  });
  test('a line without an account is not checked', async () => {
    const sb = world();
    sb.tables.staff_receipt_lines[0].account_code = null;
    const res = await (await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1' }] })).json() as any;
    expect(res.results[0]).toMatchObject({ ok: false, error: 'account_missing' });
    expect(sb.tables.journal_entries).toHaveLength(0);
  });
});

describe('changing the account after the first save (finance, 9 Dec 2026)', () => {
  test('waiting for a check: the line changes, nothing is booked', async () => {
    const sb = world();
    const res = await post(app(sb, [EDIT_KEY]), '/receipts/R1/accounts', { lines: [{ id: 'L1', accountCode: '906-0000' }] });
    expect(res.status).toBe(200);
    expect(sb.tables.staff_receipt_lines.find(l => l.id === 'L1')?.account_code).toBe('906-0000');
    expect(sb.tables.journal_entries).toHaveLength(0);
  });
  test('checked: the journal is reversed on its own day and booked again on the new account', async () => {
    const sb = world();
    await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1' }] });
    const res = await post(app(sb, [EDIT_KEY]), '/receipts/R1/accounts', { lines: [{ id: 'L1', accountCode: '906-0000' }] });
    expect(res.status).toBe(200);
    expect(sb.tables.staff_receipt_lines.find(l => l.id === 'L1')?.account_code).toBe('906-0000');
    const live = sb.tables.journal_entries.filter(j => j.source_type === 'CLM' && !j.reversed);
    expect(live).toHaveLength(1);
    expect(live[0]!.entry_date).toBe('2026-11-03');
    expect(sb.tables.journal_entry_lines.filter(l => l.journal_entry_id === live[0]!.id).map(l => [l.account_code, l.debit_sen, l.credit_sen]))
      .toEqual([['906-0000', 4500, 0], ['315-0101', 0, 4500]]);
    expect(sb.tables.staff_receipts.find(r => r.id === 'R1')?.je_id).toBe(live[0]!.id);
  });
  test('an account a receipt may not book to is refused and nothing moves', async () => {
    const sb = world();
    await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1' }] });
    const res = await post(app(sb, [EDIT_KEY]), '/receipts/R1/accounts', { lines: [{ id: 'L1', accountCode: '310-0010' }] });
    expect(res.status).toBe(422);
    expect(sb.tables.staff_receipt_lines.find(l => l.id === 'L1')?.account_code).toBe('905-0000');
    expect(sb.tables.journal_entries.filter(j => !j.reversed)).toHaveLength(1);
  });
  test('a rejected receipt is refused, and so is someone without edit rights', async () => {
    const sb = world();
    sb.tables.staff_receipts[0].status = 'REJECTED';
    expect((await post(app(sb, [EDIT_KEY]), '/receipts/R1/accounts', { lines: [{ id: 'L1', accountCode: '906-0000' }] })).status).toBe(409);
    expect((await post(app(sb, []), '/receipts/R1/accounts', { lines: [{ id: 'L1', accountCode: '906-0000' }] })).status).toBe(403);
  });
});

describe('undoing a check (finance, 29 Dec 2026)', () => {
  const checked = async () => {
    const sb = world(), a = app(sb, [EDIT_KEY]);
    await post(a, '/receipts/check', { items: [{ id: 'R1' }] });
    return { sb, a, row: () => sb.tables.staff_receipts.find(r => r.id === 'R1')! };
  };
  test('the journal is reversed on its own day, the receipt waits again with its lines, and can be checked again', async () => {
    const { sb, a, row } = await checked();
    expect((await post(a, '/receipts/R1/undo-check')).status).toBe(200);
    expect(row()).toMatchObject({ status: 'HANDED_IN', checked_at: null, checked_by: null, je_id: null, amount_sen: 4500 });
    expect(sb.tables.staff_receipt_lines.filter(l => l.receipt_id === 'R1')).toHaveLength(1);
    const net = new Map<unknown, number>();
    for (const l of sb.tables.journal_entry_lines) net.set(l.account_code, (net.get(l.account_code) ?? 0) + Number(l.debit_sen) - Number(l.credit_sen));
    expect([...net.values()]).toEqual([0, 0]);
    expect(new Set(sb.tables.journal_entries.map(j => j.entry_date))).toEqual(new Set(['2026-11-03']));
    expect((await post(a, '/receipts/R1/undo-check')).status).toBe(409);
    expect((await post(a, '/receipts/check', { items: [{ id: 'R1' }] })).status).toBe(200);
    expect(sb.tables.journal_entries.filter(j => j.source_type === 'CLM' && !j.reversed)).toHaveLength(1);
  });
  test('one in a top-up, or one an owner is still charged for, stays checked', async () => {
    const { sb, a, row } = await checked();
    row().topup_pv_id = 'PV1';
    expect(await (await post(a, '/receipts/R1/undo-check')).json()).toMatchObject({ error: 'in_top_up' });
    row().topup_pv_id = null;
    sb.tables.staff_receipt_recoveries.push({ receipt_id: 'R1', unit_id: 'U1', amount_sen: 100, adjustment_id: 'A1' });
    expect(await (await post(a, '/receipts/R1/undo-check')).json()).toMatchObject({ error: 'charged' });
    expect(row()).toMatchObject({ status: 'CHECKED', checked_by: 'Chew' });
    expect(sb.tables.journal_entries.filter(j => !j.reversed)).toHaveLength(1);
  });
  test('only a checked float receipt, by someone who may edit', async () => {
    expect((await post(app(world(), [EDIT_KEY]), '/receipts/R1/undo-check')).status).toBe(409);
    expect((await post(app(world(), []), '/receipts/R1/undo-check')).status).toBe(403);
  });
});

describe('a split saved half done (finance, 29 Dec 2026; 0573)', () => {
  const put = (a: ReturnType<typeof app>, body: unknown) => a.request('/receipts/R1/split-draft', { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const seen = async (a: ReturnType<typeof app>) => ((await (await a.request('/floats/F1/receipts')).json()) as any).receipts[0].splitDraft;
  const half = { fromId: 'L1', page: 1, description: 'Tap', accountCode: '', amountSen: 1000, department: 'rental', subDepartmentId: null, unitId: null, projectId: null };
  test('kept beside the claim, replaced by the next save, gone once the claim is checked', async () => {
    const sb = world(), a = app(sb, [EDIT_KEY]);
    expect((await put(a, { lines: [half] })).status).toBe(200);
    expect((await put(a, { lines: [half, { ...half, page: 2, amountSen: -5 }], changeTotal: true })).status).toBe(200);
    expect(await seen(a)).toMatchObject({ changeTotal: true, savedBy: 'Chew', lines: [half, { page: 2, amountSen: 0 }] });
    expect(sb.tables.staff_receipt_lines.filter(l => l.receipt_id === 'R1')).toHaveLength(1);
    expect(sb.tables.journal_entries).toHaveLength(0);
    await post(a, '/receipts/check', { items: [{ id: 'R1' }] });
    expect(sb.tables.staff_receipt_split_drafts).toHaveLength(0);
  });
  test('refused with no lines, on a checked claim, and to someone who may not edit', async () => {
    const sb = world(), a = app(sb, [EDIT_KEY]);
    expect((await put(a, { lines: [] })).status).toBe(422);
    expect((await put(app(sb, []), { lines: [half] })).status).toBe(403);
    await post(a, '/receipts/check', { items: [{ id: 'R1' }] });
    expect((await put(a, { lines: [half] })).status).toBe(409);
  });
});

describe('rejecting, repaying, writing off', () => {
  test('a rejection needs a reason; a repayment adds the cash back once', async () => {
    const sb = world();
    const a = app(sb, [EDIT_KEY]);
    expect((await post(a, '/receipts/R1/reject', { reason: '' })).status).toBe(422);
    expect((await post(a, '/receipts/R1/reject', { reason: 'Not a receipt' })).status).toBe(200);
    expect((await (await a.request('/floats')).json() as any).floats[0].balanceSen).toBe(95500);
    expect((await post(a, '/receipts/R1/repaid')).status).toBe(200);
    expect((await post(a, '/receipts/R1/repaid')).status).toBe(409);
    expect((await (await a.request('/floats')).json() as any).floats[0].balanceSen).toBe(100000);
  });
  test('finance, 7 Dec 2026 (CLM-2611-008): a checked claim nothing pays yet can be rejected; one with a voucher or a float cannot', async () => {
    const sb = world();
    (sb as any).tables.staff_receipt_recoveries = [];
    const rows = (sb as any).tables.staff_receipts as Array<Record<string, unknown>>;
    rows.find(r => r.id === 'R2')!.status = 'CHECKED';
    rows.find(r => r.id === 'R1')!.status = 'CHECKED';
    const a = app(sb, [EDIT_KEY]);
    expect((await post(a, '/receipts/R1/reject', { reason: 'Paid by top-up' })).status).toBe(409); // a float's: its check posted a journal
    rows.find(r => r.id === 'R2')!.payback_pv_id = 'PV1';
    expect((await post(a, '/receipts/R2/reject', { reason: 'Paid already' })).status).toBe(409); // a voucher pays it
    rows.find(r => r.id === 'R2')!.payback_pv_id = null;
    (sb as any).tables.staff_receipt_recoveries.push({ receipt_id: 'R2', unit_id: 'U1', amount_sen: 3000, adjustment_id: 'ADJ1' });
    expect((await post(a, '/receipts/R2/reject', { reason: 'Paid already' })).status).toBe(409); // an owner is charged
    (sb as any).tables.staff_receipt_recoveries.length = 0;
    expect((await post(a, '/receipts/R2/reject', { reason: 'Paid by the float top-up' })).status).toBe(200);
    expect(rows.find(r => r.id === 'R2')).toMatchObject({ status: 'REJECTED', reject_reason: 'Paid by the float top-up' });
  });
  test("a write-off needs full access and posts Dr the chosen account, Cr the float's account", async () => {
    const sb = world();
    await post(app(sb, [EDIT_KEY]), '/receipts/R1/reject', { reason: 'Lost' });
    expect((await post(app(sb, [EDIT_KEY]), '/receipts/R1/write-off', { accountCode: '305-0100' })).status).toBe(403);
    expect((await post(app(sb, [FULL_KEY]), '/receipts/R1/write-off', { accountCode: '305-0100' })).status).toBe(200);
    expect(sb.tables.journal_entries[0]).toMatchObject({ source_type: 'CLW' });
    expect(sb.tables.journal_entry_lines.map(l => [l.account_code, l.debit_sen, l.credit_sen])).toEqual([['305-0100', 4500, 0], ['315-0101', 0, 4500]]);
    expect(sb.tables.staff_receipts[0].status).toBe('WRITTEN_OFF');
  });
});

describe('money out', () => {
  test("a top-up drafts float − balance on the float's own account, linked to the float", async () => {
    const sb = world();
    fakeVoucher(sb);
    const res = await post(app(sb, [FULL_KEY]), '/floats/F1/top-up', { bankAccountCode: '310-0010' });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ amountSen: 4500 });
    expect(made[0]).toMatchObject({ creditAccountCode: '310-0010', purpose: 'OTHER', payeeName: 'Ah Keong' });
    expect((made[0].lines as any[])[0]).toMatchObject({ debitAccountCode: '315-0101', amountSen: 4500 });
    expect(sb.tables.payment_vouchers[0].petty_cash_float_id).toBe('F1');
    expect((await post(app(sb, [FULL_KEY]), '/floats/F1/top-up', { bankAccountCode: '310-0010' })).status).toBe(409);
  });
  test("a float's account is never the bank a top-up or a pay-back is paid from", async () => {
    const sb = world();
    fakeVoucher(sb);
    expect(await (await post(app(sb, [FULL_KEY]), '/floats/F1/top-up', { bankAccountCode: '315-0101' })).json()).toMatchObject({ error: 'bank_is_petty_cash' });
    expect(made).toHaveLength(0);
  });
  test('a closed float opened again is refused when its account went to another float', async () => {
    const sb = world();
    sb.tables.petty_cash_floats.push({ id: 'F0', company_id: CO, department_id: 'reno', keeper_user_id: 'u-old', float_sen: 1000, warn_pct: 20, active: false, topup_requested_at: null, account_code: '315-0101' });
    const res = await app(sb, [FULL_KEY]).request('/floats/F0', { method: 'PATCH', body: JSON.stringify({ active: true }), headers: { 'content-type': 'application/json' } });
    expect(await res.json()).toMatchObject({ error: 'account_has_float' });
    expect(sb.tables.petty_cash_floats[1].active).toBe(false);
  });
  test('a float without its account is not topped up', async () => {
    const sb = world();
    fakeVoucher(sb);
    sb.tables.petty_cash_floats[0].account_code = null;
    expect(await (await post(app(sb, [FULL_KEY]), '/floats/F1/top-up', { bankAccountCode: '310-0010' })).json()).toMatchObject({ error: 'float_account_missing' });
    expect(made).toHaveLength(0);
  });
  test('paying a person back needs a checked receipt and bank details', async () => {
    const sb = world();
    fakeVoucher(sb);
    const a = app(sb, [FULL_KEY, EDIT_KEY]);
    expect((await post(a, '/receipts/R2/voucher', { bankAccountCode: '310-0010' })).status).toBe(409);
    await post(a, '/receipts/check', { items: [{ id: 'R2' }] });
    expect(await (await post(a, '/receipts/R2/voucher', { bankAccountCode: '310-0010' })).json()).toMatchObject({ error: 'bank_details_missing' });
    sb.tables.staff_bank_details.push({ company_id: CO, user_id: 'u-ops', bank_name: 'Maybank', account_no: '1234567890', account_name: 'Wei Wen' });
    expect((await post(a, '/receipts/R2/voucher', { bankAccountCode: '310-0010' })).status).toBe(201);
    expect(made[0]).toMatchObject({ payeeName: 'Wei Wen' });
    expect(sb.tables.staff_receipts[1].payback_pv_id).toBe('PV1');
    expect(sb.tables.payment_vouchers[0].staff_receipt_id).toBe('R2');
    expect((await post(a, '/receipts/R1/voucher', { bankAccountCode: '310-0010' })).status).toBe(409);
  });

  /* Final review: a sub-department retired since the receipt was checked still pays it back — the voucher line takes
     the receipt line's own after it is made, as a request's does, never through the new-line check. */
  test('a pay-back voucher line keeps the receipt line’s sub-department, even a retired one', async () => {
    const sb = world();
    fakeVoucher(sb);
    sb.tables.staff_receipt_lines.find((l) => l.id === 'L2')!.sub_department_id = 's-retired';
    sb.tables.staff_receipts.find((r) => r.id === 'R2')!.status = 'CHECKED';
    sb.tables.staff_bank_details.push({ company_id: CO, user_id: 'u-ops', bank_name: 'Maybank', account_no: '1234567890', account_name: 'Wei Wen' });
    sb.tables.payment_voucher_lines = [{ pv_id: 'PV1', line_no: 1, company_id: CO, department: 'shared', amount_sen: 3000 }];
    expect((await post(app(sb, [FULL_KEY, EDIT_KEY]), '/receipts/R2/voucher', { bankAccountCode: '310-0010' })).status).toBe(201);
    expect((made[0]!.lines as Array<Record<string, unknown>>)[0]).not.toHaveProperty('subDepartmentId');
    expect(sb.tables.payment_voucher_lines[0]).toMatchObject({ sub_department_id: 's-retired' });
  });
});

/* Direct Claim to Me (chew, 12 Nov 2026): the person confirms the bank on the claim, and finance pays to it. Finance
   sees when it is not the account on file. The saved records are only read ("不要碰我这里保存的银行记录"). */
describe('the bank given on a claim', () => {
  const SAVED = { company_id: CO, user_id: 'u-ops', bank_name: 'Maybank', account_no: '1234567890', account_name: 'Wei Wen' };
  const onClaim = (sb: ReturnType<typeof world>, over: Record<string, unknown>) =>
    Object.assign(sb.tables.staff_receipts.find((r) => r.id === 'R2')!, { payee_bank_name: 'CIMB Bank', payee_account_no: '8000111222', payee_account_name: 'WEI WEN', ...over });

  test("V1: the pay-back voucher names the claim's bank, not the saved one, and the saved record is left alone", async () => {
    const sb = world();
    fakeVoucher(sb);
    sb.tables.staff_bank_details.push({ ...SAVED });
    onClaim(sb, { status: 'CHECKED' });
    expect((await post(app(sb, [FULL_KEY]), '/receipts/R2/voucher', { bankAccountCode: '310-0010' })).status).toBe(201);
    expect(made[0]).toMatchObject({ payeeName: 'Wei Wen', notes: 'Pays back receipt CLM-2611-002. Bank: CIMB Bank 8000111222 (WEI WEN)' });
    expect(sb.tables.staff_bank_details).toEqual([SAVED]);
  });

  test('V1b: a claim with its own bank is paid back when nothing is saved', async () => {
    const sb = world();
    fakeVoucher(sb);
    onClaim(sb, { status: 'CHECKED' });
    expect((await post(app(sb, [FULL_KEY]), '/receipts/R2/voucher', { bankAccountCode: '310-0010' })).status).toBe(201);
    expect(String(made[0].notes)).toContain('CIMB Bank 8000111222');
  });

  test("V2b: the list names the PO a claim paid for (chew, 2 Dec 2026)", async () => {
    const sb = world();
    sb.tables.purchase_orders = [{ id: 'PO1', company_id: CO, po_number: 'TC-PO-2612-006' }];
    Object.assign(sb.tables.staff_receipts.find((r: any) => r.id === 'R2')!, { purchase_order_id: 'PO1', supplier_id: 'S1' });
    const list = ((await (await app(sb, [FULL_KEY]).request('/receipts')).json()) as any).receipts;
    expect(list.find((r: any) => r.id === 'R2')).toMatchObject({ purchaseOrderId: 'PO1', supplierId: 'S1', poNumber: 'TC-PO-2612-006' });
  });

  test("V2: the list shows each receipt's bank, and says when the claim's account is not the saved one", async () => {
    const sb = world();
    const bankOf = async () => ((await (await app(sb, [FULL_KEY]).request('/receipts')).json()) as any).receipts.find((r: any) => r.id === 'R2').bank;
    expect(await bankOf()).toBeNull();
    sb.tables.staff_bank_details.push({ ...SAVED });
    expect(await bankOf()).toEqual({ bankName: 'Maybank', accountNo: '1234567890', accountName: 'Wei Wen', fromClaim: false, differsFromSaved: false });
    onClaim(sb, { payee_bank_name: 'Maybank', payee_account_no: '1234567890' });
    expect(await bankOf()).toEqual({ bankName: 'Maybank', accountNo: '1234567890', accountName: 'WEI WEN', fromClaim: true, differsFromSaved: false });
    onClaim(sb, {});
    expect(await bankOf()).toEqual({ bankName: 'CIMB Bank', accountNo: '8000111222', accountName: 'WEI WEN', fromClaim: true, differsFromSaved: true });
    // HR's record, written with dashes, is the same account.
    sb.tables.staff_bank_details.length = 0;
    sb.tables.conts_employee_bank.push({ user_id: 'u-ops', bank_name: 'CIMB', bank_account: '8000-111-222' });
    expect(await bankOf()).toMatchObject({ fromClaim: true, differsFromSaved: false });
    // Nothing saved: the claim's own, flagged so finance looks twice.
    sb.tables.conts_employee_bank.length = 0;
    expect(await bankOf()).toMatchObject({ accountNo: '8000111222', fromClaim: true, differsFromSaved: true });
  });
});

/* chew, 16 Dec 2026: KENG hands claims in for others, so the money goes to another person's account. */
describe('a claim handed in for someone else', () => {
  const give = (sb: ReturnType<typeof world>, accountName: string, over: Record<string, unknown> = {}) =>
    Object.assign(sb.tables.staff_receipts.find((r) => r.id === 'R2')!, { payee_bank_name: 'CIMB Bank', payee_account_no: '8000111222', payee_account_name: accountName, ...over });
  const listed = async (sb: ReturnType<typeof world>) => ((await (await app(sb, [FULL_KEY]).request('/receipts')).json()) as any).receipts.find((r: any) => r.id === 'R2');

  test('the voucher and the list pay the name on the account; the list still says who handed it in', async () => {
    const sb = world();
    fakeVoucher(sb);
    give(sb, 'ALI BIN ABU', { status: 'CHECKED' });
    expect(await listed(sb)).toMatchObject({ submitterName: 'Wei Wen', payTo: 'ALI BIN ABU' });
    expect((await post(app(sb, [FULL_KEY]), '/receipts/R2/voucher', { bankAccountCode: '310-0010' })).status).toBe(201);
    expect(made[0]).toMatchObject({ payeeName: 'ALI BIN ABU', notes: 'Pays back receipt CLM-2611-002. Bank: CIMB Bank 8000111222 (ALI BIN ABU)' });
  });

  test("the person's own account pays the person: their name written another way, their saved account, or none given", async () => {
    const sb = world();
    give(sb, 'WEI-WEN');
    expect((await listed(sb)).payTo).toBe('Wei Wen');
    sb.tables.staff_bank_details.push({ company_id: CO, user_id: 'u-ops', bank_name: 'CIMB Bank', account_no: '8000-111-222', account_name: 'TAN WEI WEN' });
    give(sb, 'TAN WEI WEN');
    expect((await listed(sb)).payTo).toBe('Wei Wen');
    give(sb, '', { payee_bank_name: null, payee_account_no: null, payee_account_name: null });
    expect((await listed(sb)).payTo).toBe('Wei Wen');
  });

  test('the list names whose saved account it is, so finance looks twice only at one saved for nobody', async () => {
    const sb = world();
    sb.tables.conts_staff.push({ id: 'u-boss', full_name: 'William' });
    give(sb, 'LIM WEI LIANG');
    expect(await listed(sb)).toMatchObject({ bankSavedFor: null, bank: { differsFromSaved: true } });
    sb.tables.staff_bank_details.push({ company_id: CO, user_id: 'u-boss', bank_name: 'CIMB Bank', account_no: '8000 111 222', account_name: 'William' });
    expect(await listed(sb)).toMatchObject({ bankSavedFor: 'William', payTo: 'LIM WEI LIANG', bank: { differsFromSaved: true } });
    // The person's own saved account needs no name.
    sb.tables.staff_bank_details.push({ company_id: CO, user_id: 'u-ops', bank_name: 'CIMB Bank', account_no: '8000111222', account_name: 'Wei Wen' });
    expect((await listed(sb)).bankSavedFor).toBeNull();
  });
});

describe('who sees an account number (final review)', () => {
  test('V3: only Ledger full, who pays people back, sees the whole number; view and edit see its last four', async () => {
    const sb = world();
    sb.tables.staff_bank_details.push({ company_id: CO, user_id: 'u-ops', bank_name: 'Maybank', account_no: '1234567890', account_name: 'Wei Wen' });
    const bankFor = async (perms: string[]) => ((await (await app(sb, perms).request('/receipts')).json()) as any).receipts.find((r: any) => r.id === 'R2').bank;
    expect(await bankFor([])).toEqual({ bankName: 'Maybank', accountNo: '•••• 7890', accountName: 'Wei Wen', fromClaim: false, differsFromSaved: false });
    expect(await bankFor([EDIT_KEY])).toMatchObject({ accountNo: '•••• 7890' });
    expect(await bankFor([FULL_KEY])).toMatchObject({ accountNo: '1234567890' });
  });
});

describe('what a receipt may book to', () => {
  test('never a bank, petty cash or a control account; the write-off the same', async () => {
    const sb = world();
    sb.tables.accounts.push({ account_code: '400-0000', account_name: 'AP', account_type: 'LIABILITY', parent_code: null, is_active: true, company_id: CO });
    const res = await (await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1', lines: [{ department: 'rental', accountCode: '400-0000', amountSen: 4500 }] }] })).json() as any;
    expect(res.results[0]).toMatchObject({ ok: false, error: 'account_not_allowed' });
    const toPetty = await (await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1', lines: [{ department: 'rental', accountCode: '315-0101', amountSen: 4500 }] }] })).json() as any;
    expect(toPetty.results[0]).toMatchObject({ ok: false, error: 'account_not_allowed' });
    expect(sb.tables.staff_receipts[0].status).toBe('HANDED_IN');
    expect(sb.tables.journal_entries).toHaveLength(0);
    await post(app(sb, [EDIT_KEY]), '/receipts/R1/reject', { reason: 'Lost' });
    expect((await post(app(sb, [FULL_KEY]), '/receipts/R1/write-off', { accountCode: '310-0010' })).status).toBe(422);
  });
  test('a failed journal leaves the receipt waiting, not checked', async () => {
    const sb = world();
    sb.tables.acc_company_settings[0].ledger_start_date = null;
    sb.tables.petty_cash_floats[0].account_code = null; // a float without its account: nothing is booked
    const res = await (await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1' }] })).json() as any;
    expect(res.results[0]).toMatchObject({ ok: false, error: 'journal_failed' });
    expect(sb.tables.staff_receipts[0].status).toBe('HANDED_IN');
  });
});

describe('twice', () => {
  test('a second pay-back for the same receipt is refused', async () => {
    const sb = world();
    fakeVoucher(sb);
    const a = app(sb, [FULL_KEY, EDIT_KEY]);
    sb.tables.staff_bank_details.push({ company_id: CO, user_id: 'u-ops', bank_name: 'Maybank', account_no: '1234567890', account_name: 'Wei Wen' });
    await post(a, '/receipts/check', { items: [{ id: 'R2' }] });
    expect((await post(a, '/receipts/R2/voucher', { bankAccountCode: '310-0010' })).status).toBe(201);
    expect((await post(a, '/receipts/R2/voucher', { bankAccountCode: '310-0010' })).status).toBe(409);
    expect(made).toHaveLength(1);
  });
  test('the top-up covers the receipts checked when it is raised, not later ones', async () => {
    const sb = world();
    fakeVoucher(sb);
    await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R1' }] });
    await post(app(sb, [FULL_KEY]), '/floats/F1/top-up', { bankAccountCode: '310-0010' });
    expect(sb.tables.staff_receipts[0].topup_pv_id).toBe('PV1');
  });
});

describe('what the owner pays back on a claim (chew, 23 Nov 2026; 0363)', () => {
  const put = (a: ReturnType<typeof app>, id: string, body: unknown) => a.request(`/receipts/${id}/recoveries`, { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const withUnit = () => {
    const sb = world();
    sb.tables.staff_receipt_lines.push({ id: 'L3', receipt_id: 'R2', department: 'rental', unit_id: 'U1', maintenance_issue_id: null, project_id: null, account_code: '905-0000', amount_sen: 2000, description: 'Bulbs', sort: 1 });
    sb.tables.staff_receipt_lines.find((l: any) => l.id === 'L2')!.amount_sen = 1000;
    return sb;
  };
  test('finance sets, changes and clears it before the check, up to the unit\'s lines; the list shows it', async () => {
    const sb = withUnit();
    const a = app(sb, [EDIT_KEY]);
    expect((await put(app(sb, []), 'R2', { unitId: 'U1', amountSen: 500 })).status).toBe(403);
    expect((await put(a, 'R2', { unitId: 'U1', amountSen: 2500 })).status).toBe(422);
    expect((await put(a, 'R2', { unitId: 'U9', amountSen: 500 })).status).toBe(422);
    expect((await put(a, 'R1', { unitId: 'UNIT-A01', amountSen: 500 })).status).toBe(422);   // R1's only line is a job's
    expect((await put(a, 'R2', { unitId: 'U1', amountSen: 1500 })).status).toBe(200);
    expect((await put(a, 'R2', { unitId: 'U1', amountSen: 2000 })).status).toBe(200);
    expect(sb.tables.staff_receipt_recoveries).toEqual([expect.objectContaining({ receipt_id: 'R2', unit_id: 'U1', amount_sen: 2000 })]);
    const list = await (await a.request('/receipts')).json() as any;
    expect(list.receipts.find((r: any) => r.id === 'R2').recoveries).toEqual([{ unitId: 'U1', amountSen: 2000, charged: false }]);
    expect((await put(a, 'R2', { unitId: 'U1', amountSen: null })).status).toBe(200);
    expect(sb.tables.staff_receipt_recoveries).toHaveLength(0);
  });
  test('refused once checked, or once the owner is charged', async () => {
    const sb = withUnit();
    const a = app(sb, [EDIT_KEY]);
    sb.tables.staff_receipt_recoveries = [{ receipt_id: 'R2', unit_id: 'U1', amount_sen: 1000, adjustment_id: 'ADJ1' }];
    expect((await put(a, 'R2', { unitId: 'U1', amountSen: 500 })).status).toBe(409);
    sb.tables.staff_receipt_recoveries = [];
    sb.tables.staff_receipts.find((r: any) => r.id === 'R2')!.status = 'CHECKED';
    const res = await put(a, 'R2', { unitId: 'U1', amountSen: 500 });
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).message).toMatch(/owner's statement/);
  });
  test('a check that rewrites the lines brings the recovery within them first', async () => {
    const sb = withUnit();
    sb.tables.staff_receipt_recoveries = [{ receipt_id: 'R2', unit_id: 'U1', amount_sen: 2000, adjustment_id: null }];
    const res = await post(app(sb, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R2', lines: [
      { department: 'shared', accountCode: '905-0000', amountSen: 1800 }, { department: 'rental', unitId: 'U1', accountCode: '905-0000', amountSen: 1200 },
    ] }] });
    expect(res.status).toBe(200);
    expect(sb.tables.staff_receipt_recoveries).toEqual([expect.objectContaining({ unit_id: 'U1', amount_sen: 1200 })]);
    const sb2 = withUnit();
    sb2.tables.staff_receipt_recoveries = [{ receipt_id: 'R2', unit_id: 'U1', amount_sen: 2000, adjustment_id: null }];
    await post(app(sb2, [EDIT_KEY]), '/receipts/check', { items: [{ id: 'R2', lines: [{ department: 'shared', accountCode: '905-0000', amountSen: 3000 }] }] });
    expect(sb2.tables.staff_receipt_recoveries).toHaveLength(0);
  });
});

/* A claim to me from someone who keeps a float (finance, 7 Dec 2026: CLM-2611-008 claimed what TC-HPV-2611-195 paid). */
describe('a claim from a float keeper', () => {
  test("carries the keeper's float and its last top-up while it waits to be paid; others carry nothing", async () => {
    const sb = world();
    const rows = (sb as any).tables.staff_receipts as Array<Record<string, unknown>>;
    rows.push(receipt({ id: 'R3', receipt_no: 'CLM-2611-008', float_id: null, submitter_user_id: 'u-keeper', amount_sen: 1032480 }));
    rows.push(receipt({ id: 'R4', receipt_no: 'CLM-2611-009', float_id: null, submitter_user_id: 'u-keeper', status: 'REJECTED' }));
    (sb as any).tables.payment_vouchers.push(
      { id: 'PVa', company_id: CO, pv_number: 'TC-HPV-2611-100', total_sen: 5000, voucher_date: '2026-11-02', status: 'POSTED', petty_cash_float_id: 'F1' },
      { id: 'PVb', company_id: CO, pv_number: 'TC-HPV-2611-195', total_sen: 1026265, voucher_date: '2026-11-30', status: 'POSTED', petty_cash_float_id: 'F1' },
      { id: 'PVc', company_id: CO, pv_number: 'TC-HPV-2612-001', total_sen: 999, voucher_date: '2026-12-01', status: 'CANCELLED', petty_cash_float_id: 'F1' },
    );
    const res = await (await app(sb, [FULL_KEY]).request('/receipts')).json() as any;
    const by = (no: string) => res.receipts.find((r: any) => r.receiptNo === no);
    expect(by('CLM-2611-008').keepsFloat).toEqual({ department: 'Maintenance', lastTopUp: { pvNumber: 'TC-HPV-2611-195', amountSen: 1026265, date: '2026-11-30', status: 'POSTED' } });
    expect(by('CLM-2611-009').keepsFloat).toBeNull();
    expect(by('CLM-2611-002').keepsFloat).toBeNull();
  });
});
