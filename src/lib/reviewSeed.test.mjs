import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { seed, demoPayslip } from '../../scripts/lib/review-seed.mjs';

// The functions code imports its siblings without an extension (the bundler adds it); let Node try `.ts`.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) { try { return await next(s + '.ts', c); } catch {} }
  return next(s, c);
}`));
const { computePay, periodDates, DEFAULT_PAY_RULES } = await import('../../functions/_lib/payrollCalc.ts');

/** What the seed writes, table by table, without a database. */
async function seeded(today) {
  const rows = {};
  const tx = (first, ...rest) => (Array.isArray(first) && first.raw ? (rows[rest[0].table] = rest[1].rows) : typeof first === 'string' ? { table: first } : { rows: first });
  tx.unsafe = () => {};
  await seed(tx, { office: 'x', cleaner: 'x', technician: 'x' }, today);
  return rows;
}

test('the review copy has one paid payslip for last month, the demo cleaner’s own', async () => {
  const rows = await seeded('2027-01-05');
  assert.equal(rows.payslips.length, 1);
  const [slip] = rows.payslips;
  assert.equal(slip.period, '2026-12');
  assert.equal(slip.status, 'paid');
  const employee = rows.employees.find((e) => e.id === slip.employee_id);
  const cleaner = rows.cleaners.find((c) => c.id === employee.cleaner_id);
  assert.equal(cleaner.full_name, slip.employee_name);
  assert.equal(slip.bank_account, null);
});

test('its figures are what payroll itself works out for a full month', () => {
  for (const today of ['2027-01-05', '2027-03-31']) {
    const s = demoPayslip(today);
    const days = periodDates(s.period, '9999-12-31').filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0)
      .map((date) => ({ date, minutes: 480, forgotOut: false, inMin: null, outMin: null }));
    const pay = computePay({
      period: s.period, throughDay: `${s.period}-31`, basicSalarySen: s.basic_salary_sen, days, leaves: [], holidays: [], advanceSen: 0, penaltySen: 0,
      ytd: { remunerationSen: 0, epfSen: 0, pcbSen: 0 }, rules: DEFAULT_PAY_RULES,
      employee: { payBasis: 'monthly', dailyRateSen: 0, workingDaysPerMonth: 26, workingHoursPerDay: 8, otMultiplier: 1.5, leaderAllowanceSen: 0,
        epfEnabled: true, socsoEnabled: true, eisEnabled: true, pcbEnabled: false, taxResidency: null, taxCategory: null, taxChildReliefSen: null },
    });
    for (const [key, value] of Object.entries(pay)) {
      const column = key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      assert.equal(s[column], value, `${today} ${column}`);
    }
  }
});

test('the month an owner page opens on has bills for the owner to see', async () => {
  const rows = await seeded('2027-01-05');
  assert.ok(rows.expenses.some((e) => e.deduct_month === '2026-12' && e.charge_to === 'owner'));
  assert.equal(new Set(rows.expenses.map((e) => e.id)).size, rows.expenses.length);
});
