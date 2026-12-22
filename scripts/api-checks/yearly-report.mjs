// The yearly unit report (PLAN-yearly-report.md): the statement engine's figures per unit and month, plus what The Conts
// paid cleaners. Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://postgres@127.0.0.1:55441/postgres API_BASE=http://localhost:8891 node scripts/api-checks/yearly-report.mjs
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { call, check, done } from './harness.mjs';
import { figures } from '../../src/lib/yearlyReport.ts';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};

const year = String(new Date(Date.now() + 8 * 3600e3).getUTCFullYear());
const month = `${year}-01`, next = `${year}-02`;

// A long-term unit let to tenants: its revenue is the rent the books received (chew, 22 Dec 2026: "A 实际收到的钱"),
// read through pos.ledger_unit_rent (0525) on Monthly and on Yearly alike. Its own owner, unit and ledger entries.
const LT = { owner: 'yr-lt-owner', prop: 'yr-lt-prop', unit: 'yr-lt-unit', contract: 'yr-lt-contract' };
const CO = 1, RENT = '550-0060', BANK = '310-0010';
const clearLt = async () => {
  await db(`DELETE FROM scm.journal_entries WHERE company_id = $1 AND source_doc_no LIKE 'YR-LT-%'`, CO);
  await db(`UPDATE units SET contract_id = NULL WHERE id = $1`, LT.unit);
  await db(`DELETE FROM owner_contracts WHERE id = $1`, LT.contract);
  await db(`DELETE FROM units WHERE id = $1`, LT.unit);
  await db(`DELETE FROM properties WHERE id = $1`, LT.prop);
  await db(`DELETE FROM owners WHERE id = $1`, LT.owner);
};
await clearLt();
const [unit] = await db(`SELECT u.id, u.owner_id, u.contract_id FROM units u WHERE u.parent_unit_id IS NULL AND u.owner_id IS NOT NULL ORDER BY u.id LIMIT 1`);
check('a unit to use', !!unit);
if (!unit) { done(); process.exit(1); }
const CONTRACT = 'yr-check-contract';
await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
  VALUES ($1, $2, $3, 20, '2020-01-01', NULL, $4, 'management', 'management', 0, 0, 0)
  ON CONFLICT (id) DO UPDATE SET owner_id = $2, unit_id = $3`, CONTRACT, unit.owner_id, unit.id, new Date().toISOString());
await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, CONTRACT, unit.id);
const clear = async () => {
  await db(`DELETE FROM reservations WHERE unit_id = $1 AND check_in >= $2 AND check_in < $3`, unit.id, `${month}-01`, `${next}-01`);
  await db(`DELETE FROM expenses WHERE unit_id = $1 AND incurred_on >= $2 AND incurred_on < $3`, unit.id, `${month}-01`, `${next}-01`);
  await db(`DELETE FROM tasks WHERE unit_id = $1 AND id LIKE 'yr-%'`, unit.id);
};
await clear();
await db(`INSERT INTO reservations (id, unit_id, check_in, check_out, state, channel, gross_booking_value, collected_revenue, created_at, updated_at)
  VALUES ($1, $2, $3, $4, 'checked_out', 'airbnb', 60_000, 50_000, now()::text, now()::text)`, randomUUID(), unit.id, `${month}-10`, `${month}-13`);
await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, charge_to, created_at)
  VALUES ($1, $2, 'electricity', 'Yearly report check', 5_000, 'MYR', $3, 'owner', now())`, randomUUID(), unit.id, `${month}-20`);
await db(`INSERT INTO cleaners (id, full_name, employment_type, is_active, created_at, updated_at) VALUES ('yr-cleaner', 'Yearly check', 'internal', 1, now(), now()) ON CONFLICT (id) DO NOTHING`);
const clean = (id, cleaner, pay) => db(`INSERT INTO tasks (id, unit_id, kind, state, title, due_at, completed_at, cleaner_id, cleaner_pay, requires_photo, created_at, updated_at)
  VALUES ($1, $2, 'turnover', 'resolved', 'Yearly check', $3, $3, $4, $5, 0, now(), now())`, id, unit.id, `${month}-13T12:00:00+08:00`, cleaner, pay);
