/* What a showroom or a warehouse costs is the cost of the team that uses it (chew agreed, 22 Dec 2026; own-use.ts). Pinned:
     · a Rental line of such a unit goes to the team, its account and its unit kept; one on a team somebody chose stays, and
       so does one of a unit nobody named uses, of a unit to let, or of no unit;
     · by a voucher, a bill and its payment, money received and petty cash, with each department's books still balancing on
       their own; the papers keep Rental and the unit, as they were typed;
     · a unit that cannot be read: nothing is booked.
   What the system books by itself for a unit: utility-accrual.test.ts, owner-ledger.test.ts, owner-payments.test.ts. */
import { Hono } from 'hono';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from '../../tests/lib/fake-scm-command';
import { bookedTags, usersTags, type OwnUse } from '../acc/rules';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import { SCM_SYSTEM_STAFF_ID } from '../scm/middleware/auth';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

vi.mock('../scm/lib/pg-supabase-transaction', async (orig) => ({ ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand }));
const { createReceiptHandler } = await import('../scm/routes/receipts');
const { postPaymentVoucherHandler, updatePvLinesHandler } = await import('../scm/routes/payment-vouchers');
const { apInvoices } = await import('../scm/routes/ap-invoices');
const { postReceiptJournal } = await import('./petty-cash-ledger');
const { ownUseOf } = await import('./own-use');

const CO = 1;
const acct = (account_code: string, account_type: string, over: Row = {}): Row =>
  ({ account_code, account_name: account_code, account_type, parent_code: null, is_active: true, company_id: CO, special_type: null, acc_money: false, ...over });
const team = (id: string, department: string, name: string, fixed_key: string | null = null): Row =>
  ({ id, company_id: CO, department, name, fixed_key, staff_department_id: null, active: true, sort: 0, reno_review: department === 'supply' });
const MARKS = { submitted_at: '2026-11-03T01:00:00Z', submitted_by: 'Mei', approved_at: '2026-11-03T02:00:00Z', approved_by: 'Mei' };

/** u-shop is In-house Reno's, u-store Dream Crafter's, u-ours the company's own, u-empty nobody's; u-let is let. */
function world(missing: Record<string, string[]> = {}) {
  const sb = publicTablesOnly(fakeSb({
    accounts: [
      acct('310-0010', 'ASSET', { acc_money: true }), acct('315-0040', 'ASSET', { acc_money: true }), acct('400-0000', 'LIABILITY', { special_type: 'SCC' }), acct('330-0010', 'ASSET'),
      acct('420-0010', 'LIABILITY'), acct('650-0020', 'EXPENSE'), acct('650-0050', 'EXPENSE'), acct('651-0000', 'EXPENSE'),
    ],
    conts_units: ['shop', 'store', 'ours', 'empty', 'let'].map((k) => ({ id: `u-${k}`, building: 'MAPLE', unit_number: `Z-${k}` })),
    conts_own_use_units: [{ id: 'u-shop', used_by: 'inhouse_reno' }, { id: 'u-store', used_by: 'dream_crafter' }, { id: 'u-ours', used_by: 'the_conts' }, { id: 'u-empty', used_by: null }],
    acc_sub_departments: [
      team('t-general', 'rental', 'Rental (general)', 'rental_general'), team('t-repairs', 'rental', 'Maintenance'),
      team('t-dc', 'supply', 'Renovation (Dream Crafter)', 'dreamcrafter'), team('t-inhouse', 'supply', 'In-house Reno (The Conts)', 'theconts'), team('t-co', 'shared', 'Company', 'company'),
    ],
    suppliers: [{ id: 's-1', company_id: CO, code: '400-X001', name: 'A LANDLORD', control_account: '400-0000', status: 'ACTIVE' }],
    acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-09-01', fiscal_year_end_month: 8 }], acc_account_roles: [], companies: [{ id: CO, code: 'CONTS' }],
    acc_receipts: [], acc_receipt_lines: [], journal_entries: [], journal_entry_lines: [], payment_vouchers: [], payment_voucher_lines: [], pv_allocations: [], acc_supplier_advances: [],
    ap_invoices: [], ap_invoice_lines: [], projects: [], entity_audit_log: [], payment_requests: [], payment_request_lines: [], staff_receipts: [],
  }, missing), ['conts_units', 'conts_unit_contracts', 'conts_own_use_units', 'projects']);
  sb.rpcHandlers.entity_audit_writable = () => true;
  let n = 0;
  sb.rpcHandlers.next_doc_no_n = () => { n += 1; return n; };
  sb.rpcHandlers.settle_pv_allocation = ({ p_alloc_id }) => {
    const a = sb.tables.pv_allocations.find((x) => x.id === p_alloc_id)!, bill = sb.tables.ap_invoices.find((i) => i.id === a.ap_invoice_id)!;
    Object.assign(a, { applied_sen: a.amount_sen, settled_at: 'now' });
    Object.assign(bill, { paid_sen: a.amount_sen, status: 'PAID' });
    return [{ applied: a.amount_sen, asked: a.amount_sen, already_settled: false }];
  };
  return sb;
}
type World = ReturnType<typeof world>;

