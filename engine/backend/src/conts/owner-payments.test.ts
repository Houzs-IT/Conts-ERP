/* Paid on the Unit report (chew, 21 and 23 Dec 2026: "合成一张", "不用等"). Pinned:
     · the units ticked go on one voucher, a line each, one for shares and one for rents, in the ledger at once: the debt of
       each unit is paid by its own line, the bank once for the whole;
     · a unit is paid once; cancelling its voucher owes it again;
     · somebody who may not approve leaves the voucher waiting, and its units cannot be paid again meanwhile;
     · the rent of a unit a renovation team uses is paid by that team, the bank with it;
     · refused whole, with the unit named, before anything is made;
     · no other payment, credit or edit touches such an invoice or voucher, and a paid unit keeps what it was owed. */
import { Hono } from 'hono';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from '../../tests/lib/fake-scm-command';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import type { Staff } from './staff-identity';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

vi.mock('../scm/lib/pg-supabase-transaction', async (orig) => ({ ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand }));
const { ownerMonthHandler } = await import('./owner-ledger-routes');
const { payOwnersDeps, payOwnersHandler } = await import('./owner-payments');
const vouchers = await import('../scm/routes/payment-vouchers');
const { checkKnockOff, partyOpenDocs, supplierParty } = await import('../acc/credit-note-allocations');

const CO = 1;
const EDIT = ['scm.payment_voucher.create', 'scm.payment_voucher.write'];
const FULL = [...EDIT, 'scm.payment_voucher.check', 'scm.payment_voucher.approve', 'scm.payment_voucher.post', 'scm.payment_voucher.cancel'];
const FIN: Staff = { userId: 'u-fin', name: 'Mei', email: 'f@x', departmentId: 'fin', side: 'both', role: 'finance', field: false };
const acct = (account_code: string, account_type: string, over: Row = {}): Row => ({ account_code, account_name: account_code, account_type, parent_code: null, is_active: true, company_id: CO, ...over });
const bank = (account_code: string, account_name: string, over: Row = {}) => acct(account_code, 'ASSET', { account_name, acc_money: true, special_type: 'SBK', ...over });

function world() {
  const sb = publicTablesOnly(fakeSb({
    accounts: [
      acct('400-0000', 'LIABILITY'), acct('405-0005', 'LIABILITY'), acct('652-0000', 'EXPENSE'), acct('651-0000', 'EXPENSE'),
      bank('310-0010', 'FIRST BANK'), bank('310-0020', 'SECOND BANK'), bank('310-0030', 'NO LETTER YET'), bank('310-0040', 'CLOSED BANK', { is_active: false }), bank('315-0001', 'DRAWER', { special_type: 'SCH' }),
    ],
    acc_bank_letters: [{ company_id: CO, account_code: '310-0010', letter: 'F' }, { company_id: CO, account_code: '310-0020', letter: 'S' }, { company_id: CO, account_code: '310-0040', letter: 'C' }, { company_id: CO, account_code: '315-0001', letter: 'D' }],
    suppliers: [{ id: 's-ps', company_id: CO, code: '400-P002', name: 'PROFIT SHARING', control_account: '400-0000' }, { id: 's-lt', company_id: CO, code: '400-L002', name: 'LONG TERM RENTAL', control_account: '400-0000' }],
    acc_sub_departments: [], acc_account_roles: [], acc_numbering: [], conts_units: [1, 2, 3, 4].map((n) => ({ id: `u-${n}`, building: 'TOWER', unit_code: `A-0${n}`, unit_number: null })),
    ap_invoices: [], ap_invoice_lines: [], journal_entries: [], journal_entry_lines: [], payment_vouchers: [], payment_voucher_lines: [], pv_allocations: [], acc_supplier_advances: [],
    entity_audit_log: [], acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-09-01', fiscal_year_end_month: 8 }],
  }), ['conts_units', 'conts_own_use_units']);
  sb.rpcHandlers.pg_try_advisory_lock = () => true;
  const settle = (id: unknown, back: boolean) => {
    const a = sb.tables.pv_allocations.find((x) => x.id === id)!, bill = sb.tables.ap_invoices.find((i) => i.id === a.ap_invoice_id)!;
    const applied = back ? a.applied_sen ?? 0 : Math.min(a.amount_sen, bill.total_sen - bill.paid_sen);
    bill.paid_sen += back ? -applied : applied;
    bill.status = bill.paid_sen === 0 ? 'POSTED' : bill.paid_sen >= bill.total_sen ? 'PAID' : 'PARTIALLY_PAID';
    Object.assign(a, back ? { applied_sen: 0 } : { applied_sen: applied, settled_at: 'now' });
    return applied;
  };
  sb.rpcHandlers.settle_pv_allocation = ({ p_alloc_id }) => [{ applied: settle(p_alloc_id, false), asked: 0, already_settled: false }];
  sb.rpcHandlers.unsettle_pv_allocation = ({ p_alloc_id }) => { const n = settle(p_alloc_id, true); return [{ reversed: n, recorded: n }]; };
  return sb;
}
type World = ReturnType<typeof world>;

