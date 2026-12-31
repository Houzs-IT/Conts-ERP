/* A member of staff's own receipts and requests (Conts; design 2026-10-28 §4.3-4.7). Pinned:
     · a receipt goes to the department's float, or a person's override, else to finance; a field worker may only name
       their own open job, and a job's unit and Rental fill in by themselves;
     · nobody reads another person's receipt or file, and a keeper reads only their own float;
     · a proper receipt replaces a rejected one and keeps its float; the old one stops counting;
     · a claim may name its supplier and PO, as a request does (chew, 2 Dec 2026); the lists show the PO number;
     · one claim can pay several POs, each line its own PO and project; a PO for several projects fills them all
       (chew, 16 Dec 2026);
     · a request: a deposit names a supplier; over a project's limit it is refused; withdrawn only before a voucher;
       a field worker asks finance to pay a supplier by name only (chew, 12 Nov 2026); a deposit's voucher is a supplier
       payment. */
import { Hono } from 'hono';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { withPoLineProjects } from '../scm/lib/fake-po-line-projects';
import { asCopies, fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import { myClaimsRouter } from './my-claims-routes';
import { requestVoucherHandler, closeRequestHandler, proofVouchers, rejectRequestHandler } from './payment-request-routes';
import { claimsDeps, EDIT_KEY, FULL_KEY } from './petty-cash-routes';
import { projectLimit } from './project-limit';
import type { Staff } from './staff-identity';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

const CO = 1;
const TECH: Staff = { userId: 'u-tech', name: 'Ah Wai', email: 't@x', departmentId: 'maint', side: 'conts', role: 'technician', field: true };
const CLEAN: Staff = { userId: 'u-clean', name: 'Siti', email: 'c@x', departmentId: 'clean', side: 'conts', role: 'housekeeper', field: true };
const OPS: Staff = { userId: 'u-ops', name: 'Wei Wen', email: 'o@x', departmentId: 'ops', side: 'both', role: 'operations_staff', field: false };
const KEEPER: Staff = { userId: 'u-keeper', name: 'Ah Keong', email: 'k@x', departmentId: 'maint', side: 'conts', role: 'technician', field: true };
const PNG = { name: 'r.png', mime: 'image/png', dataBase64: btoa('png-bytes') };

const world = () => publicTablesOnly(fakeSb(withPoLineProjects<Record<string, Row[]>>({
  petty_cash_floats: [{ id: 'F1', company_id: CO, department_id: 'maint', keeper_user_id: 'u-keeper', float_sen: 100000, warn_pct: 20, active: true, topup_requested_at: null }],
  petty_cash_overrides: [], petty_cash_events: [{ id: 'E1', float_id: 'F1', kind: 'PAID_IN', amount_sen: 100000, event_date: '2026-11-01' }],
  staff_receipts: [], staff_receipt_lines: [], staff_receipt_files: [], staff_bank_details: [], conts_employee_bank: [],
  payment_requests: [], payment_request_lines: [], payment_request_files: [], payment_request_revisions: [], payment_vouchers: [], payment_voucher_lines: [],
  conts_maintenance_jobs: [
    { id: 'M1', unit_id: 'UNIT-A01', title: 'Tap', assignee_user_id: 'u-tech', state: 'in_progress' },
    { id: 'M2', unit_id: 'UNIT-B02', title: 'Door', assignee_user_id: 'u-other', state: 'open' },
  ],
  conts_units: [{ id: 'UNIT-A01', building: 'Skyline', unit_number: 'A-01' }],
  conts_staff: [{ id: 'u-tech', full_name: 'Ah Wai' }, { id: 'u-keeper', full_name: 'Ah Keong' }],
  suppliers: [{ id: 'S1', company_id: CO, code: '400-A001', name: 'ACE HARDWARE', control_account: null }],
  purchase_orders: [{ id: 'PO1', company_id: CO, supplier_id: 'S1', po_number: 'TC-PO-2612-006' }], purchase_order_items: [],
  projects: [{ id: 7, company_id: CO, name: 'SHOWROOM', funding: 'internal', limit_pct_bp: null, budget_sen: 10_000 }],
  project_limit_requests: [], acc_company_settings: [{ company_id: CO, project_limit_pct_bp: 7000 }],
  accounts: ['601-0001', '906-0000'].map(code => ({ company_id: CO, account_code: code, account_name: code, account_type: 'EXPENSE', is_active: true, acc_money: false, parent_code: null, special_type: null, everyday_expense: false })),
})), ['conts_maintenance_jobs', 'conts_units', 'conts_staff', 'projects', 'conts_employee_bank']);

const bucket = () => { const m = new Map<string, ArrayBuffer>(); return { m, put: async (k: string, v: ArrayBuffer) => { m.set(k, v); }, get: async (k: string) => (m.has(k) ? { body: m.get(k) } : null), delete: async (k: string) => { m.delete(k); } }; };
const appFor = (sb: ReturnType<typeof world>, staff: Staff, source: 'session' | 'forward' = 'forward') => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('staff', staff); await next(); });
  a.route('/', myClaimsRouter(source));
  return a;
};
const env = { SLIPS: bucket() };
const post = (a: Hono<any>, path: string, body: unknown) => a.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, env);
const get = (a: Hono<any>, path: string) => a.request(path, {}, env);
const handIn = (a: Hono<any>, over: Record<string, unknown> = {}) => post(a, '/receipts', { spendDate: '2026-10-03', amountSen: 4500, files: [PNG], ...over });

describe('handing in a receipt', () => {
  test('to the department float, or to finance when there is none', async () => {
    const sb = world();
    expect(await (await handIn(appFor(sb, TECH))).json()).toMatchObject({ route: 'float' });
    expect(await (await handIn(appFor(sb, CLEAN))).json()).toMatchObject({ route: 'finance' });
    expect(sb.tables.staff_receipts.map(r => [r.submitter_user_id, r.float_id, r.source])).toEqual([['u-tech', 'F1', 'field_app'], ['u-clean', null, 'field_app']]);
    expect(sb.tables.staff_receipt_files).toHaveLength(2);
    expect([...env.SLIPS.m.keys()].every(k => k.startsWith('claims/1/'))).toBe(true);
  });
  test('what the receipt says is kept with it (a Lalamove order ID, its date and items), for the already-booked check', async () => {
    const sb = world();
    await handIn(appFor(sb, TECH), { billNo: 'LLM 3412-987', billDate: '2026-10-03', billItems: 'Delivery Cheras to Mont Kiara' });
    await handIn(appFor(sb, TECH));
    expect(sb.tables.staff_receipts.map(r => [r.bill_no, r.bill_no_key, r.bill_date, r.bill_items])).toEqual([
      ['LLM 3412-987', 'LLM3412987', '2026-10-03', 'Delivery Cheras to Mont Kiara'], [undefined, undefined, undefined, undefined]]);
  });
  test('a person pointed at another float uses that one', async () => {
    const sb = world();
    sb.tables.petty_cash_overrides.push({ company_id: CO, user_id: 'u-clean', float_id: 'F1' });
    expect(await (await handIn(appFor(sb, CLEAN))).json()).toMatchObject({ route: 'float' });
  });
  test('a job fills in its unit and Rental; a field worker may name only their own open job', async () => {
    const sb = world();
    expect((await handIn(appFor(sb, TECH), { lines: [{ maintenanceIssueId: 'M1', amountSen: 4500, department: 'supply' }] })).status).toBe(201);
    expect(sb.tables.staff_receipt_lines[0]).toMatchObject({ unit_id: 'UNIT-A01', department: 'rental', maintenance_issue_id: 'M1', account_code: null });
    expect((await handIn(appFor(sb, TECH), { lines: [{ maintenanceIssueId: 'M2', amountSen: 4500 }] })).status).toBe(422);
  });
  test('lines must add up; a photo is needed; no future date', async () => {
    const a = appFor(world(), OPS, 'session');
    expect((await handIn(a, { lines: [{ amountSen: 4000, department: 'shared' }] })).status).toBe(422);
    expect((await handIn(a, { files: [] })).status).toBe(422);
    expect((await handIn(a, { spendDate: '2999-01-01' })).status).toBe(422);
    expect((await handIn(a, { lines: [{ amountSen: 4500, department: 'shared', accountCode: '906-0000' }] })).status).toBe(201);
  });
});

describe('only your own', () => {
  test('another person\'s receipt or file is not found; the keeper sees the files on their float', async () => {
    const sb = world();
    const made = await (await handIn(appFor(sb, TECH))).json() as { id: string };
    const fileId = sb.tables.staff_receipt_files[0].id;
    expect((await get(appFor(sb, OPS), `/receipts/${made.id}/files/${fileId}`)).status).toBe(404);
    expect((await get(appFor(sb, TECH), `/receipts/${made.id}/files/${fileId}`)).status).toBe(200);
    expect((await get(appFor(sb, KEEPER), `/receipts/${made.id}/files/${fileId}`)).status).toBe(200);
    expect(((await (await get(appFor(sb, OPS), '/receipts')).json()) as any).receipts).toHaveLength(0);
  });
  test('only a keeper has a float; theirs shows its receipts and balance', async () => {
    const sb = world();
    await handIn(appFor(sb, TECH));
    expect((await get(appFor(sb, TECH), '/float')).status).toBe(404);
    const mine = await (await get(appFor(sb, KEEPER), '/float?month=2026-10')).json() as any;
    expect(mine.float).toMatchObject({ floatSen: 100000, balanceSen: 95500 });
    expect(mine.receipts).toHaveLength(1);
  });
  test('looking back, each line names its job, unit or project, even after the job is resolved', async () => {
    const sb = world();
    await handIn(appFor(sb, TECH), { lines: [{ maintenanceIssueId: 'M1', amountSen: 4500 }] });
    await handIn(appFor(sb, OPS, 'session'), { lines: [{ unitId: 'UNIT-A01', amountSen: 4500, department: 'rental', accountCode: '601-0001' }] });
    await post(appFor(sb, OPS, 'session'), '/requests', { type: 'PAYMENT', supplierId: 'S1', amountSen: 5000, files: [PNG], lines: [
      { amountSen: 3000, department: 'shared', accountCode: '906-0000', projectId: 7 },
      { amountSen: 2000, department: 'shared', accountCode: '906-0000' },
    ] });
    sb.tables.conts_maintenance_jobs[0].state = 'resolved';
    const labelsOf = (rows: any[]) => rows.flatMap(row => row.lines.map((line: any) => line.targetLabel));
    expect(labelsOf(((await (await get(appFor(sb, TECH), '/receipts?month=2026-10')).json()) as any).receipts)).toEqual(['Tap']);
    expect(labelsOf(((await (await get(appFor(sb, OPS), '/receipts?month=2026-10')).json()) as any).receipts)).toEqual(['Skyline A-01']);
    expect(labelsOf(((await (await get(appFor(sb, OPS), '/requests')).json()) as any).requests)).toEqual(['SHOWROOM', null]);
    /* The code the unit is shown by in Property OS wins over the number it was imported with (0350). */
    sb.tables.conts_units[0].unit_code = 'A-0-01';
    expect(labelsOf(((await (await get(appFor(sb, OPS), '/receipts?month=2026-10')).json()) as any).receipts)).toEqual(['Skyline A-0-01']);
  });
  test('a field worker sees only their own open jobs', async () => {
    const jobs = await (await get(appFor(world(), TECH), '/jobs')).json() as any;
    expect(jobs.jobs.map((j: any) => j.id)).toEqual(['M1']);
  });
});

