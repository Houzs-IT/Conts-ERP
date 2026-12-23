/* What finance checks beside Profit and loss · Cleaning (the Cleaning P&L page's Checks, 2 Dec 2026; moved 22 Dec
   2026). Pinned:
     · a clean with no price at all is counted: a price is the owner's charge, else the outside client's billing, else
       the clean's own; RM 0 is a price;
     · a unit's clean priced and not charged to its owner yet is counted with its price; an outside client's is not, nor
       one after an owner's own stay;
     · a clean counts in its own month (the view's job_day), never the month before or after;
     · cleaning and laundry costs left under Rental (general), tagged to it or to nothing, are listed, oldest first, a
       credit taking off; those tagged to a team or on the renovation side, reversed, not posted or of another month are not;
     · it is read with the statements' key, for a period of whole days. */
import { describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly, type Row } from '../src/scm/lib/fake-postgrest';
import { checkCleans, cleaningChecks, type CheckedJob } from '../src/acc/cleaning-checks';

const CO = 1;
type Job = CheckedJob & { id: string; job_day: string };
const job = (id: string, job_day: string, over: Partial<Job> = {}): Job =>
  ({ id, unit_id: 'u-1', job_day, stay_channel: 'airbnb', amount: 8000, billed_sen: null, owner_charged: 8000, ...over });
const JOBS: Job[] = [
  job('c1', '2026-11-03'),
  job('c2', '2026-11-04', { owner_charged: null }),
  job('c3', '2026-11-05', { owner_charged: null, amount: '13800' }),
  job('c4', '2026-11-06', { unit_id: null, billed_sen: 12000, owner_charged: null, stay_channel: null }),
  job('c5', '2026-11-07', { amount: null, owner_charged: null }),
  job('c6', '2026-11-08', { unit_id: null, amount: null, owner_charged: null, stay_channel: null }),
  job('c7', '2026-11-09', { owner_charged: null, stay_channel: 'owner_stay' }),
  job('c8', '2026-11-10', { amount: 0, owner_charged: 0 }),
  job('c9', '2026-10-31', { owner_charged: null }),
  job('c10', '2026-12-01', { amount: null, owner_charged: null }),
];

const sub = (id: string, department: string, name: string, fixed_key: string | null, sort: number) => ({ id, company_id: CO, department, name, fixed_key, staff_department_id: null, active: true, sort });
const gl = (n: number, entry_date: string, account_code: string, dr: number, cr: number, department: string, sub_department_id: string | null = null, over: Row = {}): Row => ({
  line_id: `l${n}`, je_no: `JE-${n}`, company_id: CO, entry_date, source_type: 'PV', source_doc_no: `PV-${n}`, account_code, debit_sen: dr, credit_sen: cr,
  department, sub_department_id, notes: null, posted: true, reversed: false, reversed_by_je: null, ...over,
});
const world = () => publicTablesOnly(fakeSb({
  acc_sub_departments: [
    sub('s-gen', 'rental', 'Rental (general)', 'rental_general', 10), sub('s-cln', 'rental', 'Cleaning', null, 20), sub('s-mnt', 'rental', 'Maintenance', null, 30),
    sub('s-dc', 'supply', 'Renovation (Dream Crafter)', 'dreamcrafter', 10), sub('s-co', 'shared', 'Company', 'company', 10),
  ],
  accounts: [
    { company_id: CO, account_code: '670-0010', account_name: 'CLEANING PURCHASE', account_type: 'EXPENSE' },
    { company_id: CO, account_code: '670-0020', account_name: 'LAUNDRY EXPENSE', account_type: 'EXPENSE' },
    { company_id: CO, account_code: '640-0010', account_name: 'PURCHASES', account_type: 'EXPENSE' },
    { company_id: CO, account_code: '570-0000', account_name: 'CLEANING SERVICES INCOME', account_type: 'INCOME' },
  ],
  v_gl_entries: [
    gl(1, '2026-11-16', '670-0010', 72500, 0, 'rental', 's-cln'),
    gl(2, '2026-11-27', '670-0010', 3000, 0, 'rental', null, { notes: 'Mop heads' }),
    gl(3, '2026-11-20', '670-0020', 5000, 0, 'rental', 's-gen'),
    gl(4, '2026-11-28', '670-0020', 0, 1000, 'rental'),
    gl(5, '2026-11-21', '670-0020', 2000, 0, 'rental', 's-mnt'),
    gl(6, '2026-11-22', '670-0010', 1500, 0, 'supply', 's-dc'),
    gl(7, '2026-11-23', '570-0000', 0, 20000, 'rental'),
    gl(8, '2026-11-24', '640-0010', 700, 0, 'rental'),
    gl(9, '2026-11-25', '670-0010', 9999, 0, 'rental', null, { reversed: true }),
    gl(10, '2026-11-26', '670-0010', 9999, 0, 'rental', null, { posted: false }),
    gl(11, '2026-10-31', '670-0010', 400, 0, 'rental'),
  ],
  conts_cleaning_jobs: JOBS,
}), ['conts_cleaning_jobs']);