await clean('yr-a', 'yr-cleaner', 6_000);
await clean('yr-b', 'yr-cleaner', 4_000);
await clean('yr-nobody', null, 9_999);   // no cleaner did it: the pay screen skips it, so does the report

let r = await call('GET', `/api/finance/yearly-report?year=${year}`, undefined, 'housekeeper');
check('only finance and management may see it', r.status === 403, r.status);
r = await call('GET', `/api/finance/yearly-report?year=${Number(year) + 1}`);
check('a year ahead is refused', r.status === 422, r.status);
r = await call('GET', `/api/finance/yearly-report?year=${year}`);
check('report loads', r.status === 200, r.text.slice(0, 300));
check('twelve months', r.json?.months?.length === 12, JSON.stringify(r.json?.months));
const row = (r.json?.rows ?? []).find(x => x.unitId === unit.id && x.month === month);
check('the unit is in the month', !!row, JSON.stringify((r.json?.rows ?? []).filter(x => x.unitId === unit.id).slice(0, 2)));
if (row) {
  check('cleaner cost counts the two finished cleans a cleaner did', row.cleanerCost === 10_000, row.cleanerCost);
  check('the electricity bill is on its month', row.electricity === 5_000, row.electricity);
  const o = await call('GET', `/api/portfolio/owner-report?month=${month}`);
  const theirs = (o.json?.rows ?? []).find(x => x.unitId === unit.id);
  const f = figures(row);
  check('revenue and gross profit equal the Overall unit report', !!theirs && f.revenue === theirs.revenue && f.gp === theirs.revenue - (theirs.cleaning + theirs.utilities + theirs.additional + theirs.misc),
    JSON.stringify({ f, theirs }));
  const pay = await call('GET', `/api/housekeeping/pay?month=${month}`);
  const unitPay = (pay.json?.rows ?? []).reduce((n, x) => n + x.unitPay, 0);
  const total = (r.json.rows ?? []).filter(x => x.month === month).reduce((n, x) => n + x.cleanerCost, 0) + (r.json.notInGrid ?? 0);
  check('cleaner cost across the grid ties to the cleaner pay screen', total === unitPay, `${total} vs ${unitPay}`);
}

// The long-term unit: RM 2,500.00 a month to its owner, no stays. The books' Long Term Income for it in the month: two
// receipts count (RM 1,200.00 on the 5th, RM 300.50 on the 20th); a draft does not, nor a receipt that was reversed with
// its reversal, nor rent booked to another department. Next month has its own receipt.
const now = new Date().toISOString();
await db(`INSERT INTO owners (id, display_name, email, created_at, updated_at) VALUES ($1, 'Tenant Let Owner', 'tenant-let-owner@example.invalid', $2, $2)`, LT.owner, now);
await db(`INSERT INTO properties (id, name, address_line, city, state, created_at, updated_at) VALUES ($1, 'Tenant Court', 'Check', 'Check', 'Check', $2, $2)`, LT.prop, now);
await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ($1, $2, $3, 'T-01', 0, 0, $4, $4)`, LT.unit, LT.prop, LT.owner, now);
await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
  VALUES ($1, $2, $3, 0, '2020-01-01', NULL, $4, 'management', 'long_term', 250000, 0, 0)`, LT.contract, LT.owner, LT.unit, now);
