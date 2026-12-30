/* What guests paid, in the months they stayed (chew, 21 Dec 2026: "收入还是要跟着payout，但是哪一个月还是要跟着他租的晚上 cut off").
   Which booking a ledger line is for is the view's work (migration 0555), tested with these entries on real SQL in
   src/lib/stayMonths.test.mjs. Pinned here:
     · each month gets its nights' share, to the sen, and a booking's moves come to nothing; a part paid later is for the
       nights after; a refund goes back to the nights; not before the books' first month, nor further back than a month;
     · a guest who moved, and one stay's money keyed on two units; cancelled, the money stays; a change is a difference;
     · over the call Property OS makes: only an entry a month, sent again nothing, and how a month then stands;
     · a receipt for a direct booking moves once saved, and with it when it is changed or voided;
     · the bank's movements and the cash flow read the same with these entries as without them. */
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeRunScmPgCommand } from '../../tests/lib/fake-scm-command';
import { loadAccountLedger } from '../acc/bank';
import { countsInTheBooks } from '../acc/reversal-pairs';
import { fakeSb, publicTablesOnly, type Row } from '../scm/lib/fake-postgrest';
import { SCM_SYSTEM_STAFF_ID } from '../scm/middleware/auth';
import type { Staff } from './staff-identity';
import { stayMoves, type StayMoney } from './stay-months';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

const later: Array<() => Promise<void>> = [];
vi.mock('../scm/lib/pg-supabase-transaction', async (orig) => ({
  ...(await orig<Record<string, unknown>>()), runScmPgCommand: fakeRunScmPgCommand, deferScmAfterCommit: (_c: unknown, effect: () => Promise<void>) => { later.push(effect); },
}));
const { myClaimsRouter } = await import('./my-claims-routes');
const { createReceiptHandler, updateReceiptHandler, voidReceiptHandler } = await import('../scm/routes/receipts');
const { buildReceiptsPayments, rpDbSources } = await import('../scm/routes/accounting-rp');

