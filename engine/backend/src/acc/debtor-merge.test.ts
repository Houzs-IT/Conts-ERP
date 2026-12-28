/* One customer under two codes, merged into one (chew, 17 Nov 2026). */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { keptCodes, loadKeptCodes, mergeDebtors } from './debtor-merge';

const CO = 1;
const acct = (code: string, type: string, special: string | null = null): Row => ({ account_code: code, account_name: code, account_type: type, parent_code: null, is_active: true, company_id: CO, special_type: special });
const world = () => fakeSb({
  accounts: [acct('301-0000', 'ASSET', 'SDC'), acct('310-0010', 'ASSET')],
  acc_account_roles: [], journal_entries: [], journal_entry_lines: [],
  acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-09-01', fiscal_year_end_month: 8 }],
  debtors: [
    { id: 'd1', code: '301-M144', name: 'MR WHISKEY (LEGACY OUG A26-03)', control_account: '301-0000', is_active: true, company_id: CO },
    { id: 'd2', code: '301-M299', name: 'MR WHISKEY', control_account: '301-0000', is_active: true, company_id: CO },
  ],
  v_gl_entries: [{ line_id: 1, company_id: CO, party_code: '301-M299', account_code: '301-0000', debit_sen: 0, credit_sen: 1_972_400 }],
  mfg_sales_orders: [{ doc_no: 'TC-SO-2608-003', company_id: CO, debtor_code: '301-M299', debtor_name: 'MR WHISKEY' }],
  sales_invoices: [], customer_credits: [],
});

describe('merging a customer filed under two codes', () => {
  test('a dry run says what would move and changes nothing', async () => {
    const sb = world();
    const r = await mergeDebtors(sb, CO, '301-M299', '301-M144', '2026-11-17', true);
    expect(r).toEqual({ ok: true, merge: { from: '301-M299', to: '301-M144', date: '2026-11-17', moves: [{ accountCode: '301-0000', balanceSen: -1_972_400 }],
      orders: ['TC-SO-2608-003'], invoices: [], credits: 0, done: false } });
    expect(sb.tables.journal_entries).toHaveLength(0);
    expect(sb.tables.mfg_sales_orders[0]!.debtor_code).toBe('301-M299');
  });
  test('the balance moves party on the same control, the order follows, the old code is switched off', async () => {
    const sb = world();
    const r = await mergeDebtors(sb, CO, '301-M299', '301-M144', '2026-11-17', false);
    expect(r.ok && r.merge.done).toBe(true);
    expect(sb.tables.journal_entries[0]).toMatchObject({ source_type: 'DMERGE', source_doc_no: '301-M299>301-M144', entry_date: '2026-11-17' });
    expect(sb.tables.journal_entry_lines.map((l) => [l.account_code, l.debit_sen, l.credit_sen, l.party_code])).toEqual([
      ['301-0000', 1_972_400, 0, '301-M299'], ['301-0000', 0, 1_972_400, '301-M144'],
    ]);
    expect(sb.tables.mfg_sales_orders[0]).toMatchObject({ debtor_code: '301-M144', debtor_name: 'MR WHISKEY (LEGACY OUG A26-03)' });
    expect(sb.tables.debtors.find((d) => d.code === '301-M299')).toMatchObject({ is_active: false });
  });
  test('the same code twice, or a code that is not a customer, is refused', async () => {
    expect(await mergeDebtors(world(), CO, '301-M144', '301-M144', '2026-11-17', true)).toMatchObject({ ok: false, status: 400 });
    expect(await mergeDebtors(world(), CO, '301-X999', '301-M144', '2026-11-17', true)).toMatchObject({ ok: false, status: 404 });
  });
});

describe('the code a merged customer goes by', () => {
  test('a customer merged twice goes by the last code kept, one merged back by its own', () => {
    expect([...keptCodes(['A-1>B-1', 'D-1>E-1', 'B-1>C-1'])]).toEqual([['A-1', 'C-1'], ['D-1', 'E-1'], ['B-1', 'C-1']]);
    expect([...keptCodes(['A-1>B-1', 'B-1>A-1'])]).toEqual([['B-1', 'A-1']]);
    expect(keptCodes([null, '', 'A-1', 'A-1>', '>B-1', 'A-1>A-1']).size).toBe(0);
  });
  test('the journal a merge posts is what the reports read', async () => {
    const sb = world();
    expect(await loadKeptCodes(sb, CO)).toEqual({ ok: true, into: new Map() });
    await mergeDebtors(sb, CO, '301-M299', '301-M144', '2026-11-17', false);
    expect(await loadKeptCodes(sb, CO)).toEqual({ ok: true, into: new Map([['301-M299', '301-M144']]) });
  });
  test("read in the order they were made: this company's, in the books, and none that was reversed", async () => {
    const made = (id: string, doc: string, at: string, over: Row = {}): Row => ({ id, company_id: CO, source_type: 'DMERGE', source_doc_no: doc, posted: true, reversed: false, reversed_by_je: null, created_at: at, ...over });
    const sb = fakeSb({ journal_entries: [
      made('j2', 'B-1>C-1', '2026-12-03T02:00:00Z'), made('j1', 'A-1>B-1', '2026-11-17T02:00:00Z'),
      made('j3', 'F-1>G-1', '2026-12-04T02:00:00Z', { reversed: true, reversed_by_je: 'j4' }), made('j4', 'F-1>G-1', '2026-12-05T02:00:00Z', { reversed_by_je: 'j3' }),
      made('j5', 'H-1>K-1', '2026-12-06T02:00:00Z', { posted: false }), made('j6', 'L-1>N-1', '2026-12-06T02:00:00Z', { company_id: 9 }),
      made('j7', 'P-1>Q-1', '2026-12-06T02:00:00Z', { source_type: 'MANUAL' }),
    ] });
    expect(await loadKeptCodes(sb, CO)).toEqual({ ok: true, into: new Map([['A-1', 'C-1'], ['B-1', 'C-1']]) });
  });
});