describe('replacing a rejected receipt', () => {
  test('keeps its float, and the old one stops counting', async () => {
    const sb = world();
    const first = await (await handIn(appFor(sb, TECH))).json() as { id: string };
    sb.tables.staff_receipts[0].status = 'REJECTED';
    expect((await handIn(appFor(sb, OPS), { replacesId: first.id })).status).toBe(404);
    expect((await handIn(appFor(sb, TECH), { replacesId: first.id, amountSen: 4500 })).status).toBe(201);
    expect(sb.tables.staff_receipts.map(r => [r.status, r.float_id])).toEqual([['REPLACED', 'F1'], ['HANDED_IN', 'F1']]);
    const mine = await (await get(appFor(sb, KEEPER), '/float?month=2026-10')).json() as any;
    expect(mine.float.balanceSen).toBe(95500);
  });
});

describe('Direct Claim to Me (chew, 12 Nov 2026): finance pays it back, to the bank given on the claim', () => {
  const BANK = { bankName: 'Maybank', accountNo: '1234567890', accountName: 'AH WAI' };
  test('D1: a claim finance pays back is on no float and keeps the bank given on it', async () => {
    const sb = world();
    expect(await (await handIn(appFor(sb, TECH), { payBack: 'finance', bank: BANK })).json()).toMatchObject({ route: 'finance' });
    expect(sb.tables.staff_receipts[0]).toMatchObject({ float_id: null, payee_bank_name: 'Maybank', payee_account_no: '1234567890', payee_account_name: 'AH WAI' });
  });
  test('D2: with no bank, an account number with letters, or no bank or name, it is refused', async () => {
    const a = appFor(world(), TECH);
    expect((await handIn(a, { payBack: 'finance' })).status).toBe(422);
    expect((await handIn(a, { payBack: 'finance', bank: { ...BANK, accountNo: '12AB5678' } })).status).toBe(422);
    expect((await handIn(a, { payBack: 'finance', bank: { ...BANK, accountNo: '1234' } })).status).toBe(422);
    expect((await handIn(a, { payBack: 'finance', bank: { ...BANK, bankName: '' } })).status).toBe(422);
    expect((await handIn(a, { payBack: 'finance', bank: { ...BANK, accountName: ' ' } })).status).toBe(422);
  });
  test('D3: without payBack the float pays, as before, and no bank is kept on the claim', async () => {
    const sb = world();
    expect(await (await handIn(appFor(sb, TECH), { bank: BANK })).json()).toMatchObject({ route: 'float' });
    expect(sb.tables.staff_receipts[0].float_id).toBe('F1');
    expect(sb.tables.staff_receipts[0].payee_account_no ?? null).toBeNull();
  });
  test("D4: my bank shows the saved details (finance's first, else HR) and writes nothing", async () => {
    const sb = world();
    sb.tables.conts_employee_bank.push({ user_id: 'u-tech', bank_name: 'CIMB Bank', bank_account: '5550001111' });
    expect(await (await get(appFor(sb, TECH), '/my-bank')).json()).toMatchObject({ bank: { bankName: 'CIMB Bank', accountNo: '5550001111' } });
    sb.tables.staff_bank_details.push({ company_id: CO, user_id: 'u-tech', bank_name: 'Maybank', account_no: '1234567890', account_name: 'AH WAI' });
    expect(await (await get(appFor(sb, TECH), '/my-bank')).json()).toMatchObject({ bank: { bankName: 'Maybank', accountNo: '1234567890', accountName: 'AH WAI' } });
    expect(await (await get(appFor(sb, OPS), '/my-bank')).json()).toEqual({ bank: null });
    expect(sb.tables.staff_bank_details).toHaveLength(1);
    expect(sb.tables.conts_employee_bank).toHaveLength(1);
  });
  test("my bank: HR keeps no name on the account, so the person's own name fills it (final review)", async () => {
    const sb = world();
    sb.tables.conts_employee_bank.push({ user_id: 'u-tech', bank_name: 'CIMB Bank', bank_account: '5550001111' });
    expect(await (await get(appFor(sb, TECH), '/my-bank')).json()).toEqual({ bank: { bankName: 'CIMB Bank', accountNo: '5550001111', accountName: 'Ah Wai' } });
    expect(sb.tables.conts_employee_bank).toEqual([{ user_id: 'u-tech', bank_name: 'CIMB Bank', bank_account: '5550001111' }]);
  });
  test('a replacement for a rejected direct claim stays with finance and takes the new bank', async () => {
    const sb = world();
    const first = await (await handIn(appFor(sb, TECH), { payBack: 'finance', bank: BANK })).json() as { id: string };
    sb.tables.staff_receipts[0].status = 'REJECTED';
    expect((await handIn(appFor(sb, TECH), { replacesId: first.id, payBack: 'finance', bank: { ...BANK, accountNo: '999888777' } })).status).toBe(201);
    expect(sb.tables.staff_receipts[1]).toMatchObject({ float_id: null, payee_account_no: '999888777' });
  });
});

/* chew, 16 Dec 2026: KENG hands claims in for others, most of them for one person, so they are paid by name. */
describe('a claim paid to a colleague by name, to the account saved for them', () => {
  const withPeople = () => {
    const sb = world();
    sb.tables.conts_staff = [['u-ops', 'Wei Wen', true], ['u-boss', 'William', true], ['u-hr', 'Mei Ling', true], ['u-none', 'No Account', true], ['u-left', 'Gone', false]]
      .map(([id, full_name, active]) => ({ id, full_name, active }));
    sb.tables.staff_bank_details.push(...[['u-boss', 'LIM WEI LIANG'], ['u-ops', 'Wei Wen'], ['u-left', 'Gone']]
      .map(([user_id, account_name], i) => ({ company_id: CO, user_id, bank_name: 'Maybank', account_no: `11112222${i}${i}`, account_name })));
    sb.tables.conts_employee_bank.push({ user_id: 'u-hr', bank_name: 'CIMB Bank', bank_account: '8000-111-222' });
    return sb;
  };
  const byName = (sb: ReturnType<typeof world>, staff: Staff, payeeUserId: string, over: Record<string, unknown> = {}) => handIn(appFor(sb, staff), { payBack: 'finance', payeeUserId, ...over });

  test('the list: active staff with a saved account but not the person, by name, with no account number in it', async () => {
    const body = await (await get(appFor(withPeople(), OPS), '/payees')).text();
    expect(JSON.parse(body)).toEqual({ payees: [{ userId: 'u-hr', name: 'Mei Ling', accountName: null }, { userId: 'u-boss', name: 'William', accountName: 'LIM WEI LIANG' }] });
    expect(body).not.toMatch(/1111|8000/);
    expect(await (await get(appFor(withPeople(), TECH), '/payees')).json()).toEqual({ payees: [] });
  });

  test("the claim keeps their saved account: finance's record, else HR's with the person's own name", async () => {
    const sb = withPeople();
    expect(await (await byName(sb, OPS, 'u-boss')).json()).toMatchObject({ route: 'finance' });
    expect((await byName(sb, OPS, 'u-hr')).status).toBe(201);
    expect(sb.tables.staff_receipts.map(r => [r.submitter_user_id, r.float_id, r.payee_bank_name, r.payee_account_no, r.payee_account_name])).toEqual([
      ['u-ops', null, 'Maybank', '1111222200', 'LIM WEI LIANG'], ['u-ops', null, 'CIMB Bank', '8000111222', 'Mei Ling']]);
  });

  test('refused: nothing saved, no longer active, not on the list, or asked for by a field worker', async () => {
    const sb = withPeople();
    const typed = { bank: { bankName: 'Maybank', accountNo: '1234567890', accountName: 'AH WAI' } };
    for (const who of ['u-none', 'u-left', 'u-nobody']) expect((await byName(sb, OPS, who, typed)).status).toBe(422);
    expect((await byName(sb, TECH, 'u-boss', typed)).status).toBe(422);
    expect(sb.tables.staff_receipts).toHaveLength(0);
  });

  test('my own list shows the account by its last four digits', async () => {
    const sb = withPeople();
    await byName(sb, OPS, 'u-boss');
    const mine = await (await get(appFor(sb, OPS), '/receipts?month=2026-10')).text();
    expect(JSON.parse(mine).receipts[0].bank).toEqual({ bankName: 'Maybank', accountNo: '•••• 2200', accountName: 'LIM WEI LIANG' });
    expect(mine).not.toContain('1111222200');
  });
});