describe('which month what was paid is for', () => {
  const money = (over: Partial<StayMoney>): StayMoney => ({
    channel: 'airbnb', code: 'HMZZTEST01', unitId: 'u-1', account: '550-0010', teamId: null, month: '2026-11', bookedSen: 50_000, movedSen: 0, counted: true,
    checkIn: '2026-11-29', checkOut: '2026-12-04', from: over.checkIn ?? '2026-11-29', to: over.checkOut ?? '2026-12-04', hostSen: 50_000, ...over,
  });
  /** What each month should be given, and by unit when `unit`; a booking's moves come to nothing in every one. */
  const moves = (rows: StayMoney[], unit = false): Record<string, number> => {
    const all = stayMoves(rows), out: Record<string, number> = {};
    expect(all.reduce((n, m) => n + m.wantSen, 0)).toBe(0);
    for (const m of all) { const k = unit ? `${m.month} ${m.money.unitId}` : m.month; out[k] = (out[k] ?? 0) + m.wantSen; }
    return out;
  };

  test('each month its nights, evenly and to the sen; paid ahead or afterwards', () => {
    expect(moves([money({})])).toEqual({ '2026-11': -30_000, '2026-12': 30_000 });
    expect(moves([money({ month: '2026-12' })])).toEqual({ '2026-11': 20_000, '2026-12': -20_000 });
    expect(moves([money({ checkIn: '2026-11-30', checkOut: '2026-12-01' })])).toEqual({});
    // 100.01 over 1 night of November, 31 of December and 1 of January.
    expect(moves([money({ checkIn: '2026-11-30', checkOut: '2027-01-02', bookedSen: 10_001, hostSen: 10_001 })])).toEqual({ '2026-11': -9_698, '2026-12': 9_395, '2027-01': 303 });
  });

  test('paid in parts, or not all of it yet: the first money is for the first nights', () => {
    const stay = { checkIn: '2026-10-22', checkOut: '2026-12-01', hostSen: 40_000 }; // 10 nights and 30, 10.00 each
    expect(moves([money({ ...stay, month: '2026-10', bookedSen: 25_000 })])).toEqual({ '2026-10': -15_000, '2026-11': 15_000 });
    expect(moves([money({ ...stay, month: '2026-10', bookedSen: 25_000 }), money({ ...stay, bookedSen: 15_000 })])).toEqual({ '2026-10': -15_000, '2026-11': 15_000 });
    expect(moves([money({ ...stay, month: '2026-10', bookedSen: 8_000 }), money({ ...stay, bookedSen: 32_000 })])).toEqual({ '2026-10': 2_000, '2026-11': -2_000 });
    // More than the host payout says: each night is worth its share of what was paid.
    expect(moves([money({ ...stay, month: '2026-10', bookedSen: 80_000 })])).toEqual({ '2026-10': -60_000, '2026-11': 60_000 });
  });

  test('a refund the month after comes off the nights it is for', () => {
    const stay = { checkIn: '2026-10-28', checkOut: '2026-10-30', hostSen: 20_000 };
    expect(moves([money({ ...stay, month: '2026-10', bookedSen: 25_000 }), money({ ...stay, bookedSen: -5_000 })])).toEqual({ '2026-10': -5_000, '2026-11': 5_000 });
  });

  test('not further back than a month, nor before the books begin', () => {
    expect(moves([money({ checkIn: '2026-10-28', checkOut: '2026-10-30', month: '2026-12' })])).toEqual({});
    expect(moves([money({ checkIn: '2026-08-30', checkOut: '2026-09-02', month: '2026-09', bookedSen: 30_000, hostSen: 30_000 })])).toEqual({});
    expect(moves([money({ checkIn: '2026-08-31', checkOut: '2026-10-03', month: '2026-09', bookedSen: 33_000, hostSen: 33_000 })])).toEqual({ '2026-09': -2_000, '2026-10': 2_000 });
  });

  test('a guest who moved: each unit its own nights; one stay keyed on two units is still one stay', () => {
    const stay = { checkIn: '2026-11-29', checkOut: '2026-12-06', hostSen: 70_000 };
    expect(moves([money({ ...stay, from: '2026-11-29', to: '2026-12-01', bookedSen: 20_000 }), money({ ...stay, unitId: 'u-2', from: '2026-12-01', to: '2026-12-06', bookedSen: 50_000 })], true))
      .toEqual({ '2026-11 u-2': -50_000, '2026-12 u-2': 50_000 });
    expect(moves([money({ ...stay, bookedSen: 40_000 }), money({ ...stay, unitId: 'u-2', month: '2026-12', bookedSen: 30_000 })], true)).toEqual({ '2026-11 u-1': -20_000, '2026-12 u-1': 20_000 });
  });

  test('cancelled, its money stays where it is booked; what was moved before is what is still wanted less that', () => {
    expect(stayMoves([money({ counted: false })])).toEqual([]);
    const gone = stayMoves([money({ counted: false, movedSen: -30_000 }), money({ counted: false, month: '2026-12', bookedSen: 0, movedSen: 30_000 })]);
    expect(gone.map((m) => [m.month, m.wantSen, m.hasSen])).toEqual([['2026-11', 0, -30_000], ['2026-12', 0, 30_000]]);
    const longer = { checkOut: '2026-12-09', hostSen: 50_000 };
    expect(stayMoves([money({ ...longer, movedSen: -30_000 }), money({ ...longer, month: '2026-12', bookedSen: 0, movedSen: 30_000 })]).map((m) => [m.month, m.wantSen, m.hasSen]))
      .toEqual([['2026-11', -40_000, -30_000], ['2026-12', 40_000, 30_000]]);
  });
});

const CO = 1;
const FIN: Staff = { userId: 'u-fin', name: 'Mei', email: 'f@x', departmentId: 'fin', side: 'both', role: 'finance', field: false };
const acct = (account_code: string, account_type: string, over: Row = {}): Row =>
  ({ account_code, account_name: account_code, account_type, parent_code: null, is_active: true, company_id: CO, special_type: null, acc_money: false, ...over });
type Stay = Pick<StayMoney, 'channel' | 'code' | 'checkIn' | 'checkOut' | 'hostSen'> & { unitId: string; counted: boolean };

