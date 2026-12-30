/* What owners are owed, in the ledger (chew, 21 and 22 Dec 2026). Pinned:
     · a bill an owner paid for us is owed to them from the day it is entered, in the bill's month; changed or gone, it is
       taken back on its own day; sent again, nothing;
     · a month's Make final is two AP invoices, shares on its last day and rents on the 1st of the next, a line a unit;
     · their O2 leave the share for the accounts they belong to: a charge its payment's, a credit 405-0005;
     · what a unit is short is owed by its owner on 305-0001 until it is deducted, and nobody is paid less than nothing;
     · made final again, the invoice keeps its number and the month moves by the difference; what waits keeps its line;
     · the rent of the units we rent to let on is income in the month, from what their tenants paid ahead (471-0000);
     · of a unit we only manage, our fee is income and the bills we paid come back, from what we hold for its owner (405-0004);
     · of a unit a renovation team uses, all of it is that team's, and what was moved to the team since stays where it is;
     · refused: a total below what is paid, the same bill keyed by hand, field staff, two calls at once;
     · each invoice keeps who had it recorded, changed or cancelled. */
import { Hono } from 'hono';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from '../../tests/lib/fake-scm-command';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import type { Staff } from './staff-identity';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

vi.mock('../scm/lib/pg-supabase-transaction', async (orig) => ({ ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand }));
const { myClaimsRouter } = await import('./my-claims-routes');
const { kindByWords } = await import('./owner-o2');

const CO = 1;
const FIN: Staff = { userId: 'u-fin', name: 'Mei', email: 'f@x', departmentId: 'fin', side: 'both', role: 'finance', field: false };
const TECH: Staff = { ...FIN, userId: 'u-tech', name: 'Ah Wai', role: 'technician', field: true };
const acct = (account_code: string, account_type = 'EXPENSE', over: Row = {}): Row => ({ account_code, account_name: account_code, account_type, parent_code: null, is_active: true, company_id: CO, ...over });
const sub = (id: string, name: string, sort: number, fixed_key: string | null = null): Row => ({ id, company_id: CO, department: 'rental', name, fixed_key, staff_department_id: null, active: true, sort, reno_review: false });
const unit = (n: number): Row => ({ id: `u-${n}`, building: 'TOWER', unit_code: `A-0${n}`, unit_number: null });

function world(over: Record<string, Row[]> = {}) {
  const sb = publicTablesOnly(fakeSb({
    accounts: [
      acct('400-0000', 'LIABILITY'), acct('405-0005', 'LIABILITY'), acct('570-0010', 'INCOME'), acct('310-0010', 'ASSET'), acct('305-0001', 'ASSET'), acct('471-0000', 'LIABILITY'), acct('550-0060', 'INCOME'), acct('405-0004', 'LIABILITY'), acct('550-0100', 'INCOME'),
      ...['650-0010', '650-0020', '650-0030', '650-0120', '650-0130', '651-0000', '652-0000', '900-P006'].map((c) => acct(c)),
    ],
    suppliers: [{ id: 's-ps', company_id: CO, code: '400-P002', name: 'PROFIT SHARING', control_account: '400-0000' }, { id: 's-lt', company_id: CO, code: '400-L002', name: 'LONG TERM RENTAL', control_account: '400-0000' }],
    acc_sub_departments: [sub('sub-general', 'Rental (general)', 0, 'rental_general'), sub('sub-clean', 'Cleaning', 1), sub('sub-maint', 'Maintenance', 2)],
    conts_units: [1, 2, 3, 4, 5].map(unit),
    ap_invoices: [], ap_invoice_lines: [], journal_entries: [], journal_entry_lines: [], acc_account_roles: [], entity_audit_log: [],
    acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-09-01', fiscal_year_end_month: 8 }],
    v_gl_entries: [{ line_id: 'l-1', company_id: CO, account_code: '650-0120', debit_sen: 30_000, credit_sen: 0, department: 'rental', sub_department_id: 'sub-general', project_id: null }],
    ledger_owner_charges: [{ line_id: 'l-1', unit_id: 'u-1', adjustment_id: 'fee' }], payment_request_recoveries: [], payment_request_lines: [], staff_receipt_recoveries: [], staff_receipt_lines: [],
    ...over,
  }), ['conts_staff', 'conts_units', 'conts_own_use_units']);
  sb.rpcHandlers.pg_try_advisory_lock = () => true;
  return sb;
}
type World = ReturnType<typeof world>;