describe('Claim to Me against a PO (chew, 2 Dec 2026: the same as Direct pay)', () => {
  const poWorld = () => {
    const sb = world();
    sb.tables.purchase_orders = [
      { id: 'PO1', company_id: CO, supplier_id: 'S1', po_number: 'TC-PO-2612-006', status: 'SUBMITTED', total_sen: 4500, project_id: 7 },
      { id: 'PO9', company_id: 2, supplier_id: 'S9', po_number: 'XX-PO-0001', status: 'SUBMITTED', total_sen: 100, project_id: null },
    ];
    sb.tables.suppliers.push({ id: 'S9', company_id: 2, code: '400-Z001', name: 'NOT OURS', control_account: null });
    return sb;
  };
  const LINE = [{ amountSen: 4500, description: 'Aircond' }];

  test('P1: an office claim keeps the PO and its supplier; the supplier is the shop when none is typed, and the PO\'s project fills a line that names none', async () => {
    const sb = poWorld();
    const res = await handIn(appFor(sb, OPS), { purchaseOrderId: 'PO1', lines: LINE });
    expect(res.status).toBe(201);
    /* The money still goes back to the person who paid: Wei Wen's department keeps no float, so finance. */
    expect(await res.json()).toMatchObject({ route: 'finance' });
    expect(sb.tables.staff_receipts[0]).toMatchObject({ purchase_order_id: 'PO1', supplier_id: 'S1', vendor_name: 'ACE HARDWARE', submitter_user_id: 'u-ops' });
    expect(sb.tables.staff_receipt_lines[0]).toMatchObject({ project_id: 7, amount_sen: 4500 });
  });
  test('P2: a shop typed stays; a supplier picked without a PO is kept, and fills no project', async () => {
    const typed = poWorld();
    expect((await handIn(appFor(typed, OPS), { purchaseOrderId: 'PO1', vendorName: 'ACE HARDWARE (KL)', lines: LINE })).status).toBe(201);
    expect(typed.tables.staff_receipts[0].vendor_name).toBe('ACE HARDWARE (KL)');
    const sb = poWorld();
    expect((await handIn(appFor(sb, OPS), { supplierId: 'S1', lines: LINE })).status).toBe(201);
    expect(sb.tables.staff_receipts[0]).toMatchObject({ supplier_id: 'S1', vendor_name: 'ACE HARDWARE' });
    expect(sb.tables.staff_receipts[0].purchase_order_id ?? null).toBeNull();
    expect(sb.tables.staff_receipt_lines[0].project_id ?? null).toBeNull();
  });
  test('P3: another company\'s PO or supplier is refused; a field worker names neither; nothing is saved', async () => {
    const sb = poWorld();
    const office = appFor(sb, OPS);
    expect((await handIn(office, { purchaseOrderId: 'PO9', lines: LINE })).status).toBe(422);
    expect((await handIn(office, { purchaseOrderId: 'NOPE', lines: LINE })).status).toBe(422);
    expect((await handIn(office, { supplierId: 'S9', lines: LINE })).status).toBe(422);
    expect((await handIn(appFor(sb, TECH), { purchaseOrderId: 'PO1' })).status).toBe(422);
    expect((await handIn(appFor(sb, TECH), { supplierId: 'S1' })).status).toBe(422);
    expect(sb.tables.staff_receipts).toHaveLength(0);
  });
  test('P4: my claims and my requests show the PO number', async () => {
    const sb = poWorld();
    await handIn(appFor(sb, OPS), { purchaseOrderId: 'PO1', lines: LINE });
    const mine = ((await (await get(appFor(sb, OPS), '/receipts')).json()) as any).receipts[0];
    expect(mine).toMatchObject({ purchaseOrderId: 'PO1', supplierId: 'S1', poNumber: 'TC-PO-2612-006' });
    const asked = await post(appFor(sb, OPS, 'session'), '/requests', { type: 'PAYMENT', purchaseOrderId: 'PO1', amountSen: 1000, files: [PNG], lines: [{ amountSen: 1000, department: 'rental', accountCode: '601-0001' }] });
    expect(asked.status).toBe(201);
    const req = ((await (await get(appFor(sb, OPS), '/requests')).json()) as any).requests[0];
    expect(req).toMatchObject({ purchaseOrderId: 'PO1', poNumber: 'TC-PO-2612-006' });
    /* A claim with no PO says so. */
    const plain = world();
    await handIn(appFor(plain, OPS));
    expect(((await (await get(appFor(plain, OPS), '/receipts')).json()) as any).receipts[0]).toMatchObject({ purchaseOrderId: null, supplierId: null, poNumber: null });
  });
});

describe('several production orders on one claim (finance, 30 Dec 2026: a Grab trip is an order of its own)', () => {
  const ORDER = { company_id: CO, status: 'SUBMITTED', currency: 'MYR' };
  const tripsWorld = () => {
    const sb = world();
    sb.tables.projects!.push({ id: 8, company_id: CO, code: 'RN-2612-001', name: 'CEDAR', funding: 'internal', limit_pct_bp: null, budget_sen: 10_000 });
    sb.tables.production_orders = [
      { ...ORDER, id: 'T1', po_number: 'TC-PRO-2612-001', total_sen: 1_800, project_id: 7 },
      { ...ORDER, id: 'T2', po_number: 'TC-PRO-2612-002', total_sen: 5_000, project_id: null },
      { ...ORDER, id: 'DEAD', po_number: 'TC-PRO-2612-003', total_sen: 100, project_id: 7, status: 'CANCELLED' },
      { ...ORDER, id: 'THEIRS', company_id: 2, po_number: 'XX-PRO-1', total_sen: 100, project_id: null },
    ];
    const item = (id: string, order: string, line_no: number, name: string, sen: number) => ({ id, company_id: CO, production_order_id: order, line_no, item_code: 'GRAB', material_name: name, line_total_sen: sen });
    sb.tables.production_order_items = [item('A', 'T1', 1, 'Workshop to site', 1_800), item('B', 'T2', 1, 'Site to workshop', 3_000), item('C', 'T2', 2, 'Toll', 2_000), item('D', 'DEAD', 1, 'Trip', 100)];
    const at = (id: string, order: string, project: number) => ({ production_item_id: id, production_order_id: order, company_id: CO, project_id: project, project_from: 'line' });
    sb.tables.v_production_line_projects = [at('A', 'T1', 7), at('B', 'T2', 7), at('C', 'T2', 8), at('D', 'DEAD', 7)];
    return sb;
  };
  const TRIPS = [
    { productionOrderId: 'T1', projectId: 7, amountSen: 1_750 },
    { productionOrderId: 'T2', projectId: 7, amountSen: 3_000 }, { productionOrderId: 'T2', projectId: 8, amountSen: 2_000 },
  ];
  const opened = async (a: any, ids: string) => ((await (await get(a, `/production-orders?ids=${ids}`)).json()) as any).purchaseOrders;
  const send = (a: any, lines: unknown[], more: object = {}) => handIn(a, { amountSen: (lines as any[]).reduce((n, l) => n + l.amountSen, 0), lines, ...more });

  test('T1: the form opens each with its work, its projects and its amount; field staff see none', async () => {
    expect(await opened(appFor(tripsWorld(), OPS), 'T2,T1,THEIRS')).toEqual([
      { id: 'T1', poNumber: 'TC-PRO-2612-001', status: 'SUBMITTED', totalSen: 1_800, supplierName: 'Workshop to site', coveredBy: [], projects: [{ projectId: 7, label: expect.any(String), leftSen: 1_800 }] },
      { id: 'T2', poNumber: 'TC-PRO-2612-002', status: 'SUBMITTED', totalSen: 5_000, supplierName: 'Site to workshop and 1 more', coveredBy: [],
        projects: [{ projectId: 7, label: expect.any(String), leftSen: 3_000 }, { projectId: 8, label: 'RN-2612-001 · CEDAR', leftSen: 2_000 }] },
    ]);
    expect(await opened(appFor(tripsWorld(), TECH), 'T1')).toEqual([]);
    expect((await get(appFor(tripsWorld(), OPS), `/production-orders?ids=${Array.from({ length: 51 }, (_, i) => `P${i}`).join(',')}`)).status).toBe(422);
  });
  test('T2: one claim for all of them, each line naming its order, no supplier to pay, and the numbers on the claim', async () => {
    const sb = tripsWorld();
    const a = appFor(sb, OPS);
    expect((await send(a, TRIPS)).status).toBe(201);
    const claim = sb.tables.staff_receipts![0]!;
    expect([claim.amount_sen, claim.supplier_id ?? null, claim.purchase_order_id ?? null, claim.vendor_name ?? null]).toEqual([6_750, null, null, null]);
    expect(sb.tables.staff_receipt_lines!.map(l => [l.production_order_id, l.purchase_order_id, l.project_id, l.amount_sen, l.description])).toEqual([
      ['T1', null, 7, 1_750, 'TC-PRO-2612-001 · Workshop to site'],
      ['T2', null, 7, 3_000, 'TC-PRO-2612-002 · Site to workshop and 1 more'], ['T2', null, 8, 2_000, 'TC-PRO-2612-002 · Site to workshop and 1 more'],
    ]);
    expect(((await (await get(a, '/receipts')).json()) as any).receipts[0]).toMatchObject({ poNumber: null, productionNumber: 'TC-PRO-2612-001, TC-PRO-2612-002' });
  });
  test('T3: an order on a claim is not claimed again until that claim is turned down or withdrawn', async () => {
    const sb = tripsWorld();
    const a = appFor(sb, OPS);
    expect((await send(a, [TRIPS[0]])).status).toBe(201);
    const claim = sb.tables.staff_receipts![0]!;
    expect((await opened(a, 'T1'))[0]).toMatchObject({ coveredBy: [claim.receipt_no], projects: [{ leftSen: 0 }] });
    const again = await send(a, TRIPS);
    expect([again.status, ((await again.json()) as any).message]).toEqual([422, `TC-PRO-2612-001 is already on ${claim.receipt_no}. Remove it from this claim.`]);
    expect(sb.tables.staff_receipts).toHaveLength(1);
    for (const paid of ['CHECKED', 'PAID_BACK']) { claim.status = paid; expect((await send(a, [TRIPS[0]])).status).toBe(422); }
    claim.status = 'REJECTED';
    expect((await send(a, [TRIPS[0]])).status).toBe(201);
  });
  test('T4: refused: cancelled, another company\'s, a project it is not for, a line without one, mixed with a PO, field staff', async () => {
    const sb = tripsWorld();
    const status = async (lines: unknown[], more: object = {}, who = OPS) => (await send(appFor(sb, who), lines, more)).status;
    expect(await status([{ productionOrderId: 'DEAD', projectId: 7, amountSen: 100 }])).toBe(422);
    expect(await status([{ productionOrderId: 'THEIRS', projectId: null, amountSen: 100 }])).toBe(422);
    expect(await status([{ productionOrderId: 'T1', projectId: 8, amountSen: 100 }])).toBe(422);
    expect(await status([TRIPS[0], { amountSen: 50 }])).toBe(422);
    expect(await status([TRIPS[0], { purchaseOrderId: 'PO1', projectId: 7, amountSen: 50 }])).toBe(422);
    expect(await status([TRIPS[0]], { purchaseOrderId: 'PO1' })).toBe(422);
    expect(await status([TRIPS[0]], {}, TECH)).toBe(422);
    expect(sb.tables.staff_receipts).toHaveLength(0);
  });
});