function send(sb: World, path: string, body: unknown, perms: readonly string[] = FULL, method = 'POST') {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => {
    for (const [k, v] of Object.entries({ supabase: sb, companyId: CO, companyCode: 'CONTS', allowedCompanyIds: [CO], staff: FIN, user: { id: 'staff' }, houzsUser: { name: 'Mei', permissions: [...perms], permissions_set: new Set(perms) } })) c.set(k, v);
    await next();
  });
  a.post('/month', ownerMonthHandler);
  a.post('/owners', payOwnersHandler);
  a.post('/', vouchers.createPaymentVoucherHandler);
  a.patch('/:id', vouchers.updatePaymentVoucherHandler);
  a.patch('/:id/lines', vouchers.updatePvLinesHandler);
  a.post('/:id/cancel', vouchers.cancelPaymentVoucherHandler);
  a.post('/:id/post-now', payOwnersDeps.post);
  a.post('/:id/apply-advance', vouchers.applyAdvanceHandler);
  /* The stand-in joins nothing: a voucher read with its supplier has it on the row. */
  for (const v of sb.tables.payment_vouchers) v.supplier = sb.tables.suppliers.find((s) => s.id === v.supplier_id);
  return a.request(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, {});
}
const json = async (res: Response | Promise<Response>) => { const r = await res; return { status: r.status, ...((await r.json()) as any) }; };

/* November: a share of 700.00 for A-01 and 523.70 for A-02, a rent of 1,692.00 for A-03 and one of 1,200.00 for A-04, which has no statement. */
const owed = (n: number, payoutSen: number, over: Row = {}) => ({ kind: 'PS', statementId: `st-${n}`, unitId: `u-${n}`, payoutSen, o2: [], ...over });
const LINES = [owed(1, 70_000), owed(2, 52_370), owed(3, 169_200, { kind: 'LT' }), owed(4, 120_000, { kind: 'LT', statementId: null })];
const NOV = { month: '2026-11', waitingStatements: [], waitingUnits: [], lines: LINES };
const recorded = async () => { const sb = world(); expect((await send(sb, '/month', NOV)).status).toBe(200); return sb; };
const tick = (...units: number[]) => units.map((n) => { const l = LINES[n - 1]!; return { kind: l.kind, unitId: l.unitId, statementId: l.statementId, amountSen: l.payoutSen }; });
const pay = (sb: World, units: unknown[], over: Row = {}, perms: readonly string[] = FULL) => json(send(sb, '/owners', { month: '2026-11', paidOn: '2026-12-10', units, ...over }, perms));

const entry = (sb: World, doc: string) => {
  const j = sb.tables.journal_entries.find((x) => x.source_doc_no === doc && !x.reversed && !x.reversed_by_je)!;
  return [j.entry_date, ...sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === j.id).map((l) => `${l.account_code} ${l.debit_sen ? 'dr' : 'cr'} ${l.debit_sen || l.credit_sen} ${l.unit_id ?? '-'} ${l.party_code ?? ''}`.trim())];
};
const bill = (sb: World, kind: string) => sb.tables.ap_invoices.find((i) => i.owner_kind === kind)!;

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-12T03:00:00Z'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
/* The voucher is made and posted in one call here: its supplier is joined in between. */
const { post } = payOwnersDeps;
payOwnersDeps.post = (c) => { const sb = c.get('supabase'); for (const v of sb.tables.payment_vouchers) v.supplier = sb.tables.suppliers.find((s: Row) => s.id === v.supplier_id); return post(c); };