await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, LT.contract, LT.unit);
const madeAccounts = [];
for (const [code, name, type] of [[RENT, 'LONG TERM INCOME', 'INCOME'], [BANK, 'BANK', 'ASSET']]) {
  const made = await db(`INSERT INTO scm.accounts (company_id, account_code, account_name, account_type) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING account_code`, CO, code, name, type);
  if (made.length) madeAccounts.push(code);
}
let jeNo = 0;
const journal = async ({ id = randomUUID(), day, doc, type = 'RCT', posted = true, reversed = false, pair = null, lines }) => {
  const total = lines.reduce((n, l) => n + (l.d ?? 0), 0);
  await db(`INSERT INTO scm.journal_entries (id, je_no, entry_date, source_type, source_doc_no, total_debit_sen, total_credit_sen, posted, reversed, reversed_by_je, company_id)
    VALUES ($1, $2, $3::date, $4, $5, $6, $6, $7, $8, $9, $10)`, id, `YR-LT-JE-${++jeNo}-${id.slice(0, 8)}`, day, type, doc, total, posted, reversed, pair, CO);
  for (const [i, l] of lines.entries())
    await db(`INSERT INTO scm.journal_entry_lines (journal_entry_id, line_no, account_code, debit_sen, credit_sen, department, unit_id, company_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, id, i + 1, l.a, l.d ?? 0, l.c ?? 0, l.dept ?? 'rental', l.unit ?? null, CO);
};
const rentLines = (sen, dept) => [{ a: BANK, d: sen }, { a: RENT, c: sen, unit: LT.unit, dept }];
await journal({ day: `${month}-05`, doc: 'YR-LT-1', lines: rentLines(120_000) });
await journal({ day: `${month}-20`, doc: 'YR-LT-2', lines: rentLines(30_050) });
await journal({ day: `${month}-21`, doc: 'YR-LT-DRAFT', posted: false, lines: rentLines(99_900) });
const original = randomUUID(), contra = randomUUID();
await journal({ id: original, day: `${month}-10`, doc: 'YR-LT-REV', reversed: true, pair: contra, lines: rentLines(85_000) });
await journal({ id: contra, day: `${month}-26`, doc: 'YR-LT-REV', type: 'RCT_REVERSAL', pair: original, lines: [{ a: RENT, d: 85_000, unit: LT.unit }, { a: BANK, c: 85_000 }] });
await journal({ day: `${month}-12`, doc: 'YR-LT-SHARED', lines: rentLines(7_700, 'shared') });
await journal({ day: `${next}-03`, doc: 'YR-LT-NEXT', lines: rentLines(50_000) });

const monthly = await call('GET', `/api/portfolio/owner-report?month=${month}`);
const lt = (monthly.json?.rows ?? []).find(x => x.unitId === LT.unit);
check('a long-term unit let to tenants: its revenue is the rent the books received in the month', lt?.group === 'LT' && lt?.rentIn === 150_050 && lt?.revenue === 150_050,
  JSON.stringify(lt && { group: lt.group, rentIn: lt.rentIn, revenue: lt.revenue }) ?? monthly.text.slice(0, 300));
check('each receipt is in the drawer, by its day and document', JSON.stringify((lt?.items?.income ?? []).map(i => [i.on, i.label, i.note, i.amount]))
  === JSON.stringify([[`${month}-05`, 'Rent received', 'YR-LT-1', 120_000], [`${month}-20`, 'Rent received', 'YR-LT-2', 30_050]]), JSON.stringify(lt?.items?.income));
check("the owner's rent is the contract's, whatever the tenants paid", lt?.ltGrr === 250_000, lt?.ltGrr);
const yearly = await call('GET', `/api/finance/yearly-report?year=${year}`);
const ltMonths = (yearly.json?.rows ?? []).filter(x => x.unitId === LT.unit);
check('Yearly has the same rent, each receipt in its own month', ltMonths.find(x => x.month === month)?.revenue === 150_050 && ltMonths.find(x => x.month === next)?.revenue === 50_000,
  JSON.stringify(ltMonths.map(x => [x.month, x.revenue])));

await clearLt();
for (const code of madeAccounts) await db(`DELETE FROM scm.accounts WHERE company_id = $1 AND account_code = $2`, CO, code);
await clear();
await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, unit.contract_id ?? null, unit.id);
await db(`DELETE FROM owner_contracts WHERE id = $1`, CONTRACT);
done();