describe('POs for several projects, and several POs on one claim (chew, 16 Dec 2026)', () => {
  const PO = { company_id: CO, status: 'SUBMITTED', currency: 'MYR' };
  const item = (id: string, po: string, line_no: number, sen: number, project: number | null = null) => ({ id, company_id: CO, purchase_order_id: po, line_no, line_total_sen: sen, project_id: project });
  const severalWorld = () => {
    const sb = world();
    sb.tables.projects!.push({ id: 8, company_id: CO, code: 'RN-2610-001', name: 'HARMONI', funding: 'internal', limit_pct_bp: null, budget_sen: 10_000 });
    sb.tables.suppliers!.push({ id: 'S2', company_id: CO, code: '400-L010', name: 'LALAMOVE', control_account: null });
    sb.tables.purchase_orders = [
      { ...PO, id: 'PANELS', supplier_id: 'S1', po_number: 'TC-PO-2612-094', total_sen: 10_000, project_id: 7 },
      { ...PO, id: 'TRIP', supplier_id: 'S2', po_number: 'TC-PO-2612-093', total_sen: 4_500, project_id: null },
      { ...PO, id: 'DEAD', supplier_id: 'S1', po_number: 'TC-PO-2612-001', total_sen: 100, project_id: 7, status: 'CANCELLED' },
      { ...PO, id: 'THEIRS', company_id: 2, supplier_id: 'S9', po_number: 'XX-PO-0001', total_sen: 100, project_id: null },
    ];
    sb.tables.purchase_order_items = [item('I1', 'PANELS', 1, 6_000), item('I2', 'PANELS', 2, 4_000, 8), item('I3', 'TRIP', 1, 4_500), item('I4', 'DEAD', 1, 100)];
    return sb;
  };
  const BOTH = [
    { purchaseOrderId: 'TRIP', projectId: null, amountSen: 4_500 },
    { purchaseOrderId: 'PANELS', projectId: 7, amountSen: 6_000 }, { purchaseOrderId: 'PANELS', projectId: 8, amountSen: 4_000 },
  ];
  const opened = async (a: Hono<any>, ids: string) => ((await (await get(a, `/purchase-orders?ids=${ids}`)).json()) as any).purchaseOrders;

  test('S1: the form opens with what is left on each PO for each of its projects', async () => {
    const pos = await opened(appFor(severalWorld(), OPS), 'PANELS,TRIP,THEIRS');
    expect(pos).toEqual([
      { id: 'TRIP', poNumber: 'TC-PO-2612-093', supplierId: 'S2', supplierName: 'LALAMOVE', status: 'SUBMITTED', totalSen: 4_500, coveredBy: [], projects: [{ projectId: null, label: null, leftSen: 4_500 }] },
      { id: 'PANELS', poNumber: 'TC-PO-2612-094', supplierId: 'S1', supplierName: 'ACE HARDWARE', status: 'SUBMITTED', totalSen: 10_000, coveredBy: [],
        projects: [{ projectId: 7, label: 'SHOWROOM', leftSen: 6_000 }, { projectId: 8, label: 'RN-2610-001 · HARMONI', leftSen: 4_000 }] },
    ]);
    expect(await opened(appFor(severalWorld(), TECH), 'PANELS')).toEqual([]);
    expect((await get(appFor(severalWorld(), OPS), `/purchase-orders?ids=${Array.from({ length: 51 }, (_, i) => `P${i}`).join(',')}`)).status).toBe(422);
  });
  test('S2: one claim for both: a line per PO and project, each naming its PO, and nothing left on them after', async () => {
    const sb = severalWorld();
    const a = appFor(sb, OPS);
    expect((await handIn(a, { amountSen: 14_500, lines: BOTH })).status).toBe(201);
    const claim = sb.tables.staff_receipts![0]!;
    expect(claim).toMatchObject({ amount_sen: 14_500, vendor_name: 'LALAMOVE, ACE HARDWARE' });
    expect([claim.purchase_order_id ?? null, claim.supplier_id ?? null]).toEqual([null, null]);
    expect(sb.tables.staff_receipt_lines!.map(l => [l.purchase_order_id, l.project_id, l.amount_sen, l.description])).toEqual([
      ['TRIP', null, 4_500, 'TC-PO-2612-093 · LALAMOVE'], ['PANELS', 7, 6_000, 'TC-PO-2612-094 · ACE HARDWARE'], ['PANELS', 8, 4_000, 'TC-PO-2612-094 · ACE HARDWARE'],
    ]);
    expect(((await (await get(a, '/receipts')).json()) as any).receipts[0]).toMatchObject({ poNumber: 'TC-PO-2612-093, TC-PO-2612-094', purchaseOrderId: null });
    expect((await opened(a, 'PANELS,TRIP')).map((p: any) => [p.coveredBy, p.projects.map((x: any) => x.leftSen)])).toEqual([[[claim.receipt_no], [0]], [[claim.receipt_no], [0, 0]]]);
  });
  test('S3: ticked alone, a PO is the claim\'s own, as when it is picked on the form', async () => {
    const sb = severalWorld();
    expect((await handIn(appFor(sb, OPS), { amountSen: 10_000, lines: BOTH.slice(1) })).status).toBe(201);
    expect(sb.tables.staff_receipts![0]).toMatchObject({ purchase_order_id: 'PANELS', supplier_id: 'S1', vendor_name: 'ACE HARDWARE' });
    expect(sb.tables.staff_receipt_lines!.map(l => [l.purchase_order_id, l.project_id, l.amount_sen])).toEqual([[null, 7, 6_000], [null, 8, 4_000]]);
  });
  test('S4: what a payment request already asks for is not left to claim', async () => {
    const sb = severalWorld();
    sb.tables.payment_requests!.push(
      { id: 'Q1', company_id: CO, request_no: 'PRQ-2612-001', purchase_order_id: 'PANELS', amount_sen: 5_000, status: 'PAID' },
      { id: 'Q2', company_id: CO, request_no: 'PRQ-2612-002', purchase_order_id: 'PANELS', amount_sen: 5_000, status: 'REJECTED' },
    );
    const [po] = await opened(appFor(sb, OPS), 'PANELS');
    expect([po.coveredBy, po.projects.map((x: any) => x.leftSen)]).toEqual([['PRQ-2612-001'], [3_000, 2_000]]);
  });
  test('S5: refused, and nothing saved: a cancelled PO, another company\'s, a project it does not buy for, a line with no PO, a field worker', async () => {
    const sb = severalWorld();
    const tryIt = async (lines: unknown[], over: Record<string, unknown> = {}, who = OPS) => (await handIn(appFor(sb, who), { amountSen: 100, lines, ...over })).status;
    expect(await tryIt([{ purchaseOrderId: 'DEAD', projectId: 7, amountSen: 100 }])).toBe(422);
    expect(await tryIt([{ purchaseOrderId: 'THEIRS', projectId: null, amountSen: 100 }])).toBe(422);
    expect(await tryIt([{ purchaseOrderId: 'TRIP', projectId: 7, amountSen: 100 }])).toBe(422);
    expect(await tryIt([{ purchaseOrderId: 'TRIP', projectId: null, amountSen: 50 }, { amountSen: 50 }])).toBe(422);
    expect(await tryIt([{ purchaseOrderId: 'TRIP', projectId: null, amountSen: 100 }], { purchaseOrderId: 'TRIP' })).toBe(422);
    expect(await tryIt([{ purchaseOrderId: 'TRIP', projectId: null, amountSen: 100 }], {}, TECH)).toBe(422);
    expect(sb.tables.staff_receipts).toHaveLength(0);
  });
  test('S6: a claim or a request that names one PO for two projects is split over them; a line that names its project, or a unit, stays', async () => {
    const sb = severalWorld();
    const a = appFor(sb, OPS, 'session');
    expect((await handIn(a, { purchaseOrderId: 'PANELS', amountSen: 5_001, lines: [{ amountSen: 5_001, description: 'Panels' }] })).status).toBe(201);
    expect(sb.tables.staff_receipt_lines!.map(l => [l.project_id, l.amount_sen, l.description])).toEqual([[7, 3_001, 'Panels'], [8, 2_000, 'Panels']]);
    expect((await post(a, '/requests', { type: 'PAYMENT', purchaseOrderId: 'PANELS', amountSen: 1_700, files: [PNG], lines: [
      { amountSen: 1_000, department: 'shared' }, { amountSen: 500, department: 'shared', projectId: 8 }, { amountSen: 200, department: 'rental', unitId: 'UNIT-A01' },
    ] })).status).toBe(201);
    expect(sb.tables.payment_request_lines!.map(l => [l.project_id, l.unit_id, l.amount_sen])).toEqual([[7, null, 600], [8, null, 400], [8, null, 500], [null, 'UNIT-A01', 200]]);
  });
  test('S7: up to twenty receipts on one claim', async () => {
    const a = appFor(severalWorld(), OPS);
    expect((await handIn(a, { files: Array.from({ length: 20 }, () => PNG) })).status).toBe(201);
    expect((await handIn(a, { files: Array.from({ length: 21 }, () => PNG) })).status).toBe(422);
  });
});

