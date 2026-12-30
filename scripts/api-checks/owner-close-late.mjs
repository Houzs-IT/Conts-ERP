// Owner statement close, part 2b (chew, 12 Nov 2026; plan
// docs/superpowers/plans/2026-11-12-owner-report-locks-part2b-company-share.md). A late change to a locked month reaches
// the company's own figures in the month the owner's share goes to (chew's choice A, 11 Nov 2026: "A：算进下个月"):
//   - the company's share: one row per lock per month in company_late_changes, posted once, split between the income
//     and deductions locks as the owner's is, skipping a month whose O2 is locked, carried back on unlock;
//   - a managed unit's rent filled in after a month was locked without it (0527): the locked month stays as it was and
//     posts nothing late; unlocked, locked and made final again, it has the rent.
// Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55442/postgres API_BASE=http://localhost:8788 node scripts/api-checks/owner-close-late.mjs
import postgres from 'postgres';
import { call, check, done } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const OCT = '2026-10', NOV = '2026-11';
const now = new Date().toISOString();
const near = (a, b, by = 1) => Math.abs(Number(a) - Number(b)) <= by;

let r = await call('GET', `/api/owner-close/summary?month=${OCT}`);
check('the month reads', r.status === 200 && !!r.json?.counts?.income, r.text.slice(0, 300));
if (r.status !== 200) done();

// The check's own owner, building and units, so the checks before it in CI cannot get in its way. A local rerun starts
// from a clean slate. L-01: a management contract at the default fee, the misc charge on. The Overall unit report
// lists only units with a contract (#909), so the check's units that it reads have one.
const OWNER = 'ocl-owner', PROP = 'ocl-prop', UNIT = 'ocl-u';
const dropAll = async () => {
  for (const o of ['ocl-mo1', 'ocl-mo2']) await dropOwner(o);
  await dropOwner(OWNER);
  await db(`DELETE FROM properties WHERE id = $1`, PROP);
};
const dropOwner = async (OWNER) => {
  const ofOwner = 'SELECT id FROM units WHERE owner_id = $1';
  await db(`DELETE FROM company_late_changes WHERE unit_id IN (${ofOwner})`, OWNER);
  await db(`DELETE FROM statement_lines WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, OWNER);
  await db(`DELETE FROM statement_units WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, OWNER);
  await db(`DELETE FROM owner_statements WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM owner_adjustments WHERE owner_id = $1`, OWNER);
  for (const table of ['owner_report_locks', 'expenses', 'reservations', 'owner_contracts']) await db(`DELETE FROM ${table} WHERE unit_id IN (${ofOwner})`, OWNER);
  await db(`UPDATE units SET contract_id = NULL WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM units WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM owners WHERE id = $1`, OWNER);
};
await dropAll();
await db(`INSERT INTO owners (id, display_name, email, created_at, updated_at) VALUES ($1, 'Late Owner', 'late-owner@example.invalid', $2, $2)`, OWNER, now);
await db(`INSERT INTO properties (id, name, address_line, city, state, created_at, updated_at) VALUES ($1, 'Late Court', 'Check', 'Check', 'Check', $2, $2)`, PROP, now);
await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ($1, $2, $3, 'L-01', 0, 1, $4, $4)`, UNIT, PROP, OWNER, now);
const [u] = await db(`SELECT u.id, u.owner_id, u.unit_number, p.name AS property_name FROM units u JOIN properties p ON p.id = u.property_id WHERE u.id = $1`, UNIT);
check('the check has its own owner and unit', !!u, 'not created');
if (!u) done();

const settings = Object.fromEntries((await db(`SELECT key, value FROM settings WHERE key IN ('locale.managementFeePct', 'finance.default_fee_pct', 'report.miscChargeMonthly')`)).map(s => [s.key, s.value]));
const defaultFee = Number(settings['locale.managementFeePct'] ?? settings['finance.default_fee_pct'] ?? 25);
const pct = 100 - defaultFee; // L-01's contract is at the default fee
const contractFor = async (id, unitId) => {
  await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
    VALUES ($1, $2, $3, $4, '2020-01-01', NULL, $5, 'management', 'management', 0, 0, 1)`, id, OWNER, unitId, defaultFee, now);
  await db('UPDATE units SET contract_id = $1 WHERE id = $2', id, unitId);
};
await contractFor('ocl-cu', UNIT);
const miscMonthly = Number(settings['report.miscChargeMonthly'] ?? 10000);
const misc = nights => Math.round(miscMonthly * Math.min(1, nights / 31));
const owner = net => Math.round((net * pct) / 100);
const company = net => net - owner(net);
const day = n => new Date(Date.UTC(2026, 9, n)).toISOString().slice(0, 10); // day(1) = 1 Oct