/** The ledger's view, and the bookings' (migration 0555: a direct booking's money is here its unit's), read from the entries as they are. */
function world(stays: Stay[]) {
  const tables: Record<string, Row[]> = {
    accounts: [acct('310-0010', 'ASSET', { acc_money: true }), acct('472-0000', 'LIABILITY'), acct('550-0010', 'INCOME'), acct('550-0040', 'INCOME'), acct('440-0000', 'LIABILITY')],
    acc_sub_departments: [{ id: 's-general', company_id: CO, department: 'rental', name: 'Rental (general)', fixed_key: 'rental_general', active: true, sort: 0 }],
    acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-09-01', fiscal_year_end_month: 8 }], acc_account_roles: [], acc_acquirers: [],
    conts_units: ['u-1', 'u-2'].map((id) => ({ id, building: 'MAPLE', unit_number: id })), conts_unit_contracts: [], projects: [], companies: [{ id: CO, code: 'CONTS' }],
    acc_receipts: [], acc_receipt_lines: [], journal_entries: [], journal_entry_lines: [],
  };
  Object.defineProperty(tables, 'v_gl_entries', { enumerable: true, get: () => tables.journal_entry_lines!.flatMap((l) => {
    const j = tables.journal_entries!.find((e) => e.id === l.journal_entry_id)!;
    return j.posted ? [{ ...l, line_id: l.id, je_no: j.je_no, entry_date: j.entry_date, source_type: j.source_type, source_doc_no: j.source_doc_no, posted: j.posted, reversed: j.reversed, reversed_by_je: j.reversed_by_je }] : [];
  }) });
  Object.defineProperty(tables, 'conts_stay_income', { enumerable: true, get: () => stays.flatMap((s) => {
    const its = tables.v_gl_entries!.filter((l) => countsInTheBooks(l) && l.unit_id === s.unitId && ['550-0010', '550-0040'].includes(l.account_code) && (s.channel === 'direct' || String(l.notes).includes(s.code)));
    const sum = (ls: Row[]) => ls.reduce((n, l) => n + l.credit_sen - l.debit_sen, 0);
    return [...new Set(its.map((l) => `${l.account_code}|${l.sub_department_id ?? ''}|${l.entry_date.slice(0, 7)}`))].sort().map((k) => {
      const [account_code, team, month] = k.split('|') as [string, string, string], here = its.filter((l) => `${l.account_code}|${l.sub_department_id ?? ''}|${l.entry_date.slice(0, 7)}` === k);
      return { channel: s.channel, code: s.code, unit_id: s.unitId, account_code, sub_department_id: team || null, month, booked_sen: sum(here.filter((l) => l.source_type !== 'STM')), moved_sen: sum(here.filter((l) => l.source_type === 'STM')),
        counted: s.counted, check_in: s.checkIn, check_out: s.checkOut, from_day: s.checkIn, to_day: s.checkOut, host_sen: s.hostSen };
    });
  }) });
  const sb = publicTablesOnly(fakeSb(tables), ['conts_units', 'conts_unit_contracts', 'conts_stay_income', 'projects']);
  sb.rpcHandlers.entity_audit_writable = () => true;
  sb.rpcHandlers.pg_try_advisory_lock = () => true;
  let n = 0;
  sb.rpcHandlers.next_doc_no_n = () => { n += 1; return n; };
  return sb;
}
type World = ReturnType<typeof world>;

function call(sb: World, method: 'POST' | 'PATCH', path: string, body: unknown, staff: Staff = FIN) {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => {
    for (const [k, v] of Object.entries({ supabase: sb, companyId: CO, companyCode: 'CONTS', allowedCompanyIds: [CO], companies: [{ id: CO, code: 'CONTS' }], user: { id: SCM_SYSTEM_STAFF_ID }, staff,
      houzsUser: { id: 9, name: 'Mei', permissions_set: new Set(['*']) } })) c.set(k, v);
    await next();
  });
  a.post('/receipts', createReceiptHandler);
  a.post('/receipts/:id/void', voidReceiptHandler);
  a.patch('/receipts/:id', updateReceiptHandler);
  a.route('/', myClaimsRouter('forward'));
  return a.request(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, {});
}
const json = async (res: Response | Promise<Response>) => { const r = await res; return { status: r.status, ...((await r.json()) as any) }; };
const move = async (sb: World, body: Row = {}, staff?: Staff) => json(call(sb, 'POST', '/stay-months', body, staff));
/** What was to run once the document was saved. */
const settle = async () => { const due = later.splice(0); for (const effect of due) await effect(); return due.length; };
/** An Airbnb payout in the bank, a line a booking. */
function payout(sb: World, day: string, ...lines: Array<[stay: Stay, sen: number]>) {
  const id = `abnb-${sb.tables.journal_entries!.length}`, sum = lines.reduce((n, [, sen]) => n + sen, 0), base = { company_id: CO, journal_entry_id: id, department: 'rental', sub_department_id: null };
  sb.tables.journal_entries!.push({ id, company_id: CO, je_no: `JE-${id}`, entry_date: day, source_type: 'ABNB', source_doc_no: id, posted: true, reversed: false, reversed_by_je: null });
  sb.tables.journal_entry_lines!.push({ ...base, id: `${id}-0`, account_code: '310-0010', debit_sen: sum, credit_sen: 0, unit_id: null, notes: null },
    ...lines.map(([s, sen], i) => ({ ...base, id: `${id}-${i + 1}`, account_code: '550-0010', debit_sen: 0, credit_sen: sen, unit_id: s.unitId, notes: `Reservation: ${s.code} · A GUEST` })));
}
/** The live entries made here: the document, its day, and each line as "account side amount unit". */
const books = (sb: World) => sb.tables.journal_entries!.filter((j) => j.source_type === 'STM' && j.posted && !j.reversed).map((j) => ({
  doc: j.source_doc_no, day: j.entry_date,
  lines: sb.tables.journal_entry_lines!.filter((l) => l.journal_entry_id === j.id).map((l) => `${l.account_code} ${l.debit_sen ? 'dr' : 'cr'} ${l.debit_sen || l.credit_sen} ${l.unit_id}`),
}));
const income = (sb: World, month: string) => sb.tables.v_gl_entries!.filter((l) => countsInTheBooks(l) && l.account_code.startsWith('550') && l.entry_date.startsWith(month)).reduce((n, l) => n + l.credit_sen - l.debit_sen, 0);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-09T03:00:00Z')); later.length = 0; });
afterEach(() => { vi.useRealTimers(); });