describe('payment requests', () => {
  const ask = (a: Hono<any>, over: Record<string, unknown> = {}) => post(a, '/requests', { type: 'PAYMENT', supplierId: 'S1', amountSen: 5000, files: [PNG], lines: [{ amountSen: 5000, department: 'rental', accountCode: '601-0001' }], ...over });
  const realCreate = claimsDeps.createVoucher;
  afterEach(() => { claimsDeps.createVoucher = realCreate; });

  test('the bill\'s own number, date and items are kept with the request', async () => {
    const sb = world();
    await ask(appFor(sb, OPS, 'session'), { billNo: 'JY5041 PI', billDate: '2026-10-20', billItems: 'KPQ008 Sesame white' });
    expect(sb.tables.payment_requests[0]).toMatchObject({ bill_no: 'JY5041 PI', bill_no_key: 'JY5041PI', bill_date: '2026-10-20', bill_items: 'KPQ008 Sesame white' });
  });

  test('the requester reads the note and opens the files on their own request; nobody else opens them', async () => {
    const sb = world();
    const made = await (await ask(appFor(sb, OPS, 'session'), { note: 'Pay before Friday' })).json() as { id: string };
    const fileId = sb.tables.payment_request_files[0].id;
    const mine = ((await (await get(appFor(sb, OPS), '/requests')).json()) as any).requests[0];
    expect(mine).toMatchObject({ note: 'Pay before Friday', files: [{ id: fileId, fileName: 'r.png', mime: 'image/png' }] });
    expect((await get(appFor(sb, OPS), `/requests/${made.id}/files/${fileId}`)).status).toBe(200);
    expect((await get(appFor(sb, TECH), `/requests/${made.id}/files/${fileId}`)).status).toBe(404);
  });
  test("finance's payment proof shows once the voucher is posted, never from a draft (walk W5-7, 26 Dec 2026)", async () => {
    const sb = world();
    const made = await (await ask(appFor(sb, OPS, 'session'))).json() as { id: string };
    sb.tables.payment_vouchers.push({ id: 'PV1', company_id: CO, pv_number: 'TC-Draft-2612-001', status: 'DRAFT', payment_request_id: made.id, submitted_at: null });
    sb.tables.acc_pv_files = [{ id: 'PVF1', company_id: CO, pv_id: 'PV1', file_name: 'bank-slip.png', mime: 'image/png', file_key: 'pv-files/1/PV1/slip.png', sort_no: 1, created_at: '2026-12-26T02:00:00Z' }];
    await env.SLIPS.put('pv-files/1/PV1/slip.png', new TextEncoder().encode('png-bytes').buffer as ArrayBuffer);
    const proof = async () => ((await (await get(appFor(sb, OPS), `/requests/${made.id}/paid-files`)).json()) as { files: Array<{ id: string; pvNumber: string }> }).files;
    expect(await proof()).toEqual([]);
    expect((await get(appFor(sb, OPS), `/requests/${made.id}/paid-files/PVF1`)).status).toBe(404);
    sb.tables.payment_vouchers[0] = { ...sb.tables.payment_vouchers[0], pv_number: 'TC-PV-2612-001', status: 'POSTED' };
    expect(await proof()).toMatchObject([{ id: 'PVF1', pvNumber: 'TC-PV-2612-001' }]);
    expect((await get(appFor(sb, OPS), `/requests/${made.id}/paid-files/PVF1`)).status).toBe(200);
    expect(proofVouchers([{ status: 'DRAFT' }, { status: 'POSTED' }, { status: 'CANCELLED' }])).toEqual([{ status: 'POSTED' }]);
  });
  test("a voucher paying two people's requests shows each of them finance's proof, never the other's papers (QC of W5-7)", async () => {
    const sb = world();
    const made = await (await ask(appFor(sb, OPS, 'session'))).json() as { id: string };
    // A second asker's request, paid on the same voucher by one of its lines, with a paper of its own.
    sb.tables.payment_requests.push({ ...sb.tables.payment_requests[0], id: 'REQ-B', request_no: 'PRQ-2612-099', requester_user_id: 'u-someone-else' });
    sb.tables.payment_request_files.push({ id: 'PRF-B', request_id: 'REQ-B', r2_key: 'requests/b.pdf', file_name: 'their-bill.pdf', mime: 'application/pdf' });
    const ownPaper = sb.tables.payment_request_files.find((f) => f.request_id === made.id) as { file_name: string; mime: string };
    sb.tables.payment_vouchers.push({ id: 'PV1', company_id: CO, pv_number: 'TC-PV-2612-001', status: 'POSTED', payment_request_id: made.id, submitted_at: null });
    sb.tables.payment_voucher_lines = [
      { id: 'L1', pv_id: 'PV1', company_id: CO, payment_request_id: made.id, staff_receipt_id: null, amount_sen: 100 },
      { id: 'L2', pv_id: 'PV1', company_id: CO, payment_request_id: 'REQ-B', staff_receipt_id: null, amount_sen: 100 },
    ];
    sb.tables.acc_pv_files = [
      { id: 'PVF1', company_id: CO, pv_id: 'PV1', file_name: 'bank-slip.png', mime: 'image/png', file_key: 'pv-files/1/PV1/slip.png', sort_no: 1, created_at: '2026-12-26T02:00:00Z' },
      { id: 'PVF2', company_id: CO, pv_id: 'PV1', file_name: ownPaper.file_name, mime: ownPaper.mime, file_key: 'pv-files/1/PV1/own.png', sort_no: 2, created_at: '2026-12-26T02:00:00Z' },
      { id: 'PVF3', company_id: CO, pv_id: 'PV1', file_name: 'their-bill.pdf', mime: 'application/pdf', file_key: 'pv-files/1/PV1/theirs.pdf', sort_no: 3, created_at: '2026-12-26T02:00:00Z' },
    ];
    for (const k of ['slip.png', 'own.png', 'theirs.pdf']) await env.SLIPS.put(`pv-files/1/PV1/${k}`, new TextEncoder().encode(k).buffer as ArrayBuffer);
    const proof = ((await (await get(appFor(sb, OPS), `/requests/${made.id}/paid-files`)).json()) as { files: Array<{ id: string }> }).files;
    expect(proof.map((f) => f.id)).toEqual(['PVF1']);
    expect((await get(appFor(sb, OPS), `/requests/${made.id}/paid-files/PVF3`)).status).toBe(404);
    expect((await get(appFor(sb, OPS), `/requests/${made.id}/paid-files/PVF1`)).status).toBe(200);
  });
  test('a deposit names a supplier; a PO fills it', async () => {
    const sb = world();
    const a = appFor(sb, OPS, 'session');
    expect((await ask(a, { type: 'DEPOSIT', supplierId: undefined, payeeName: 'Someone' })).status).toBe(422);
    expect((await ask(a, { supplierId: undefined, purchaseOrderId: 'PO1' })).status).toBe(201);
    expect(sb.tables.payment_requests[0]).toMatchObject({ supplier_id: 'S1', payee_name: 'ACE HARDWARE', payee_to_check: false, status: 'SUBMITTED' });
  });
  test("a supplier picked lists its own POs; nothing typed and no supplier lists none (chew, 25 Nov 2026)", async () => {
    const sb = world();
    sb.tables.purchase_orders = [
      { id: 'PO1', company_id: CO, supplier_id: 'S1', po_number: 'TC-PO-2611-001', status: 'SUBMITTED', total_sen: 10000, project_id: null },
      { id: 'PO2', company_id: CO, supplier_id: 'S2', po_number: 'TC-PO-2611-002', status: 'SUBMITTED', total_sen: 20000, project_id: null },
      { id: 'PO3', company_id: CO, supplier_id: 'S1', po_number: 'TC-PO-2611-003', status: 'CANCELLED', total_sen: 30000, project_id: null },
    ];
    const a = appFor(sb, OPS);
    const ids = async (q: string) => ((await (await get(a, `/purchase-orders?${q}`)).json()) as { purchaseOrders: { id: string }[] }).purchaseOrders.map(p => p.id);
    expect(await ids('supplierId=S1')).toEqual(['PO1']);
    expect(await ids('q=2611&supplierId=S2')).toEqual(['PO2']);
    expect(await ids('q=2611')).toEqual(['PO2', 'PO1']);
    expect(await ids('')).toEqual([]);
  });
  test('a field worker asks finance to pay a supplier by name only: no list, no PO, no deposit (chew, 12 Nov 2026)', async () => {
    const sb = world();
    const a = appFor(sb, TECH);
    const byName = { supplierId: undefined, payeeName: 'KEDAI PAIP AH SENG', lines: [{ amountSen: 5000, department: 'rental', description: 'Pipe' }] };
    expect((await ask(a, byName)).status).toBe(201);
    expect(sb.tables.payment_requests[0]).toMatchObject({ supplier_id: null, payee_name: 'KEDAI PAIP AH SENG', type: 'PAYMENT', status: 'SUBMITTED' });
    expect((await ask(a, { ...byName, supplierId: 'S1' })).status).toBe(422);
    expect((await ask(a, { ...byName, purchaseOrderId: 'PO1' })).status).toBe(422);
    expect((await ask(a, { ...byName, type: 'DEPOSIT' })).status).toBe(422);
    expect((await ask(a, { ...byName, payeeName: ' ' })).status).toBe(422);
    expect(sb.tables.payment_requests).toHaveLength(1);
  });
  test("a field worker's request names its project; over the limit it is refused without the figures (chew, 20 Nov 2026)", async () => {
    const sb = world();
    const over = await ask(appFor(sb, TECH), { supplierId: undefined, payeeName: 'KEDAI PAIP AH SENG', amountSen: 20_000, lines: [{ amountSen: 20_000, department: 'rental', description: 'Pipe', projectId: 7 }] });
    expect(over.status).toBe(409);
    expect(JSON.stringify(await over.json())).not.toMatch(/leftSen|overSen|left of its limit/);
    expect(sb.tables.payment_requests).toHaveLength(0);
    const ok = await ask(appFor(sb, TECH), { supplierId: undefined, payeeName: 'KEDAI PAIP AH SENG', amountSen: 5000, lines: [{ amountSen: 5000, department: 'rental', description: 'Pipe', projectId: 7 }] });
    expect(ok.status).toBe(201);
    expect(sb.tables.payment_requests).toHaveLength(1);
  });
  test('a request sent again with the same id is found, not made twice; another person cannot take the id (final review)', async () => {
    const sb = world();
    const id = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    const byName = { id, supplierId: undefined, payeeName: 'KEDAI PAIP AH SENG', lines: [{ amountSen: 5000, department: 'rental', description: 'Pipe' }] };
    const first = await ask(appFor(sb, TECH), byName);
    expect(first.status).toBe(201);
    const made = await first.json() as { id: string; requestNo: string };
    expect(made.id).toBe(id);
    const again = await ask(appFor(sb, TECH), byName);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ id, requestNo: made.requestNo, renoReview: false });
    expect(sb.tables.payment_requests).toHaveLength(1);
    expect((await ask(appFor(sb, OPS), { ...byName, supplierId: 'S1' })).status).toBe(409);
    expect(sb.tables.payment_requests).toHaveLength(1);
  });
  test('over a project\'s limit it is refused', async () => {
    const a = appFor(world(), OPS, 'session');
    expect((await ask(a, { amountSen: 20_000, lines: [{ amountSen: 20_000, department: 'rental', accountCode: '601-0001', projectId: 7 }] })).status).toBe(409);
    expect((await ask(a, { amountSen: 8_000, lines: [{ amountSen: 8_000, department: 'rental', accountCode: '601-0001', projectId: 7 }] })).status).toBe(201);
  });
  test('withdrawn only before a voucher; a deposit is paid as a supplier payment; close frees the rest', async () => {
    const sb = world();
    const a = appFor(sb, OPS, 'session');
    const made = await (await ask(a, { type: 'DEPOSIT', amountSen: 8_000, lines: [{ amountSen: 8_000, department: 'rental', accountCode: '601-0001', projectId: 7 }] })).json() as { id: string };
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ reservedSen: 8_000 });
    let body: Record<string, unknown> = {};
    claimsDeps.createVoucher = async (_c, b) => { body = b; sb.tables.payment_vouchers.push({ id: 'PV1', company_id: CO, status: 'DRAFT' }); return { ok: true, id: 'PV1', pvNumber: 'HCDraft-2611-001' }; };
    const fin = new Hono<{ Variables: Record<string, unknown> }>();
    fin.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Chew', permissions_set: new Set([FULL_KEY]) }); await next(); });
    fin.post('/r/:id/voucher', requestVoucherHandler);
    fin.post('/r/:id/close', closeRequestHandler);
    expect((await post(fin, `/r/${made.id}/voucher`, { bankAccountCode: '310-0010', debitAccountCode: '601-0001' })).status).toBe(201);
    /* Make voucher is an ordinary voucher (chew, 16 Nov 2026): each line on the account finance chose, not the supplier's
       control; a deposit to be offset later goes through an AP invoice instead. */
    expect(body).toMatchObject({ purpose: 'OTHER', payeeName: 'ACE HARDWARE' });
    expect((body.lines as Array<{ debitAccountCode: string; amountSen: number }>)).toEqual([expect.objectContaining({ debitAccountCode: '601-0001', amountSen: 8_000 })]);
    expect(sb.tables.payment_vouchers[0].payment_request_id).toBe(made.id);
    expect((await post(a, `/requests/${made.id}/withdraw`, {})).status).toBe(409);
    /* Part paid by a 3,000 voucher, then closed: the rest is freed. */
    sb.tables.payment_vouchers[0].status = 'POSTED';
    sb.tables.payment_voucher_lines.push({ pv_id: 'PV1', company_id: CO, project_id: 7, amount_sen: 3_000, debit_account_code: '601-0001' });
    sb.tables.payment_requests[0].status = 'PART_PAID';
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ usedSen: 3_000, reservedSen: 5_000 });
    expect((await post(fin, `/r/${made.id}/close`, { reason: 'Supplier gave a discount' })).status).toBe(200);
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ usedSen: 3_000, reservedSen: 0 });
  });
});