function call(sb: World, path: 'bills' | 'month', body: unknown, staff: Staff = FIN) {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('companyCode', 'CONTS'); c.set('staff', staff); await next(); });
  a.route('/', myClaimsRouter('forward'));
  return a.request(`/owner-ledger/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, {});
}
const json = async (res: Response | Promise<Response>) => { const r = await res; return { status: r.status, ...((await r.json()) as any) }; };

/** The live entries: "source date" -> "account side amount unit", in order. */
const books = (sb: World, source?: string) => sb.tables.journal_entries.filter((j) => j.posted && !j.reversed && !j.reversed_by_je && (!source || j.source_type === source)).map((j) => ({
  doc: j.source_doc_no, day: j.entry_date,
  lines: sb.tables.journal_entry_lines.filter((l) => l.journal_entry_id === j.id).map((l) => `${l.account_code} ${l.debit_sen ? 'dr' : 'cr'} ${l.debit_sen || l.credit_sen} ${l.unit_id ?? '-'}${l.sub_department_id ? ` ${l.sub_department_id}` : ''}`),
}));
/** What each account came to in a month, every entry counted, reversals too: debits less credits. */
const moved = (sb: World, month: string) => {
  const at = new Map(sb.tables.journal_entries.filter((j) => j.posted && String(j.entry_date).startsWith(month)).map((j) => [j.id, j]));
  const sums: Partial<Record<string, number>> = {};
  for (const l of sb.tables.journal_entry_lines) if (at.has(l.journal_entry_id)) sums[l.account_code] = (sums[l.account_code] ?? 0) + l.debit_sen - l.credit_sen;
  return Object.fromEntries(Object.entries(sums).filter(([, v]) => v !== 0).sort());
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-09T03:00:00Z')); });

describe('the kind a typed O2 names', () => {
  test.each([
    ['LONG TERM RENTAL', '651-0000'], ['STRA PENALTY', '900-P006'], ['CLEANING FEE (9-12 NOV)', '570-0010'], ['TNB NOV 2026', '650-0020'], ['PART OF THE TNB BILL', '650-0020'],
    ['INDAH WATER JAN-JUN 2025', '650-0130'], ['WIFI DEC 26', '650-0030'], ['WATER OCT 26', '650-0010'], ['WATER BILL', '650-0010'], ['MAINTENANCE FEE NOV 26', '650-0120'], ['SINKING FUND', '650-0120'],
  ])('%s: %s', (text, code) => expect(kindByWords(text)?.code).toBe(code));
  test.each(['RENOVATION BALANCE DEDUCTION 1 of 9', 'WATER HEATER', 'REPLACE WIFI ROUTER', 'REPLACE AC MOTOR', 'CHANGE SMART LOCK', 'WATER LEAK', '', null])('%s: none', (text) => expect(kindByWords(text)).toBeNull());
});

describe('a bill an owner paid for us', () => {
  const water = { id: 'a-water', unitId: 'u-1', amountSen: 3_610, on: '2026-10-31', text: 'WATER 2026-10', bill: 'water' };
  const penalty = { id: 'a-penalty', unitId: 'u-2', amountSen: 21_700, on: '2026-11-19', text: 'STRA PENALTY', bill: null };

  test("booked when it is entered, in the bill's month, owed on 405-0005; sent again, nothing", async () => {
    const sb = world();
    expect(await json(call(sb, 'bills', { credits: [water, penalty] }))).toEqual({ status: 200, booked: 2, takenBack: 0, left: 0 });
    expect(books(sb)).toEqual([
      { doc: expect.stringMatching(/^OWB-2610-[0-9a-f]{12}$/), day: '2026-10-31', lines: ['650-0010 dr 3610 u-1', '405-0005 cr 3610 u-1'] },
      { doc: expect.stringMatching(/^OWB-2611-[0-9a-f]{12}$/), day: '2026-11-19', lines: ['900-P006 dr 21700 u-2', '405-0005 cr 21700 u-2'] },
    ]);
    expect(await json(call(sb, 'bills', { credits: [penalty, water] }))).toMatchObject({ booked: 0, takenBack: 0, left: 0 });
    expect(sb.tables.journal_entries).toHaveLength(2);
  });

  test('changed, it is taken back on its own day and booked again; gone, it goes', async () => {
    const sb = world();
    await call(sb, 'bills', { credits: [water, penalty] });
    expect(await json(call(sb, 'bills', { credits: [{ ...water, amountSen: 4_000 }] }))).toMatchObject({ booked: 1, takenBack: 2, left: 0 });
    expect(moved(sb, '2026-10')).toEqual({ '405-0005': -4_000, '650-0010': 4_000 });
    expect(moved(sb, '2026-11')).toEqual({});
    expect(moved(sb, '2026-12')).toEqual({});
  });

  test("not booked: a rent, words that name nothing, a coming month's; one from before the books start is booked on their first day", async () => {
    const sb = world();
    const credit = (id: string, text: string, on = '2026-11-30') => ({ id, unitId: 'u-1', amountSen: 1_000, on, text, bill: null });
    const out = await json(call(sb, 'bills', { credits: [credit('rent', 'LONG TERM RENTAL'), credit('lock', 'CHANGE SMART LOCK'), credit('clean', 'CLEANING FEE'), credit('ahead', 'TNB JAN', '2027-01-31'), credit('this-month', 'TNB DEC', '2026-12-31'), credit('old', 'TNB JUL', '2026-07-31')] }));
    expect(out).toMatchObject({ booked: 2 });
    expect(books(sb).map((b) => b.day)).toEqual(['2026-12-31', '2026-09-01']);
  });

  test('a part at a time, the caller asks again', async () => {
    const sb = world();
    const credits = Array.from({ length: 13 }, (_, i) => ({ ...water, id: `a-${i}` }));
    expect(await json(call(sb, 'bills', { credits }))).toMatchObject({ booked: 10, left: 3 });
    expect(await json(call(sb, 'bills', { credits }))).toMatchObject({ booked: 3, left: 0 });
    expect(new Set(books(sb).map((b) => b.doc)).size).toBe(13);
  });

  /* There a date column reads as a Date, not as PostgREST's text (23 Dec 2026: read by its words, every entry looked
     changed, and was taken back in the year 2001). */
  test('inside a transaction an entry is still known by its day, and taken back on it', async () => {
    const sb = world();
    await call(sb, 'bills', { credits: [water] });
    for (const j of sb.tables.journal_entries) j.entry_date = new Date(j.entry_date);
    expect(await json(call(sb, 'bills', { credits: [water] }))).toMatchObject({ booked: 0, takenBack: 0, left: 0 });
    expect(await json(call(sb, 'bills', { credits: [] }))).toMatchObject({ booked: 0, takenBack: 1, left: 0 });
    expect(sb.tables.journal_entries.find((j) => j.source_type === 'OWB_REVERSAL')?.entry_date).toBe('2026-10-31');
  });
});

describe("a month's Make final", () => {
  const line = (n: number, payoutSen: number, over: Row = {}) => ({ kind: 'PS', statementId: `st-${n}`, unitId: `u-${n}`, payoutSen, o2: [], ...over });
  const o2 = (id: string | null, amountSen: number, text: string, over: Row = {}) => ({ id, amountSen, text, bill: null, late: false, ...over });
  /* A-01: 1,000.00 less a 300.00 management fee we paid. A-02: 500.00 with a 36.10 bill the owner paid, 12.40 of it theirs.
     A-03: a rent of 1,750.00 less 58.00 of electricity. A-04: 250.00 with a renovation instalment taken off. */
  const NOV = {
    month: '2026-11', waitingStatements: [], waitingUnits: [],
    lines: [
      line(2, 52_370, { o2: [o2('paid', 3_610, 'WATER 2026-10', { bill: 'water' }), o2('part', -1_240, 'WATER 2026-10', { bill: 'water' })] }),
      line(1, 70_000, { o2: [o2('fee', -30_000, 'MAINTENANCE FEE NOV')] }),
      line(3, 169_200, { kind: 'LT', o2: [o2('tnb', -5_800, 'TNB NOV 2026')] }),
      line(4, 25_000, { o2: [o2('reno', -10_000, 'RENOVATION BALANCE DEDUCTION')] }),
    ],
  };
  const inv = (sb: World, kind: string) => sb.tables.ap_invoices.filter((i) => i.owner_kind === kind);

  test('two invoices, each unit a line of what its owner is paid; the O2 on the accounts they belong to', async () => {
    const sb = world();
    const out = await json(call(sb, 'month', NOV));
    expect(out).toMatchObject({ status: 200, month: '2026-11', kinds: [{ kind: 'PS', ref: 'PS NOV26', day: '2026-11-30', state: 'recorded', units: 3, totalSen: 147_370 }, { kind: 'LT', ref: 'LT DEC26', day: '2026-12-01', state: 'recorded', units: 1, totalSen: 169_200 }] });
    expect(sb.tables.ap_invoices.map((i) => [i.invoice_number, i.supplier_id, i.supplier_invoice_ref, i.invoice_date, i.total_sen, i.status, i.created_by, i.posted_by, i.owner_month])).toEqual([
      [expect.stringMatching(/API-2611-001$/), 's-ps', 'PS NOV26', '2026-11-30', 147_370, 'POSTED', 'u-fin', 'Mei', '2026-11'], [expect.stringMatching(/API-2612-001$/), 's-lt', 'LT DEC26', '2026-12-01', 169_200, 'POSTED', 'u-fin', 'Mei', '2026-11'],
    ]);
    expect(sb.tables.ap_invoice_lines.map((l) => [l.line_no, l.description, l.amount_sen, l.debit_account_code, l.owner_statement_id])).toEqual([
      [1, 'TOWER A-01, PS NOV26', 70_000, '652-0000', 'st-1'], [2, 'TOWER A-02, PS NOV26', 52_370, '652-0000', 'st-2'], [3, 'TOWER A-04, PS NOV26', 25_000, '652-0000', 'st-4'], [1, 'TOWER A-03, LT DEC26', 169_200, '651-0000', 'st-3'],
    ]);
    expect(books(sb, 'API')).toEqual([
      { doc: inv(sb, 'PS')[0]!.invoice_number, day: '2026-11-30', lines: ['652-0000 dr 70000 u-1', '652-0000 dr 52370 u-2', '652-0000 dr 25000 u-4', '400-0000 cr 70000 u-1', '400-0000 cr 52370 u-2', '400-0000 cr 25000 u-4'] },
      { doc: inv(sb, 'LT')[0]!.invoice_number, day: '2026-12-01', lines: ['651-0000 dr 169200 u-3', '400-0000 cr 169200 u-3'] },
    ]);
    expect(books(sb, 'OWO')).toEqual([
      { doc: 'OWO-2026-11-PS', day: '2026-11-30', lines: ['652-0000 cr 2370 u-2', '405-0005 dr 3610 u-2', '650-0010 cr 1240 u-2', '652-0000 dr 30000 u-1', '650-0120 cr 30000 u-1 sub-general'] },
      { doc: 'OWO-2026-11-LT', day: '2026-12-01', lines: ['651-0000 dr 5800 u-3', '650-0020 cr 5800 u-3'] },
    ]);
    /* The shares come to what the contracts give: 1,000.00 + 500.00 + 250.00, the instalment staying in the last. */
    expect(moved(sb, '2026-11')['652-0000']).toBe(100_000 + 50_000 + 25_000);
    expect(moved(sb, '2026-12')['651-0000']).toBe(175_000);
  });

  test('with the bill booked when it was entered, 405-0005 is clear after the final', async () => {
    const sb = world();
    await call(sb, 'bills', { credits: [{ id: 'paid', unitId: 'u-2', amountSen: 3_610, on: '2026-10-31', text: 'WATER 2026-10', bill: 'water' }] });
    await call(sb, 'month', NOV);
    expect((moved(sb, '2026-10')['405-0005'] ?? 0) + (moved(sb, '2026-11')['405-0005'] ?? 0)).toBe(0);
    /* The company's own part of the bill is all that is left of it: 36.10 - 12.40. */
    expect(moved(sb, '2026-10')['650-0010']! + moved(sb, '2026-11')['650-0010']!).toBe(2_370);
  });

  test('sent again, nothing; asked how it stands, nothing written', async () => {
    const sb = world();
    expect(await json(call(sb, 'month', { ...NOV, check: true }))).toMatchObject({ kinds: [{ state: 'missing', invoice: null, units: 3 }, { state: 'missing' }] });
    expect(sb.tables.journal_entries).toHaveLength(0);
    await call(sb, 'month', NOV);
    const before = sb.tables.journal_entries.length;
    expect(await json(call(sb, 'month', { ...NOV, lines: [...NOV.lines].reverse() }))).toMatchObject({ kinds: [{ state: 'recorded' }, { state: 'recorded' }] });
    expect(sb.tables.journal_entries).toHaveLength(before);
    const changed = { ...NOV, check: true, lines: [line(1, 80_000)], waitingStatements: ['st-2', 'st-3', 'st-4'] };
    expect(await json(call(sb, 'month', changed))).toMatchObject({ kinds: [{ state: 'changed', units: 3, totalSen: 157_370, invoice: { totalSen: 147_370, units: 3 } }, { state: 'recorded' }] });
    expect(sb.tables.journal_entries).toHaveLength(before);
  });

  test('made final again, the invoice keeps its number and the month moves by the difference; what waits keeps its line and its O2', async () => {
    const sb = world();
    await call(sb, 'month', NOV);
    const no = inv(sb, 'PS')[0]!.invoice_number;
    /* A-01 is final again without the fee; A-02 is unlocked; A-04's statement is gone. The rent's is unlocked too. */
    const out = await json(call(sb, 'month', { month: '2026-11', lines: [line(1, 100_000)], waitingStatements: ['st-2', 'st-3'], waitingUnits: ['u-2', 'u-3'] }));
    expect(out).toMatchObject({ kinds: [{ state: 'recorded', invoice: { no, totalSen: 152_370, units: 2 } }, { state: 'recorded', totalSen: 169_200 }] });
    expect(inv(sb, 'PS')).toHaveLength(1);
    expect(sb.tables.ap_invoice_lines.filter((l) => l.debit_account_code === '652-0000').map((l) => [l.unit_id, l.amount_sen])).toEqual([['u-1', 100_000], ['u-2', 52_370]]);
    expect(books(sb, 'OWO').find((b) => b.doc === 'OWO-2026-11-PS')!.lines).toEqual(['652-0000 cr 2370 u-2', '405-0005 dr 3610 u-2', '650-0010 cr 1240 u-2']);
    expect(moved(sb, '2026-11')).toEqual({ '400-0000': -152_370, '405-0005': 3_610, '650-0010': -1_240, '652-0000': 150_000 });
    expect(moved(sb, '2026-12')).toMatchObject({ '651-0000': 175_000 });
  });

  test('a unit whose contract became a rent moves from one invoice to the other; with nothing left an invoice is cancelled', async () => {
    const sb = world();
    await call(sb, 'month', { ...NOV, lines: [line(1, 70_000)] });
    await call(sb, 'month', { ...NOV, lines: [line(1, 90_000, { kind: 'LT' })] });
    expect(sb.tables.ap_invoices.map((i) => [i.owner_kind, i.status, i.total_sen])).toEqual([['PS', 'CANCELLED', 70_000], ['LT', 'POSTED', 90_000]]);
    expect(moved(sb, '2026-11')).toEqual({});
    expect(moved(sb, '2026-12')).toEqual({ '400-0000': -90_000, '651-0000': 90_000 });
    /* Back again: a new invoice, and the next number. */
    await call(sb, 'month', { ...NOV, lines: [line(1, 70_000)] });
    expect(inv(sb, 'PS').map((i) => [i.status, i.invoice_number.slice(-8)])).toEqual([['CANCELLED', '2611-001'], ['POSTED', '2611-002']]);
  });

  test('nothing to pay: a unit at zero has its O2 only; a unit with none of either, nothing', async () => {
    const sb = world();
    expect(await json(call(sb, 'month', { ...NOV, lines: [line(1, 0, { o2: [o2('tnb', -6_700, 'TNB NOV')] }), line(2, 0)] }))).toMatchObject({ kinds: [{ state: 'recorded', invoice: null, units: 0 }, { state: 'none' }] });
    expect(sb.tables.ap_invoices).toHaveLength(0);
    expect(books(sb)).toEqual([{ doc: 'OWO-2026-11-PS', day: '2026-11-30', lines: ['652-0000 dr 6700 u-1', '650-0020 cr 6700 u-1'] }]);
  });

  /* chew, 21 Dec 2026: "不应该有负数的". A-05 earned less than it cost, by 25.00 for its owner, who also owes 90.00 of
     cleaning and 14.30 of water: 129.30 short, and deducted in December. */
  test('a unit that is short: nothing to pay, its charges where they belong, and what the owner owes us until it is deducted', async () => {
    const sb = world();
    const short = line(5, 0, { o2: [o2('clean', -9_000, 'CLEANING FEE'), o2('water', -1_430, 'WATER NOV 26'), o2(null, 12_930, 'Balance carried to December 2026', { carried: true })] });
    expect(await json(call(sb, 'month', { ...NOV, lines: [short] }))).toMatchObject({ kinds: [{ state: 'recorded', invoice: null, units: 0 }, { state: 'none' }] });
    expect(books(sb)).toEqual([{ doc: 'OWO-2026-11-PS', day: '2026-11-30', lines: ['652-0000 cr 2500 u-5', '570-0010 cr 9000 u-5 sub-clean', '650-0010 cr 1430 u-5', '305-0001 dr 12930 u-5'] }]);
    await call(sb, 'month', { ...NOV, month: '2026-12', lines: [line(5, 87_070, { o2: [o2('carried', -12_930, 'Balance carried from November 2026', { late: true, carried: true })] })] });
    expect(moved(sb, '2026-12')).toEqual({ '305-0001': -12_930, '400-0000': -87_070, '652-0000': 100_000 });
    expect(moved(sb, '2026-11')).toMatchObject({ '305-0001': 12_930, '652-0000': -2_500 });
  });

  test("short, but covered by the owner's other unit: each unit keeps its own share, and nothing is left owing", async () => {
    const sb = world();
    await call(sb, 'month', { ...NOV, lines: [line(1, 0, { o2: [o2(null, 4_100, 'Deducted from TOWER A-02 instead', { carried: true })] }), line(2, 62_300, { o2: [o2(null, -4_100, 'Deducted for TOWER A-01', { carried: true })] })] });
    expect(books(sb, 'OWO')[0]!.lines).toEqual(['652-0000 cr 4100 u-1', '305-0001 dr 4100 u-1', '652-0000 dr 4100 u-2', '305-0001 cr 4100 u-2']);
    expect(moved(sb, '2026-11')).toEqual({ '400-0000': -62_300, '652-0000': 62_300 });
  });

  test("a late change stays in the share; a credit whose O2 is gone is the bill's cost now; a closed account takes nothing", async () => {
    const sb = world();
    sb.tables.accounts.find((a) => a.account_code === '650-0030')!.is_active = false;
    await call(sb, 'month', { ...NOV, lines: [line(1, 50_000, { o2: [o2('late', 9_000, 'TNB OCT', { late: true }), o2(null, 2_000, 'TNB NOV'), o2('wifi', -4_000, 'WIFI NOV')] })] });
    expect(books(sb, 'OWO')[0]!.lines).toEqual(['652-0000 cr 2000 u-1', '650-0020 dr 2000 u-1']);
  });

  test('paid: the total may follow the report down to what is paid, not below; the other invoice still goes', async () => {
    const sb = world();
    await call(sb, 'month', NOV);
    Object.assign(inv(sb, 'PS')[0]!, { paid_sen: 121_000, status: 'PARTIALLY_PAID' });
    const less = { ...NOV, lines: [line(1, 60_000), line(2, 61_000), line(3, 170_000, { kind: 'LT' })] };
    expect(await json(call(sb, 'month', less))).toMatchObject({ kinds: [{ state: 'recorded', invoice: { totalSen: 121_000, paidSen: 121_000 } }, { state: 'recorded', totalSen: 170_000 }] });
    expect(inv(sb, 'PS')[0]!.status).toBe('PAID');
    const below = { ...NOV, lines: [line(1, 60_000), line(3, 171_000, { kind: 'LT' })] };
    const out = await json(call(sb, 'month', below));
    expect(out.kinds[0]).toMatchObject({ state: 'refused', message: expect.stringContaining('RM 1,210.00 paid already') });
    expect(out.kinds[1]).toMatchObject({ state: 'recorded', totalSen: 171_000 });
    expect(inv(sb, 'PS')[0]!.total_sen).toBe(121_000);
  });

  test('each invoice keeps who had it recorded, changed or cancelled; asked how it stands, or sent again, nothing', async () => {
    const sb = world();
    const AI_LING: Staff = { ...FIN, userId: 'u-fin2', name: 'Ai Ling' };
    const kept = () => sb.tables.entity_audit_log.map((r) => [r.actor_name_snapshot, r.action, String(r.entity_doc_no).slice(-8), r.note]);
    const why = 'Follows the Unit report of 2026-11';
    await call(sb, 'month', { ...NOV, check: true });
    expect(kept()).toEqual([]);
    await call(sb, 'month', NOV);
    await call(sb, 'month', NOV, AI_LING);
    expect(kept()).toEqual([['Mei', 'CREATE', '2611-001', why], ['Mei', 'CREATE', '2612-001', why]]);
    await call(sb, 'month', { ...NOV, lines: [line(1, 80_000), line(4, 25_000)] }, AI_LING);
    expect(kept().slice(2)).toEqual([['Ai Ling', 'UPDATE', '2611-001', why], ['Ai Ling', 'CANCEL', '2612-001', why]]);
    const changed = sb.tables.entity_audit_log[2]!.field_changes as Array<{ field: string; from: unknown; to: unknown }>;
    expect(changed.map((f) => [f.field, f.from, f.to])).toEqual(expect.arrayContaining([['totalSen', 147_370, 105_000], ['lineCount', 3, 2], ['line1.amountSen', 70_000, 80_000]]));
  });

  test('when who it was cannot be kept, or the month is refused whole, nothing is recorded', async () => {
    const sb = world();
    sb.rpcHandlers.entity_audit_writable = () => false;
    expect((await call(sb, 'month', NOV)).status).toBe(409);
    expect([sb.tables.ap_invoices, sb.tables.journal_entries].map((t) => t.length)).toEqual([0, 0]);
    sb.rpcHandlers.entity_audit_writable = () => true;
    sb.tables.accounts.find((a) => a.account_code === '651-0000')!.is_active = false; // the second invoice's, after the first is made
    expect((await call(sb, 'month', NOV)).status).toBe(409);
    expect([sb.tables.ap_invoices, sb.tables.entity_audit_log].map((t) => t.length)).toEqual([0, 0]);
  });

  test('the same bill keyed by hand: refused, so the month is owed once', async () => {
    const sb = world({ ap_invoices: [{ id: 'by-hand', company_id: CO, invoice_number: 'X-1', supplier_id: 's-ps', supplier_invoice_ref: 'ps nov 26', status: 'POSTED', provisional: false, paid_sen: 0 }] });
    expect(await json(call(sb, 'month', NOV))).toMatchObject({ kinds: [{ state: 'refused', message: expect.stringContaining('X-1 was keyed by hand') }, { state: 'recorded' }] });
    expect(books(sb).map((b) => b.day)).toEqual(['2026-12-01', '2026-12-01']);
  });

  /* chew agreed, 22 Dec 2026: what a showroom or a warehouse costs is the cost of the team that uses it. A-03 is one. */
  describe('a unit a renovation team uses', () => {
    const TEAMS = [sub('sub-general', 'Rental (general)', 0, 'rental_general'), { ...sub('sub-inhouse', 'In-house Reno', 3, 'theconts'), department: 'supply' }];
    const USED = [{ id: 'u-3', used_by: 'inhouse_reno' }];
    const water = { credits: [{ id: 'paid', unitId: 'u-3', amountSen: 3_610, on: '2026-10-31', text: 'WATER 2026-10', bill: 'water' }] };
    const record = async (sb: World) => { for (const [path, body] of [['bills', water], ['month', NOV]] as const) expect((await call(sb, path, body)).status).toBe(200); };
    const its = (sb: World) => books(sb).flatMap((b) => b.lines).filter((l) => l.includes('u-3'));
    const ITS = ['650-0010 dr 3610', '405-0005 cr 3610', '651-0000 dr 169200', '400-0000 cr 169200', '651-0000 dr 5800', '650-0020 cr 5800'].map((l) => `${l} u-3 sub-inhouse`);

    test("its rent, its O2 and a bill its owner paid are the team's, on the same accounts; the invoice stays Rental's paper", async () => {
      const sb = world({ conts_own_use_units: USED, acc_sub_departments: TEAMS });
      await record(sb);
      expect(its(sb)).toEqual(ITS);
      expect(new Set(sb.tables.journal_entry_lines.map((l) => `${l.unit_id === 'u-3'} ${l.department}`))).toEqual(new Set(['true supply', 'false rental']));
      expect(new Set(sb.tables.ap_invoice_lines.map((l) => l.department))).toEqual(new Set(['rental']));
      const before = sb.tables.journal_entries.length;
      await record(sb);
      expect(sb.tables.journal_entries).toHaveLength(before);
    });

    test('booked before it was theirs: moved to the team since, it is left as it is; not moved, its O2 and its bill are booked again', async () => {
      for (const moveIt of [true, false]) {
        const sb = world({ acc_sub_departments: TEAMS });
        await record(sb);
        const before = sb.tables.journal_entries.length;
        sb.tables.conts_own_use_units = USED;
        if (moveIt) for (const l of sb.tables.journal_entry_lines) if (l.unit_id === 'u-3') Object.assign(l, { department: 'supply', sub_department_id: 'sub-inhouse' });
        await record(sb);
        expect(sb.tables.journal_entries.length - before).toBe(moveIt ? 0 : 4);
        expect([...its(sb)].sort()).toEqual((moveIt ? ITS : ITS.map((l) => (/169200/.test(l) ? l.replace(' sub-inhouse', '') : l))).sort());
      }
    });
  });

  /* chew agreed, 22 Dec 2026: a tenant's rent counts in the month it is for, not on the day it comes in. */
  describe('the rent of the units we rent to let on', () => {
    const rent = (n: number, amountSen: number) => ({ unitId: `u-${n}`, amountSen });
    const RENTS = { ...NOV, lines: [line(3, 169_200, { kind: 'LT' })], rents: [rent(3, 182_000), rent(4, 94_000), rent(5, 0)] };

    test("one entry on the month's last day takes it from what was paid ahead; sent again, nothing", async () => {
      const sb = world();
      expect(await json(call(sb, 'month', { ...RENTS, check: true }))).toMatchObject({ kinds: [{ kind: 'PS', state: 'none' }, { kind: 'LT', state: 'missing' }, { kind: 'R2R', ref: 'R2R NOV26', day: '2026-11-30', state: 'missing', invoice: null, units: 2, totalSen: 276_000 }] });
      expect(sb.tables.journal_entries).toHaveLength(0);
      expect((await json(call(sb, 'month', RENTS))).kinds[2]).toMatchObject({ state: 'recorded', units: 2, totalSen: 276_000 });
      expect(books(sb, 'RNT')).toEqual([{ doc: 'RNT-2026-11', day: '2026-11-30', lines: ['471-0000 dr 182000 u-3', '550-0060 cr 182000 u-3', '471-0000 dr 94000 u-4', '550-0060 cr 94000 u-4'] }]);
      expect(sb.tables.journal_entry_lines.filter((l) => l.account_code === '550-0060').map((l) => [l.department, l.notes])).toEqual([['rental', 'TOWER A-03, R2R NOV26'], ['rental', 'TOWER A-04, R2R NOV26']]);
      const before = sb.tables.journal_entries.length;
      expect((await json(call(sb, 'month', { ...RENTS, rents: [...RENTS.rents].reverse() }))).kinds[2]).toMatchObject({ state: 'recorded' });
      expect(sb.tables.journal_entries).toHaveLength(before);
    });

    test('changed, the month moves by the difference; a unit that waits keeps its rent, one that is no longer let on loses it', async () => {
      const sb = world();
      await call(sb, 'month', RENTS);
      const after = { ...RENTS, rents: [rent(3, 190_000)], waitingUnits: ['u-4'] };
      expect((await json(call(sb, 'month', { ...after, check: true }))).kinds[2]).toMatchObject({ state: 'changed', units: 2, totalSen: 284_000 });
      expect((await json(call(sb, 'month', after))).kinds[2]).toMatchObject({ state: 'recorded', totalSen: 284_000 });
      expect(moved(sb, '2026-11')).toEqual({ '471-0000': 284_000, '550-0060': -284_000 });
      await call(sb, 'month', { ...after, rents: [], waitingUnits: [] });
      expect(moved(sb, '2026-11')).toEqual({});
      expect(moved(sb, '2026-12')).toMatchObject({ '651-0000': 169_200 });
    });

    test('a call that does not say them leaves them as they are; one below nothing, or a unit twice, is refused', async () => {
      const sb = world();
      await call(sb, 'month', RENTS);
      const { rents: _, ...without } = RENTS;
      expect((await json(call(sb, 'month', without))).kinds.map((k: Row) => k.kind)).toEqual(['PS', 'LT']);
      expect(books(sb, 'RNT')).toHaveLength(1);
      expect((await call(sb, 'month', { ...RENTS, rents: [rent(3, -1)] })).status).toBe(400);
      expect((await call(sb, 'month', { ...RENTS, rents: [rent(3, 1), rent(3, 2)] })).status).toBe(400);
      expect(await json(call(sb, 'month', { ...RENTS, rents: [rent(9, 5_000)] }))).toMatchObject({ status: 409, message: expect.stringContaining('a unit the system does not hold') });
    });
  });

  /* chew agreed, 22 Dec 2026: the rent of a unit we only manage is its owner's money, held on 405-0004, and only our fee on
     it is income. A-01: we collect 1,000.00 at 5%; the wifi is its owner's to pay, the electricity its tenant's. A-02: the
     owner collects the rent, and pays us our fee and back what we paid. */
  describe('the units we only manage', () => {
    const bill = (kind: string, amountSen: number, text: string) => ({ kind, amountSen, text });
    const managed = (n: number, feeSen: number, over: Row = {}) => ({ unitId: `u-${n}`, feeSen, tenantPays: [], bills: [], o2: [], ...over });
    const [A1, A2] = [
      managed(1, 5_000, { tenantPays: ['electricity'], bills: [bill('internet', 8_100, 'WIFI NOV 26'), bill('electricity', 21_300, 'TNB NOV 26')] }),
      managed(2, 30_700, { bills: [bill('water', 1_100, 'WATER NOV 26'), bill('cleaning', 14_000, 'DEEP CLEAN'), bill('additional', 6_600, 'TAP')] }),
    ];
    const LM = { ...NOV, lines: [], managed: [A1, A2] };
    const held = (sb: World, unitId: string) => sb.tables.journal_entry_lines.filter((l) => l.account_code === '405-0004' && l.unit_id === unitId).reduce((n, l) => n + l.credit_sen - l.debit_sen, 0);

    test('one entry on the last day: our fee is income, and each bill comes off the account it was paid on', async () => {
      const sb = world();
      expect((await json(call(sb, 'month', LM))).kinds).toMatchObject([{ kind: 'PS', state: 'none' }, { kind: 'LT', state: 'none' }, { kind: 'LM', ref: 'LM NOV26', day: '2026-11-30', state: 'recorded', invoice: null, units: 2, totalSen: 35_700 }]);
      expect(sb.tables.ap_invoices).toHaveLength(0);
      expect(books(sb)).toEqual([{ doc: 'OWM-2026-11', day: '2026-11-30', lines: [
        '405-0004 dr 5000 u-1', '550-0100 cr 5000 u-1', '405-0004 dr 29400 u-1', '650-0030 cr 8100 u-1', '650-0020 cr 21300 u-1',
        '405-0004 dr 30700 u-2', '550-0100 cr 30700 u-2', '405-0004 dr 21700 u-2', '650-0010 cr 1100 u-2', '570-0010 cr 14000 u-2 sub-clean', '650-0120 cr 6600 u-2',
      ] }]);
      expect(sb.tables.journal_entry_lines.filter((l) => l.unit_id === 'u-1').map((l) => l.notes)).toEqual(['TOWER A-01, LM NOV26', 'TOWER A-01, LM NOV26', 'Bills and O2', 'WIFI NOV 26', 'TNB NOV 26']);
      /* The rent came in and the owner was paid theirs, less the fee and the wifi: what is short is the tenant's electricity.
         The owner of the other has paid nothing yet: the fee and the bills. */
      expect(100_000 - (100_000 - 5_000 - 8_100) + held(sb, 'u-1')).toBe(-21_300);
      expect(held(sb, 'u-2')).toBe(-(30_700 + 21_700));
    });

    test("its O2: the tenant's money passed on moves nothing, a bill the owner paid clears what we owed them, what names nothing goes with our fee", async () => {
      const sb = world();
      const own = [
        o2('passed', 4_700, 'TNB NOV'), o2('paid', 3_300, 'WATER NOV', { bill: 'water' }), o2('job', -2_900, 'CHANGE SMART LOCK'), o2('late', -1_300, 'TNB OCT', { late: true }),
        o2(null, 12_000, 'Balance carried to December 2026', { carried: true }),
      ];
      await call(sb, 'month', { ...LM, managed: [managed(1, 5_000, { tenantPays: ['electricity'], o2: own })] });
      expect(books(sb)[0]!.lines).toEqual([
        '405-0004 dr 5000 u-1', '550-0100 cr 5000 u-1',
        '405-0004 cr 11100 u-1', '405-0005 dr 3300 u-1', '550-0100 cr 2900 u-1', '550-0100 cr 1300 u-1', '305-0001 dr 12000 u-1',
      ]);
    });

    test("entered, the tenant's money passed on is no bill of ours; the same words are where the tenant does not pay it", async () => {
      const sb = world();
      const credit = (id: string, over: Row = {}) => ({ id, unitId: 'u-1', amountSen: 4_700, on: '2026-11-12', text: 'TNB NOV', bill: null, ...over });
      const credits = [credit('passed', { tenantPays: ['electricity'] }), credit('nothing', { tenantPays: [], text: 'CHANGE SMART LOCK' }), credit('ours', { tenantPays: ['water'] }), credit('share'), credit('bill', { tenantPays: ['electricity'], bill: 'electricity' })];
      expect(await json(call(sb, 'bills', { credits }))).toMatchObject({ status: 200, booked: 3, left: 0 });
      expect(moved(sb, '2026-11')).toEqual({ '405-0005': -14_100, '650-0020': 14_100 });
    });

    test('sent again, nothing; changed, the month moves by the difference; a unit that waits keeps its lines, one that is gone loses them', async () => {
      const sb = world();
      expect((await json(call(sb, 'month', { ...LM, check: true }))).kinds[2]).toMatchObject({ state: 'missing', units: 2, totalSen: 35_700 });
      expect(sb.tables.journal_entries).toHaveLength(0);
      await call(sb, 'month', LM);
      expect((await json(call(sb, 'month', { ...LM, managed: [A2, A1] }))).kinds[2]).toMatchObject({ state: 'recorded' });
      expect(sb.tables.journal_entries).toHaveLength(1);
      const after = { ...LM, managed: [{ ...A1, feeSen: 6_000, bills: [] }], waitingUnits: ['u-2'] };
      expect((await json(call(sb, 'month', { ...after, check: true }))).kinds[2]).toMatchObject({ state: 'changed', totalSen: 36_700 });
      expect((await json(call(sb, 'month', after))).kinds[2]).toMatchObject({ state: 'recorded', totalSen: 36_700 });
      expect(moved(sb, '2026-11')).toEqual({ '405-0004': 6_000 + 52_400, '550-0100': -36_700, '570-0010': -14_000, '650-0010': -1_100, '650-0120': -6_600 });
      await call(sb, 'month', { ...after, waitingUnits: [] });
      expect(moved(sb, '2026-11')).toEqual({ '405-0004': 6_000, '550-0100': -6_000 });
      expect(moved(sb, '2026-12')).toEqual({});
    });

    test('a call that does not say them leaves them as they are; a fee or a bill below nothing, or a unit twice, is refused', async () => {
      const sb = world();
      await call(sb, 'month', LM);
      const { managed: _, ...without } = LM;
      expect((await json(call(sb, 'month', without))).kinds.map((k: Row) => k.kind)).toEqual(['PS', 'LT']);
      expect(books(sb, 'OWM')).toHaveLength(1);
      for (const wrong of [[managed(1, -1)], [managed(1, 1, { bills: [bill('water', -1, 'WATER')] })], [managed(1, 1), managed(1, 2)], [managed(1, 1, { tenantPays: 'water' })]]) {
        expect((await call(sb, 'month', { ...LM, managed: wrong })).status).toBe(400);
      }
    });
  });

  test('refused whole: field staff, a month before November, a unit not held, two calls at once, a ledger that says no', async () => {
    const sb = world();
    expect((await call(sb, 'month', NOV, TECH)).status).toBe(403);
    expect((await call(sb, 'bills', { credits: [] }, TECH)).status).toBe(403);
    expect((await call(sb, 'month', { ...NOV, month: '2026-10' })).status).toBe(400);
    expect((await call(sb, 'month', { ...NOV, lines: [line(1, -5)] })).status).toBe(400);
    expect((await call(sb, 'month', { ...NOV, lines: [line(1, 5), line(1, 6)] })).status).toBe(400);
    expect(await json(call(sb, 'month', { ...NOV, lines: [line(9, 5_000)] }))).toMatchObject({ status: 409, message: expect.stringContaining('a unit the system does not hold') });
    sb.rpcHandlers.pg_try_advisory_lock = () => false;
    expect(await json(call(sb, 'month', NOV))).toMatchObject({ status: 409, error: 'busy' });
    sb.rpcHandlers.pg_try_advisory_lock = () => true;
    sb.tables.accounts.find((a) => a.account_code === '651-0000')!.is_active = false;
    expect(await json(call(sb, 'month', NOV))).toMatchObject({ status: 409, error: 'not_booked' });
    expect([sb.tables.ap_invoices, sb.tables.ap_invoice_lines, sb.tables.journal_entries, sb.tables.journal_entry_lines].map((t) => t.length)).toEqual([0, 0, 0, 0]);
  });
});