describe('Paid', () => {
  test('the units ticked: one voucher for the shares and one for the rents, a line a unit, in the ledger at once', async () => {
    const sb = await recorded();
    const out = await pay(sb, tick(4, 2, 1, 3));
    expect(out).toEqual({ status: 200, month: '2026-11', vouchers: [
      { kind: 'PS', ref: 'PS NOV26', id: expect.any(String), pvNumber: expect.stringMatching(/FPV-2612-001$/), units: 2, totalSen: 122_370, posted: true, problem: null },
      { kind: 'LT', ref: 'LT DEC26', id: expect.any(String), pvNumber: expect.stringMatching(/FPV-2612-002$/), units: 2, totalSen: 289_200, posted: true, problem: null },
    ] });
    expect(sb.tables.payment_vouchers.map((v) => [v.owner_month, v.owner_kind, v.supplier_id, v.payee_name, v.voucher_date, v.credit_account_code, v.total_sen, v.status, v.approved_by, v.notes])).toEqual([
      ['2026-11', 'PS', 's-ps', 'PROFIT SHARING', '2026-12-10', '310-0010', 122_370, 'POSTED', 'Mei', "Owners' share, NOV26, 2 units"],
      ['2026-11', 'LT', 's-lt', 'LONG TERM RENTAL', '2026-12-10', '310-0010', 289_200, 'POSTED', 'Mei', "Owners' rent, DEC26, 2 units"],
    ]);
    expect(sb.tables.payment_voucher_lines.map((l) => [l.line_no, l.description, l.amount_sen, l.unit_id, l.owner_statement_id, l.department])).toEqual([
      [1, 'TOWER A-01, PS NOV26', 70_000, 'u-1', 'st-1', 'rental'], [2, 'TOWER A-02, PS NOV26', 52_370, 'u-2', 'st-2', 'rental'],
      [1, 'TOWER A-03, LT DEC26', 169_200, 'u-3', 'st-3', 'rental'], [2, 'TOWER A-04, LT DEC26', 120_000, 'u-4', null, 'rental'],
    ]);
    expect(entry(sb, out.vouchers[0].pvNumber)).toEqual(['2026-12-10', '400-0000 dr 70000 u-1 400-P002', '400-0000 dr 52370 u-2 400-P002', '310-0010 cr 122370 - 400-P002']);
    expect(entry(sb, out.vouchers[1].pvNumber)).toEqual(['2026-12-10', '400-0000 dr 169200 u-3 400-L002', '400-0000 dr 120000 u-4 400-L002', '310-0010 cr 289200 - 400-L002']);
    expect(['PS', 'LT'].map((k) => [bill(sb, k).paid_sen, bill(sb, k).status])).toEqual([[122_370, 'PAID'], [289_200, 'PAID']]);
    /* Each unit's debt is gone. */
    const debt: Partial<Record<string, number>> = {};
    for (const l of sb.tables.journal_entry_lines) if (l.account_code === '400-0000') debt[l.unit_id] = (debt[l.unit_id] ?? 0) + l.debit_sen - l.credit_sen;
    expect(debt).toEqual({ 'u-1': 0, 'u-2': 0, 'u-3': 0, 'u-4': 0 });
    expect(sb.tables.acc_supplier_advances).toHaveLength(0);
  });

  test('paid once: ticked again it is refused by name and nothing is made; the rest is paid another day, from another bank', async () => {
    const sb = await recorded();
    const first = await pay(sb, tick(1));
    expect(await pay(sb, tick(1, 2))).toMatchObject({ status: 409, message: `Nothing was recorded. TOWER A-01 is already on ${first.vouchers[0].pvNumber}.` });
    expect(sb.tables.payment_vouchers).toHaveLength(1);
    expect(await pay(sb, tick(2), { paidOn: '2026-12-11', bank: '310-0020' })).toMatchObject({ vouchers: [{ pvNumber: expect.stringMatching(/SPV-2612-001$/), units: 1, totalSen: 52_370, posted: true }] });
    expect([bill(sb, 'PS').paid_sen, bill(sb, 'PS').status]).toEqual([122_370, 'PAID']);
    expect(sb.tables.payment_vouchers[1]!.notes).toBe("Owners' share, NOV26, 1 unit");
  });

  /* chew agreed, 22 Dec 2026: what a showroom or a warehouse costs is the cost of the team that uses it. */
  test('a unit a renovation team uses: the team owes its rent and pays it, the bank with it; the papers stay Rental’s', async () => {
    const sb = world();
    const team = (id: string, department: string, fixed_key: string): Row => ({ id, company_id: CO, department, name: id, fixed_key, staff_department_id: null, active: true, sort: 0, reno_review: false });
    sb.tables.acc_sub_departments.push(team('t-general', 'rental', 'rental_general'), team('t-dc', 'supply', 'dreamcrafter'));
    sb.tables.conts_own_use_units = [{ id: 'u-3', used_by: 'dream_crafter' }];
    expect((await send(sb, '/month', NOV)).status).toBe(200);
    const { vouchers: [v] } = await pay(sb, tick(3, 4));
    const lines = (doc: string) => { const j = sb.tables.journal_entries.find((x) => x.source_doc_no === doc)!; return sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === j.id).map((l) => `${l.account_code} ${l.debit_sen - l.credit_sen} ${l.department} ${l.sub_department_id ?? '-'} ${l.unit_id ?? '-'}`); };
    expect(lines(bill(sb, 'LT').invoice_number)).toEqual(['651-0000 169200 supply t-dc u-3', '651-0000 120000 rental - u-4', '400-0000 -169200 supply t-dc u-3', '400-0000 -120000 rental - u-4']);
    expect(lines(v.pvNumber)).toEqual(['400-0000 169200 supply t-dc u-3', '400-0000 120000 rental - u-4', '310-0010 -169200 supply - -', '310-0010 -120000 rental - -']);
    expect([...sb.tables.ap_invoice_lines, ...sb.tables.payment_voucher_lines].every((l) => l.department === 'rental')).toBe(true);
  });

  test('its voucher cancelled, a unit is owed again and can be paid again', async () => {
    const sb = await recorded();
    const { vouchers: [v] } = await pay(sb, tick(1, 2));
    expect((await send(sb, `/${v.id}/cancel`, {})).status).toBe(200);
    expect([bill(sb, 'PS').paid_sen, bill(sb, 'PS').status]).toEqual([0, 'POSTED']);
    expect(await pay(sb, tick(1))).toMatchObject({ status: 200, vouchers: [{ units: 1, posted: true }] });
    expect(bill(sb, 'PS').paid_sen).toBe(70_000);
  });

  test('somebody who may not approve: the voucher waits, and its units are not paid twice meanwhile', async () => {
    const sb = await recorded();
    const { vouchers: [v] } = await pay(sb, tick(1), {}, EDIT);
    expect(v).toMatchObject({ posted: false, problem: null, pvNumber: expect.stringContaining('-Draft-') });
    expect(sb.tables.payment_vouchers[0]).toMatchObject({ status: 'DRAFT', submitted_by: 'Mei' });
    expect(sb.tables.payment_vouchers[0]).not.toHaveProperty('approved_at');
    expect(sb.tables.journal_entries.filter((j) => j.source_type === 'PV')).toHaveLength(0);
    expect(await pay(sb, tick(1))).toMatchObject({ status: 409, message: expect.stringContaining('TOWER A-01 is already on') });
    expect((await send(sb, `/${v.id}/post-now`, {})).status).toBe(200);
    expect(entry(sb, sb.tables.payment_vouchers[0]!.pv_number)).toEqual(['2026-12-10', '400-0000 dr 70000 u-1 400-P002', '310-0010 cr 70000 - 400-P002']);
  });

  test('made, and the ledger says no: it stays a draft and the answer says why', async () => {
    const sb = await recorded();
    sb.tables.acc_company_settings[0]!.ledger_start_date = '2027-01-01';
    expect(await pay(sb, tick(1))).toMatchObject({ status: 200, vouchers: [{ posted: false, problem: 'This date is before the books start on 2027-01-01.' }] });
    expect(sb.tables.payment_vouchers.map((v) => v.status)).toEqual(['DRAFT']);
  });

  test('refused whole, before anything is made', async () => {
    const sb = await recorded();
    const one = tick(1)[0]!;
    const said = async (units: unknown[], over: Row = {}) => { const r = await pay(sb, units, over); return [r.status, r.message]; };
    expect(await said([...tick(2), { ...one, amountSen: 69_999 }])).toEqual([409, 'Nothing was recorded. TOWER A-01: the books owe RM 700.00 for PS NOV26, not RM 699.99. Open the Unit report again.']);
    expect(await said([{ ...one, statementId: 'st-9' }])).toEqual([409, 'Nothing was recorded. TOWER A-01: the books owe nothing for PS NOV26, not RM 700.00. Open the Unit report again.']);
    expect(await said([{ ...one, unitId: 'u-9' }])).toEqual([409, 'Nothing was recorded. A line names a unit the system does not hold.']);
    expect(await said(tick(1), { month: '2026-12' })).toEqual([409, 'Nothing was recorded. PS DEC26 is not in the books yet. Press Record in the books first.']);
    for (const code of ['310-0030', '310-0040', '315-0001', '999-0000']) expect(await said(tick(1), { bank: code })).toEqual([409, `Nothing was recorded. ${code} is not a bank vouchers are paid from.`]);
    expect(await said(tick(1), { paidOn: '2026-12-13' })).toEqual([400, 'The payment date is still to come.']);
    expect(await said(tick(1), { paidOn: '2026-10-31' })).toEqual([400, 'The payment date is before the month it pays.']);
    expect(await said(tick(1), { paidOn: '2026-11-31' })).toEqual([400, 'Choose the day it was paid.']);
    expect(await said([])).toEqual([400, 'Tick the units that were paid.']);
    expect(await said(tick(1, 1))).toEqual([400, 'A unit is sent twice.']);
    expect(await said([{ ...one, amountSen: 0 }])).toEqual([400, 'A unit is paid more than nothing.']);
    expect(await said(tick(1), { month: '2026-10' })).toEqual([400, 'Owners are paid here from 2026-11 on.']);
    expect(await pay(sb, tick(1), {}, ['scm.payment_voucher.read'])).toMatchObject({ status: 403 });
    sb.rpcHandlers.pg_try_advisory_lock = () => false;
    expect(await pay(sb, tick(1))).toMatchObject({ status: 409, error: 'busy' });
    expect([sb.tables.payment_vouchers, sb.tables.payment_voucher_lines, sb.tables.pv_allocations].map((t) => t.length)).toEqual([0, 0, 0]);
  });

  test('the banks to choose from: in use, with a voucher letter, the default marked', async () => {
    const sb = await recorded();
    expect((await json(send(sb, '/month', { ...NOV, check: true }))).banks).toEqual([{ code: '310-0010', name: 'FIRST BANK', isDefault: true }, { code: '310-0020', name: 'SECOND BANK', isDefault: false }]);
    sb.tables.acc_account_roles.push({ company_id: CO, role: 'BANK_PAY_DEFAULT', account_code: '310-0020' });
    expect(await pay(sb, tick(1))).toMatchObject({ vouchers: [{ pvNumber: expect.stringContaining('SPV') }] });
  });
});