const lock = (stage, unitIds) => call('POST', '/api/owner-close/lock', { month: OCT, stage, unitIds });
const unlock = (stage, unitId, reason) => call('POST', '/api/owner-close/unlock', { month: OCT, stage, unitIds: [unitId], reason });
const generate = (month, ownerId = OWNER) => call('POST', '/api/statements/generate', { period: month, ownerIds: [ownerId] });
const lockId = async (unitId, stage, month = OCT) => (await db(`SELECT id FROM owner_report_locks WHERE unit_id = $1 AND stage = $2 AND month = $3`, unitId, stage, month))[0]?.id ?? null;
// The company's rows for a unit, each with the stage of the lock it came from (a carried row keeps its lock's id).
const companyRows = (unitId) => db(`SELECT c.id, c.month, c.amount, c.description, c.reference FROM company_late_changes c WHERE c.unit_id = $1 ORDER BY c.month, c.id`, unitId);
const ofLock = (rows, id) => rows.filter(x => x.reference === `stage-lock:${id}`);
const ownerLate = (unitId, stage) => db(`SELECT id, amount, occurred_on FROM owner_adjustments
  WHERE unit_id = $1 AND source = 'stage_lock' AND description LIKE $2 ORDER BY occurred_on, id`, unitId, `% ${stage} for %`);
const sum = (rows) => rows.reduce((n, x) => n + Number(x.amount), 0);

// ── The company's share of a late change ──
const S1 = 'ocl-s1';
await db(`INSERT INTO reservations (id, unit_id, channel, external_ref, state, check_in, check_out, gross_booking_value, channel_fee, collected_revenue, created_at, updated_at)
  VALUES ($1, $2, 'direct', $1, 'checked_out', $3, $4, 50000, 0, 50000, $5, $5)`, S1, u.id, day(2), day(7), now);
r = await generate(OCT);
check("October's draft is generated", r.status < 300, r.text);
r = await lock('income', [u.id]);
const incomeLock = await lockId(u.id, 'income');
check('October income is locked', r.status === 201 && !!incomeLock, r.text);

// C1: Airbnb (here, the booking value) pays RM 100 more after the lock. The owner's share goes to November as an owner
// adjustment; the company's share goes to November too, as a company row.
await db(`UPDATE reservations SET gross_booking_value = gross_booking_value + 10000, collected_revenue = collected_revenue + 10000 WHERE id = $1`, S1);
await generate(NOV);
let rows = await companyRows(u.id);
let inc = await ownerLate(u.id, 'income');
check("C1: the company's share of a late change goes to November",
  ofLock(rows, incomeLock).length === 1 && ofLock(rows, incomeLock)[0].month === NOV && near(ofLock(rows, incomeLock)[0].amount, company(10000))
    && ofLock(rows, incomeLock)[0].description === `Late change to Late Court L-01 income for October 2026 (income locked)`
    && inc.length === 1 && near(inc[0].amount, owner(10000)), `${JSON.stringify(rows)} want ${company(10000)}; owner ${JSON.stringify(inc)}`);
check("C1: … and the owner's and the company's shares add up to the change", near(sum(rows) + sum(inc), 10000), `${sum(rows)} + ${sum(inc)}`);

// C2: the late update runs again (generate, reconciliation, the 15-minute cron): nothing is posted twice.
await generate(NOV);
const again = await companyRows(u.id);
check('C2: running the late update again changes nothing', JSON.stringify(again) === JSON.stringify(rows), `${JSON.stringify(again)} vs ${JSON.stringify(rows)}`);

