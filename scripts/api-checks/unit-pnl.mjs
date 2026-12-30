// The unit P&L report (plan docs/superpowers/plans/2026-10-28-unit-pnl.md): guest paid spread by night, the statement
// engine's figures, and the same operating profit and company result as the Overall unit report. Limits saved by
// management only. Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://postgres@127.0.0.1:55441/postgres API_BASE=http://localhost:8891 node scripts/api-checks/unit-pnl.mjs
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { call, check, done } from './harness.mjs';
import { pnl } from '../../src/lib/unitPnl.ts';
import { overallFigures } from '../../src/lib/ownerOverall.ts';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};

// A whole unit with an owner, and two months nobody has used (2029).
const [unit] = await db(`SELECT u.id, u.owner_id, u.contract_id FROM units u WHERE u.parent_unit_id IS NULL AND u.owner_id IS NOT NULL ORDER BY u.id LIMIT 1`);
check('a unit to use', !!unit);
if (!unit) { done(); process.exit(1); }
const CONTRACT = 'pnl-check-contract';
await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
  VALUES ($1, $2, $3, 20, '2020-01-01', NULL, $4, 'management', 'management', 0, 0, 0)
  ON CONFLICT (id) DO UPDATE SET owner_id = $2, unit_id = $3`, CONTRACT, unit.owner_id, unit.id, new Date().toISOString());
await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, CONTRACT, unit.id);
await db(`DELETE FROM reservations WHERE unit_id = $1 AND check_in >= '2029-02-01' AND check_in < '2029-06-01'`, unit.id);
await db(`DELETE FROM expenses WHERE unit_id = $1 AND incurred_on >= '2029-02-01' AND incurred_on < '2029-06-01'`, unit.id);
const stay = async (from, to, gbv, collected) => db(`INSERT INTO reservations (id, unit_id, check_in, check_out, state, channel, gross_booking_value, collected_revenue, created_at, updated_at)
  VALUES ($1, $2, $3, $4, 'checked_out', 'airbnb', $5, $6, now()::text, now()::text)`, randomUUID(), unit.id, from, to, gbv, collected);
await stay('2029-03-29', '2029-04-03', 50_001, 40_000);   // 3 nights in March, 2 in April
await stay('2029-04-10', '2029-04-12', 0, 20_000);         // no guest-paid amount: its payout stands in
await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, charge_to, created_at)
  VALUES ($1, $2, 'electricity', 'Unit P&L check', 5_000, 'MYR', '2029-03-31', 'owner', now())`, randomUUID(), unit.id);

let r = await call('GET', '/api/finance/unit-pnl?from=2029-03&to=2029-04', undefined, 'housekeeper');
check('only finance and management may see it', r.status === 403, r.status);
r = await call('GET', '/api/finance/unit-pnl?from=2029-03&to=2029-04');
check('report loads', r.status === 200, r.text.slice(0, 300));
const rows = (r.json?.rows ?? []).filter(x => x.unitId === unit.id);
const mar = rows.find(x => x.month === '2029-03'), apr = rows.find(x => x.month === '2029-04');
check('the unit is in both months', !!mar && !!apr, JSON.stringify(rows).slice(0, 300));
if (mar && apr) {
  check('a stay across a month end is split by nights', mar.guestPaid === 30_001 && apr.guestPaid === 20_000 + 20_000, `${mar.guestPaid} / ${apr.guestPaid}`);
  check('a stay with no guest-paid amount is flagged', apr.guestPaidMissing === true && mar.guestPaidMissing === false, JSON.stringify({ mar: mar.guestPaidMissing, apr: apr.guestPaidMissing }));
  check('the electricity bill is on its month', mar.electricity === 5_000 && apr.electricity === 0);
  for (const m of ['2029-03', '2029-04']) {
    const o = await call('GET', `/api/portfolio/owner-report?month=${m}`);
    const ours = rows.find(x => x.month === m), theirs = (o.json?.rows ?? []).find(x => x.unitId === unit.id);
    const a = ours && pnl(ours), b = theirs && overallFigures(theirs);
    check(`${m}: operating profit and company result equal the Overall unit report`, !!a && !!b && a.operating === b.gp && a.company === b.gainLoss,
      JSON.stringify({ a, gp: b?.gp, ownerBase: b?.ownerBase }));
  }
}
// A long-term let and a rent to rent are in the report too, as the company's trading against the owner's rent, read as
// the Unit report reads them: the costs are the company's, the owner gets the rent, and the rent from the tenants is
// income: a rent to rent's by its contract, a long-term let's as the books received it (chew, 22 Dec 2026: "A 实际收到的钱";
// 0525). A showroom or warehouse is the company's own use and stays out.
const CO = 1, RENT = '550-0060', BANK = '310-0010', RECEIPT = 'UP-LT-1', RECEIVED = 64_500;
const dropReceipt = () => db(`DELETE FROM scm.journal_entries WHERE company_id = $1 AND source_doc_no = $2`, CO, RECEIPT);
await dropReceipt();
const madeAccounts = [];
for (const [code, name, type] of [[RENT, 'LONG TERM INCOME', 'INCOME'], [BANK, 'BANK', 'ASSET']]) {
  const made = await db(`INSERT INTO scm.accounts (company_id, account_code, account_name, account_type) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING account_code`, CO, code, name, type);
  if (made.length) madeAccounts.push(code);
}
const receipt = randomUUID();
await db(`INSERT INTO scm.journal_entries (id, je_no, entry_date, source_type, source_doc_no, total_debit_sen, total_credit_sen, posted, company_id)
  VALUES ($1, $2, '2029-03-10'::date, 'RCT', $3, $4, $4, true, $5)`, receipt, `UP-LT-JE-${receipt.slice(0, 8)}`, RECEIPT, RECEIVED, CO);