describe('nothing paid twice, nothing half-saved', () => {
  const ask = (a: Hono<any>, over: Record<string, unknown> = {}) => post(a, '/requests', { type: 'PAYMENT', supplierId: 'S1', amountSen: 5000, files: [PNG], lines: [{ amountSen: 3000, department: 'rental', accountCode: '601-0001' }, { amountSen: 2000, department: 'shared', accountCode: '906-0000' }], ...over });
  const realCreate = claimsDeps.createVoucher;
  afterEach(() => { claimsDeps.createVoucher = realCreate; });
  const finance = (sb: ReturnType<typeof world>) => {
    const fin = new Hono<{ Variables: Record<string, unknown> }>();
    fin.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Chew', permissions_set: new Set([FULL_KEY]) }); await next(); });
    fin.post('/r/:id/voucher', requestVoucherHandler);
    return fin;
  };

  test('one draft at a time; a second voucher pays only what is still owed', async () => {
    const sb = world();
    const made = await (await ask(appFor(sb, OPS, 'session'))).json() as { id: string };
    const bodies: Array<Record<string, unknown>> = [];
    claimsDeps.createVoucher = async (_c, b) => { bodies.push(b); const id = `PV${bodies.length}`; sb.tables.payment_vouchers.push({ id, company_id: CO, status: 'DRAFT' }); return { ok: true, id, pvNumber: id }; };
    expect((await post(finance(sb), `/r/${made.id}/voucher`, { bankAccountCode: '310-0010', debitAccountCode: '601-0001' })).status).toBe(201);
    expect((await post(finance(sb), `/r/${made.id}/voucher`, { bankAccountCode: '310-0010', debitAccountCode: '601-0001' })).status).toBe(409);
    /* The first voucher posts 3,500 of the 5,000: the first line is paid, and 1,500 of the second is still owed. */
    sb.tables.payment_vouchers[0].status = 'POSTED';
    sb.tables.payment_voucher_lines.push({ pv_id: 'PV1', company_id: CO, amount_sen: 3_500, project_id: null, debit_account_code: '400-0000' });
    sb.tables.payment_requests[0].status = 'PART_PAID';
    expect((await post(finance(sb), `/r/${made.id}/voucher`, { bankAccountCode: '310-0010', debitAccountCode: '601-0001' })).status).toBe(201);
    expect((bodies[1].lines as Array<{ amountSen: number }>).map(l => l.amountSen)).toEqual([1_500]);
  });

  test('a request withdrawn while its voucher is made: the draft is dropped', async () => {
    const sb = world();
    const made = await (await ask(appFor(sb, OPS, 'session'))).json() as { id: string };
    claimsDeps.createVoucher = async () => { sb.tables.payment_vouchers.push({ id: 'PV1', company_id: CO, status: 'DRAFT' }); sb.tables.payment_requests[0].status = 'WITHDRAWN'; return { ok: true, id: 'PV1', pvNumber: 'PV1' }; };
    expect((await post(finance(sb), `/r/${made.id}/voucher`, { bankAccountCode: '310-0010', debitAccountCode: '601-0001' })).status).toBe(409);
    expect(sb.tables.payment_vouchers[0].status).toBe('CANCELLED');
  });

  test('a failed upload leaves no receipt, and a replaced receipt goes back to rejected', async () => {
    const sb = world();
    const first = await (await handIn(appFor(sb, TECH))).json() as { id: string };
    sb.tables.staff_receipts[0].status = 'REJECTED';
    const broken = { SLIPS: { put: async () => { throw new Error('R2 down'); }, get: async () => null, delete: async () => undefined } };
    const res = await appFor(sb, TECH).request('/receipts', { method: 'POST', body: JSON.stringify({ spendDate: '2026-10-03', amountSen: 4500, files: [PNG], replacesId: first.id }), headers: { 'content-type': 'application/json' } }, broken);
    expect(res.status).toBe(502);
    expect(sb.tables.staff_receipts).toHaveLength(1);
    expect(sb.tables.staff_receipts[0].status).toBe('REJECTED');
  });

  test('a project that is not the company\'s is refused', async () => {
    const sb = world();
    const a = appFor(sb, OPS, 'session');
    expect((await handIn(a, { lines: [{ amountSen: 4500, department: 'shared', projectId: 999 }] })).status).toBe(422);
  });

  /* One form (chew, 2 Nov 2026): staff choose no account, and a line's department is the person's, whatever is sent. */
  test('the department comes from the person and no account is kept, whatever the client sends', async () => {
    const sb = world();
    const conts: Staff = { ...OPS, userId: 'u-pm', departmentId: 'pm', side: 'conts' };
    expect((await handIn(appFor(sb, conts, 'session'), { lines: [{ amountSen: 4500, department: 'supply', accountCode: '601-0001' }] })).status).toBe(201);
    expect((await handIn(appFor(sb, OPS, 'session'), { lines: [{ amountSen: 4500, department: 'rental', accountCode: '310-0010' }] })).status).toBe(201);
    expect(sb.tables.staff_receipt_lines.map(l => [l.department, l.account_code])).toEqual([['rental', null], ['shared', null]]);
  });

  test('a job line is Rental even from a Dream Crafter person', async () => {
    const sb = world();
    const dc: Staff = { ...OPS, userId: 'u-dc', departmentId: 'reno', side: 'dream_crafter' };
    expect((await handIn(appFor(sb, dc, 'session'), { lines: [{ amountSen: 4500, maintenanceIssueId: 'M1', department: 'supply' }] })).status).toBe(201);
    expect(sb.tables.staff_receipt_lines[0]).toMatchObject({ department: 'rental', unit_id: 'UNIT-A01' });
  });

  test('a payment request keeps no account and takes the person\'s department', async () => {
    const sb = world();
    const r = await post(appFor(sb, OPS, 'session'), '/requests', { type: 'PAYMENT', payeeName: 'Plumber Lim', amountSen: 3_000, files: [PNG], lines: [{ amountSen: 3_000, department: 'rental', accountCode: '601-0001' }] });
    expect(r.status, await r.clone().text()).toBe(201);
    expect(sb.tables.payment_request_lines.map(l => [l.department, l.account_code])).toEqual([['shared', null]]);
  });

  test('suppliers: every one of the company\'s when nothing is typed, none of another company\'s', async () => {
    const sb = world();
    sb.tables.suppliers.push({ id: 'S2', company_id: CO, code: '400-B001', name: 'BEST PAINT' }, { id: 'S9', company_id: 9, code: '400-Z001', name: 'OTHER CO' });
    const body = await (await get(appFor(sb, OPS, 'session'), '/suppliers')).json() as { suppliers: Array<{ id: string }> };
    expect(body.suppliers.map(s => s.id)).toEqual(['S1', 'S2']);
  });
});

describe('a receipt sent again', () => {
  test('with the same id comes back as the same receipt, not a second one', async () => {
    const sb = world();
    const id = '0f7c2a1e-5b3d-4c8e-9a1f-2b3c4d5e6f70';
    const first = await handIn(appFor(sb, TECH), { id });
    expect(first.status).toBe(201);
    const again = await handIn(appFor(sb, TECH), { id });
    expect(again.status).toBe(200);
    expect(sb.tables.staff_receipts).toHaveLength(1);
    expect((await handIn(appFor(sb, CLEAN), { id })).status).toBe(409);
  });
});

