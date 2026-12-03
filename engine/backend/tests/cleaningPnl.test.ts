/* Cleaning P&L (chew, 2 Dec 2026). Pinned:
     · a clean counts in its own month (the view's job_day), never the month before or after;
     · charged is the owner's charge, else the outside client's billing, else the price; the cleaner's pay is the
       invoice, else the clean's pay; the company's share is what is left;
     · a clean with no price, or no cleaner's pay, is left out and counted under the checks; an owner's clean not
       charged yet counts at its price and is flagged;
     · the team's costs are the month's posted expense lines tagged to Cleaning (a credit takes off; income, reversed
       entries and other months do not count), and the laundry left under Rental (general), tagged or not (chew,
       3 Dec 2026: "要算cleaning part"), marked as such;
     · other cleaning costs left under Rental (general) are listed and not counted; laundry or cleaning costs tagged to
       another team or on the renovation side are neither; with no Cleaning team, the laundry is only listed;
     · profit is the company's share less the team's costs;
     · it is read with the statements' key. */
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';
import { cleaningPnl, monthRange, splitCleans, type CleanJob } from '../src/acc/cleaning-pnl';

const CO = 1;
const sub = (id: string, department: string, name: string, fixed_key: string | null, sort: number) => ({ id, company_id: CO, department, name, fixed_key, staff_department_id: null, active: true, sort });
const je = (id: string, date: string, over: Row = {}): Row => ({ id, company_id: CO, je_no: `JE-${id}`, entry_date: date, source_type: 'PV', source_doc_no: `PV-${id}`, posted: true, reversed: false, reversed_by_je: null, ...over });
const ln = (je_id: string, account_code: string, dr: number, cr: number, department: string, sub_department_id: string | null = null): Row =>
  ({ id: `${je_id}-${account_code}-${dr}-${cr}`, company_id: CO, journal_entry_id: je_id, account_code, debit_sen: dr, credit_sen: cr, department, sub_department_id, unit_id: null, notes: null });
const job = (id: string, job_day: string, over: Partial<CleanJob> = {}): CleanJob =>
  ({ id, kind: 'turnover', unit_id: 'u-1', job_day, amount: 8000, cleaner_pay: 7000, billed_sen: null, owner_charged: 8000, invoiced: null, ...over });

const JOBS: CleanJob[] = [
  job('c1', '2026-11-03'),
  job('c2', '2026-11-04', { owner_charged: null }),
  job('c3', '2026-11-05', { kind: 'deep_clean', amount: 13800, cleaner_pay: 13800, owner_charged: 13800 }),
  job('c4', '2026-11-06', { unit_id: null, amount: 10000, billed_sen: 12000, cleaner_pay: 6000, owner_charged: null }),
  job('c5', '2026-11-07', { amount: null, cleaner_pay: null, owner_charged: null }),
  job('c6', '2026-11-08', { amount: 6500, cleaner_pay: null, owner_charged: null }),
  job('c7', '2026-10-31'),
  job('c8', '2026-12-01'),
  job('c9', '2026-11-30', { owner_charged: 9000, invoiced: 7500 }),
];