for (const [i, l] of [{ a: BANK, d: RECEIVED, c: 0, u: null }, { a: RENT, d: 0, c: RECEIVED, u: unit.id }].entries())
  await db(`INSERT INTO scm.journal_entry_lines (journal_entry_id, line_no, account_code, debit_sen, credit_sen, department, unit_id, company_id)
    VALUES ($1, $2, $3, $4, $5, 'rental', $6, $7)`, receipt, i + 1, l.a, l.d, l.c, l.u, CO);
/* What the engine keeps the unit's money by (0552, engine conts/unit-money.ts): the view must give the contract the kind
   the report gives it, and none once it is a share of the income or the company's own use. */
const booksKind = async () => (await db(`SELECT kind, is_current FROM public.conts_unit_contracts WHERE id = $1`, CONTRACT)).map(x => `${x.kind}${x.is_current ? '' : ' (not current)'}`).join();
check('PS: the books read no kind for its contract', await booksKind() === 'null', await booksKind());
for (const [model, kind] of [['long_term', 'LT'], ['master_lease', 'RTR']]) {
  await db(`UPDATE owner_contracts SET revenue_model = $2, grr_amount = 150000, rent_out_amount = $3 WHERE id = $1`, CONTRACT, model, kind === 'RTR' ? 100_000 : 0);
  check(`${kind}: the books read its contract as ${kind} too`, await booksKind() === (kind === 'RTR' ? 'lease' : 'let'), await booksKind());
  const t = await call('GET', '/api/finance/unit-pnl?from=2029-03&to=2029-04');
  const mine = (t.json?.rows ?? []).filter(x => x.unitId === unit.id);
  const listed = (t.json?.units ?? []).find(x => x.id === unit.id);
  check(`${kind}: the unit is in the report as ${kind}`, mine.length === 2 && mine.every(x => x.contract === kind) && listed?.contract === kind,
    JSON.stringify({ rows: mine.map(x => x.contract), listed: listed?.contract }));
  const tMar = mine.find(x => x.month === '2029-03');
  check(`${kind}: its electricity is the company's cost`, tMar?.electricity === 5_000 && tMar?.ownerPct === 0, JSON.stringify(tMar));
  const rentIn = kind === 'RTR' ? 100_000 : RECEIVED;
  check(`${kind}: the tenant's rent is in the guest total and the income, ${kind === 'RTR' ? 'as its contract says' : 'as the books received it'}`,
    tMar?.guestPaid === 30_001 + rentIn && tMar?.gross >= rentIn, JSON.stringify(tMar));
  for (const m of ['2029-03', '2029-04']) {
    const o = await call('GET', `/api/portfolio/owner-report?month=${m}`);
    const ours = mine.find(x => x.month === m), theirs = (o.json?.rows ?? []).find(x => x.unitId === unit.id);
    const a = ours && pnl(ours), b = theirs && overallFigures(theirs);
    check(`${kind} ${m}: operating profit, the owner's rent and company result equal the Overall unit report`,
      !!a && !!b && a.operating === b.gp && a.owner === b.ownerBase && a.company === b.gainLoss, JSON.stringify({ a, gp: b?.gp, ownerBase: b?.ownerBase, gainLoss: b?.gainLoss }));
  }
}
// A managed unit let by the month (0527): the tenant's rent when we collect it, our share of it when the owner does, the
// owner's part and what the company keeps as on the Unit report. Its reservations are not counted, and a bill the tenant
// pays is not a cost. RM 4,000.00 a month at 5%, with an electricity bill of RM 50.00 in March.
const [{ contract_code: codeBefore } = {}] = await db(`SELECT contract_code FROM owner_contracts WHERE id = $1`, CONTRACT);
await db(`UPDATE owner_contracts SET revenue_model = 'management', contract_code = 'MANAGE', grr_amount = 400000, rent_out_amount = 0, management_fee_pct = 5 WHERE id = $1`, CONTRACT);
for (const [by, tenantPays, want] of [['company', null, { rent: 400_000, electricity: 5_000, owner: 375_000 }], ['company', 'electricity,water', { rent: 400_000, electricity: 0, owner: 380_000 }],
  ['owner', null, { rent: 20_000, electricity: 0, owner: 0 }]]) {
  await db(`UPDATE owner_contracts SET rent_collected_by = $2, tenant_pays = $3 WHERE id = $1`, CONTRACT, by, tenantPays);
  const said = `MANAGE, rent collected by ${by === 'company' ? 'us' : 'the owner'}${tenantPays ? ', the tenant pays electricity' : ''}`;
  check(`${said}: the books read its contract as managed too`, await booksKind() === 'managed', await booksKind());
  const t = await call('GET', '/api/finance/unit-pnl?from=2029-03&to=2029-04');
  const mine = (t.json?.rows ?? []).filter(x => x.unitId === unit.id), march = mine.find(x => x.month === '2029-03');
  check(`${said}: the rent, the bill and the owner's part`, mine.length === 2 && mine.every(x => x.contract === 'MANAGE' && x.nights === 0 && x.days === 0) && march?.guestPaid === want.rent && march?.gross === want.rent
    && march?.electricity === want.electricity && march?.ltGrr === want.owner && pnl(march).company === 20_000, JSON.stringify(mine));
  for (const m of ['2029-03', '2029-04']) {
    const o = await call('GET', `/api/portfolio/owner-report?month=${m}`);
    const ours = mine.find(x => x.month === m), theirs = (o.json?.rows ?? []).find(x => x.unitId === unit.id);
    const a = ours && pnl(ours), b = theirs && overallFigures(theirs);
    check(`${said}, ${m}: in the Listing management group, with the same figures as the Overall unit report`, theirs?.group === 'MANAGE' && !!a && !!b && a.operating === b.gp && a.owner === b.ownerBase && a.company === b.gainLoss,
      JSON.stringify({ a, group: theirs?.group, gp: b?.gp, ownerBase: b?.ownerBase, gainLoss: b?.gainLoss }));
  }
}
await db(`UPDATE owner_contracts SET contract_code = $2, rent_collected_by = NULL, tenant_pays = NULL, management_fee_pct = 20 WHERE id = $1`, CONTRACT, codeBefore ?? null);
await dropReceipt();
if (madeAccounts.length) await db(`DELETE FROM scm.accounts WHERE company_id = $1 AND account_code = ANY($2)`, CO, madeAccounts);
await db(`UPDATE owner_contracts SET revenue_model = 'management', grr_amount = 0, rent_out_amount = 0 WHERE id = $1`, CONTRACT);
const [{ purpose: purposeBefore } = {}] = await db(`SELECT purpose FROM units WHERE id = $1`, unit.id);
await db(`UPDATE units SET purpose = 'showroom' WHERE id = $1`, unit.id);
r = await call('GET', '/api/finance/unit-pnl?from=2029-03&to=2029-04');
check('a showroom is not in the report, and is counted as left out', r.status === 200 && !(r.json?.rows ?? []).some(x => x.unitId === unit.id)
  && !(r.json?.units ?? []).some(x => x.id === unit.id) && (r.json?.excluded ?? 0) >= 1, JSON.stringify({ excluded: r.json?.excluded }));