const A: Stay = { channel: 'airbnb', code: 'HMZZTEST01', unitId: 'u-1', checkIn: '2026-11-29', checkOut: '2026-12-04', hostSen: 50_000, counted: true };
const B: Stay = { ...A, code: 'HMZZTEST02', unitId: 'u-2', checkIn: '2026-11-28', checkOut: '2026-12-01', hostSen: 9_000 };

describe('in the ledger', () => {
  test('an entry for each month, once; the payout’s own stays, and a month says how it stands', async () => {
    const sb = world([A, B]);
    payout(sb, '2026-11-30', [A, 50_000]);
    payout(sb, '2026-12-02', [B, 9_000]);
    const own = JSON.stringify(sb.tables.journal_entries);
    expect(await move(sb, { month: '2026-12', check: true })).toEqual({ status: 200, kinds: [expect.objectContaining({ kind: 'STAY', ref: 'STAY DEC26', day: '2026-12-31', state: 'missing', units: 2, totalSen: 21_000 })] });
    expect(books(sb)).toEqual([]);

    expect(await move(sb, { month: '2026-11' })).toMatchObject({ status: 200, kinds: [{ ref: 'STAY NOV26', state: 'recorded', units: 2, totalSen: -21_000 }] });
    const made = [
      { doc: 'STM-2026-11-1', day: '2026-11-30', lines: ['550-0010 dr 30000 u-1', '472-0000 cr 30000 u-1', '472-0000 dr 9000 u-2', '550-0010 cr 9000 u-2'] },
      { doc: 'STM-2026-12-1', day: '2026-12-31', lines: ['550-0010 dr 9000 u-2', '472-0000 cr 9000 u-2', '472-0000 dr 30000 u-1', '550-0010 cr 30000 u-1'] },
    ];
    expect(books(sb)).toEqual(made);
    expect([income(sb, '2026-11'), income(sb, '2026-12')]).toEqual([29_000, 30_000]);
    expect(await move(sb)).toEqual({ status: 200, kinds: [] });
    expect(books(sb)).toEqual(made);
    expect(JSON.stringify(sb.tables.journal_entries!.filter((j) => j.source_type === 'ABNB'))).toBe(own);
    expect(sb.tables.journal_entry_lines!.filter((l) => String(l.notes).includes('stay')).map((l) => l.notes)[0]).toBe('Reservation: HMZZTEST01 · stay 2026-11-29 to 2026-12-04');
    expect(await move(sb, { month: '2026-10', check: true })).toMatchObject({ kinds: [{ state: 'none', units: 0, totalSen: 0 }] });
  });

  test('a stay changed since: only the difference, under a number of its own', async () => {
    const stay = { ...A }, sb = world([stay]);
    payout(sb, '2026-11-30', [stay, 50_000]);
    await move(sb);
    stay.counted = false;
    expect(await move(sb, { month: '2026-12', check: true })).toMatchObject({ kinds: [{ state: 'changed', units: 0, totalSen: 0 }] });
    expect(await move(sb, { month: '2026-12' })).toMatchObject({ kinds: [{ state: 'none' }] });
    expect(books(sb).slice(2)).toEqual([
      { doc: 'STM-2026-11-2', day: '2026-11-30', lines: ['472-0000 dr 30000 u-1', '550-0010 cr 30000 u-1'] },
      { doc: 'STM-2026-12-2', day: '2026-12-31', lines: ['550-0010 dr 30000 u-1', '472-0000 cr 30000 u-1'] },
    ]);
  });

  test('refused: field staff, a month that is none, a second call meanwhile; an account closed books nothing at all', async () => {
    const sb = world([A]);
    payout(sb, '2026-11-30', [A, 50_000]);
    expect(await move(sb, {}, { ...FIN, role: 'technician', field: true })).toMatchObject({ status: 403 });
    expect(await move(sb, { month: '2026-13' })).toMatchObject({ status: 400 });
    sb.rpcHandlers.pg_try_advisory_lock = () => false;
    expect(await move(sb)).toMatchObject({ status: 409, error: 'busy' });
    sb.rpcHandlers.pg_try_advisory_lock = () => true;
    sb.tables.accounts!.find((a) => a.account_code === '472-0000')!.is_active = false;
    expect(await move(sb)).toMatchObject({ status: 409, error: 'not_booked', message: expect.stringContaining('472-0000') });
    expect(books(sb)).toEqual([]);
  });

  test('the bank’s movements and the cash flow read the same with them as without', async () => {
    const sb = world([A, B]);
    payout(sb, '2026-11-30', [A, 50_000]);
    payout(sb, '2026-12-02', [B, 9_000]);
    const read = async () => [await loadAccountLedger(sb, CO, '310-0010', '2027-12-31'),
      ...await Promise.all(['2026-11', '2026-12'].map((m) => buildReceiptsPayments(CO, { from: `${m}-01`, to: `${m}-31`, byParty: false, wanted: [] }, rpDbSources(sb as any, CO, []))))];
    const before = await read();
    expect(before[0]).toMatchObject({ ok: true, movements: [{ debitSen: 50_000 }, { debitSen: 9_000 }] });
    await move(sb);
    expect(books(sb)).toHaveLength(2);
    expect(await read()).toEqual(before);
  });
});