function call(sb: World, method: 'POST' | 'PATCH', path: string, body: unknown = {}) {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => {
    for (const [k, v] of Object.entries({ supabase: sb, companyId: CO, companyCode: 'CONTS', allowedCompanyIds: [CO], companies: [{ id: CO, code: 'CONTS' }], user: { id: SCM_SYSTEM_STAFF_ID },
      houzsUser: { id: 9, name: 'Mei', permissions_set: new Set(['*']) } })) c.set(k, v);
    await next();
  });
  a.post('/receipts', createReceiptHandler);
  a.post('/vouchers/:id/post', postPaymentVoucherHandler);
  a.patch('/vouchers/:id/lines', updatePvLinesHandler);
  a.route('/bills', apInvoices);
  return a.request(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
}
const ok = async (res: Response | Promise<Response>) => { const r = await res; expect(r.status, await r.clone().text()).toBeLessThan(300); return (await r.json()) as any; };

/** Each line of a source's live entry, as "account side amount team unit"; a line on no team says its department. */
const booked = (sb: World, source: string) => {
  const j = sb.tables.journal_entries.filter((x) => x.source_type === source && x.posted && !x.reversed);
  expect(j).toHaveLength(1);
  return sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === j[0]!.id)
    .map((l) => `${l.account_code} ${l.debit_sen ? 'dr' : 'cr'} ${l.debit_sen || l.credit_sen} ${l.sub_department_id ?? l.department} ${l.unit_id ?? '-'}`);
};
/** Every entry balances in each department, and no line is on a team of another one. */
const balances = (sb: World) => {
  const departmentOf = new Map(sb.tables.acc_sub_departments.map((t) => [t.id, t.department]));
  const sums = new Map<string, number>();
  for (const l of sb.tables.journal_entry_lines) {
    if (l.sub_department_id) expect(departmentOf.get(l.sub_department_id)).toBe(l.department);
    const at = `${l.journal_entry_id} ${l.department}`;
    sums.set(at, (sums.get(at) ?? 0) + l.debit_sen - l.credit_sen);
  }
  expect([...sums].filter(([, sen]) => sen !== 0)).toEqual([]);
};

type Cost = { account: string; sen: number; unit?: string; on?: string; department?: string };
/** A rent and a bill of the two teams' units; a repair Maintenance did; a bill of each unit that stays; one of no unit. */
const COSTS: Cost[] = [
  { account: '651-0000', sen: 120_000, unit: 'u-shop', on: 't-general' }, { account: '650-0020', sen: 9_000, unit: 'u-store' },
  { account: '650-0050', sen: 7_000, unit: 'u-shop', on: 't-repairs' },
  { account: '650-0020', sen: 500, unit: 'u-ours', on: 't-general' }, { account: '650-0020', sen: 400, unit: 'u-empty' }, { account: '650-0020', sen: 300, unit: 'u-let', on: 't-general' },
  { account: '650-0020', sen: 200, on: 't-general' },
];
const COSTS_BOOKED = [
  '651-0000 dr 120000 t-inhouse u-shop', '650-0020 dr 9000 t-dc u-store', '650-0050 dr 7000 t-repairs u-shop',
  '650-0020 dr 500 t-general u-ours', '650-0020 dr 400 rental u-empty', '650-0020 dr 300 t-general u-let', '650-0020 dr 200 t-general -',
];
const typed = (sb: World, table: string) => sb.tables[table]!.map((l) => [l.department, l.sub_department_id ?? null, l.unit_id ?? null]);
const AS_TYPED = COSTS.map((x) => ['rental', x.on ?? null, x.unit ?? null]);

