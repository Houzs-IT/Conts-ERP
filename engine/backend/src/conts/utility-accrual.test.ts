/* A utility bill's cost, booked against its accrual when the bill is sent, in the month it is for (chew, 22 Dec 2026). Pinned:
     · sent: one entry per day, Dr the kind's expense / Cr its accrual, each line with its unit; another account left alone;
     · paid, or its payment cancelled: nothing more and nothing less; synced again: nothing more;
     · rejected or withdrawn: reversed on its own day; sent again: booked again; a bill changed: that day's entry again;
     · the day: the bill's date in the month it is for, else that month's last day (wifi's period into the next month);
     · a kind whose expense account the chart lacks is skipped; a day before the ledger start is booked on the start;
     · of a unit a renovation team uses, both sides are that team's. */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { settleRequest } from './claims-voucher-hooks';
import { lineDate, planUtilityCost, syncUtilityCost } from './utility-accrual';

const acct = (code: string, active = true): Row => ({ account_code: code, account_name: code, account_type: 'X', parent_code: null, is_active: active, company_id: 1 });
const CHART = ['420-0010', '420-0020', '420-0030', '420-0040', '650-0010', '650-0020', '650-0030', '310-0000', '601-0009'];
const world = (over: { start?: string | null; chart?: string[] } = {}) => fakeSb({
  accounts: (over.chart ?? CHART).map(c => acct(c)),
  journal_entries: [], journal_entry_lines: [], acc_account_roles: [],
  acc_company_settings: [{ company_id: 1, ledger_start_date: over.start ?? null, fiscal_year_end_month: 8 }],
  payment_requests: [{ id: 'Q1', company_id: 1, request_no: 'PRQ-2611-007', type: 'PAYMENT', amount_sen: 20_000, status: 'SUBMITTED', ap_invoice_id: null, ap_paid_before_sen: 0 }],
  payment_request_lines: [
    { id: 'L1', request_id: 'Q1', sort: 0, account_code: '420-0010', amount_sen: 13_118, bill_date: '2026-10-24', description: 'Electricity 2026-10 2104', unit_id: 'U1' },
    { id: 'L2', request_id: 'Q1', sort: 1, account_code: '420-0020', amount_sen: 2_000, bill_date: '2026-10-24', description: 'Water 2026-10 9', unit_id: 'U2' },
    { id: 'L3', request_id: 'Q1', sort: 2, account_code: '420-0010', amount_sen: 3_882, bill_date: null, description: 'Electricity 2026-09 2200', unit_id: 'U2' },
    { id: 'L4', request_id: 'Q1', sort: 3, account_code: '601-0009', amount_sen: 1_000, bill_date: '2026-10-24', description: 'Expensed directly', unit_id: 'U1' },
  ],
  payment_vouchers: [{ id: 'PV1', company_id: 1, status: 'POSTED', payment_request_id: 'Q1' }],
  payment_voucher_lines: [{ id: 'V1', pv_id: 'PV1', amount_sen: 20_000, payment_request_id: null, staff_receipt_id: null }],
});
type Sb = ReturnType<typeof world>;
const uta = (sb: Sb) => sb.tables.journal_entries.filter(j => j.source_type === 'UTA');
const live = (sb: Sb) => uta(sb).filter(j => !j.reversed).map(j => ({ doc: j.source_doc_no, date: j.entry_date }));
const contras = (sb: Sb) => sb.tables.journal_entries.filter(j => j.source_type === 'UTA_REVERSAL').map(j => ({ doc: j.source_doc_no, date: j.entry_date }));
const linesOf = (sb: Sb, doc: string) => {
  const je = uta(sb).find(j => j.source_doc_no === doc && !j.reversed)!;
  return sb.tables.journal_entry_lines.filter(l => l.journal_entry_id === je.id).map(l => [l.account_code, l.debit_sen, l.credit_sen, l.unit_id]);
};
const BOTH = [{ doc: 'PRQ-2611-007/2026-10-24', date: '2026-10-24' }, { doc: 'PRQ-2611-007/2026-09-30', date: '2026-09-30' }];