describe('a receipt for a direct booking', () => {
  const D: Stay = { channel: 'direct', code: 'ZZ-DIRECT-1', unitId: 'u-1', checkIn: '2026-11-30', checkOut: '2026-12-30', hostSen: 60_000, counted: true };
  const line = (creditAccountCode: string, amountSen: number): Row => ({ creditAccountCode, description: 'BOOKING', amountSen, department: 'rental', unitId: 'u-1' });

  test('its money goes to the nights once it is saved, again when it is changed, and back when it is voided', async () => {
    const sb = world([D]);
    expect(await json(call(sb, 'POST', '/receipts', { payerName: 'A PAYER', receiptDate: '2026-11-28', bankAccountCode: '310-0010', lines: [line('550-0040', 60_000)] }))).toMatchObject({ status: 201 });
    expect([books(sb), await settle(), income(sb, '2026-11'), income(sb, '2026-12')]).toEqual([[], 1, 2_000, 58_000]);
    const id = sb.tables.acc_receipts![0]!.id;
    expect(await json(call(sb, 'PATCH', `/receipts/${id}`, { lines: [line('550-0040', 30_000)] }))).toMatchObject({ status: 200, reposted: true });
    expect([await settle(), income(sb, '2026-11'), income(sb, '2026-12')]).toEqual([1, 2_000, 28_000]);
    expect(await json(call(sb, 'POST', `/receipts/${id}/void`, {}))).toMatchObject({ status: 200 });
    expect([await settle(), income(sb, '2026-11'), income(sb, '2026-12')]).toEqual([1, 0, 0]);
  });

  test('one for something else asks for nothing', async () => {
    const sb = world([D]);
    await call(sb, 'POST', '/receipts', { payerName: 'A PAYER', receiptDate: '2026-11-28', bankAccountCode: '310-0010', lines: [line('440-0000', 60_000)] });
    expect([sb.tables.acc_receipts!.length, await settle()]).toEqual([1, 0]);
  });
});