// ── R: the company views take the company's share in November ──
{
  const want = ofLock(rows, incomeLock)[0]?.amount;
  const port = (await call('GET', `/api/portfolio/owner-report?month=${NOV}`)).json;
  const pRow = port?.rows?.find(x => x.unitId === u.id);
  check('R1: the Overall owner report has the late change in November', !!want && pRow?.late === want, `${JSON.stringify(pRow)} want late ${want}`);
  const year = (await call('GET', '/api/finance/yearly-report?year=2026')).json;
  const yRow = year?.rows?.find(x => x.unitId === u.id && x.month === NOV);
  check('R2: the Yearly report has it in November', !!want && yRow?.late === want, `${JSON.stringify(yRow)} want late ${want}`);
  const fin = (await call('GET', `/api/finance/unit-pnl?from=${NOV}&to=${NOV}`)).json;
  const fRow = fin?.rows?.find(x => x.unitId === u.id && x.month === NOV);
  check('R3: Finance > Unit P&L has it in November', !!want && fRow?.late === want, `${JSON.stringify(fRow)} want late ${want}`);
  const own = (await call('GET', `/api/units/financials?unitId=${u.id}&month=${NOV}`)).json;
  const line = own?.companyPnl?.find(x => x.label === 'Late changes from locked months');
  check("R4: the unit's Financials list it under The Conts", !!want && line?.amount === want
    && line?.items?.[0]?.label === 'October 2026 income', JSON.stringify(own?.companyPnl));
  // A unit whose only figure in a month is the company's share of a late change still has its row.
  await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, created_at, updated_at) VALUES ('ocl-x', $1, $2, 'L-04', 0, $3, $3)`, PROP, OWNER, now);
  await contractFor('ocl-cx', 'ocl-x');
  await db(`INSERT INTO company_late_changes (id, unit_id, month, amount, description, reference, created_at, updated_at) VALUES ('ocl-clc-x', 'ocl-x', $1, 1234, 'Check: a late change', 'stage-lock:ocl-none', $2, $2)`, NOV, now);
  const p2 = (await call('GET', `/api/portfolio/owner-report?month=${NOV}`)).json?.rows?.find(x => x.unitId === 'ocl-x');
  const y2 = (await call('GET', '/api/finance/yearly-report?year=2026')).json?.rows?.find(x => x.unitId === 'ocl-x' && x.month === NOV);
  const f2 = (await call('GET', `/api/finance/unit-pnl?from=${NOV}&to=${NOV}`)).json?.rows?.find(x => x.unitId === 'ocl-x' && x.month === NOV);
  check('R5: a unit with only a late change that month is still listed in all three', p2?.late === 1234 && y2?.late === 1234 && f2?.late === 1234,
    `${JSON.stringify(p2)} | ${JSON.stringify(y2)} | ${JSON.stringify(f2)}`);
  await db(`DELETE FROM company_late_changes WHERE id = 'ocl-clc-x'`);
  await db(`UPDATE units SET contract_id = NULL WHERE id = 'ocl-x'`);
  await db(`DELETE FROM owner_contracts WHERE id = 'ocl-cx'`);
  await db(`DELETE FROM units WHERE id = 'ocl-x'`);
}

// C3: misc and utilities locked too (13 Nov 2026: each its own lock). The stay is made two nights longer for the same
// money, so occupancy moves the misc charge, and October's electricity bill is raised by RM 5. Each lock carries its own
// part, the company's as the owner's: income keeps C1's change, misc the occupancy change, utilities the bill change.
await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, charge_to, created_at)
  VALUES ('ocl-e1', $1, 'electricity', 'Check: October electricity', 4000, 'MYR', '2026-10-15', 'owner', $2)`, u.id, now);
r = await lock('misc', [u.id]);
const miscLock = await lockId(u.id, 'misc');
const r3 = await lock('utilities', [u.id]);
const utilLock = await lockId(u.id, 'utilities');
check('October misc and utilities are locked too', r.status === 201 && r3.status === 201 && !!miscLock && !!utilLock, `${r.text} ${r3.text}`);
await db(`UPDATE reservations SET check_out = $1 WHERE id = $2`, day(9), S1);
await db(`UPDATE expenses SET amount = 4500 WHERE id = 'ocl-e1'`);
await generate(NOV);
rows = await companyRows(u.id);
inc = await ownerLate(u.id, 'income');
const msc = await ownerLate(u.id, 'misc');
const utl = await ownerLate(u.id, 'utilities');
const dMisc = misc(7) - misc(5);
check('C3: with income, misc and utilities locked, each lock carries its own part, for the company too',
  ofLock(rows, incomeLock).length === 1 && near(ofLock(rows, incomeLock)[0].amount, company(10000), 2)
    && near(sum(ofLock(rows, miscLock)), -company(dMisc), 2) && near(sum(ofLock(rows, utilLock)), -company(500), 2)
    && near(sum(msc), -owner(dMisc), 2) && near(sum(utl), -owner(500), 2),
  `${JSON.stringify(rows)} want income ${company(10000)}, misc ${-company(dMisc)}, utilities ${-company(500)}; owner misc ${JSON.stringify(msc)} utilities ${JSON.stringify(utl)}`);
check("C3: … and the shares still add up to the month's change", near(sum(rows) + sum(inc) + sum(msc) + sum(utl), 10000 - dMisc - 500, 3),
  `${sum(rows)} + ${sum(inc)} + ${sum(msc)} + ${sum(utl)} want ${10000 - dMisc - 500}`);