const world = () => publicTablesOnly(fakeSb({
  acc_sub_departments: [
    sub('s-gen', 'rental', 'Rental (general)', 'rental_general', 10), sub('s-cln', 'rental', 'Cleaning', null, 20), sub('s-mnt', 'rental', 'Maintenance', null, 30),
    sub('s-dc', 'supply', 'Renovation (Dream Crafter)', 'dreamcrafter', 10), sub('s-tc', 'supply', 'In-house Reno (The Conts)', 'theconts', 20),
    sub('s-co', 'shared', 'Company', 'company', 10),
  ],
  accounts: [
    { company_id: CO, account_code: '670-0010', account_name: 'CLEANING PURCHASE', account_type: 'EXPENSE' },
    { company_id: CO, account_code: '670-0020', account_name: 'LAUNDRY EXPENSE', account_type: 'EXPENSE' },
    { company_id: CO, account_code: '653-0000', account_name: 'AGENT RESERVATION COMMISION', account_type: 'EXPENSE' },
    { company_id: CO, account_code: '570-0000', account_name: 'CLEANING SERVICES INCOME', account_type: 'INCOME' },
    { company_id: CO, account_code: '310-0010', account_name: 'Bank', account_type: 'ASSET' },
  ],
  journal_entries: [
    je('1', '2026-11-16'), je('2', '2026-11-19'), je('3', '2026-11-20'), je('4', '2026-11-21'), je('5', '2026-11-22'), je('6', '2026-11-23'),
    je('7', '2026-11-24', { reversed: true }), je('8', '2026-10-30'), je('9', '2026-11-25'), je('10', '2026-11-26'),
    je('11', '2026-11-27'), je('12', '2026-11-28'), je('13', '2026-11-29'),
  ],
  journal_entry_lines: [
    ln('1', '670-0010', 72500, 0, 'rental', 's-cln'), ln('1', '310-0010', 0, 72500, 'rental'),
    ln('2', '653-0000', 40000, 0, 'rental', 's-cln'), ln('2', '310-0010', 0, 40000, 'rental'),
    ln('3', '670-0020', 735180, 0, 'rental'), ln('3', '310-0010', 0, 735180, 'rental'),
    ln('4', '670-0010', 5000, 0, 'supply', 's-tc'), ln('4', '310-0010', 0, 5000, 'supply'),
    ln('5', '570-0000', 0, 20000, 'rental', 's-cln'), ln('5', '310-0010', 20000, 0, 'rental'),
    ln('6', '670-0010', 4000, 0, 'rental', 's-mnt'), ln('6', '310-0010', 0, 4000, 'rental'),
    ln('7', '670-0010', 99999, 0, 'rental', 's-cln'), ln('7', '310-0010', 0, 99999, 'rental'),
    ln('8', '670-0010', 1000, 0, 'rental', 's-cln'), ln('8', '310-0010', 0, 1000, 'rental'),
    ln('9', '670-0020', 1000, 0, 'rental', 's-gen'), ln('9', '310-0010', 0, 1000, 'rental'),
    ln('10', '670-0010', 0, 2500, 'rental', 's-cln'), ln('10', '310-0010', 2500, 0, 'rental'),
    ln('11', '670-0010', 3000, 0, 'rental'), ln('11', '310-0010', 0, 3000, 'rental'),
    ln('12', '670-0020', 2000, 0, 'rental', 's-mnt'), ln('12', '310-0010', 0, 2000, 'rental'),
    ln('13', '670-0020', 1500, 0, 'supply', 's-dc'), ln('13', '310-0010', 0, 1500, 'supply'),
  ],
  conts_cleaning_jobs: JOBS,
}), ['conts_cleaning_jobs']);