/* SOP 1.1 (chew 4 Nov 2026): a staff document starts on a sub-department, and a request's voucher keeps it. */
describe('sub-departments on staff documents', () => {
  const withSubs = () => {
    const sb = world();
    Object.assign(sb.tables, { acc_sub_departments: [
      { id: 's-gen', company_id: CO, department: 'rental', name: 'Rental (general)', fixed_key: 'rental_general', staff_department_id: null, active: true, sort: 10 },
      { id: 's-mnt', company_id: CO, department: 'rental', name: 'Maintenance', fixed_key: null, staff_department_id: 'maint', active: true, sort: 20 },
      { id: 's-dc', company_id: CO, department: 'supply', name: 'Renovation (Dream Crafter)', fixed_key: 'dreamcrafter', staff_department_id: null, active: true, sort: 10 },
      { id: 's-co', company_id: CO, department: 'shared', name: 'Company', fixed_key: 'company', staff_department_id: 'ops', active: true, sort: 10 },
    ] });
    return sb;
  };
  const realCreate = claimsDeps.createVoucher;
  afterEach(() => { claimsDeps.createVoucher = realCreate; });

  test('a receipt from the Maintenance float with no job and no unit is Maintenance', async () => {
    const sb = withSubs();
    expect((await handIn(appFor(sb, KEEPER), { lines: [{ amountSen: 4500 }] })).status).toBe(201);
    expect(sb.tables.staff_receipt_lines[0]).toMatchObject({ department: 'rental', sub_department_id: 's-mnt', unit_id: null });
  });

  test("a request's voucher line keeps the request line's sub-department", async () => {
    const sb = withSubs();
    const a = appFor(sb, OPS, 'session');
    const made = await (await post(a, '/requests', { type: 'PAYMENT', supplierId: 'S1', amountSen: 3_000, files: [PNG], lines: [{ amountSen: 3_000 }] })).json() as { id: string };
    expect(sb.tables.payment_request_lines[0]).toMatchObject({ department: 'shared', sub_department_id: 's-co' });
    claimsDeps.createVoucher = async () => {
      sb.tables.payment_vouchers.push({ id: 'PV1', company_id: CO, status: 'DRAFT' });
      sb.tables.payment_voucher_lines.push({ id: 'PVL1', pv_id: 'PV1', company_id: CO, line_no: 1, department: 'shared', amount_sen: 3_000, debit_account_code: '601-0001' });
      return { ok: true, id: 'PV1', pvNumber: 'HCDraft-2611-002' };
    };
    sb.tables.payment_request_lines[0].account_code = '601-0001';
    const fin = new Hono<{ Variables: Record<string, unknown> }>();
    fin.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Chew', permissions_set: new Set([FULL_KEY]) }); await next(); });
    fin.post('/r/:id/voucher', requestVoucherHandler);
    const r = await post(fin, `/r/${made.id}/voucher`, { bankAccountCode: '310-0010', debitAccountCode: '601-0001' });
    expect(r.status, await r.clone().text()).toBe(201);
    expect(sb.tables.payment_voucher_lines[0]).toMatchObject({ sub_department_id: 's-co' });
  });
});

/* Reading the paper (Houzs payment-request-bill.ts, TODO item 19): a receipt gives amount, date and shop; the bill on a
   Direct pay request also gives the due date, what it is for and the supplier on the list it names. The AI service is a
   stub here: no real call is made. */
describe('reading a receipt or a request bill', () => {
  /* The bill's own number comes back for the already-booked check (finance, 18 Dec 2026). */
  const modelSays = (json: Record<string, unknown>) => vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({
    model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 5 },
    content: [{ type: 'text', text: JSON.stringify(json) }],
  }), { status: 200 }));
  const keyed = { ...env, ANTHROPIC_API_KEY: 'k', DATABASE_URL: '' };
  const read = (a: Hono<any>, body: unknown) => a.request('/extract', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, keyed);
  afterEach(() => { vi.unstubAllGlobals(); });

  test('a receipt: amount, date and shop only', async () => {
    vi.stubGlobal('fetch', modelSays({ vendorName: 'ACE HARDWARE SDN BHD', totalRm: 45, invoiceDate: '2026-11-02', invoiceNumber: 'CS-0042', summary: 'Tap washers' }));
    const r = await read(appFor(world(), OPS), { files: [PNG] });
    expect(await r.json()).toEqual({ amountSen: 4500, date: '2026-11-02', vendorName: 'ACE HARDWARE SDN BHD', invoiceNumber: 'CS-0042', items: 'Tap washers' });
  });

  test('a request bill: due date, what it is for and the matched supplier come back too', async () => {
    const f = modelSays({ vendorName: 'ACE HARDWARE SDN BHD', totalRm: 1200.5, invoiceDate: '2026-11-02', dueDate: '2026-12-02', documentKind: 'invoice', summary: 'Door hinges, Skyline A-01' });
    vi.stubGlobal('fetch', f);
    const r = await read(appFor(world(), OPS), { kind: 'request', files: [PNG] });
    expect(await r.json()).toEqual({
      amountSen: 120050, date: '2026-11-02', vendorName: 'ACE HARDWARE SDN BHD', invoiceNumber: null, items: 'Door hinges, Skyline A-01', dueDate: '2026-12-02',
      summary: 'Door hinges, Skyline A-01', documentKind: 'invoice', supplier: { id: 'S1', code: '400-A001', name: 'ACE HARDWARE' },
    });
    expect(JSON.parse(String(f.mock.calls[0]![1]!.body)).model).toBe('claude-sonnet-5-5');
  });

  test('a supplier not on the list is no match; a field worker is never matched to the list', async () => {
    vi.stubGlobal('fetch', modelSays({ vendorName: 'UNKNOWN TRADING', totalRm: 10 }));
    expect(await (await read(appFor(world(), OPS), { kind: 'request', files: [PNG] })).json()).toMatchObject({ supplier: null });
    vi.stubGlobal('fetch', modelSays({ vendorName: 'ACE HARDWARE', totalRm: 10 }));
    expect(await (await read(appFor(world(), TECH), { kind: 'request', files: [PNG] })).json()).toMatchObject({ supplier: null });
  });

  test('an unreadable answer says so; no key says reading is not set up', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"content":[{"type":"text","text":"a cat"}]}', { status: 200 })));
    expect(await (await read(appFor(world(), OPS), { kind: 'request', files: [PNG] })).json()).toMatchObject({ unreadable: true, amountSen: null });
    const noKey = await appFor(world(), OPS).request('/extract', { method: 'POST', body: JSON.stringify({ files: [PNG] }), headers: { 'content-type': 'application/json' } }, env);
    expect(noKey.status).toBe(503);
  });
});