function voucher(sb: World, costs: Cost[]) {
  sb.tables.payment_vouchers.push({ id: 'pv-1', pv_number: 'PV-1', company_id: CO, status: 'DRAFT', voucher_date: '2026-11-03', payee_name: 'A LANDLORD', supplier_id: null, supplier: null, credit_account_code: '310-0010',
    currency: 'MYR', exchange_rate: 1, purpose: 'OTHER', total_sen: costs.reduce((s, x) => s + x.sen, 0), ...MARKS });
  sb.tables.payment_voucher_lines.push(...costs.map((x, i) => ({ id: `pvl-${i}`, pv_id: 'pv-1', company_id: CO, line_no: i + 1, description: 'NOV26', debit_account_code: x.account, amount_sen: x.sen, department: x.department ?? 'rental', unit_id: x.unit ?? null, sub_department_id: x.on ?? null, project_id: null })));
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });

describe('whose a line is', () => {
  const own: OwnUse = { teamOf: new Map([['u-shop', 't-inhouse']]), rentalGeneral: 't-general' };
  test('a Rental line on no team or on Rental (general) is the unit’s user’s; no other line is', () => {
    const its = { department: 'supply', subDepartmentId: 't-inhouse' };
    expect(usersTags({ department: 'rental', unitId: 'u-shop' }, own)).toEqual(its);
    expect(usersTags({ department: 'rental', unitId: 'u-shop', subDepartmentId: 't-general' }, own)).toEqual(its);
    for (const l of [{ unitId: 'u-shop', subDepartmentId: 't-repairs' }, { unitId: 'u-let' }, { unitId: null }]) expect(usersTags({ department: 'rental', ...l }, own)).toBeNull();
    for (const department of ['shared', 'supply', undefined]) expect(usersTags({ department, unitId: 'u-shop' }, own)).toBeNull();
  });

  test('the ledger keeps the unit on it; a line of another department names none', () => {
    expect(bookedTags({ department: 'rental', unitId: 'u-shop' }, own)).toEqual({ department: 'supply', unitId: 'u-shop', subDepartmentId: 't-inhouse' });
    expect(bookedTags({ department: 'rental', unitId: 'u-let', subDepartmentId: 't-repairs' }, own)).toEqual({ department: 'rental', unitId: 'u-let', subDepartmentId: 't-repairs' });
    expect(bookedTags({ department: 'shared', unitId: 'u-shop' }, own)).toEqual({ department: 'shared', unitId: null, subDepartmentId: null });
    expect(bookedTags({ unitId: 'u-shop' }, own)).toEqual({ department: 'supply', unitId: null, subDepartmentId: null });
  });

  test('read from Property OS: the two renovation teams’ units among those named; none named, nothing is read', async () => {
    const all = await ownUseOf(world(), CO, ['u-shop', 'u-store', 'u-ours', 'u-empty', 'u-let', null]);
    expect([...all.teamOf]).toEqual([['u-shop', 't-inhouse'], ['u-store', 't-dc']]);
    expect(all.rentalGeneral).toBe('t-general');
    expect((await ownUseOf(world(), CO, ['u-let', 'u-ours'])).teamOf.size).toBe(0);
    const blind = world({ conts_own_use_units: ['used_by'] });
    expect((await ownUseOf(blind, CO, [null, undefined])).teamOf.size).toBe(0);
    await expect(ownUseOf(blind, CO, ['u-let'])).rejects.toThrow('who uses these units');
  });
});