describe('cleaning P&L: the cleans', () => {
  test("a month's first and last day", () => {
    expect(monthRange('2026-11')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  test("charged, the cleaner's pay and the company's share, by who pays and the type of clean", () => {
    const r = splitCleans(JOBS.filter((j) => j.job_day.startsWith('2026-11')));
    expect(r.rows.map((x) => [x.who, x.label, x.cleans, x.chargedSen, x.cleanerPaySen, x.companySen])).toEqual([
      ['owner', 'Basic clean', 3, 25000, 21500, 3500],
      ['owner', 'Deep clean', 1, 13800, 13800, 0],
      ['outside', 'Basic clean', 1, 12000, 6000, 6000],
    ]);
    expect(r.cleans).toEqual({ cleans: 5, chargedSen: 50800, cleanerPaySen: 41300, companySen: 9500 });
  });

  test("no price or no cleaner's pay: left out and counted; not charged to the owner yet: counted at the price", () => {
    const r = splitCleans(JOBS.filter((j) => j.job_day.startsWith('2026-11')));
    expect(r.checks).toEqual({ noPrice: 1, noPay: { cleans: 1, chargedSen: 6500 }, notCharged: { cleans: 1, amountSen: 8000 } });
  });

  test('a cleaner pay of RM 0 is a pay, not a missing one', () => {
    const r = splitCleans([job('z', '2026-11-01', { cleaner_pay: 0 })]);
    expect(r.cleans).toEqual({ cleans: 1, chargedSen: 8000, cleanerPaySen: 0, companySen: 8000 });
    expect(r.checks.noPay.cleans).toBe(0);
  });
});

describe('cleaning P&L: the month', () => {
  test("each clean in its own month; the team's tagged expense lines and the laundry; profit is the share less them", async () => {
    const r = await cleaningPnl(world(), CO, '2026-11');
    expect(r).toMatchObject({ month: '2026-11', from: '2026-11-01', to: '2026-11-30' });
    expect(r.cleans).toEqual({ cleans: 5, chargedSen: 50800, cleanerPaySen: 41300, companySen: 9500 });
    expect(r.team.name).toBe('Cleaning');
    expect(r.team.lines.map((l) => [l.jeNo, l.accountCode, l.amountSen])).toEqual([
      ['JE-1', '670-0010', 72500], ['JE-2', '653-0000', 40000], ['JE-3', '670-0020', 735180], ['JE-9', '670-0020', 1000], ['JE-10', '670-0010', -2500],
    ]);
    expect(r.team.accounts).toEqual([
      { accountCode: '653-0000', accountName: 'AGENT RESERVATION COMMISION', amountSen: 40000 },
      { accountCode: '670-0010', accountName: 'CLEANING PURCHASE', amountSen: 70000 },
      { accountCode: '670-0020', accountName: 'LAUNDRY EXPENSE', amountSen: 736180 },
    ]);
    expect(r.team.costSen).toBe(846180);
    expect(r.profitSen).toBe(9500 - 846180);
  });

  test('laundry left under Rental (general) counts, marked; other cleaning costs there are listed, not counted', async () => {
    const r = await cleaningPnl(world(), CO, '2026-11');
    expect(r.team.lines.filter((l) => l.underGeneral).map((l) => [l.jeNo, l.accountName, l.amountSen])).toEqual([['JE-3', 'LAUNDRY EXPENSE', 735180], ['JE-9', 'LAUNDRY EXPENSE', 1000]]);
    expect(r.team.lines.filter((l) => !l.underGeneral).map((l) => l.jeNo)).toEqual(['JE-1', 'JE-2', 'JE-10']);
    expect(r.checks.elsewhere.lines.map((l) => [l.jeNo, l.accountName, l.amountSen])).toEqual([['JE-11', 'CLEANING PURCHASE', 3000]]);
    expect(r.checks.elsewhere.amountSen).toBe(3000);
    // Laundry tagged to Maintenance (JE-12) or on the renovation side (JE-13) is neither counted nor listed.
    const seen = [...r.team.lines, ...r.checks.elsewhere.lines].map((l) => l.jeNo);
    expect(seen).not.toContain('JE-12');
    expect(seen).not.toContain('JE-13');
  });

  test('with no Cleaning team, the laundry left under Rental (general) is only listed', async () => {
    const sb = publicTablesOnly(fakeSb({
      acc_sub_departments: [sub('s-gen', 'rental', 'Rental (general)', 'rental_general', 10), sub('s-mnt', 'rental', 'Maintenance', null, 30), sub('s-co', 'shared', 'Company', 'company', 10)],
      accounts: [
        { company_id: CO, account_code: '670-0010', account_name: 'CLEANING PURCHASE', account_type: 'EXPENSE' },
        { company_id: CO, account_code: '670-0020', account_name: 'LAUNDRY EXPENSE', account_type: 'EXPENSE' },
      ],
      journal_entries: [je('3', '2026-11-20'), je('11', '2026-11-27')],
      journal_entry_lines: [ln('3', '670-0020', 735180, 0, 'rental'), ln('11', '670-0010', 3000, 0, 'rental')],
      conts_cleaning_jobs: JOBS,
    }), ['conts_cleaning_jobs']);
    const r = await cleaningPnl(sb, CO, '2026-11');
    expect(r.team).toEqual({ name: null, costSen: 0, accounts: [], lines: [] });
    expect(r.checks.elsewhere.lines.map((l) => [l.jeNo, l.amountSen])).toEqual([['JE-3', 735180], ['JE-11', 3000]]);
    expect(r.profitSen).toBe(9500);
  });

  test('October has only its own cleans and costs', async () => {
    const r = await cleaningPnl(world(), CO, '2026-10');
    expect(r.cleans.cleans).toBe(1);
    expect(r.team.costSen).toBe(1000);
  });

  test('a ledger with no Cleaning department: no team costs, the cleans still count', async () => {
    const sb = publicTablesOnly(fakeSb({
      acc_sub_departments: [sub('s-gen', 'rental', 'Rental (general)', 'rental_general', 10), sub('s-dc', 'supply', 'Renovation (Dream Crafter)', 'dreamcrafter', 10), sub('s-co', 'shared', 'Company', 'company', 10)],
      accounts: [], journal_entries: [], journal_entry_lines: [], conts_cleaning_jobs: JOBS,
    }), ['conts_cleaning_jobs']);
    const r = await cleaningPnl(sb, CO, '2026-11');
    expect(r.team).toEqual({ name: null, costSen: 0, accounts: [], lines: [] });
    expect(r.profitSen).toBe(9500);
  });
});

describe('who reads it', () => {
  test("the statements' key, and a month", async () => {
    const { Hono } = await import('hono');
    const { cleaningPnlHandler } = await import('../src/acc/cleaning-pnl');
    const appWith = (perms: string[]) => {
      const a = new Hono();
      a.use('*', async (c, next) => { c.set('supabase' as never, world() as never); c.set('companyId' as never, CO as never); c.set('houzsUser' as never, { name: 'x', permissions_set: new Set(perms) } as never); await next(); });
      a.get('/r', cleaningPnlHandler as never);
      return a;
    };
    expect((await appWith([]).request('/r?month=2026-11')).status).toBe(403);
    expect((await appWith(['scm.payment_voucher.post']).request('/r?month=2026-13')).status).toBe(400);
    const ok = await appWith(['scm.payment_voucher.post']).request('/r?month=2026-11');
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { profitSen: number }).profitSen).toBe(9500 - 846180);
  });
});