describe('a withdrawn or rejected request is changed and sent again, keeping its number (chew, 13 Nov 2026: "just change it and submit again")', () => {
  const PDF = { name: 'quote.pdf', mime: 'application/pdf', dataBase64: btoa('%PDF-1.4 quote') };
  const ask = (a: Hono<any>, over: Record<string, unknown> = {}) => post(a, '/requests', { type: 'PAYMENT', supplierId: 'S1', amountSen: 5000, files: [PNG], lines: [{ amountSen: 5000, department: 'rental', accountCode: '601-0001' }], ...over });
  const again = (a: Hono<any>, id: string, over: Record<string, unknown> = {}) => post(a, `/requests/${id}/resubmit`, { type: 'PAYMENT', supplierId: 'S1', amountSen: 6000, lines: [{ amountSen: 6000, department: 'rental', description: 'Corrected' }], ...over });
  const reject = async (sb: ReturnType<typeof world>, id: string, reason: string) => {
    const fin = new Hono<{ Variables: Record<string, unknown> }>();
    fin.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Chew', permissions_set: new Set([EDIT_KEY, FULL_KEY]) }); await next(); });
    fin.post('/r/:id/reject', rejectRequestHandler);
    return post(fin, `/r/${id}/reject`, { reason });
  };
  const made = async (sb: ReturnType<typeof world>, over: Record<string, unknown> = {}) => (await (await ask(appFor(sb, OPS, 'session'), over)).json()) as { id: string; requestNo: string };
  const fileIds = (sb: ReturnType<typeof world>) => sb.tables.payment_request_files.map((f: any) => f.id as string);

  test('withdrawn, changed and sent again: the same request and number, with the new amount and lines, back with finance', async () => {
    const sb = world();
    const a = appFor(sb, OPS, 'session');
    const first = await made(sb);
    expect((await post(a, `/requests/${first.id}/withdraw`, {})).status).toBe(200);
    const keep = fileIds(sb);
    const res = await again(a, first.id, { keepFileIds: keep });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: first.id, requestNo: first.requestNo, renoReview: false });
    expect(sb.tables.payment_requests).toHaveLength(1);
    expect(sb.tables.payment_requests[0]).toMatchObject({ id: first.id, request_no: first.requestNo, status: 'SUBMITTED', amount_sen: 6000 });
    expect(sb.tables.payment_request_lines).toHaveLength(1);
    expect(sb.tables.payment_request_lines[0]).toMatchObject({ request_id: first.id, amount_sen: 6000, description: 'Corrected' });
    expect(fileIds(sb)).toEqual(keep);
  });

  test('rejected by finance, then sent again: finance still sees why it was rejected', async () => {
    const sb = world();
    const first = await made(sb);
    expect((await reject(sb, first.id, 'Wrong amount on the invoice')).status).toBe(200);
    const res = await again(appFor(sb, OPS, 'session'), first.id, { keepFileIds: fileIds(sb) });
    expect(res.status).toBe(200);
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'SUBMITTED', reason: 'Wrong amount on the invoice', decided_by: 'Chew' });
  });

  test('files: the ones kept stay, the others go, new ones are added; at least one is needed', async () => {
    const sb = world();
    const a = appFor(sb, OPS, 'session');
    const first = await made(sb);
    await post(a, `/requests/${first.id}/withdraw`, {});
    const old = sb.tables.payment_request_files[0];
    expect((await again(a, first.id, { keepFileIds: [] })).status).toBe(422);
    expect(sb.tables.payment_requests[0].status).toBe('WITHDRAWN');
    expect((await again(a, first.id, { keepFileIds: [], files: [PDF] })).status).toBe(200);
    expect(sb.tables.payment_request_files).toHaveLength(1);
    expect(sb.tables.payment_request_files[0]).toMatchObject({ request_id: first.id, file_name: 'quote.pdf', mime: 'application/pdf' });
    expect(env.SLIPS.m.has(old.r2_key)).toBe(false);
  });

  test('only the person who asked, while finance has not paid it: waiting, withdrawn or rejected', async () => {
    const sb = world();
    const first = await made(sb);
    const keepFileIds = fileIds(sb);
    /* Still waiting: changed in one step and back with finance (staff, 24 Dec 2026). */
    expect((await again(appFor(sb, OPS, 'session'), first.id, { keepFileIds })).status).toBe(200);
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'SUBMITTED' });
    await post(appFor(sb, OPS, 'session'), `/requests/${first.id}/withdraw`, {});
    expect((await again(appFor(sb, TECH), first.id, { supplierId: undefined, payeeName: 'X', keepFileIds })).status).toBe(404);
    sb.tables.payment_requests[0].status = 'PAID';
    expect((await again(appFor(sb, OPS, 'session'), first.id, { keepFileIds })).status).toBe(409);
  });

  test('a waiting request finance has a voucher for is not changed: refused, and it stays with finance as it was', async () => {
    const sb = world();
    const first = await made(sb, { amountSen: 8_000, lines: [{ amountSen: 8_000, department: 'rental', accountCode: '601-0001' }] });
    sb.tables.payment_vouchers.push({ id: 'PV9', company_id: CO, status: 'DRAFT', pv_number: 'PV-9', payment_request_id: first.id });
    const keepFileIds = fileIds(sb);
    expect((await again(appFor(sb, OPS, 'session'), first.id, { amountSen: 5_000, lines: [{ amountSen: 5_000, department: 'rental', accountCode: '601-0001' }], keepFileIds })).status).toBe(409);
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'SUBMITTED', amount_sen: 8_000 });
  });

  test("checked as a new request is: over a project's limit it is refused and stays withdrawn", async () => {
    const sb = world();
    const a = appFor(sb, OPS, 'session');
    const first = await made(sb, { amountSen: 8_000, lines: [{ amountSen: 8_000, department: 'rental', accountCode: '601-0001', projectId: 7 }] });
    await post(a, `/requests/${first.id}/withdraw`, {});
    const keepFileIds = fileIds(sb);
    expect((await again(a, first.id, { amountSen: 20_000, lines: [{ amountSen: 20_000, department: 'rental', accountCode: '601-0001', projectId: 7 }], keepFileIds })).status).toBe(409);
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'WITHDRAWN', amount_sen: 8_000 });
    expect((await again(a, first.id, { amountSen: 7_000, lines: [{ amountSen: 7_000, department: 'rental', accountCode: '601-0001', projectId: 7 }], keepFileIds })).status).toBe(200);
    expect(await projectLimit(sb, CO, 7)).toMatchObject({ reservedSen: 7_000 });
  });

  test('sent again from two tabs at once: one goes, the other is told and changes nothing (review, 13 Nov 2026)', async () => {
    const sb = world();
    const first = await made(sb);
    await post(appFor(sb, OPS, 'session'), `/requests/${first.id}/withdraw`, {});
    sb.tables.payment_requests[0].updated_at = '2026-11-13T01:00:00.000Z'; /* the database's default; the fake has none */
    const keep = fileIds(sb);
    const tabs = () => { const a = new Hono<{ Variables: Record<string, unknown> }>(); a.use('*', async (c, next) => { c.set('supabase', asCopies(sb)); c.set('companyId', CO); c.set('staff', OPS); await next(); }); a.route('/', myClaimsRouter('session')); return a; };
    const [ra, rb] = await Promise.all([
      again(tabs(), first.id, { amountSen: 6000, lines: [{ amountSen: 6000, department: 'rental', description: 'A' }], keepFileIds: keep }),
      again(tabs(), first.id, { amountSen: 9000, lines: [{ amountSen: 4000, department: 'rental', description: 'B1' }, { amountSen: 5000, department: 'rental', description: 'B2' }], keepFileIds: [], files: [PDF] }),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const won = ra.status === 200 ? 6000 : 9000;
    expect(sb.tables.payment_requests[0]).toMatchObject({ status: 'SUBMITTED', amount_sen: won });
    expect(sb.tables.payment_request_lines.reduce((n: number, l: any) => n + Number(l.amount_sen), 0)).toBe(won);
    expect(sb.tables.payment_request_files).toHaveLength(1);
  });

  test('a phone retry with the same id is recognised before anything is checked again (review, 13 Nov 2026)', async () => {
    const sb = world();
    const id = '11111111-2222-4333-8444-555555555555';
    const body = { id, type: 'PAYMENT', payeeName: 'KEDAI PAIP AH SENG', amountSen: 3000, lines: [{ maintenanceIssueId: 'M1', amountSen: 3000 }], files: [PNG] };
    expect((await post(appFor(sb, TECH), '/requests', body)).status).toBe(201);
    sb.tables.conts_maintenance_jobs[0].state = 'resolved';
    const retry = await post(appFor(sb, TECH), '/requests', body);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ id });
    expect(sb.tables.payment_requests).toHaveLength(1);
  });

  test('a utility bill request is fixed and sent again from Utility bills, not here', async () => {
    const sb = world();
    sb.tables.payment_requests.push({ id: 'R-UTIL', company_id: CO, request_no: 'PRQ-2611-0009', type: 'PAYMENT', requester_user_id: 'u-ops', supplier_id: null, payee_name: 'TNB', payee_to_check: true,
      purchase_order_id: null, wanted_on: null, owes_formal_invoice: false, note: null, amount_sen: 5000, status: 'WITHDRAWN', source_key: 'utility:bills-abc:TNB', created_at: '2026-11-01T02:00:00Z' });
    const res = await again(appFor(sb, OPS, 'session'), 'R-UTIL', { supplierId: undefined, payeeName: 'TNB', files: [PNG] });
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).toMatch(/Utility bills/);
    /* My claims says so before anyone tries: a request made from bills is marked. */
    await made(sb);
    for (const r of sb.tables.payment_requests) r.created_at ??= '2026-11-02T02:00:00Z'; /* the database's default; the fake has none */
    const mine = ((await (await get(appFor(sb, OPS), '/requests')).json()) as any).requests as Array<{ id: string; fromBills: boolean }>;
    expect(mine.find(r => r.id === 'R-UTIL')?.fromBills).toBe(true);
    expect(mine.find(r => r.id !== 'R-UTIL')?.fromBills).toBe(false);
  });
});

describe('the waiting count on the Payment requests menu', () => {
  test('requests still submitted and finance-paid claims handed in or checked; field staff get 0', async () => {
    const sb = world();
    sb.tables.payment_requests.push(
      { id: 'R1', company_id: CO, status: 'SUBMITTED' }, { id: 'R2', company_id: CO, status: 'PAID' },
      { id: 'R3', company_id: CO, status: 'SUBMITTED' }, { id: 'R4', company_id: 2, status: 'SUBMITTED' },
    );
    sb.tables.staff_receipts.push(
      { id: 'C1', company_id: CO, float_id: null, status: 'HANDED_IN' }, { id: 'C2', company_id: CO, float_id: null, status: 'CHECKED' },
      { id: 'C3', company_id: CO, float_id: null, status: 'PAID_BACK' }, { id: 'C4', company_id: CO, float_id: 'F1', status: 'HANDED_IN' },
    );
    expect(await (await get(appFor(sb, OPS), '/finance-waiting')).json()).toEqual({ count: 4, requests: 2, claims: 2, revised: 0 });
    expect(await (await get(appFor(sb, TECH), '/finance-waiting')).json()).toEqual({ count: 0, requests: 0, claims: 0, revised: 0 });
    /* Finance started on it (chew, 20 Nov 2026): a voucher on R1, an AP invoice on R3, a voucher paying C2 back. A
       cancelled voucher or AP invoice leaves it pending. */
    sb.tables.payment_vouchers = [{ id: 'PV1', company_id: CO, pv_number: 'PV-1', status: 'DRAFT', payment_request_id: 'R1' }];
    sb.tables.payment_voucher_lines ??= [];
    sb.tables.ap_invoices = [{ id: 'AP1', company_id: CO, invoice_number: 'AP-1', status: 'OPEN' }];
    sb.tables.payment_requests.find((r: any) => r.id === 'R3')!.ap_invoice_id = 'AP1';
    sb.tables.staff_receipts.find((r: any) => r.id === 'C2')!.payback_pv_id = 'PV2';
    expect(await (await get(appFor(sb, OPS), '/finance-waiting')).json()).toEqual({ count: 1, requests: 0, claims: 1, revised: 0 });
    sb.tables.payment_vouchers[0].status = 'CANCELLED';
    sb.tables.ap_invoices[0].status = 'CANCELLED';
    expect(await (await get(appFor(sb, OPS), '/finance-waiting')).json()).toEqual({ count: 3, requests: 2, claims: 1, revised: 0 });
    /* A balance request is born on its deposit's bill (finance, 10 Dec 2026): it still waits until a voucher pays it. */
    sb.tables.ap_invoices[0].status = 'OPEN';
    sb.tables.payment_requests.find((r: any) => r.id === 'R3')!.parent_request_id = 'R2';
    expect(await (await get(appFor(sb, OPS), '/finance-waiting')).json()).toEqual({ count: 3, requests: 2, claims: 1, revised: 0 });
    /* Make voucher on it opens an AP Payment against the bill: that unposted voucher is finance starting on it. */
    sb.tables.payment_vouchers.push({ id: 'PV3', company_id: CO, pv_number: 'PV-3', status: 'DRAFT', payment_request_id: null });
    sb.tables.pv_allocations = [{ pv_id: 'PV3', ap_invoice_id: 'AP1', amount_sen: 100, from_advance: false }];
    expect(await (await get(appFor(sb, OPS), '/finance-waiting')).json()).toEqual({ count: 2, requests: 1, claims: 1, revised: 0 });
  });
});

describe('what the owner pays back on a claim (chew, 23 Nov 2026; 0363)', () => {
  test('a unit line kept with the receipt and shown on My receipts; a job line refused; nothing ticked, nothing kept', async () => {
    const sb = world();
    const a = appFor(sb, OPS, 'session');
    const res = await handIn(a, { lines: [{ unitId: 'UNIT-A01', amountSen: 3000, recoverSen: 2000 }, { amountSen: 1500 }] });
    expect(res.status).toBe(201);
    const { id } = await res.json() as any;
    expect(sb.tables.staff_receipt_recoveries).toEqual([expect.objectContaining({ receipt_id: id, unit_id: 'UNIT-A01', amount_sen: 2000, set_by: 'u-ops' })]);
    const mine = await (await get(a, '/receipts')).json() as any;
    expect(mine.receipts[0].recoveries).toEqual([{ unitId: 'UNIT-A01', amountSen: 2000, charged: false }]);
    expect((await handIn(a, { lines: [{ unitId: 'UNIT-A01', amountSen: 4500, recoverSen: 5000 }] })).status).toBe(422);
    expect((await handIn(appFor(sb, TECH), { lines: [{ maintenanceIssueId: 'M1', amountSen: 4500, recoverSen: 4500 }] })).status).toBe(422);
    expect((await handIn(a, { lines: [{ unitId: 'UNIT-A01', amountSen: 4500 }] })).status).toBe(201);
    expect(sb.tables.staff_receipt_recoveries).toHaveLength(1);
  });
});
