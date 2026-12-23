/* An Airbnb payout's journal entry (finance, 18 Dec 2026). Pinned:
     · posted at once, on the payout date, source ABNB with the payout's key, every line on the rental side;
     · sent twice, it is the same entry;
     · refused: field staff, lines that do not agree, a line on both sides, an account not in the chart. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import { myClaimsRouter } from './my-claims-routes';
import type { Staff } from './staff-identity';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

const CO = 1;
const FIN: Staff = { userId: 'u-fin', name: 'Mei', email: 'f@x', departmentId: 'fin', side: 'both', role: 'finance', field: false };
const TECH: Staff = { userId: 'u-tech', name: 'Ah Wai', email: 't@x', departmentId: 'maint', side: 'conts', role: 'technician', field: true };
const acct = (code: string, type: string) => ({ account_code: code, account_name: code, account_type: type, parent_code: null, is_active: true, company_id: CO });
const world = () => publicTablesOnly(fakeSb({
  accounts: [acct('310-0010', 'ASSET'), acct('550-0010', 'INCOME'), acct('660-0020', 'EXPENSE'), acct('810-0030', 'INCOME')],
  journal_entries: [], journal_entry_lines: [], acc_account_roles: [],
  acc_company_settings: [{ company_id: CO, ledger_start_date: null, fiscal_year_end_month: 8 }],
  conts_units: [{ id: 'unit-test-one' }, { id: 'unit-test-two' }],
}), ['conts_staff', 'conts_units']);
const appFor = (sb: ReturnType<typeof world>, staff: Staff) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('staff', staff); await next(); });
  a.route('/', myClaimsRouter('forward'));
  return a;
};
const post = (a: Hono<any>, body: unknown) =>
  a.request('/airbnb-journals', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, {});

// 8 Nov 2026: RM 5,111.52 = a host cancellation fee of RM 241.20 and the quarterly rebate (RM 5,352.72).
const ENTRY = {
  docNo: 'ABNB-2026-11-08-0123abcd', entryDate: '2026-11-08', narration: 'Airbnb payout 2026-11-08',
  lines: [
    { accountCode: '310-0010', debitSen: 511152, creditSen: 0, notes: 'Airbnb payout 2026-11-08' },
    { accountCode: '660-0020', debitSen: 24120, creditSen: 0, notes: 'Host cancellation fee: HMM88YEHNP' },
    { accountCode: '810-0030', debitSen: 0, creditSen: 535272, notes: 'Airbnb: Quarterly rebate' },
  ],
};

describe('an Airbnb payout journal entry', () => {
  test('posted on the payout date, source ABNB with its key, rental side; sent again it is the same entry', async () => {
    const sb = world();
    const res = await post(appFor(sb, FIN), ENTRY);
    expect(res.status).toBe(201);
    const out = await res.json() as any;
    expect(out).toMatchObject({ status: 'posted', totalSen: 535272 });
    expect(sb.tables.journal_entries).toHaveLength(1);
    expect(sb.tables.journal_entries[0]).toMatchObject({ source_type: 'ABNB', source_doc_no: ENTRY.docNo, entry_date: '2026-11-08', posted: true });
    expect(sb.tables.journal_entry_lines.map((l: any) => [l.account_code, l.debit_sen, l.credit_sen, l.department]))
      .toEqual([['310-0010', 511152, 0, 'rental'], ['660-0020', 24120, 0, 'rental'], ['810-0030', 0, 535272, 'rental']]);

    const again = await post(appFor(sb, FIN), ENTRY);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ status: 'already_posted', jeNo: out.jeNo });
    expect(sb.tables.journal_entries).toHaveLength(1);
  });

  test('refused, nothing posted: field staff, sides that do not agree, a line on both sides, an account not in the chart', async () => {
    const sb = world();
    expect((await post(appFor(sb, TECH), ENTRY)).status).toBe(403);
    const lines = ENTRY.lines;
    for (const bad of [
      { ...ENTRY, lines: [{ ...lines[0], debitSen: 511153 }, ...lines.slice(1)] },
      { ...ENTRY, lines: [{ ...lines[0], creditSen: 1 }, ...lines.slice(1)] },
      { ...ENTRY, docNo: 'not-a-payout' },
    ]) expect((await post(appFor(sb, FIN), bad)).status).toBe(400);
    const res = await post(appFor(sb, FIN), { ...ENTRY, lines: [...lines.slice(0, 2), { ...lines[2], accountCode: '899-9999' }] });
    expect(res.status).toBe(409);
    expect(sb.tables.journal_entries).toHaveLength(0);
  });

  // Finance, 21 Dec 2026: the entry is made "with units", each booking's line naming the unit it was spent in.
  test('a booking line keeps the unit it names; the bank line names none; a unit not held or not an id is refused', async () => {
    const UNIT_A = 'unit-test-one', UNIT_B = 'unit-test-two';
    const withUnits = {
      docNo: 'ABNB-2026-11-09-00aa11bb22cc', entryDate: '2026-11-09', narration: 'Airbnb payout 2026-11-09',
      lines: [
        { accountCode: '310-0010', debitSen: 30000, creditSen: 0, notes: 'Airbnb payout 2026-11-09' },
        { accountCode: '550-0010', debitSen: 0, creditSen: 10000, notes: 'Reservation: one', unitId: UNIT_A },
        { accountCode: '550-0010', debitSen: 0, creditSen: 20000, notes: 'Reservation: two', unitId: UNIT_B },
      ],
    };
    const sb = world();
    expect((await post(appFor(sb, FIN), withUnits)).status).toBe(201);
    expect(sb.tables.journal_entry_lines.map((l: any) => [l.account_code, l.unit_id ?? null]))
      .toEqual([['310-0010', null], ['550-0010', UNIT_A], ['550-0010', UNIT_B]]);

    for (const unitId of ['unit test/one', 'unit-test-none']) {
      const bad = { ...withUnits, docNo: 'ABNB-2026-11-09-00aa11bb22cd', lines: [withUnits.lines[0], { ...withUnits.lines[1], unitId }, withUnits.lines[2]] };
      expect((await post(appFor(sb, FIN), bad)).status).toBe(400);
    }
    expect(sb.tables.journal_entries).toHaveLength(1);
  });
});
