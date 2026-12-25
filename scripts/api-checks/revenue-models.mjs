// Revenue models (migration 0093): the five models in the statement engine (functions/_lib/ownerStatement.ts),
// the backfill rule (functions/_lib/revenueModel.ts modelOf), contract history, and "Paid by" (only owner-paid
// expenses reach the statement). Pure checks run with no database; with BIGDATA_PORT set (the local real-data
// database from hostplatform-import.mjs --serve) it also checks the data, inside a transaction that is rolled back.
//
// Run: node scripts/api-checks/revenue-models.mjs
//      BIGDATA_PORT=55493 node scripts/api-checks/revenue-models.mjs      (also against the local database)
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = await build({
  stdin: { contents: `export * from './functions/_lib/ownerStatement.ts'; export * from './functions/_lib/revenueModel.ts'; export { legacyOptions } from './functions/_lib/contractTypes.ts'; export { MANAGED_RENT_FROM } from './src/lib/managedRent.ts'; export { contractView } from './functions/_lib/unitContract.ts';`, resolveDir: root, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error',
});
const tmp = mkdtempSync(join(tmpdir(), 'rm-check-'));
writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);

let fails = 0;
const check = (name, ok, more = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more ? ` :: ${more}` : ''}`); };
const rm = sen => (sen / 100).toFixed(2);
const invalidDraft = (draft, options = M.legacyOptions('', draft.revenueModel)) => M.invalidDraft(draft, options);
const draftColumns = (draft, options = M.legacyOptions('', draft.revenueModel)) => M.draftColumns(draft, options);

const unit = (over = {}) => ({
  id: 'u', owner_id: 'o', owner_name: 'x', unit_number: 'A-1', unit_code: null, property_name: 'Demo', address: null, package: 'Package A', term: 'Short term',
  split_kind: 'Profit share', split_value: 75, unit_misc: 0, contract_id: 'c', model: 'management', management_fee_pct: 25, grr_amount: 0, starts_on: '2026-01-01', ends_on: null,
  minimum_guarantee: 0, guarantee_starts_on: null, guarantee_ends_on: null, contract_misc: 0, revenue_model: null, tenant_name: null, agent_fee_pct: null, ...over,
});
const stay = (ci, co, amount, id = `s${ci}`) => ({ id, unit_id: 'u', check_in: ci, check_out: co, collected_revenue: amount, channel: 'airbnb', external_ref: null, guest_name: 'Guest' });
const cost = (id, category, amount, day = '2026-09-15', description = category) => ({ id, unit_id: 'u', category, description, amount, incurred_on: day, reference: null, task_kind: null });
const month = (u, stays, costs, adj = []) => M.computeUnitMonth('2026-09', u, M.termsFor(u, 25), stays, costs, adj, 10000);
const adds = m => m.gross - m.deductions === m.net && m.payoutBeforeAdjustments + m.adjustmentsTotal === m.netPayout;

/* ---------- 1. The backfill rule: what each existing contract reads as ---------- */
console.log('1. Backfill rule (modelOf)');
check('GRR contract -> grr', M.modelOf({ contract_id: 'c', model: 'grr', minimum_guarantee: 0, package: 'Package C' }) === 'grr');
check('GRR contract on Package D stays grr (the engine always paid it as rent)', M.modelOf({ contract_id: 'c', model: 'grr', package: 'Package D' }) === 'grr');
check('contract with a monthly minimum -> management_guarantee', M.modelOf({ contract_id: 'c', model: 'management', minimum_guarantee: 280000, package: 'Package B' }) === 'management_guarantee');
check('Package D -> management_guarantee', M.modelOf({ contract_id: 'c', model: 'management', minimum_guarantee: 0, package: 'Package D' }) === 'management_guarantee');
check('profit share / management fee -> management', M.modelOf({ contract_id: 'c', model: 'management', minimum_guarantee: 0, package: 'Package A' }) === 'management');
check('a chosen model wins', M.modelOf({ contract_id: 'c', revenue_model: 'long_term', model: 'management' }) === 'long_term');
check('no contract, GRR split -> grr', M.modelOf({ contract_id: null, split_kind: 'GRR — guaranteed rent', split_value: 300000 }) === 'grr');
check('no contract, profit share -> management', M.modelOf({ contract_id: null, split_kind: 'Profit share', split_value: 75 }) === 'management');

/* ---------- 2. Existing models give the same terms with or without the stored model ---------- */
console.log('\n2. Stored revenue_model vs the rule: same terms');
for (const [what, over, stored] of [
  ['management 75/25', { model: 'management', management_fee_pct: 25 }, 'management'],
  ['Package D minimum', { model: 'management', management_fee_pct: 25, minimum_guarantee: 280000, package: 'Package D', guarantee_starts_on: '2026-09-07' }, 'management_guarantee'],
  ['GRR', { model: 'grr', grr_amount: 300000, management_fee_pct: 0 }, 'grr'],
]) {
  const a = M.termsFor(unit(over), 25), b = M.termsFor(unit({ ...over, revenue_model: stored }), 25);
  const keys = ['basis', 'model', 'ownerPct', 'fixedRent', 'guarantee', 'guaranteeFrom', 'miscCharges'];
  check(`${what}: identical`, keys.every(k => a[k] === b[k]), keys.map(k => `${k} ${a[k]}`).join(', '));
}

/* ---------- 3. Each model on one month ---------- */
console.log('\n3. One month per model (September, 30 days)');
const stays = [stay('2026-09-01', '2026-09-11', 300000), stay('2026-09-15', '2026-09-25', 400000)];
const costs = [cost('e1', 'electricity', 30000), cost('c1', 'cleaning', 8000), cost('c2', 'cleaning', 8000), cost('i1', 'sewerage', 800, '2026-09-20', 'Indah Water')];
{
  const m = month(unit({ management_fee_pct: 25, agent_fee_pct: 5 }), stays, costs);
  check('management 75/20/5: income 7,000.00, costs 468.00, owner 75% of net', m.gross === 700000 && m.deductions === 46800 && m.net === 653200 && m.payoutBeforeAdjustments === 489900 && m.operatorShare === 163300 && adds(m),
    `income ${rm(m.gross)} costs ${rm(m.deductions)} net ${rm(m.net)} owner ${rm(m.payoutBeforeAdjustments)} operator ${rm(m.operatorShare)}`);
  check('Indah Water (category sewerage) is its own report row', m.deductionGroups.find(g => g.category === 'sewerage').amount === 800);
}
{
  const m = month(unit({ revenue_model: 'management_guarantee', minimum_guarantee: 600000 }), stays, costs);
  check('management_guarantee: share 4,899.00 below the 6,000.00 minimum -> top-up 1,101.00', m.payoutBeforeAdjustments === 600000 && m.topUp === 110100 && adds(m), `payout ${rm(m.payoutBeforeAdjustments)} top-up ${rm(m.topUp)}`);
  const n = month(unit({ revenue_model: 'management', minimum_guarantee: 600000 }), stays, costs);
  check('management never applies a guarantee left on the record', n.topUp === 0 && n.guarantee === 0);
}
{
  const m = month(unit({ revenue_model: 'grr', model: 'grr', grr_amount: 300000, management_fee_pct: 0 }), stays, costs);
  check('grr: the owner gets 3,000.00 whatever the unit earned', m.payoutBeforeAdjustments === 300000 && m.lines.filter(l => l.type !== 'adjustment').length === 0, `payout ${rm(m.payoutBeforeAdjustments)}`);
}
{
  const u = unit({ revenue_model: 'master_lease', grr_amount: 250000, management_fee_pct: 0 });
  const m = month(u, stays, costs);
  check('master_lease: no statement (nothing earned, nothing deducted)', !M.hasActivity(m) && m.netPayout === 0 && m.deductions === 0 && m.gross === 0);
  const adj = [{ id: 'a1', owner_id: 'o', unit_id: 'u', kind: 'credit', amount: 5000, description: 'Water refund', occurred_on: '2026-09-03', reference: null, state: 'open', statement_id: null }];
  const w = month(u, stays, costs, adj);
  check('master_lease: an owner credit still reaches the owner', M.hasActivity(w) && w.netPayout === 5000);
}
{
  const u = unit({ revenue_model: 'long_term', grr_amount: 300000, management_fee_pct: 10, tenant_name: 'Tenant A' });
  const m = month(u, stays, costs);
  // Its costs are the company's, none off the owner (owner, 19 Nov 2026: "long term 是我们自己出的").
  check('long_term: rent 3,000.00, no owner-paid costs off, 10% fee of the rent; bookings ignored',
    m.gross === 300000 && m.nights === 0 && m.deductions === 0 && m.operatorShare === 30000 && m.payoutBeforeAdjustments === 300000 - 30000 && adds(m) && M.hasActivity(m),
    `income ${rm(m.gross)} costs ${rm(m.deductions)} fee ${rm(m.operatorShare)} payout ${rm(m.payoutBeforeAdjustments)}`);
  check('long_term: one rent line names the tenant', m.lines.some(l => l.type === 'gross' && l.category === 'long_term_rent' && /Tenant A/.test(l.description)));
  // Each month of the term is paid in full, the first one too, as the owner is paid and the ledger books it (chew agreed
  // on 21 Dec 2026); it was paid by its days before.
  const half = month({ ...u, starts_on: '2026-09-16' }, [], []);
  const halfLine = half.lines.find(l => l.category === 'long_term_rent');
  check('long_term: tenancy from 16 Sep -> its first month is paid in full, and its line says from when',
    half.gross === 300000 && half.operatorShare === 30000 && /from 2026-09-16, the first month in full/.test(halfLine?.description ?? '') && !/ of 30 days/.test(halfLine?.description ?? ''),
    `income ${rm(half.gross)} :: ${halfLine?.description}`);
  const before = month({ ...u, starts_on: '2026-10-16' }, [], []);
  check('long_term: a month before the tenancy starts has no rent', before.gross === 0, `income ${rm(before.gross)}`);
  const lockedByDays = M.computeUnitMonth('2026-09', { ...u, starts_on: '2026-09-16' }, M.termsFor({ ...u, starts_on: '2026-09-16' }, 25), [], [], [], 10000,
    { stays: [], rent: { rentExact: 150000, tenancyDays: 15 } });
  check('long_term: a month locked when the rent went by its days keeps that rent, and its line still says so',
    lockedByDays.gross === 150000 && lockedByDays.lines.some(l => l.category === 'long_term_rent' && /\(15 of 30 days\)/.test(l.description)), `income ${rm(lockedByDays.gross)}`);
  check('long_term: no miscellaneous charge even if flagged', month({ ...u, contract_misc: 1 }, [], []).deductionGroups.find(g => g.category === 'misc').amount === 0);
}

/* ---------- 3b. A contract that ended for good (not renewed, 0450c) ---------- */
console.log('\n3b. Not renewed: the rent stops at the end date (0450c)');
{
  // 8TH-A2907: a long-term let of RM 2,500.00 whose rent was paid until July (chew, 7 Dec 2026).
  const lt = unit({ revenue_model: 'long_term', grr_amount: 250000, management_fee_pct: 0, starts_on: '2024-11-01', ends_on: '2026-07-31' });
  const runsOn = month(lt, [], []);
  check('long_term ended in July, not marked: the rent runs on in September (owner, 19 Nov 2026)',
    runsOn.gross === 250000 && runsOn.warnings.some(w => /runs on as before/.test(w)), `income ${rm(runsOn.gross)}`);
  const ended = month({ ...lt, not_renewed: 1 }, [], []);
  check('long_term ended in July, not renewed: no rent in September, nothing to list, a line says why',
    ended.gross === 0 && ended.netPayout === 0 && !M.hasActivity(ended) && ended.warnings.some(w => /ended on 2026-07-31 and was not renewed/.test(w)) && !ended.warnings.some(w => /runs on/.test(w)),
    `income ${rm(ended.gross)} :: ${ended.warnings.join(' | ')}`);
  const clean = month({ ...lt, not_renewed: 1 }, [], [cost('c1', 'cleaning', 8000, '2026-09-13', 'Basic clean')]);
  check('long_term not renewed: a clean after the end is the company\'s, as every long-term cost, so nothing to list',
    clean.gross === 0 && clean.deductions === 0 && clean.netPayout === 0 && !M.hasActivity(clean) && adds(clean), `payout ${rm(clean.netPayout)}`);
  check('long_term not renewed: no "check the tenancy dates" line', !ended.warnings.some(w => /check the tenancy dates/.test(w)));
  // A contract of 24 months is paid 24 times: a cut-short last month has no rent (chew agreed on 21 Dec 2026).
  const mid = month({ ...lt, ends_on: '2026-09-15', not_renewed: 1 }, [], []);
  check('long_term not renewed, ending 15 Sep: no rent in its cut-short last month, and a line says why',
    mid.gross === 0 && !M.hasActivity(mid) && mid.warnings.some(w => /ends on 2026-09-15 and was not renewed: its last month is cut short/.test(w)) && !mid.warnings.some(w => /check the tenancy dates/.test(w)),
    `income ${rm(mid.gross)} :: ${mid.warnings.join(' | ')}`);
  const lastDay = month({ ...lt, ends_on: '2026-09-30', not_renewed: 1 }, [], []);
  check('long_term not renewed, ending 30 Sep: its whole last month is paid', lastDay.gross === 250000, `income ${rm(lastDay.gross)}`);
  const lapsed = month({ ...lt, ends_on: '2026-09-15' }, [], []);
  check('long_term ending 15 Sep, not marked: the rent runs on, so September is paid in full', lapsed.gross === 250000, `income ${rm(lapsed.gross)}`);
  const oneMonth = month({ ...lt, starts_on: '2026-09-05', ends_on: '2026-09-20', not_renewed: 1 }, [], []);
  check('long_term not renewed, starting and ending in September: its one month is paid in full', oneMonth.gross === 250000, `income ${rm(oneMonth.gross)}`);
  const july = M.computeUnitMonth('2026-07', { ...lt, not_renewed: 1 }, M.termsFor({ ...lt, not_renewed: 1 }, 25), [], [], [], 10000);
  check('long_term not renewed: July, its last month, keeps its whole rent', july.gross === 250000, `income ${rm(july.gross)}`);
  check('not renewed without an end date changes nothing', !M.termsFor({ ...lt, ends_on: null, not_renewed: 1 }, 25).notRenewed);
  // October 2026 of 8TH-A2907: its income was locked with the rent before the contract was ended. A lock never changes.
  const ltDone = { ...lt, not_renewed: 1 };
  const lockedLt = M.computeUnitMonth('2026-10', ltDone, M.termsFor(ltDone, 25), [], [], [], 10000, { stays: [], rent: { rentExact: 250000, tenancyDays: 31 } });
  check('long_term not renewed: a month locked with its rent keeps it, and says so',
    lockedLt.gross === 250000 && lockedLt.warnings.some(w => /not renewed, but this month's income was locked with the rent in it/.test(w)) && !lockedLt.warnings.some(w => /so there is no rent/.test(w)),
    `income ${rm(lockedLt.gross)} :: ${lockedLt.warnings.join(' | ')}`);
  // The Unit report reads a long-term let as GRR (unitReport.ts asTrading): the same locked month keeps the rent there too.
  const asGrr = { ...ltDone, revenue_model: 'grr' };
  const lockedGrr = M.computeUnitMonth('2026-10', asGrr, M.termsFor(asGrr, 25), [], [], [], 10000, { stays: [], rent: { rentExact: 250000, tenancyDays: 31 } });
  const openGrr = M.computeUnitMonth('2026-10', asGrr, M.termsFor(asGrr, 25), [], [], [], 10000);
  check('as the Unit report reads it: the locked month keeps the rent, an open one has none',
    lockedGrr.fixedRent === 250000 && openGrr.fixedRent === 0 && !M.hasActivity(openGrr) && lockedGrr.warnings.some(w => /locked with the rent/.test(w)),
    `locked ${rm(lockedGrr.fixedRent)} open ${rm(openGrr.fixedRent)}`);
  const cleanGrr = M.computeUnitMonth('2026-11', asGrr, M.termsFor(asGrr, 25), [], [cost('c1', 'cleaning', 8000, '2026-11-13', 'Basic clean')], [], 10000);
  check('as the Unit report reads it: a clean after the end is listed as the company\'s cost, no rent',
    cleanGrr.fixedRent === 0 && cleanGrr.deductions === 8000 && cleanGrr.operatorShare === -8000 && cleanGrr.payoutBeforeAdjustments === 0 && M.hasActivity(cleanGrr),
    `rent ${rm(cleanGrr.fixedRent)} company ${rm(cleanGrr.operatorShare)}`);

  const grr = unit({ revenue_model: 'grr', model: 'grr', grr_amount: 280000, management_fee_pct: 0, ends_on: '2026-07-31' });
  check('grr ended in July, not marked: the whole rent runs on in September', month(grr, [], []).fixedRent === 280000);
  const grrEnded = month({ ...grr, not_renewed: 1 }, stays, []);
  check('grr ended in July, not renewed: no rent in September; stays after it are the operator\'s',
    grrEnded.fixedRent === 0 && grrEnded.payoutBeforeAdjustments === 0 && grrEnded.operatorShare === grrEnded.net && grrEnded.net > 0,
    `rent ${rm(grrEnded.fixedRent)} operator ${rm(grrEnded.operatorShare)}`);
  check('grr not renewed, ending 15 Sep: the end month keeps its whole rent, as before', month({ ...grr, ends_on: '2026-09-15', not_renewed: 1 }, [], []).fixedRent === 280000);
  check('rentRunsOn: not for a contract that was not renewed',
    M.rentRunsOn('2026-09', { activeTo: '2026-07-31' }) && !M.rentRunsOn('2026-09', { activeTo: '2026-07-31', notRenewed: true }));
  const hist = unit({ contract_id: 'new', starts_on: '2026-10-01', revenue_model: 'management', ends_on: null,
    history: [{ id: 'old', unit_id: 'u', revenue_model: 'long_term', model: 'management', management_fee_pct: 0, grr_amount: 250000, starts_on: '2024-11-01', ends_on: '2026-07-31',
      minimum_guarantee: 0, guarantee_starts_on: null, guarantee_ends_on: null, misc_charges: 0, tenant_name: 'T', agent_fee_pct: null, not_renewed: 1 }] });
  check('an earlier contract keeps its not renewed (unitForMonth)', M.unitForMonth(hist, '2026-07').not_renewed === 1);
}

/* ---------- 3c. Listing management let by the month (0527) ---------- */
console.log('\n3c. Listing management: the tenant\'s rent and the operator share of it (0527)');
{
  const DEC = '2026-12';
  // We collect: RM 4,000.00 a month at 5%, the tenant pays electricity and water. The owner collects: RM 3,000.00 at 10%.
  const ours = unit({ contract_id: 'm1', revenue_model: 'management', management_fee_pct: 5, grr_amount: 400000, contract_misc: 1, rent_collected_by: 'company', tenant_pays: 'electricity,water' });
  const theirs = unit({ contract_id: 'm2', revenue_model: 'management', management_fee_pct: 10, grr_amount: 300000, rent_collected_by: 'owner', tenant_pays: null });
  const run = (mth, u, { stays = [], costs = [], adj = [], frozen, kept } = {}) => M.computeUnitMonth(mth, u, M.termsFor(u, 25), stays, costs, adj, 10000, frozen, kept);
  // As the reports ask for a month (computeMonth, unitForMonth): what a month before the start or locked without rent goes through.
  const whole = (mth, u, { stays = [], costs = [] } = {}) => M.computeMonth(mth, { units: [u], stays, costs, adjustments: [] }, { defaultFeePct: 25, miscMonthly: 10000 }, 'dated')[0];
  const bills = [cost('e', 'electricity', 16000, '2026-12-08'), cost('w', 'water', 1200, '2026-12-08'), cost('i', 'internet', 9000, '2026-12-09')];
  const booked = [{ ...stay('2026-12-01', '2026-12-04', 60000), channel: 'direct' }];
  const same = (a, b) => ['gross', 'deductions', 'net', 'operatorShare', 'ownerShare', 'payoutBeforeAdjustments', 'nights'].every(k => a[k] === b[k]) && JSON.stringify(a.lines) === JSON.stringify(b.lines);

  const a = run(DEC, ours, { costs: bills });
  check('we collect: the rent is the income, the operator share is a % of the rent, the owner gets the rest',
    a.gross === 400000 && a.deductions === 9000 && a.operatorShare === 20000 && a.payoutBeforeAdjustments === 371000 && adds(a), `payout ${rm(a.payoutBeforeAdjustments)}`);
  check('we collect: the bills the tenant pays are not deducted, and are named',
    !a.lines.some(l => l.expenseId === 'e' || l.expenseId === 'w') && a.managed.leftOff.map(c => c.id).sort().join() === 'e,w' && a.managed.rent === 400000 && a.managed.rentDays === 31);
  check('we collect: the statement lines add up to the payout', a.lines.reduce((n, l) => n + l.amount, 0) === a.payoutBeforeAdjustments
    && a.lines[0].category === 'long_term_rent' && a.lines[0].quantity === 31 && /5% To Operator \(of the rent\)/.test(a.lines.at(-1).description), a.lines.map(l => l.description).join(' | '));
  const b = run(DEC, theirs, { costs: bills });
  check('the owner collects: only the operator share is income, nothing is deducted and the owner is paid nothing',
    b.gross === 30000 && b.deductions === 0 && b.operatorShare === 30000 && b.payoutBeforeAdjustments === 0 && adds(b), `income ${rm(b.gross)} payout ${rm(b.payoutBeforeAdjustments)}`);
  check('the owner collects: listed with nothing to pay, its line says what it is of', M.hasActivity(b) && b.lines.length === 2 && b.lines[0].category === 'rent_fee'
    && /10% of the monthly rent RM 3,000\.00, which the owner collects/.test(b.lines[0].description) && b.lines[1].description === 'To Operator', b.lines.map(l => l.description).join(' | '));
  check('the owner collects: utilities are theirs, any other cost put on the owner is named to be billed',
    !b.warnings.length && run(DEC, theirs, { costs: [cost('r', 'maintenance', 5000, '2026-12-10', 'Tap')] }).warnings.some(w => /RM 50\.00 of cleaning and other costs/.test(w)));
  const withStay = run(DEC, ours, { stays: booked });
  check('no misc charge and no nights, also with the box ticked; a reservation on it is not counted, and a line says so',
    withStay.miscCharge.amount === 0 && withStay.nights === 0 && withStay.gross === 400000 && withStay.managed.bookedNights === 3 && withStay.warnings.some(w => /3 nights of reservations/.test(w)));
  const agent = run(DEC, { ...ours, management_fee_pct: 10, agent_fee_pct: 4 });
  check('an agent\'s part is a % of the rent, inside the operator share', agent.managed.agent === 16000 && agent.operatorShare === 40000 && a.managed.agent === 0);

  // The dates of the contract, by the long-term let's rules.
  const first = run(DEC, { ...ours, starts_on: '2026-12-20' });
  check('its first month is paid in full', first.gross === 400000 && /from 2026-12-20, the first month in full/.test(first.lines[0].description));
  check('a month before it starts has nothing', !M.hasActivity(run('2026-11', { ...ours, starts_on: '2026-12-20' })));
  const lapsed = run(DEC, { ...ours, ends_on: '2026-11-30' });
  check('ended, not marked: the rent runs on, and a line says so', lapsed.gross === 400000 && lapsed.warnings.some(w => /^Listing management: the contract ended on 2026-11-30 .* runs on/.test(w)));
  const gone = run(DEC, { ...ours, ends_on: '2026-11-30', not_renewed: 1 });
  check('ended for good: no rent and not listed', gone.gross === 0 && !M.hasActivity(gone) && gone.warnings.some(w => /was not renewed/.test(w)));
  const noRent = run(DEC, { ...theirs, grr_amount: 0 });
  check('no Owner (RM) on the contract: still listed, with a line at RM 0 and what to fill in', noRent.gross === 0 && M.hasActivity(noRent) && noRent.lines.length === 1
    && noRent.warnings.some(w => /has no Owner \(RM\) amount, so no operator share is worked out/.test(w)), noRent.warnings.join(' | '));

  // Locks. An income lock keeps the month's rent, so a rent changed later does not change it; the operator % applies to it.
  const frozen = M.freezeIncome('u', DEC, booked, M.termsFor(ours, 25));
  check('an income lock keeps the rent', frozen.rent?.rentExact === 400000 && frozen.rent.tenancyDays === 31);
  check('a locked month keeps its rent when the contract\'s rent changes', run(DEC, { ...ours, grr_amount: 450000 }, { frozen }).gross === 400000);
  const frozenFee = M.freezeIncome('u', DEC, [], M.termsFor(theirs, 25));
  check('the owner collects: the whole rent is kept, and the operator share worked out from it', frozenFee.rent.rentExact === 300000 && run(DEC, { ...theirs, grr_amount: 1 }, { frozen: frozenFee }).gross === 30000);
  const kept = { utilities: { lockId: 'l', costs: bills } };
  check('a utilities lock that kept the tenant\'s bill still does not deduct it', run(DEC, ours, { kept }).deductions === 9000 && run(DEC, theirs, { kept }).deductions === 0);

  // The months before the start, and a month whose income was locked before the rent was there, stay as they were.
  const plain = u => ({ ...u, rent_collected_by: null, tenant_pays: null });
  const oct = { stays: [{ ...stay('2026-10-01', '2026-10-04', 60000), channel: 'direct' }], costs: [cost('o', 'electricity', 16000, '2026-10-08')] };
  const october = whole('2026-10', ours, oct);
  check(`before ${M.MANAGED_RENT_FROM} a month reads as it always did: a share of its stays, less its bills`, same(october, whole('2026-10', plain(ours), oct)) && october.gross === 60000 && october.deductions > 16000 && !october.managed);
  const nov = { costs: [cost('n', 'electricity', 16000, '2026-11-08')] };
  const lockedNov = whole('2026-11', { ...ours, locked_without_rent: ['2026-11'] }, nov);
  check('a month whose income was locked without the rent stays as it was locked', same(lockedNov, whole('2026-11', plain(ours), nov)) && lockedNov.gross === 0 && !lockedNov.managed);
  check('the same month not locked, and the month after it, have the rent', whole('2026-11', ours, nov).gross === 400000 && whole('2026-12', { ...ours, locked_without_rent: ['2026-11'] }).gross === 400000);
  // An earlier contract is read with its own rent and who collected it.
  const changed = { ...ours, contract_id: 'new', starts_on: '2027-01-01', history: [
    { ...plain(ours), id: 'new', unit_id: 'u', starts_on: '2027-01-01', ends_on: null, misc_charges: 0, rent_collected_by: 'company', tenant_pays: 'electricity,water' },
    { ...plain(ours), id: 'old', unit_id: 'u', starts_on: '2026-01-01', ends_on: '2026-12-31', misc_charges: 0, management_fee_pct: 10, grr_amount: 300000, rent_collected_by: 'owner', tenant_pays: null }] };
  check('a contract changed from January: December is worked out on the old one, where the owner collected', whole(DEC, changed).gross === 30000 && whole('2027-01', changed).gross === 400000);
  check('a managed unit whose contract does not say who collects reads as a share, as before', !M.letByMonth(M.termsFor(plain(ours), 25)) && M.letByMonth(M.termsFor(ours, 25)));
}

/* ---------- 4. Contract history ---------- */
console.log('\n4. Contract history (unitForMonth)');
{
  const u = unit({ contract_id: 'new', starts_on: '2026-09-01', revenue_model: 'management', management_fee_pct: 25,
    history: [
      { id: 'new', unit_id: 'u', revenue_model: 'management', model: 'management', management_fee_pct: 25, grr_amount: 0, starts_on: '2026-09-01', ends_on: null, minimum_guarantee: 0, guarantee_starts_on: null, guarantee_ends_on: null, misc_charges: 0, tenant_name: null, agent_fee_pct: null },
      { id: 'old', unit_id: 'u', revenue_model: 'grr', model: 'grr', management_fee_pct: 0, grr_amount: 280000, starts_on: '2025-09-01', ends_on: '2026-08-31', minimum_guarantee: 0, guarantee_starts_on: null, guarantee_ends_on: null, misc_charges: 0, tenant_name: null, agent_fee_pct: null },
    ] });
  const aug = M.computeMonth('2026-08', { units: [u], stays: [], costs: [], adjustments: [] }, { defaultFeePct: 25, miscMonthly: 10000 }, 'dated')[0];
  const sep = M.computeMonth('2026-09', { units: [u], stays: [], costs: [], adjustments: [] }, { defaultFeePct: 25, miscMonthly: 10000 }, 'dated')[0];
  check('August is worked out on the earlier GRR contract', aug.terms.model === 'grr' && aug.payoutBeforeAdjustments === 280000);
  check('September on the new management contract', sep.terms.model === 'management' && sep.fixedRent === 0);
  const only = M.computeMonth('2026-08', { units: [unit({ starts_on: '2026-09-01' })], stays: [], costs: [], adjustments: [] }, { defaultFeePct: 25, miscMonthly: 10000 }, 'dated')[0];
  check('with no earlier contract, the current one applies (as before 0093)', only.terms.model === 'management' && only.terms.source === 'contract');
}

/* ---------- 5. The Contract tab's rules ---------- */
console.log('\n5. Contract form rules (invalidDraft / draftColumns)');
check('owner + management + agent must add to 100', !!invalidDraft({ revenueModel: 'management', ownerPct: 75, managementPct: 20, agentPct: 10, startsOn: '2026-09-01' }).ownerPct);
check('75/20/5 is valid', Object.keys(invalidDraft({ revenueModel: 'management', ownerPct: 75, managementPct: 20, agentPct: 5, startsOn: '2026-09-01' })).length === 0);
check('a guarantee needs its monthly minimum', !!invalidDraft({ revenueModel: 'management_guarantee', ownerPct: 75, managementPct: 25, startsOn: '2026-09-01' }).minimumGuarantee);
check('a long-term let needs its tenant', !!invalidDraft({ revenueModel: 'long_term', monthlyRent: 200000, startsOn: '2026-09-01' }).tenantName);
check('WH LT is gone (migration 0181)', !M.isRevenueModel('wh_long_term'));
{
  const share = { revenueModel: 'management', contractCode: 'MANAGE 2', ownerPct: 80, managementPct: 20, agentPct: 0, startsOn: '2026-09-01' };
  const fixedOwner = { ...M.legacyOptions('', 'management'), hasFixedOwnerAmount: true };
  check('a type with a fixed owner amount needs the amount, whatever its code', !!invalidDraft(share, fixedOwner).ownerAmount && !invalidDraft(share).ownerAmount);
  check('and stores it', draftColumns({ ...share, ownerAmount: 150000 }, fixedOwner).grr_amount === 150000 && draftColumns({ ...share, ownerAmount: 150000 }).grr_amount === 0);
  // Who collects a managed unit's rent, and the bills its tenant pays (0527).
  const managed = { ...share, ownerAmount: 150000, rentCollectedBy: 'company', tenantPays: ['water', 'electricity', 'gas'] };
  check('such a type needs who collects the rent; no other type asks', !!invalidDraft({ ...managed, rentCollectedBy: null }, fixedOwner).rentCollectedBy && !!invalidDraft({ ...managed, rentCollectedBy: 'agent' }, fixedOwner).rentCollectedBy
    && Object.keys(invalidDraft(managed, fixedOwner)).length === 0 && !invalidDraft(share).rentCollectedBy);
  check('the bills the tenant pays are kept in one order, only known ones, only when we collect the rent',
    M.managedColumns(managed, fixedOwner).tenant_pays === 'electricity,water' && M.managedColumns({ ...managed, rentCollectedBy: 'owner' }, fixedOwner).tenant_pays === null);
  check('changing to another type clears both', JSON.stringify(M.managedColumns(managed, M.legacyOptions('', 'management'))) === '{"rent_collected_by":null,"tenant_pays":null}');
  check('it has no misc charge, and can end for good', draftColumns({ ...managed, miscCharges: true }, fixedOwner).misc_charges === 0 && draftColumns({ ...share, miscCharges: true }).misc_charges === 1
    && M.notRenewedColumn({ ...managed, notRenewed: true }, { revenue_model: 'management', ends_on: '2026-12-31' }, fixedOwner) === 1
    && M.notRenewedColumn({ ...share, notRenewed: true }, { revenue_model: 'management', ends_on: '2026-12-31' }, M.legacyOptions('', 'management')) === 0);
  check('its terms in short', M.termsLabel('management', { ownerPct: 95, rent: 400000, rentBy: 'company' }) === 'Rent RM 4,000/mo, operator 5%'
    && M.termsLabel('management', { ownerPct: 90, rent: 300000, rentBy: 'owner' }) === 'Rent RM 3,000/mo to the owner, operator 10%' && M.termsLabel('management', { ownerPct: 90 }) === 'Share 90/10');
  const noAgent = { ...M.legacyOptions('', 'management'), hasAgentShare: false };
  check('a type with no agent share refuses an agent %', !!invalidDraft({ ...share, ownerPct: 75, agentPct: 5 }, noAgent).agentPct && !invalidDraft(share, noAgent).agentPct);
  const let_ = { revenueModel: 'long_term', monthlyRent: 400000, managementPct: 10, tenantName: 'Tenant', startsOn: '2026-09-01' };
  check('a long-term type keeps its operator share only without the no operator share option',
    draftColumns(let_).management_fee_pct === 0 && draftColumns(let_, { ...M.legacyOptions('', 'long_term'), hasNoOperatorShare: false }).management_fee_pct === 10);
}
{
  const c = draftColumns({ revenueModel: 'long_term', monthlyRent: 400000, managementPct: 0, tenantName: ' Dream Crafter ', ownerPct: 75, deposit: 1000, startsOn: '2026-09-01' });
  check('a long-term let keeps the rent and the tenant, nothing else',
    c.revenue_model === 'long_term' && c.model === 'management' && c.grr_amount === 400000 && c.management_fee_pct === 0 && c.tenant_name === 'Dream Crafter' && c.deposit_amount === null && c.minimum_guarantee === 0);
}
{
  const c = draftColumns({ revenueModel: 'grr', monthlyRent: 300000, ownerPct: 75, minimumGuarantee: 280000, startsOn: '2026-09-01' });
  check('switching to GRR clears the share and the guarantee', c.model === 'grr' && c.minimum_guarantee === 0 && c.management_fee_pct === 0 && c.grr_amount === 300000);
  const d = draftColumns({ revenueModel: 'management', ownerPct: 75, managementPct: 20, agentPct: 5, monthlyRent: 300000, startsOn: '2026-09-01' });
  check('management stores the operator share 25% (agent 5%) and no rent', d.management_fee_pct === 25 && d.agent_fee_pct === 5 && d.grr_amount === 0);
}

/* ---------- 5b. Yearly guarantee (PS YGRR, staff sheet 17 Oct 2026) ---------- */
console.log('5b. Yearly guarantee');
{
  const yu = (over = {}) => unit({ revenue_model: 'management_yearly_guarantee', starts_on: '2025-10-01', minimum_guarantee_annual: 3600000, ...over });
  const y = M.yearlyFor('2026-09', '2025-10-01', null, 3600000);
  check('Sep 2026 closes the contract year Oct 2025 - Sep 2026', y && y.trueUp && y.yearFrom === '2025-10' && y.yearTo === '2026-09' && y.due === 3600000, JSON.stringify(y));
  check('Aug 2026 is inside the year, no true-up', M.yearlyFor('2026-08', '2025-10-01', null, 3600000)?.trueUp === false);
  check('a contract ending in Mar 2026 trues up in Mar, guarantee prorated 6/12', (() => { const z = M.yearlyFor('2026-03', '2025-10-01', '2026-03-31', 3600000); return z?.trueUp && z.due === 1800000; })());
  const s1 = [stay('2026-09-01', '2026-09-11', 200000)];
  // Package D (9 Dec 2026, from November 2026): the guarantee is earned month by month and topped up at once (grrTracker.ts).
  const before = M.computeUnitMonth('2026-09', { ...yu(), grr_last_total: 1650000 }, M.termsFor(yu(), 25), s1, [], [], 10000);
  check('before Nov 2026: no top-up here (the owner workbook paid any)', before.topUp === 0 && before.payoutBeforeAdjustments === 150000, rm(before.topUp));
  const y2 = (over = {}) => unit({ revenue_model: 'management_yearly_guarantee', starts_on: '2026-10-01', minimum_guarantee_annual: 3600000, ...over });
  const s9 = [stay('2027-09-01', '2027-09-11', 200000)];
  const mid = M.computeUnitMonth('2027-08', y2(), M.termsFor(y2(), 25), [stay('2027-08-01', '2027-08-11', 200000)], [], [], 10000);
  check('earlier months not worked out: plain 75% share, no top-up, a warning', mid.topUp === 0 && mid.payoutBeforeAdjustments === 150000 && mid.guarantee === 0 && mid.warnings.some(w => /Yearly guarantee/.test(w)), `${mid.topUp} ${mid.payoutBeforeAdjustments}`);
  const short = y2({ grr_last_total: 1650000 });
  const end = M.computeUnitMonth('2027-09', short, M.termsFor(short, 25), s9, [], [], 10000);
  check('12th month: earned RM 36,000, received RM 16,500 + 1,500, tops up RM 18,000', end.topUp === 1800000 && end.payoutBeforeAdjustments === 150000 + 1800000 && end.guarantee === 3600000 && adds(end), `${rm(end.topUp)} ${rm(end.payoutBeforeAdjustments)}`);
  check('the top-up line says what was earned and received', end.lines.some(l => l.category === 'guarantee_top_up' && /2026-10 to 2027-09/.test(l.description)));
  const aug = y2({ grr_last_total: 2000000 });
  const mAug = M.computeUnitMonth('2027-08', aug, M.termsFor(aug, 25), [stay('2027-08-01', '2027-08-11', 200000)], [], [], 10000);
  check('11th month: earned RM 33,000, received RM 20,000 + 1,500, tops up RM 11,500 at once', mAug.topUp === 1150000, rm(mAug.topUp));
  const over = y2({ grr_last_total: 3500000 });
  const end2 = M.computeUnitMonth('2027-09', over, M.termsFor(over, 25), s9, [], [], 10000);
  check('above the guarantee earned: no top-up', end2.topUp === 0 && end2.payoutBeforeAdjustments === 150000);
  const pd = (over) => unit({ revenue_model: 'management_yearly_guarantee', starts_on: '2026-11-21', minimum_guarantee_annual: 3720000, ...over });
  const nov = M.computeUnitMonth('2026-11', pd({ grr_last_total: 0 }), M.termsFor(pd(), 25), [stay('2026-11-21', '2026-11-23', 88722)], [], [], 10000);
  check('first month by its days: 10 of 30 days of RM 3,100 = RM 1,033.33; operator 221.805 -> 221.81, share 665.41, top-up 367.92', nov.topUp === 36792 && nov.payoutBeforeAdjustments === 103333 && nov.ownerShare === 66541, `${rm(nov.ownerShare)} ${rm(nov.topUp)}`);
  const jan = M.computeUnitMonth('2027-01', pd({ grr_last_total: 452917 }), M.termsFor(pd(), 25), [stay('2027-01-01', '2027-01-31', 386986)], [], [], 10000);
  check("the operator's 25% is rounded, the owner has the rest: 967.465 -> 967.47, owner 2,902.39", jan.operatorShare === 96747 && jan.ownerShare === 290239 && jan.topUp === 0, `${rm(jan.operatorShare)} ${rm(jan.ownerShare)}`);
  const pd6 = (over) => unit({ revenue_model: 'management_yearly_guarantee', starts_on: '2026-06-21', ends_on: '2028-06-20', minimum_guarantee_annual: 3720000, ...over });
  const yr = m => M.computeUnitMonth(m, pd6({ grr_last_total: 0 }), M.termsFor(pd6(), 25), [], [], [], 10000).yearly;
  check('contract year by the start day: 21 Jun 2026 to 20 Jun 2027, RM 13,433.33 earned by Oct', (() => { const y = yr('2026-10'); return y.yearFrom === '2026-06' && y.yearTo === '2027-06' && y.due === 3720000 && y.cumulative === 1343333; })());
  check('the anniversary month ends the old year: Jun 2027 counts to 20 Jun, RM 37,200.00', (() => { const y = yr('2027-06'); return y.yearFrom === '2026-06' && y.cumulative === 3720000; })());
  check('the next year starts on 1 Jul 2027 (21-30 Jun not counted again) and ends on the contract end date, 20 Jun 2028', (() => {
    const j = yr('2027-07'), e = yr('2028-06'); return j.yearFrom === '2027-07' && j.cumulative === 310000 && e.yearTo === '2028-06' && e.cumulative === 3616667; })());
  // A split pair (C-12-10 (A+B)): the operator's 25% is rounded once on the two nets together, the lead takes the sen.
  const lead = pd({ grr_role: 'lead', grr_last_total: 0, grr_partner_share: 141223, grr_partner_net: 188297, grr_partner_operator: 47074 });
  const pl = M.computeUnitMonth('2027-01', lead, M.termsFor(lead, 25), [stay('2027-01-01', '2027-01-31', 277894)], [], [], 10000);
  check('pair: 25% of 4,661.91 = 1,165.48 (not 694.74 + 470.74 = 1,165.49), owner 3,496.43 on A + B', pl.operatorShare === 116548 - 47074 && pl.ownerShare + 141223 === 349643, `${rm(pl.operatorShare)} ${rm(pl.ownerShare)}`);
  check('existing models unchanged: PS GRR still tops up monthly', (() => { const g = unit({ revenue_model: 'management_guarantee', minimum_guarantee: 300000 }); const m = month(g, s1, []); return m.topUp === 150000 && m.payoutBeforeAdjustments === 300000; })());
  // A-47-12 and A-47-12 (2): one monthly guarantee for the two (grr_units), from November 2026.
  const mg = (over) => unit({ revenue_model: 'management_guarantee', minimum_guarantee: 310000, ...over });
  const run = (m, u, s) => M.computeUnitMonth(m, u, M.termsFor(u, 25), s, [], [], 10000);
  const s4 = [stay('2026-11-03', '2026-11-08', 100000)];
  const mem = run('2026-11', mg({ grr_role: 'member' }), s4);
  check('pair: the other unit pays its own share, no guarantee of its own', mem.topUp === 0 && mem.guarantee === 0 && mem.payoutBeforeAdjustments === mem.ownerShare, `${rm(mem.payoutBeforeAdjustments)} ${rm(mem.topUp)}`);
  const low = run('2026-11', mg({ grr_role: 'lead', grr_partner_share: 79614 }), s4);
  check('pair: the lead tops up to the one guarantee on both shares', low.topUp === 310000 - (low.ownerShare + 79614) && low.payoutBeforeAdjustments + 79614 === 310000, `${rm(low.ownerShare)} ${rm(low.topUp)}`);
  const high = run('2026-11', mg({ grr_role: 'lead', grr_partner_share: 300000 }), s4);
  check('pair: both shares above the guarantee: no top-up', high.topUp === 0 && high.payoutBeforeAdjustments === high.ownerShare);
  const oct = run('2026-10', mg({ grr_role: 'member' }), s4);
  check("pair: before November each unit's own guarantee as before", oct.topUp > 0 && oct.payoutBeforeAdjustments === 310000);
}

/* ---------- 6. Against the local database (optional) ---------- */
if (process.env.BIGDATA_PORT) {
  const { default: postgres } = await import('postgres');
  const db = postgres(`postgres://postgres@127.0.0.1:${process.env.BIGDATA_PORT}/postgres`, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  const numbered = s => { let i = 0; return s.replace(/\?/g, () => `$${++i}`); };
  console.log('\n6. Local database');
  const rows = await db.unsafe(`SELECT c.id, c.revenue_model, c.model, c.minimum_guarantee, u.package FROM owner_contracts c LEFT JOIN units u ON u.contract_id = c.id`);
  const by = rows.reduce((m, r) => { const k = M.modelOf({ ...r, contract_id: r.id }); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  console.log(`   contracts by revenue model: ${JSON.stringify(by)} (${rows.length} contracts)`);
  const sameAsRule = rows.filter(r => r.revenue_model).every(r => r.revenue_model === M.modelOf({ ...r, revenue_model: null, contract_id: r.id }));
  check('every stored revenue_model agrees with the rule', sameAsRule);
  // Paid by: a company-paid bill never reaches the statement, an owner-paid one does. Rolled back.
  const target = (await db.unsafe(`SELECT u.id FROM units u JOIN owner_contracts c ON c.id = u.contract_id WHERE c.model = 'management' ORDER BY u.id LIMIT 1`))[0];
  await db.begin(async tx => {
    const q = (s, ...a) => tx.unsafe(numbered(s), a);
    const settings = await M.statementSettings(q);
    const at = async () => M.computeMonth('2026-09', await M.loadInputs(q, '2026-09-01', '2026-10-01', { unitId: target.id }), settings, 'dated')[0];
    const before = await at();
    await q(`INSERT INTO expenses (id, unit_id, category, description, amount, incurred_on, charge_to, created_at) VALUES ('chk-co', ?, 'maintenance', 'check', 12345, '2026-09-10', 'the_conts', now()::text)`, target.id);
    const company = await at();
    await q(`INSERT INTO expenses (id, unit_id, category, description, amount, incurred_on, charge_to, created_at) VALUES ('chk-ow', ?, 'maintenance', 'check', 12345, '2026-09-10', 'owner', now()::text)`, target.id);
    const owner = await at();
    check('paid by Company: statement unchanged', company.deductions === before.deductions && company.netPayout === before.netPayout);
    check('paid by Owner: deducted on the statement', owner.deductions === before.deductions + 12345, `${rm(before.deductions)} -> ${rm(owner.deductions)}`);
    await q(`INSERT INTO expenses (id, unit_id, category, description, amount, incurred_on, charge_to, created_at) VALUES ('chk-sw', ?, 'sewerage', 'Indah Water', 800, '2026-09-10', 'owner', now()::text)`, target.id);
    check('a sewerage expense is accepted by the database (0093)', true);
    throw Object.assign(new Error('rollback'), { rollback: true });
  }).catch(e => { if (!e.rollback) throw e; });
  await db.end();
}

console.log('\nContract type saved or only read from the terms (the Contract tab asks before it saves a guess)');
{
  const row = over => ({ id: 'c', model: 'management', management_fee_pct: 25, grr_amount: 0, minimum_guarantee: 0, ...over });
  const view = c => M.contractView(c, { package: 'Package A' }, 25);
  check('no code and no model saved: type not stored', view(row({})).typeStored === false);
  check('a saved contract_code: type stored', view(row({ contract_code: 'PS GRR', minimum_guarantee: 310000 })).typeStored === true);
  check('a saved revenue_model: type stored', view(row({ revenue_model: 'long_term' })).typeStored === true);
  check('a contract_code that is not a code does not count', view(row({ contract_code: 'XYZ' })).typeStored === false);
  check('no contract record: type not stored', M.contractView(null, { package: 'Package A', split_kind: null, split_value: null }, 25).typeStored === false);
}

console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