describe('nothing else pays owners, and what is paid stays as it was owed', () => {
  test('a voucher made by hand, an advance and a credit note are sent to the Unit report', async () => {
    const sb = await recorded();
    const ps = bill(sb, 'PS'), said = `${ps.invoice_number} owes owners, unit by unit. Tick the units on the Unit report and press Paid there.`;
    const byHand = { payeeName: 'PROFIT SHARING', supplierId: 's-ps', creditAccountCode: '310-0010', voucherDate: '2026-12-10', lines: [{ debitAccountCode: '400-0000', amountSen: 70_000 }], allocations: [{ apInvoiceId: ps.id, amountSen: 70_000 }] };
    expect(await json(send(sb, '/', byHand))).toMatchObject({ status: 409, error: 'owners_bill', message: said });
    expect(sb.tables.payment_vouchers).toHaveLength(0);
    const ahead = await json(send(sb, '/', { ...byHand, allocations: [] }));
    expect(ahead.status).toBe(201);
    sb.tables.acc_supplier_advances.push({ id: 1, company_id: CO, pv_id: ahead.id, supplier_id: 's-ps', pv_number: ahead.pvNumber, amount_sen: 70_000, applied_sen: 0 });
    expect(await json(send(sb, `/${ahead.id}/apply-advance`, { allocations: [{ apInvoiceId: ps.id, amountSen: 70_000 }] }))).toMatchObject({ status: 409, message: said });
    expect(await json(send(sb, `/${ahead.id}`, { allocations: [{ apInvoiceId: ps.id, amountSen: 70_000 }] }, FULL, 'PATCH'))).toMatchObject({ status: 409, message: said });
    expect(await partyOpenDocs(sb, CO, supplierParty('s-ps'))).toEqual({ ok: true, invoices: [] });
    expect(await checkKnockOff(sb, { companyId: CO, label: 'This note', party: supplierParty('s-ps'), totalSen: 70_000, posted: false, targets: [{ kind: 'API', id: ps.id, amountSen: 70_000 }], current: new Map() }))
      .toMatchObject({ ok: false, refusal: { status: 409, message: said } });
  });

  test('its voucher is not edited but its words, and its entry keeps the units then', async () => {
    const sb = await recorded();
    const { vouchers: [v] } = await pay(sb, tick(1, 2));
    expect(await json(send(sb, `/${v.id}/lines`, { lines: [{ lineNo: 1, description: 'TOWER A-01, sent again' }] }, FULL, 'PATCH'))).toMatchObject({ status: 200, changed: 1 });
    expect(entry(sb, v.pvNumber)).toEqual(['2026-12-10', '400-0000 dr 70000 u-1 400-P002', '400-0000 dr 52370 u-2 400-P002', '310-0010 cr 122370 - 400-P002']);
    const waiting = await recorded();
    const { vouchers: [w] } = await pay(waiting, tick(1), {}, EDIT);
    expect(await json(send(waiting, `/${w.id}`, { notes: 'x' }, FULL, 'PATCH'))).toMatchObject({ status: 409, error: 'pays_owners' });
  });

  test('a unit on a voucher keeps its line: the invoice follows the report for the others only', async () => {
    const sb = await recorded();
    const { vouchers: [v] } = await pay(sb, tick(1));
    const month = (lines: unknown[]) => json(send(sb, '/month', { ...NOV, lines }));
    const [, second, ...rents] = LINES;
    expect((await month([owed(1, 65_000), second, ...rents])).kinds[0]).toMatchObject({ state: 'refused', message: `${v.pvNumber} pays TOWER A-01 RM 700.00 for PS NOV26, and it now comes to RM 650.00. Cancel that voucher first.` });
    expect((await month([second, ...rents])).kinds[0]).toMatchObject({ state: 'refused', message: expect.stringContaining('it now comes to nothing') });
    expect(bill(sb, 'PS').total_sen).toBe(122_370);
    expect((await month([LINES[0], owed(2, 40_000), ...rents])).kinds[0]).toMatchObject({ state: 'recorded', invoice: { totalSen: 110_000, paidSen: 70_000 } });
    /* The invoice is written again by then, and the unit still reads paid. */
    expect(await pay(sb, tick(1))).toMatchObject({ status: 409, message: expect.stringContaining(`already on ${v.pvNumber}`) });
    expect(await pay(sb, [{ ...tick(2)[0]!, amountSen: 40_000 }])).toMatchObject({ status: 200 });
    expect(bill(sb, 'PS').status).toBe('PAID');
  });
});