describe("Cleaning's checks: the cleans", () => {
  test('no price; not charged to the owner yet, at the price', () => {
    expect(checkCleans(JOBS.filter((j) => j.job_day.startsWith('2026-11')))).toEqual({ noPrice: 2, notCharged: { cleans: 2, amountSen: 21800 } });
    expect(checkCleans([])).toEqual({ noPrice: 0, notCharged: { cleans: 0, amountSen: 0 } });
  });
});

describe("Cleaning's checks: the period", () => {
  test('its own cleans, and the cleaning costs left under Rental (general)', async () => {
    const r = await cleaningChecks(world(), CO, '2026-11-01', '2026-11-30');
    expect(r).toMatchObject({ from: '2026-11-01', to: '2026-11-30', noPrice: 2, notCharged: { cleans: 2, amountSen: 21800 } });
    expect(r.elsewhere.lines.map((l) => [l.jeNo, l.date, l.accountCode, l.accountName, l.amountSen, l.notes])).toEqual([
      ['JE-3', '2026-11-20', '670-0020', 'LAUNDRY EXPENSE', 5000, null],
      ['JE-2', '2026-11-27', '670-0010', 'CLEANING PURCHASE', 3000, 'Mop heads'],
      ['JE-4', '2026-11-28', '670-0020', 'LAUNDRY EXPENSE', -1000, null],
    ]);
    expect(r.elsewhere.amountSen).toBe(7000);
    expect(r.elsewhere.lines[0]!.source).toBe('PV PV-3');
  });

  test('several months together', async () => {
    const r = await cleaningChecks(world(), CO, '2026-10-01', '2026-12-31');
    expect(r).toMatchObject({ noPrice: 3, notCharged: { cleans: 3, amountSen: 29800 } });
    expect(r.elsewhere.amountSen).toBe(7400);
  });

  test('a ledger with no cleaning account: nothing listed, the cleans still checked', async () => {
    const sb = publicTablesOnly(fakeSb({
      acc_sub_departments: [sub('s-gen', 'rental', 'Rental (general)', 'rental_general', 10)], accounts: [], v_gl_entries: [], conts_cleaning_jobs: JOBS,
    }), ['conts_cleaning_jobs']);
    expect(await cleaningChecks(sb, CO, '2026-11-01', '2026-11-30')).toMatchObject({ noPrice: 2, elsewhere: { amountSen: 0, lines: [] } });
  });
});

describe('who reads it', () => {
  test("the statements' key, and a period of whole days", async () => {
    const { Hono } = await import('hono');
    const { cleaningChecksHandler } = await import('../src/acc/cleaning-checks');
    const appWith = (perms: string[]) => {
      const a = new Hono();
      a.use('*', async (c, next) => { c.set('supabase' as never, world() as never); c.set('companyId' as never, CO as never); c.set('houzsUser' as never, { name: 'x', permissions_set: new Set(perms) } as never); await next(); });
      a.get('/r', cleaningChecksHandler as never);
      return a;
    };
    const books = ['scm.payment_voucher.post'];
    expect((await appWith([]).request('/r?from=2026-11-01&to=2026-11-30')).status).toBe(403);
    expect((await appWith(books).request('/r?from=2026-11&to=2026-11-30')).status).toBe(400);
    const ok = await appWith(books).request('/r?from=2026-11-01&to=2026-11-30');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ noPrice: 2, notCharged: { cleans: 2 }, elsewhere: { amountSen: 7000 } });
  });
});