check('a showroom: the books read no contract for it, so nothing for it moves', await booksKind() === '', await booksKind());
await db(`UPDATE units SET purpose = $2 WHERE id = $1`, unit.id, purposeBefore ?? 'rental');

// A cost the company bears itself (Paid by The Conts) is not on the owner's statement: it has its own line below the
// owner's portion and comes off what the company keeps (chew, 21 Dec 2026). A record-only one is neither.
await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, deduct_month, charge_to, created_at)
  VALUES ($1, $2, 'cleaning', 'Unit P&L check, paid by the company', 8_500, 'MYR', '2029-03-20', '2029-03', 'the_conts', now())`, randomUUID(), unit.id);
await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, deduct_month, charge_to, record_only, created_at)
  VALUES ($1, $2, 'water', 'Unit P&L check, record only', 1_200, 'MYR', '2029-03-21', '2029-03', 'the_conts', true, now())`, randomUUID(), unit.id);
{
  const t = await call('GET', '/api/finance/unit-pnl?from=2029-03&to=2029-04');
  const paidMar = (t.json?.rows ?? []).find(x => x.unitId === unit.id && x.month === '2029-03');
  const o = await call('GET', '/api/portfolio/owner-report?month=2029-03');
  const theirs = (o.json?.rows ?? []).find(x => x.unitId === unit.id);
  const a = paidMar && pnl(paidMar), b = theirs && overallFigures(theirs);
  check('a cost paid by the company is on its own line, off what the company keeps; the owner report does not take it',
    paidMar?.companyPaid === 8_500 && paidMar?.cleaning === 0 && !!a && !!b && a.operating === b.gp && a.owner === b.ownerBase && a.company === b.gainLoss - 8_500,
    JSON.stringify({ companyPaid: paidMar?.companyPaid, cleaning: paidMar?.cleaning, company: a?.company, gainLoss: b?.gainLoss }));
}