// C4: November's O2 is locked (written here: November has not ended, so the route refuses it), then October changes
// again. The new difference goes to December; November's row stays as it was.
const novId = (await db(`SELECT id FROM owner_statements WHERE owner_id = $1 AND period_start = '2026-11-01'`, OWNER))[0]?.id ?? null;
const novKeeps = await db(`SELECT id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, statement_id FROM owner_adjustments
  WHERE unit_id = $1 AND state = 'open' AND occurred_on < '2026-12-01' AND (statement_id IS NULL OR statement_id = $2)`, u.id, novId);
await db(`INSERT INTO owner_report_locks (id, month, unit_id, stage, frozen, locked_by, locked_by_name, locked_at) VALUES ('ocl-o2-nov', $1, $2, 'o2', $3, 'check', 'Check', $4)`,
  NOV, u.id, JSON.stringify({ adjustments: novKeeps }), now);
const onNov = ofLock(rows, incomeLock)[0];
await db(`UPDATE reservations SET gross_booking_value = gross_booking_value + 5000, collected_revenue = collected_revenue + 5000 WHERE id = $1`, S1);
await generate(NOV);
rows = await companyRows(u.id);
const mine = ofLock(rows, incomeLock);
check("C4: a late change skips a month whose O2 is locked; the row already there stays",
  mine.length === 2 && mine[0].id === onNov?.id && mine[0].amount === onNov?.amount && mine[1].month === '2026-12' && near(mine[1].amount, company(5000)),
  `${JSON.stringify(mine)} want ${onNov?.amount} on November and ${company(5000)} on December`);

// C5: October income unlocked. December's row can still move, so it goes; November's is settled (its O2 is locked), so
// it stays and October takes a row of the opposite amount: across the months the company counts the change once.
r = await unlock('income', u.id, 'Check the company share');
rows = await companyRows(u.id);
const carried = rows.filter(x => x.reference === `stage-lock-carried:${incomeLock}`);
check('C5: unlocking withdraws what can move and carries back what is settled',
  r.status === 200 && ofLock(rows, incomeLock).length === 1 && ofLock(rows, incomeLock)[0].id === onNov?.id
    && carried.length === 1 && carried[0].month === OCT && carried[0].amount === -onNov?.amount && carried[0].description === 'Already counted in November 2026',
  `${r.text} ${JSON.stringify(rows)}`);
check("C5: … so the income lock's rows add up to nothing", sum(ofLock(rows, incomeLock)) + sum(carried) === 0, JSON.stringify(rows));

// C6: and the next late update posts nothing for the lock that is gone.
await generate(NOV);
const after = await companyRows(u.id);
check('C6: the late update after an unlock writes nothing more for it',
  JSON.stringify(after.filter(x => x.reference.endsWith(incomeLock))) === JSON.stringify(rows.filter(x => x.reference.endsWith(incomeLock))), JSON.stringify(after));

// ── Y: a yearly guarantee (review finding). The reports leave the yearly top-up out of the company's figure, so the
// company's share of a late change does too: RM 100 more is RM 25 for the company (25% fee). October 2026 is before the
// monthly rule (GRR_MONTHLY_FROM, finance 9 Dec 2026: the owner workbook paid any top-up), so the ERP tops nothing up
// there and the owner's 75% of the change, RM 75, reaches them.
{
  const Y = 'ocl-y', CY = 'ocl-cy', SY = 'ocl-sy';
  await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, created_at, updated_at) VALUES ($1, $2, $3, 'L-05', 0, $4, $4)`, Y, PROP, OWNER, now);
  // Contract year November 2025 to October 2026, RM 60,000 a year (more than the owner's share).
  await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, revenue_model, model, management_fee_pct, minimum_guarantee_annual, starts_on, created_at)
    VALUES ($1, $2, $3, 'management_yearly_guarantee', 'management', 25, 6000000, '2025-11-01', $4)`, CY, OWNER, Y, now);
  await db('UPDATE units SET contract_id = $1 WHERE id = $2', CY, Y);
  await db(`INSERT INTO reservations (id, unit_id, channel, external_ref, state, check_in, check_out, gross_booking_value, channel_fee, collected_revenue, created_at, updated_at)
    VALUES ($1, $2, 'direct', $1, 'checked_out', '2026-10-03', '2026-10-06', 40000, 0, 40000, $3, $3)`, SY, Y, now);
  r = await lock('income', [Y]);
  const yLock = await lockId(Y, 'income');
  check('Y1: a yearly-guarantee unit in its last month is locked', r.status === 201 && !!yLock, r.text);
  await db(`UPDATE reservations SET gross_booking_value = gross_booking_value + 10000, collected_revenue = collected_revenue + 10000 WHERE id = $1`, SY);
  await generate(NOV);
  const yRows = await companyRows(Y);
  const yOwner = await db(`SELECT amount FROM owner_adjustments WHERE unit_id = $1 AND source = 'stage_lock'`, Y);
  check("Y1: the company's share leaves the yearly top-up out, as the reports do", ofLock(yRows, yLock).length === 1
    && near(ofLock(yRows, yLock)[0].amount, 2500) && near(sum(yOwner), 7500), `${JSON.stringify(yRows)} owner ${JSON.stringify(yOwner)}`);
}