describe('sent: the cost is booked at once, against the accrual', () => {
  test("one entry per day: Dr the kind's expense, Cr its accrual, each with its unit; a line on another account is left alone", async () => {
    const sb = world();
    expect(await syncUtilityCost(sb, 'Q1')).toMatchObject({ reversed: [] });
    expect(live(sb)).toEqual(BOTH);
    expect(linesOf(sb, 'PRQ-2611-007/2026-10-24')).toEqual([
      ['650-0020', 13_118, 0, 'U1'], ['420-0010', 0, 13_118, 'U1'], ['650-0010', 2_000, 0, 'U2'], ['420-0020', 0, 2_000, 'U2'],
    ]);
    expect(linesOf(sb, 'PRQ-2611-007/2026-09-30')).toEqual([['650-0020', 3_882, 0, 'U2'], ['420-0010', 0, 3_882, 'U2']]);
  });

  test('synced again, paid, or its payment cancelled: nothing more and nothing less', async () => {
    const sb = world();
    await syncUtilityCost(sb, 'Q1');
    expect(await syncUtilityCost(sb, 'Q1')).toEqual({ posted: [], reversed: [] });
    await settleRequest(sb, 'Q1');
    expect(sb.tables.payment_requests[0].status).toBe('PAID');
    sb.tables.payment_vouchers[0].status = 'CANCELLED';
    await settleRequest(sb, 'Q1');
    expect(sb.tables.payment_requests[0].status).toBe('SUBMITTED');
    expect(uta(sb)).toHaveLength(2);
    expect(live(sb)).toEqual(BOTH);
  });

  test('a request sent before this rule is brought in the next time its status moves', async () => {
    const sb = world();
    await settleRequest(sb, 'Q1');
    expect(live(sb)).toEqual(BOTH);
  });
});

/* chew agreed, 22 Dec 2026: what a showroom or a warehouse costs is the cost of the team that uses it. */
describe('a unit a renovation team uses', () => {
  const team = (id: string, department: string, fixed_key: string): Row => ({ id, company_id: 1, department, name: id, fixed_key, staff_department_id: null, active: true, sort: 0, reno_review: false });
  const used = (sb: Sb) => Object.assign(sb.tables, { acc_sub_departments: [team('t-general', 'rental', 'rental_general'), team('t-dc', 'supply', 'dreamcrafter')], conts_own_use_units: [{ id: 'U1', used_by: 'dream_crafter' }] });
  const teams = (sb: Sb) => [...new Set(sb.tables.journal_entry_lines.map(l => `${l.unit_id} ${l.department} ${l.sub_department_id ?? '-'}`))].sort();

  test("the bill and its accrual are the team's; another unit's stay Rental's; synced again, nothing more", async () => {
    const sb = world();
    used(sb);
    await syncUtilityCost(sb, 'Q1');
    expect(live(sb)).toEqual(BOTH);
    expect(teams(sb)).toEqual(['U1 supply t-dc', 'U2 rental -']);
    expect(await syncUtilityCost(sb, 'Q1')).toEqual({ posted: [], reversed: [] });
  });

  test('booked before the unit was theirs, it is not booked again', async () => {
    const sb = world();
    await syncUtilityCost(sb, 'Q1');
    used(sb);
    expect(await syncUtilityCost(sb, 'Q1')).toEqual({ posted: [], reversed: [] });
    expect(teams(sb)).toEqual(['U1 rental -', 'U2 rental -']);
  });
});

describe('turned back, sent again, changed', () => {
  test('rejected or withdrawn: the cost goes, reversed on its own day; sent again: booked again', async () => {
    for (const status of ['REJECTED', 'WITHDRAWN']) {
      const sb = world();
      await syncUtilityCost(sb, 'Q1');
      sb.tables.payment_requests[0].status = status;
      const out = await syncUtilityCost(sb, 'Q1');
      expect(out.reversed).toHaveLength(2);
      expect(live(sb)).toEqual([]);
      expect(contras(sb)).toEqual(BOTH);
      expect(sb.tables.journal_entries.find(j => j.source_type === 'UTA_REVERSAL')!.narration).toContain(`request ${status.toLowerCase()}`);
      sb.tables.payment_requests[0].status = 'SUBMITTED';
      await syncUtilityCost(sb, 'Q1');
      expect(live(sb)).toEqual(BOTH);
    }
  });

  test("a bill changed: that day's entry is reversed and booked again; the other day's stays", async () => {
    const sb = world();
    await syncUtilityCost(sb, 'Q1');
    const before = uta(sb).find(j => j.source_doc_no === 'PRQ-2611-007/2026-09-30')!.id;
    sb.tables.payment_request_lines[1].amount_sen = 2_500;
    const out = await syncUtilityCost(sb, 'Q1');
    expect(out.reversed).toHaveLength(1);
    expect(out.posted).toHaveLength(1);
    expect(contras(sb)).toEqual([{ doc: 'PRQ-2611-007/2026-10-24', date: '2026-10-24' }]);
    expect(linesOf(sb, 'PRQ-2611-007/2026-10-24')).toContainEqual(['650-0010', 2_500, 0, 'U2']);
    expect(uta(sb).find(j => j.source_doc_no === 'PRQ-2611-007/2026-09-30' && !j.reversed)!.id).toBe(before);
  });

  test("an entry on the period's end (the rule before) moves to the bill's month: reversed on its day, booked on the month's last day", async () => {
    const sb = world();
    sb.tables.payment_request_lines = [{ id: 'W1', request_id: 'Q1', sort: 0, account_code: '420-0030', amount_sen: 10_600, bill_date: '2026-12-14', description: 'Internet 2026-11 7788', unit_id: 'U1' }];
    sb.tables.journal_entries.push({ id: 'J0', company_id: 1, je_no: 'JE-2612-0001', entry_date: '2026-12-14', source_type: 'UTA', source_doc_no: 'PRQ-2611-007/2026-12-14', narration: 'Utilities PRQ-2611-007: expense against accrual', total_debit_sen: 10_600, total_credit_sen: 10_600, posted: true, reversed: false, reversed_by_je: null });
    sb.tables.journal_entry_lines.push(
      { id: 'JL1', company_id: 1, journal_entry_id: 'J0', line_no: 1, account_code: '650-0030', debit_sen: 10_600, credit_sen: 0, unit_id: 'U1', department: 'rental', notes: 'Internet 2026-11 7788' },
      { id: 'JL2', company_id: 1, journal_entry_id: 'J0', line_no: 2, account_code: '420-0030', debit_sen: 0, credit_sen: 10_600, unit_id: 'U1', department: 'rental', notes: 'Internet 2026-11 7788' },
    );
    await syncUtilityCost(sb, 'Q1');
    expect(contras(sb)).toEqual([{ doc: 'PRQ-2611-007/2026-12-14', date: '2026-12-14' }]);
    expect(live(sb)).toEqual([{ doc: 'PRQ-2611-007/2026-11-30', date: '2026-11-30' }]);
    expect(await syncUtilityCost(sb, 'Q1')).toEqual({ posted: [], reversed: [] });
  });
});