describe('what goes into the ledger', () => {
  test('a voucher: each line on its team, the bank split by them; the voucher stays as it was typed', async () => {
    const sb = world();
    voucher(sb, COSTS);
    await ok(call(sb, 'POST', '/vouchers/pv-1/post'));
    expect(booked(sb, 'PV')).toEqual([...COSTS_BOOKED, '310-0010 cr 129000 supply -', '310-0010 cr 8400 rental -']);
    expect(typed(sb, 'payment_voucher_lines')).toEqual(AS_TYPED);
    balances(sb);
  });

  test('a posted voucher’s line given to such a unit moves to its team, the bank with it', async () => {
    const sb = world();
    voucher(sb, [{ account: '650-0020', sen: 9_000, unit: 'u-let' }]);
    await ok(call(sb, 'POST', '/vouchers/pv-1/post'));
    expect(booked(sb, 'PV')).toEqual(['650-0020 dr 9000 rental u-let', '310-0010 cr 9000 rental -']);
    await ok(call(sb, 'PATCH', '/vouchers/pv-1/lines', { lines: [{ lineNo: 1, unitId: 'u-store' }] }));
    expect(booked(sb, 'PV')).toEqual(['650-0020 dr 9000 t-dc u-store', '310-0010 cr 9000 supply -']);
    balances(sb);
  });

  test('a bill, and the voucher that pays it: owed and paid by the same departments', async () => {
    const sb = world();
    const lines = COSTS.map((x) => ({ description: 'NOV26', debitAccountCode: x.account, amountSen: x.sen, department: 'rental', unitId: x.unit ?? null, ...(x.on ? { subDepartmentId: x.on } : {}) }));
    const { invoice } = await ok(call(sb, 'POST', '/bills', { supplierId: 's-1', supplierInvoiceRef: 'L-1', invoiceDate: '2026-11-03', lines }));
    await ok(call(sb, 'POST', `/bills/${invoice.id}/post`));
    expect(booked(sb, 'API')).toEqual([...COSTS_BOOKED, '400-0000 cr 129000 supply -', '400-0000 cr 8400 rental -']);
    expect(typed(sb, 'ap_invoice_lines').map(([d, , u]) => [d, u])).toEqual(AS_TYPED.map(([d, , u]) => [d, u]));

    voucher(sb, [{ account: '400-0000', sen: invoice.total_sen, department: 'supply' }]);
    Object.assign(sb.tables.payment_vouchers[0]!, { purpose: 'SUPPLIER_PAYMENT', supplier_id: 's-1', supplier: sb.tables.suppliers[0] });
    sb.tables.pv_allocations.push({ id: 'a-1', company_id: CO, pv_id: 'pv-1', pi_id: null, ap_invoice_id: invoice.id, amount_sen: invoice.total_sen, applied_sen: 0, from_advance: false });
    await ok(call(sb, 'POST', '/vouchers/pv-1/post'));
    expect(booked(sb, 'PV')).toEqual(['400-0000 dr 129000 supply -', '400-0000 dr 8400 rental -', '310-0010 cr 129000 supply -', '310-0010 cr 8400 rental -']);
    balances(sb);
  });

  test('money received for it, as a deposit given back; petty cash spent on it', async () => {
    const sb = world();
    const line = (unitId: string, amountSen: number) => ({ description: 'DEPOSIT', creditAccountCode: '330-0010', amountSen, department: 'rental', unitId });
    await ok(call(sb, 'POST', '/receipts', { payerName: 'A LANDLORD', receiptDate: '2026-11-03', bankAccountCode: '310-0010', lines: [line('u-shop', 5_000), line('u-let', 2_000)] }));
    expect(booked(sb, 'RCT')).toEqual(['310-0010 dr 5000 supply -', '310-0010 dr 2000 rental -', '330-0010 cr 5000 t-inhouse u-shop', '330-0010 cr 2000 rental u-let']);
    balances(sb);
    const spent = (unitId: string, subDepartmentId?: string) => ({ accountCode: '650-0050', amountSen: 1_500, department: 'rental', unitId, subDepartmentId });
    expect(await postReceiptJournal(sb, CO, { receiptNo: 'CLM-1', spendDate: '2026-11-03', floatAccountCode: '315-0040', lines: [spent('u-store', 't-general'), spent('u-store', 't-repairs')] })).toMatchObject({ ok: true });
    expect(booked(sb, 'CLM').slice(0, 2)).toEqual(['650-0050 dr 1500 t-dc u-store', '650-0050 dr 1500 t-repairs u-store']);
  });

  test('who uses the unit cannot be read: nothing is booked', async () => {
    const sb = world({ conts_own_use_units: ['used_by'] });
    voucher(sb, COSTS);
    expect((await call(sb, 'POST', '/vouchers/pv-1/post')).status).toBe(500);
    expect((await call(sb, 'POST', '/receipts', { payerName: 'X', receiptDate: '2026-11-03', bankAccountCode: '310-0010', lines: [{ description: 'X', creditAccountCode: '330-0010', amountSen: 100, department: 'rental', unitId: 'u-shop' }] })).status).toBe(500);
    expect([sb.tables.journal_entries, sb.tables.journal_entry_lines, sb.tables.acc_receipts]).toEqual([[], [], []]);
    expect(sb.tables.payment_vouchers[0]!.status).toBe('DRAFT');
  });
});