// ── N: someone editing a reservation in a month whose income is locked is told where the difference goes ──
// On the check's own unit L-03, with only its October income locked (nothing in the checks above reaches it).
{
  const N = 'ocl-n', want = 'October 2026 income is locked for Late Court L-03. The difference goes to November 2026.';
  await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, created_at, updated_at) VALUES ($1, $2, $3, 'L-03', 0, $4, $4)`, N, PROP, OWNER, now);
  const stay = (id, from, to, gross) => db(`INSERT INTO reservations (id, unit_id, channel, external_ref, state, check_in, check_out, gross_booking_value, channel_fee, collected_revenue, created_at, updated_at)
    VALUES ($1, $2, 'direct', $1, 'confirmed', $3, $4, $5, 0, $5, $6, $6)`, id, N, from, to, gross, now);
  await stay('ocl-n1', '2026-10-05', '2026-10-09', 20000);
  await stay('ocl-n2', '2026-10-30', '2026-11-02', 15000);
  await stay('ocl-n3', '2026-12-10', '2026-12-12', 10000);
  r = await lock('income', [N]);
  check('L-03: October income is locked', r.status === 201, r.text);

  r = await call('PATCH', '/api/reservations/ocl-n1/dates', { checkIn: '2026-10-05', checkOut: '2026-10-10', confirm: true });
  check('N1: moving a checkout in a locked month says where the difference goes', r.status === 200 && r.json?.notice === want, r.text);
  r = await call('PATCH', '/api/reservations/ocl-n2/dates', { checkIn: '2026-10-30', checkOut: '2026-11-03', confirm: true });
  check('N2: a stay across two months names only the locked one', r.status === 200 && r.json?.notice === want, r.text);
  r = await call('PATCH', '/api/reservations/ocl-n3/dates', { checkIn: '2026-12-11', checkOut: '2026-12-13', confirm: true });
  check('N3: a change in open months says nothing', r.status === 200 && r.json?.notice === null, r.text);

  r = await call('POST', '/api/reservations', { unitId: N, channel: 'direct', guest: { fullName: 'Late Check Guest' }, checkIn: '2026-10-20', checkOut: '2026-10-22', guestsCount: 1, grossBookingValue: 30000 });
  const made = r.json?.id;
  check('N4: a new reservation in a locked month is told', r.status === 201 && r.json?.notice === want, r.text);
  r = await call('POST', `/api/reservations/${made}/cancel`, { reason: 'Check: cancelled after the lock' });
  check('N4: … and so is cancelling it', r.status === 200 && r.json?.notice === want, r.text);
  // A direct booking with no guest total is paid by what is recorded against it, so a payment changes its income.
  r = await call('POST', '/api/reservations', { unitId: N, channel: 'direct', guest: { fullName: 'Late Check Payer' }, checkIn: '2026-10-23', checkOut: '2026-10-25', guestsCount: 1, grossBookingValue: 0 });
  const paid = r.json?.id;
  r = await call('POST', `/api/reservations/${paid}/payments`, { amount: 20000, receivedOn: '2026-10-23', method: 'cash', kind: 'guest_payment' });
  check('N4: … and recording a payment on a booking with no guest total', r.status === 201 && r.json?.notice === want, r.text);
  const pid = r.json?.id;
  r = await call('DELETE', `/api/reservations/${paid}/payments/${pid}`);
  check('N4: … and removing it', r.status === 200 && r.json?.notice === want, r.text);
  await db(`DELETE FROM booking_payments WHERE reservation_id IN (SELECT id FROM reservations WHERE unit_id = $1)`, N);
}

// ── M: a managed unit's rent, filled in after a month was locked without it (0527) ──
// Two listing-management units with November locked and final while nothing said who collects their rent: the first one's
// rent is collected by us (RM 4,000.00 at 5%, the tenant pays electricity), the second one's by its owner (RM 3,000.00 at
// 10%). November earned nothing on both and has the bills, so each is paid nothing and its owner's part of them is deducted
// in December (src/lib/carryOver.ts), until November is made final again with the rent.
{
  const M1 = 'ocl-m1', M2 = 'ocl-m2', DEC = '2026-12', units = [M1, M2], owners = ['ocl-mo1', 'ocl-mo2'], STEPS = ['income', 'cleaning', 'utilities', 'additional', 'misc', 'o2'];
  for (const [i, id] of units.entries()) {
    await db(`INSERT INTO owners (id, display_name, legal_name, email, ic_number, address_lines, bank_name, bank_account_number, bank_account_holder, created_at, updated_at)
      VALUES ($1, $2, $2, $3, 'CHECK', 'Jalan 1', 'Check Bank', 'CHECK', $2, $4, $4)`, owners[i], `Managed Owner ${i + 1}`, `managed-${i + 1}@example.invalid`, now);
    await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ($1, $2, $3, $4, 0, 0, $5, $5)`, id, PROP, owners[i], `M-0${i + 1}`, now);
    await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, contract_code, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
      VALUES ($1, $2, $3, 'MANAGE', $4, '2026-08-15', NULL, '2026-08-01T00:00:00.000Z', 'management', 'management', $5, 0, 0)`, `ocl-c${id}`, owners[i], id, i ? 10 : 5, i ? 300000 : 400000);
    await db('UPDATE units SET contract_id = $1 WHERE id = $2', `ocl-c${id}`, id);
    for (const m of ['11', '12']) await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, charge_to, created_at)
      VALUES ($1, $3, 'electricity', 'Check: electricity', 16000, 'MYR', $4, 'owner', $5), ($2, $3, 'internet', 'Check: internet', 9000, 'MYR', $4, 'owner', $5)`, `${id}-e${m}`, `${id}-i${m}`, id, `2026-${m}-08`, now);
  }
  const report = async month => { const j = (await call('GET', `/api/portfolio/owner-report?month=${month}`)).json; return units.map(id => j?.rows?.find(x => x.unitId === id)); };
  const close = async (what, month, extra = {}) => { const out = []; for (const stage of STEPS) out.push(await call('POST', `/api/owner-close/${what}`, { month, stage, unitIds: units, ...extra })); return out; };
  const drafts = month => call('POST', '/api/statements/generate', { period: month, ownerIds: owners });
  const statements = month => db(`SELECT id, owner_id, state, gross_booking_value AS gross, net_payout FROM owner_statements WHERE owner_id = ANY($1) AND period_start = $2 ORDER BY owner_id`, owners, `${month}-01`);
  const finalise = async month => call('POST', '/api/statements/finalise', { statementIds: (await statements(month)).map(s => s.id) });
  const late = async () => ({ owner: await db(`SELECT unit_id, amount, occurred_on FROM owner_adjustments WHERE unit_id = ANY($1) AND source = 'stage_lock' AND reference NOT LIKE 'carry:%' ORDER BY unit_id`, units),
    company: await db(`SELECT unit_id, amount, month FROM company_late_changes WHERE unit_id = ANY($1) ORDER BY unit_id`, units) });
  const carried = async () => (await db(`SELECT unit_id, amount, substr(occurred_on, 1, 7) AS month, state FROM owner_adjustments WHERE unit_id = ANY($1) AND reference LIKE 'carry:%' ORDER BY unit_id`, units)).map(x => [x.unit_id, Number(x.amount), x.month, x.state].join());
  const figures = x => x && { group: x.group, contract: x.contract, revenue: x.revenue, utilities: x.utilities, ownerPct: x.ownerPct, ltGrr: x.ltGrr, days: x.days, late: x.late, locks: Object.keys(x.locks).length };

  const locked = await close('lock', NOV);
  check('M1: November is locked on both units', locked.every(x => x.status === 201 && x.json?.locked?.length === 2), locked.map(x => x.text).join(' | ').slice(0, 400));
  await drafts(NOV);
  r = await finalise(NOV);
  const before = await report(NOV), finals = await statements(NOV);
  check('M1: … and final with the bills and no rent: nothing to pay', r.json?.finalised === 2 && before.every(x => x?.group === 'MANAGE' && x.revenue === 0 && x.utilities === 25000) && finals.every(s => s.net_payout === 0), JSON.stringify({ finals, before: before.map(figures) }));
  // 95% and 90% of RM 250.00.
  check("M1: … and the owner's part of the bills is deducted in December", JSON.stringify(await carried()) === JSON.stringify([`${M1},-23750,${DEC},open`, `${M2},-22500,${DEC},open`]), JSON.stringify(await carried()));

  // As migration 0527 fills them in.
  await db(`UPDATE owner_contracts SET rent_collected_by = 'company', tenant_pays = 'electricity,water' WHERE id = $1`, `ocl-c${M1}`);
  await db(`UPDATE owner_contracts SET rent_collected_by = 'owner' WHERE id = $1`, `ocl-c${M2}`);
  const after = await report(NOV);
  check('M2: filling in who collects the rent leaves the locked month as it was', JSON.stringify(after) === JSON.stringify(before), JSON.stringify({ before: before.map(figures), after: after.map(figures) }));
  await drafts(DEC);
  let l = await late();
  check('M2: … and nothing of it is posted as a late change', l.owner.length === 0 && l.company.length === 0, JSON.stringify(l));
  const dec = await report(DEC), decSt = await statements(DEC);
  // 4,000.00 - 5% - internet 90.00 (the electricity is the tenant's), less November's 237.50; 10% of 3,000.00, the bills the
  // owner's own.
  check('M3: the next month has the rent: we collect it, the owner is paid what is left', dec[0]?.revenue === 400000 && dec[0].utilities === 9000 && dec[0].ltGrr === 371000 && dec[0].o2 === -23750 && decSt[0]?.net_payout === 347250 && decSt[0].gross === 400000,
    JSON.stringify({ row: figures(dec[0]), st: decSt[0] }));
  check('M3: … the owner collects it: only the operator share, nothing to pay, a statement all the same', dec[1]?.revenue === 30000 && dec[1].utilities === 0 && dec[1].ltGrr === 0 && decSt[1]?.net_payout === 0 && decSt[1].gross === 30000,
    JSON.stringify({ row: figures(dec[1]), st: decSt[1] }));
  check('M3: what is left out is named', /Not deducted, as the tenant pays: .*160\.00/.test(dec[0]?.hints?.utilities ?? '') && /The owner collects the rent and pays the bills/.test(dec[1]?.hints?.utilities ?? ''), JSON.stringify(dec.map(x => x?.hints?.utilities)));
  const [d1, d2] = await Promise.all(decSt.map(s => call('GET', `/api/statements/${s.id}`)));
  check('M3: the statement says what its income is', d1.json?.data?.units?.[0]?.incomeKind === 'rent' && d2.json?.data?.units?.[0]?.incomeKind === 'fee', JSON.stringify([d1.json?.data?.units, d2.json?.data?.units]).slice(0, 400));
  const [p1, p2] = await Promise.all(decSt.map(s => call('GET', `/api/statements/${s.id}/report`)));
  const [q1, q2] = [p1, p2].map(x => x.json?.data?.units?.[0]);
  check('M3: … and so does the Owner Income Report', q1?.incomeKind === 'rent' && q1.gross === 400000 && q1.netPayout === 347250 && q2?.incomeKind === 'fee' && q2.gross === 30000 && q2.netPayout === 0, JSON.stringify([q1, q2]).slice(0, 400));
  const TERMS = ['Rent RM 4,000/mo, operator 5%', 'Rent RM 3,000/mo to the owner, operator 10%'];
  const [list, contracts, yearly] = (await Promise.all(['/api/properties', '/api/contracts', '/api/finance/yearly-report?year=2026'].map(path => call('GET', path)))).map(x => x.json);
  const [pages, ofOwners, agreements] = await Promise.all([units.map(id => `/api/units/detail?unitId=${id}`), owners.map(id => `/api/owners?id=${id}&month=${DEC}`), units.map(id => `/api/units/${id}/agreement`)]
    .map(paths => Promise.all(paths.map(path => call('GET', path)))));
  // Each of these reads the contract with a query of its own.
  const says = units.map((id, i) => ({ list: list?.units?.find(u => u.id === id)?.termsLabel, unit: pages[i].json?.unit?.termsLabel, owner: ofOwners[i].json?.data?.[0]?.units?.[0]?.termsLabel, contracts: contracts?.data?.find(c => c.id === `ocl-c${id}`)?.termsLabel }));
  check('M3: the units list, the unit, its owner and Contracts say who collects the rent', says.every((x, i) => Object.values(x).every(v => v === TERMS[i])), JSON.stringify(says));
  check('M3: … and the agreement has the rent', agreements.every((x, i) => x.status === 200 && x.text.includes(i ? 'RM 3,000.00 a month' : 'RM 4,000.00 a month')), agreements.map(x => x.text.slice(0, 200)).join(' | '));
  const ofYear = units.map(id => yearly?.rows?.find(x => x.unitId === id && x.month === DEC)), sum = x => x && [x.contract, x.revenue, x.internet, x.electricity, x.ltGrr, x.ownerPct, x.days].join();
  check('M3: the yearly report has the same month', ofYear.every((x, i) => x && sum(x) === sum(dec[i])), JSON.stringify({ year: ofYear.map(sum), month: dec.map(sum) }));

  // November opened again: Unlock final, unlock the steps, generate, lock, Make final.
  for (const s of finals) await call('POST', '/api/statements/unlock-final', { statementId: s.id, reason: 'Check: the rent goes in' });
  const opened = await close('unlock', NOV, { reason: 'Check: the rent goes in' });
  check('M4: November is unlocked', opened.every(x => x.status === 200), opened.map(x => x.text).join(' | ').slice(0, 400));
  await drafts(NOV);
  await close('lock', NOV);
  await drafts(NOV);
  r = await finalise(NOV);
  const again = await report(NOV), redone = await statements(NOV);
  check('M4: … and has the rent once locked and made final again', r.json?.finalised === 2 && again[0]?.revenue === 400000 && again[0].ltGrr === 371000 && again[1]?.revenue === 30000 && again[1].ltGrr === 0
    && redone[0].net_payout === 371000 && redone[1].net_payout === 0, `${r.text} ${JSON.stringify({ again: again.map(figures), redone })}`);
  check('M4: … so nothing of it is deducted in December any more', (await carried()).length === 0, JSON.stringify(await carried()));

  // The lock now keeps the rent: a rent corrected afterwards leaves November alone and goes to the next open month, the
  // owner's part and ours, as on a long-term let.
  await db(`UPDATE owner_contracts SET grr_amount = grr_amount + 50000 WHERE id = ANY($1)`, units.map(id => `ocl-c${id}`));
  await drafts(DEC);
  l = await late();
  const kept = await report(NOV);
  check('M5: a rent corrected after the lock leaves the locked month alone', kept[0]?.revenue === 400000 && kept[1]?.revenue === 30000, JSON.stringify(kept.map(figures)));
  check('M5: … and the difference goes to December: 95% to the owner and 5% to us, or 10% to us alone', l.owner.length === 1 && l.owner[0].unit_id === M1 && Number(l.owner[0].amount) === 47500 && String(l.owner[0].occurred_on).startsWith(DEC)
    && l.company.length === 2 && Number(l.company[0].amount) === 2500 && Number(l.company[1].amount) === 5000 && l.company.every(x => x.month === DEC), JSON.stringify(l));
}