describe('which day, which account', () => {
  test("lineDate: the bill date in the month the bill is for, else that month's last day; no month named, the bill date", () => {
    expect(lineDate({ bill_date: '2026-10-24', description: 'Water 2026-10 9' })).toBe('2026-10-24');
    expect(lineDate({ bill_date: '2026-12-14', description: 'Internet 2026-11 7788' })).toBe('2026-11-30');
    expect(lineDate({ bill_date: null, description: 'Water 2026-02 9' })).toBe('2026-02-28');
    expect(lineDate({ bill_date: '2026-10-24', description: 'x' })).toBe('2026-10-24');
    expect(lineDate({ bill_date: null, description: 'Water' })).toBeNull();
    expect(lineDate({ bill_date: null, description: 'Account 1234-56 ref 2026-13' })).toBeNull();
  });

  test('a kind whose expense account is not on the chart yet is skipped; the rest books', async () => {
    const sb = world({ chart: ['420-0010', '420-0020', '650-0010'] });
    await syncUtilityCost(sb, 'Q1');
    expect(live(sb).map(e => e.doc)).toEqual(['PRQ-2611-007/2026-10-24']);
    expect(linesOf(sb, 'PRQ-2611-007/2026-10-24')).toEqual([['650-0010', 2_000, 0, 'U2'], ['420-0020', 0, 2_000, 'U2']]);
  });

  test("Indah Water books to 650-0130; 650-0040 is cleaning, never Indah Water's (chew, 17 Nov 2026)", async () => {
    const sb = world({ chart: ['420-0040', '650-0040'] });
    sb.tables.payment_request_lines = [{ id: 'L9', request_id: 'Q1', sort: 0, account_code: '420-0040', amount_sen: 20_000, bill_date: '2026-10-31', description: 'Indah Water 2026-10', unit_id: 'U1' }];
    await syncUtilityCost(sb, 'Q1');
    expect(uta(sb)).toHaveLength(0);
    sb.tables.accounts.push(acct('650-0130'));
    await syncUtilityCost(sb, 'Q1');
    expect(linesOf(sb, 'PRQ-2611-007/2026-10-31')).toEqual([['650-0130', 20_000, 0, 'U1'], ['420-0040', 0, 20_000, 'U1']]);
  });

  test('a bill from before the books start is booked on the start date', async () => {
    const sb = world({ start: '2026-10-01' });
    await syncUtilityCost(sb, 'Q1');
    expect(live(sb).map(e => e.date)).toEqual(['2026-10-24', '2026-10-01']);
  });

  test('the plan: nothing unless the cost stands', () => {
    const lines = [{ account_code: '420-0010', amount_sen: 100, bill_date: '2026-11-30', description: 'Electricity 2026-11 1', unit_id: 'U1', sort: 0 }];
    const open = new Set(['650-0020']);
    for (const status of ['SUBMITTED', 'PART_PAID', 'PAID', 'CLOSED']) expect(planUtilityCost({ request_no: 'P', status }, lines, open, null)).toHaveLength(1);
    for (const status of ['REJECTED', 'WITHDRAWN', 'RENO_REVIEW']) expect(planUtilityCost({ request_no: 'P', status }, lines, open, null)).toEqual([]);
  });
});