const r0 = await call('GET', '/api/finance/unit-pnl?from=2029-03&to=2029-04');
r = await call('GET', '/api/finance/unit-pnl?from=2028-01&to=2029-04');
check('the three months before the range come for the checks', Array.isArray(r0.json?.lookBack), JSON.stringify(Object.keys(r0.json ?? {})));
check('more than 12 months is refused', r.status === 422 && /12 months/.test(r.text), r.text);

r = await call('PUT', '/api/finance/unit-pnl-limits', { lines: { cleaning: { pctMax: 20 }, electricity: { perNightMax: 1500 } }, marginMin: 30 }, 'finance_admin');
check('finance may not change the limits', r.status === 403, r.status);
r = await call('PUT', '/api/finance/unit-pnl-limits', { lines: { cleaning: { pctMax: 120 } } });
check('a percent over 100 is refused', r.status === 422, r.text);
r = await call('PUT', '/api/finance/unit-pnl-limits', { lines: { cleaning: { pctMax: 20 }, electricity: { perNightMax: 1500 } }, marginMin: 30 });
check('management saves the limits', r.status === 200, r.text);
r = await call('GET', '/api/finance/unit-pnl?from=2029-03&to=2029-03');
check('the report reads them back', r.json?.limits?.lines?.cleaning?.pctMax === 20 && r.json?.limits?.marginMin === 30, JSON.stringify(r.json?.limits));
await call('PUT', '/api/finance/unit-pnl-limits', { lines: {} });

await db(`DELETE FROM reservations WHERE unit_id = $1 AND check_in >= '2029-02-01' AND check_in < '2029-06-01'`, unit.id);
await db(`DELETE FROM expenses WHERE unit_id = $1 AND incurred_on >= '2029-02-01' AND incurred_on < '2029-06-01'`, unit.id);
await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, unit.contract_id ?? null, unit.id);
await db(`DELETE FROM owner_contracts WHERE id = $1`, CONTRACT);
done();