// ── P: the lock and unlock powers are given one by one ──
// A new department given the whole Units category (where the powers sit, migration 0307) does not get them; a power ticked on its own is given. The seeded
// finance admin is moved into such a department for the check and put back after. Access rules are remembered for 10
// seconds per person (functions/_lib/access.ts), so the check waits before each ask.
{
  const FINANCE_ADMIN = '11111111-1111-4111-8111-000000000003', DEPT = 'ocl-dept';
  const [was] = await db('SELECT department_id, position_id FROM users WHERE id = $1', FINANCE_ADMIN);
  try {
    await db(`INSERT INTO departments (id, name, kind, side, sort, created_at, updated_at) VALUES ($1, 'Late Check Accounts', 'staff', 'both', 999, $2, $2)`, DEPT, now);
    await db(`INSERT INTO access_rules (scope, scope_id, area, level, updated_by) VALUES ('department', $1, 'group:Units', 'edit', 'check')`, DEPT);
    await db('UPDATE users SET department_id = $1, position_id = NULL WHERE id = $2', DEPT, FINANCE_ADMIN);
    await new Promise(res => setTimeout(res, 11_000));
    r = await call('POST', '/api/owner-close/lock', {}, 'finance_admin');
    check('P1: a department given the whole Units category cannot lock or unlock', r.status === 403
      && r.json?.error?.message === "You can't lock any step. Ask management for the Lock income, Lock deductions or Lock O2 permission.", r.text);
    await db(`INSERT INTO access_rules (scope, scope_id, area, level, updated_by) VALUES ('user', $1, 'lockIncome', 'edit', 'check')
      ON CONFLICT (scope, scope_id, area) DO UPDATE SET level = 'edit'`, FINANCE_ADMIN);
    await new Promise(res => setTimeout(res, 11_000));
    r = await call('POST', '/api/owner-close/lock', {}, 'finance_admin');
    check('P1: … and Lock income ticked on its own is given', r.status === 422, r.text);
  } finally {
    await db(`DELETE FROM access_rules WHERE scope = 'user' AND scope_id = $1 AND area = 'lockIncome'`, FINANCE_ADMIN);
    await db('UPDATE users SET department_id = $1, position_id = $2 WHERE id = $3', was?.department_id ?? null, was?.position_id ?? null, FINANCE_ADMIN);
    await db(`DELETE FROM access_rules WHERE scope = 'department' AND scope_id = $1`, DEPT);
    await db('DELETE FROM departments WHERE id = $1', DEPT);
  }
}

// Remove everything the check made.
await dropAll();
done();
