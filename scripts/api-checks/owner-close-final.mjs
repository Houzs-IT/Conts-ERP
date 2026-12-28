// Owner statement close, part 3: GP and final (chew, 11 and 12 Nov 2026; spec
// docs/superpowers/specs/2026-11-11-owner-report-stage-locks-design.md goal 7, calls 5 and 6; plan
// docs/superpowers/plans/2026-11-12-owner-report-locks-part3-final.md).
//   - Make final: refused while a step that lists one of the owner's units is not locked, the units and steps named
//     ("Waiting: …"); a unit that joins a step after the others were locked waits too; a month before the locks
//     (September 2026) is made final as before; Make final is a power given one by one; a draft made before a contract of
//     the owner's units was made or changed is not made final (Trion KL A-11-06, 10 Dec 2026).
//   - Unlock final: a reason is needed; September cannot be unlocked; final or sent with the payout pending goes back to
//     draft and the payout is cancelled (it cannot be paid, a payout run waiting for approval skips it, the payouts list
//     keeps it apart, and a fresh payout comes when the statement is sent again); a transfer under way refuses it; a paid
//     statement keeps its payout and a corrected contract posts the difference to the next open month, once; it is a
//     power given one by one.
//   - The Overall owner report: each unit's steps, locks and agent %, and each owner's final state (by whom, paid or not).
//   - Nothing is final below zero, from November 2026 (chew, 21 Dec 2026; src/lib/carryOver.ts): what a unit is short comes
//     off the owner's other units, and the rest is one charge on the next open month, which follows when the month is made
//     final again.
// Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55442/postgres API_BASE=http://localhost:8788 node scripts/api-checks/owner-close-final.mjs
import postgres from 'postgres';
import { call, check, done } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const OCT = '2026-10', SEP = '2026-09';
const now = new Date().toISOString();
const FINANCE_ADMIN = '11111111-1111-4111-8111-000000000003';
// Access rules are remembered for 10 seconds per person (functions/_lib/access.ts).
const accessCache = () => new Promise(res => setTimeout(res, 11_000));

// The check's own owner, building and two units, so the checks before it in CI cannot get in its way: a share split with
// no contract (the default fee), no misc charge. A local rerun starts from a clean slate.
const OWNER = 'ocf-owner', PROP = 'ocf-prop', U1 = 'ocf-u1', U2 = 'ocf-u2';
const dropAll = async () => {
  for (const o of ['ocf-owner2', 'ocf-owner3']) {
    await db(`DELETE FROM payouts WHERE owner_id = $1`, o);
    await db(`DELETE FROM statement_lines WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, o);
    await db(`DELETE FROM statement_units WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, o);
    await db(`DELETE FROM owner_statements WHERE owner_id = $1`, o);
    await db(`DELETE FROM owner_adjustments WHERE owner_id = $1`, o);
    for (const table of ['owner_report_locks', 'expenses', 'company_late_changes', 'reservations']) await db(`DELETE FROM ${table} WHERE unit_id IN (SELECT id FROM units WHERE owner_id = $1)`, o);
    await db(`DELETE FROM units WHERE owner_id = $1`, o);
    await db(`DELETE FROM owners WHERE id = $1`, o);
  }
  const ofOwner = 'SELECT id FROM units WHERE owner_id = $1';
  await db(`DELETE FROM payouts WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM statement_lines WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, OWNER);
  await db(`DELETE FROM statement_units WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, OWNER);
  await db(`DELETE FROM owner_statements WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM owner_adjustments WHERE owner_id = $1`, OWNER);
  for (const table of ['company_late_changes', 'owner_report_locks', 'expenses', 'reservations']) await db(`DELETE FROM ${table} WHERE unit_id IN (${ofOwner})`, OWNER);
  await db(`UPDATE units SET contract_id = NULL WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM owner_contracts WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM units WHERE owner_id = $1`, OWNER);
  await db(`DELETE FROM properties WHERE id = $1`, PROP);
  await db(`DELETE FROM owners WHERE id = $1`, OWNER);
  await db(`DELETE FROM access_rules WHERE scope = 'user' AND scope_id = $1 AND area IN ('makeFinal', 'unlockFinal')`, FINANCE_ADMIN);
};
await dropAll();
await db(`INSERT INTO owners (id, display_name, email, created_at, updated_at) VALUES ($1, 'Final Check Owner', 'final-check-owner@example.invalid', $2, $2)`, OWNER, now);
// Bank details on file, so a sent statement's payout starts as pending and can join a payout run.
await db(`UPDATE owners SET bank_name = 'Check Bank', bank_account_last4 = '4321' WHERE id = $1`, OWNER);
await db(`INSERT INTO properties (id, name, address_line, city, state, created_at, updated_at) VALUES ($1, 'Final Court', 'Check', 'Check', 'Check', $2, $2)`, PROP, now);
await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at)
  VALUES ($1, $3, $4, 'F-01', 0, 0, $5, $5), ($2, $3, $4, 'F-02', 0, 0, $5, $5)`, U1, U2, PROP, OWNER, now);
// U1 has an October and a September cost (so it is on every step of both months), and an October stay, so there is something
// to pay out; U2 has nothing yet.
await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, charge_to, created_at)
  VALUES ('ocf-c-oct', $1, 'other', 'Check: October cost', 12000, 'MYR', '2026-10-10', 'owner', $2),
         ('ocf-c-sep', $1, 'other', 'Check: September cost', 5000, 'MYR', '2026-09-12', 'owner', $2)`, U1, now);
const stay = (id, unit, from, to, gross) => db(`INSERT INTO reservations (id, unit_id, channel, external_ref, state, check_in, check_out, gross_booking_value, channel_fee, collected_revenue, created_at, updated_at)
  VALUES ($1, $2, 'direct', $1, 'confirmed', $3, $4, $5, 0, $5, $6, $6)`, id, unit, from, to, gross, now);
await stay('ocf-r-oct', U1, '2026-10-05', '2026-10-08', 90000);

const lock = (stage, unitIds, role) => call('POST', '/api/owner-close/lock', { month: OCT, stage, unitIds }, role);
const generate = month => call('POST', '/api/statements/generate', { period: month, ownerIds: [OWNER] });
const statementOf = async month => (await db(`SELECT id, state FROM owner_statements WHERE owner_id = $1 AND period_start = $2`, OWNER, `${month}-01`))[0];
const finalise = async (month, role) => call('POST', '/api/statements/finalise', { statementIds: [(await statementOf(month))?.id ?? 'none'] }, role);
const LOCK_FIRST = 'Lock every category on the Unit report before marking it final.';
const SIX = ['income', 'cleaning', 'utilities', 'additional', 'misc', 'o2'];
// Review C1: a draft made before the last lock, or before Unlock final, prints figures the locks may not hold.
const STALE_DRAFT = 'A step was locked, or the statement unlocked, after this draft was made. Generate the statement again, then mark it final.';
// A draft prints the contract terms it was made with; the Unit report reads the contract as it is now.
const CONTRACT_CHANGED = 'The contract changed after this draft was made. Generate the statement again, then mark it final.';

let r = await generate(OCT);
check('the October draft is made', r.status < 300 && !!(await statementOf(OCT)), r.text);
// The Unit report's Final "Lock all" sends owners in batches under finalise's limit (src/lib/finalBatches.ts); a request
// over the limit is told the limit, not "Select at least one statement".
r = await call('POST', '/api/statements/finalise', { statementIds: Array.from({ length: 201 }, (_, i) => `ocf-none-${i}`) });
check('finalise names its limit when asked for more than 200 statements', r.status === 422
  && r.json?.error?.message === 'Select up to 200 statements at a time.', r.text);
// Every category but O2 locked for the first unit (13 Nov 2026: the deductions lock is four).
const firstFive = [];
for (const stage of SIX.slice(0, 5)) firstFive.push(await lock(stage, [U1]));
check('every category but O2 locked', firstFive.every(x => x.status < 300 && x.json?.locked?.includes(U1)), firstFive.map(x => x.text).join(' | '));

// ── Make final waits for every step ──
r = await finalise(OCT);
check('finalise refuses while a step is open', r.status === 200 && r.json?.finalised === 0 && r.json?.failed?.[0]?.reason === `Waiting: O2. ${LOCK_FIRST}`, r.text);
check('… and the statement stays a draft', (await statementOf(OCT))?.state === 'provisional');

// A second unit joins the O2 step after the first unit's steps were all locked: its owner adjustment is on the draft.
r = await lock('o2', [U1]);
check('O2 locked for the first unit', r.status < 300 && r.json?.locked?.includes(U1), r.text);
await db(`INSERT INTO owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, created_by, created_at, updated_at)
  VALUES ('ocf-a-u2', $1, $2, 'credit', 500, 'Check: October credit on the second unit', '2026-10-15', NULL, 'open', 'manual', NULL, $3, $3)`, OWNER, U2, now);
await generate(OCT);
r = await finalise(OCT);
// A unit with something on the statement is on every step its contract has (closeSteps), so all three wait.
check('a unit that joins the steps after the locks is waiting', r.status === 200 && r.json?.finalised === 0
  && r.json?.failed?.[0]?.reason === `Waiting: F-02 Revenue, Cleaning, Utilities, Add. ded., Misc and O2. ${LOCK_FIRST}`, r.text);

// Review focus 5: the second unit has nothing in any cost category, no misc on its contract: every amount is RM 0, and
// each still locks, so its owner can be made final.
for (const stage of SIX) {
  r = await lock(stage, [U2]);
  check(`${stage} locked for the second unit`, r.status < 300 && r.json?.locked?.includes(U2), r.text);
}
r = await finalise(OCT);
check('a draft made before the last lock is not made final', r.status === 200 && r.json?.finalised === 0 && r.json?.failed?.[0]?.reason === STALE_DRAFT, r.text);
await generate(OCT);

// ── A contract made or changed after the draft (Trion KL A-11-06, 10 Dec 2026) ──
// The November draft printed 30%; the contract was then changed to 25%, which the Unit report showed at once. Mark final
// on the statement page, the owner's money tab or Owner statements must not freeze the old terms.
const ps = managementPct => ({ revenueModel: 'management', contractCode: 'PS', ownerPct: 100 - managementPct, managementPct, agentPct: 0, startsOn: '2026-01-01', mode: 'update' });
r = await call('PUT', `/api/units/${U1}/contract`, ps(30));
check('a contract is made for the first unit after the draft', r.status === 200, r.text);
r = await finalise(OCT);
check('… so the draft made before it is not made final', r.status === 200 && r.json?.finalised === 0 && r.json?.failed?.[0]?.reason === CONTRACT_CHANGED
  && (await statementOf(OCT))?.state === 'provisional', r.text);
await generate(OCT);
// Changed in place, as on 10 Dec: the record is older than the draft, and only the history says it changed.
r = await call('PUT', `/api/units/${U1}/contract`, ps(25));
check("the unit's contract is changed from 30% to 25% after the next draft", r.status === 200 && r.json?.split === false, r.text);
r = await finalise(OCT);
check('… so the draft that prints 30% is not made final', r.status === 200 && r.json?.finalised === 0 && r.json?.failed?.[0]?.reason === CONTRACT_CHANGED
  && (await statementOf(OCT))?.state === 'provisional', r.text);
// The rest of this check works with no contract (the default fee): the contract goes, and the draft is made again.
await db(`UPDATE units SET contract_id = NULL WHERE id = $1`, U1);
await db(`DELETE FROM owner_contracts WHERE unit_id = $1`, U1);
await generate(OCT);
r = await finalise(OCT);
check('finalise passes once every category is locked', r.status === 200 && r.json?.finalised === 1, r.text);
check('… and the statement is final', (await statementOf(OCT))?.state === 'finalised');

// ── A month before the locks keeps today's Make final ──
r = await generate(SEP);
check('the September draft is made', r.status < 300 && !!(await statementOf(SEP)), r.text);
r = await finalise(SEP);
check("September keeps today's finalise", r.status === 200 && r.json?.finalised === 1, r.text);

// ── Make final is a power given one by one ──
r = await finalise(OCT, 'finance_admin');
check('without Make final, finance cannot mark a statement final', r.status === 403 && r.json?.error?.message === 'Your access does not include Make final.', r.text);
await db(`INSERT INTO access_rules (scope, scope_id, area, level, updated_by) VALUES ('user', $1, 'makeFinal', 'edit', 'check')
  ON CONFLICT (scope, scope_id, area) DO UPDATE SET level = 'edit'`, FINANCE_ADMIN);
await accessCache();
r = await finalise(OCT, 'finance_admin');
check('given Make final, the same person can', r.status === 200 && r.json?.failed?.[0]?.reason === 'Only a draft statement can be marked final.', r.text);
await db(`DELETE FROM access_rules WHERE scope = 'user' AND scope_id = $1 AND area = 'makeFinal'`, FINANCE_ADMIN);

// ── Unlock final (spec calls 5 and 6; chew, 11 Nov 2026: "可以") ──
// The October statement is final from here on (made final above, steps all locked).
const unlockFinal = async (month, reason, role) => call('POST', '/api/statements/unlock-final', { statementId: (await statementOf(month))?.id ?? 'none', reason }, role);
const payoutsOf = () => db(`SELECT id, state, amount FROM payouts WHERE owner_id = $1 ORDER BY created_at, id`, OWNER);
const send = async month => call('POST', '/api/statements/send', { statementIds: [(await statementOf(month))?.id] });
const again = async () => { await generate(OCT); return finalise(OCT); };

r = await unlockFinal(OCT, '  ');
check('unlocking a final statement needs a reason', r.status === 422 && r.json?.error?.message === 'Say why you are unlocking.', r.text);
r = await unlockFinal(SEP, 'Check');
check('September cannot be unlocked', r.status === 409 && /September 2026/.test(r.json?.error?.message ?? ''), r.text);
r = await unlockFinal(OCT, 'Owner disputes the cleaning fee');
check('unlock final on a final statement makes it a draft', r.status === 200 && r.json?.outcome === 'draft' && r.json?.payoutCancelled === false
  && (await statementOf(OCT))?.state === 'provisional', r.text);
const why = await db(`SELECT after_state FROM audit_log WHERE action = 'statement.unlock_final' AND entity_id = $1 ORDER BY occurred_at DESC LIMIT 1`, (await statementOf(OCT))?.id);
check('… and the reason is kept in the history', JSON.stringify(why[0]?.after_state ?? '').includes('Owner disputes the cleaning fee'), JSON.stringify(why));
r = await finalise(OCT);
check('an unlocked statement is not made final until it is generated again', r.status === 200 && r.json?.finalised === 0 && r.json?.failed?.[0]?.reason === STALE_DRAFT, r.text);

// Sent, its payout pending: unlocking cancels the payout; made final and sent again, a fresh payout.
r = await again();
check('made final again', r.json?.finalised === 1, r.text);
r = await send(OCT);
let pays = await payoutsOf();
check('sending makes a pending payout', r.status === 200 && r.json?.sent === 1 && pays.length === 1 && pays[0].state === 'pending', `${r.text} ${JSON.stringify(pays)}`);
r = await unlockFinal(OCT, 'Wrong owner adjustment');
pays = await payoutsOf();
check('unlock final on a sent statement cancels its payout', r.status === 200 && r.json?.outcome === 'draft' && r.json?.payoutCancelled === true
  && pays[0]?.state === 'cancelled' && (await statementOf(OCT))?.state === 'provisional', `${r.text} ${JSON.stringify(pays)}`);
r = await call('PATCH', '/api/payouts', { id: pays[0]?.id, state: 'paid' });
check('a cancelled payout cannot be marked paid', r.status === 409 && r.json?.error?.message === 'That payout was cancelled: its statement was unlocked, or paid on the Unit report.', r.text);
await again();
r = await call('GET', `/api/owner/summary?ownerId=${OWNER}&period=${OCT}`);
check('the owner portal never shows a cancelled payout', r.status === 200 && r.json?.payout?.state !== 'cancelled', r.text.slice(0, 300));
r = await send(OCT);
pays = await payoutsOf();
check('make final and send again makes a fresh pending payout', r.json?.sent === 1 && pays.length === 2 && pays[0].state === 'cancelled' && pays[1].state === 'pending', JSON.stringify(pays));
r = await call('GET', `/api/payouts?ownerId=${OWNER}`);
check('the payouts list keeps cancelled apart', r.status === 200 && r.json?.counts?.cancelled === 1 && r.json?.counts?.pending === 1
  && r.json?.outstanding === Number(pays[1].amount), r.text);
for (const q of [`period=${OCT}&q=Final%20Check`, `ids=${pays.map(p => p.id).join(',')}`]) {
  r = await call('GET', `/api/payouts/export?${q}`);
  const mineX = (r.json?.data ?? []).filter(x => x.ownerName === 'Final Check Owner');
  check(`the bank export leaves a cancelled payout out (${q.split('=')[0]})`, r.status === 200 && mineX.reduce((n, x) => n + x.payouts, 0) === 1
    && mineX.reduce((n, x) => n + x.amount, 0) === Number(pays[1].amount), r.text.slice(0, 300));
}

// A payout run waiting for approval: unlocking cancels the payout, and approving the run afterwards moves nothing.
await db(`INSERT INTO settings (key, value, updated_at) VALUES ('approvals.enabled', 'true', $1) ON CONFLICT (key) DO UPDATE SET value = 'true'`, now);
r = await call('POST', '/api/payouts/run', { payoutIds: [pays[1].id] }, 'finance_admin');
const runReq = r.json?.pendingApproval;
check('a payout run is sent for approval', r.status === 202 && !!runReq?.id, r.text);
r = await unlockFinal(OCT, 'Owner adjustment keyed twice');
check('… the statement can still be unlocked while the run waits', r.status === 200 && r.json?.payoutCancelled === true, r.text);
r = await call('POST', `/api/approvals/${runReq?.id}`, { decision: 'approve' });
pays = await payoutsOf();
check('an approved run skips a cancelled payout', r.status >= 400 && /still pending/.test(r.text) && pays[1]?.state === 'cancelled', `${r.text} ${JSON.stringify(pays)}`);
await call('POST', `/api/approvals/${runReq?.id}`, { decision: 'reject' });
await db(`UPDATE settings SET value = 'false' WHERE key = 'approvals.enabled'`);

// The transfer under way: unlocking waits until it is paid or has failed.
await again();
await send(OCT);
pays = await payoutsOf();
r = await call('POST', '/api/payouts/run', { payoutIds: [pays[2]?.id] });
check('a payout run starts the transfer', r.status === 200 && (await payoutsOf())[2]?.state === 'processing', r.text);
r = await unlockFinal(OCT, 'Too late');
check('a processing payout refuses unlock', r.status === 409 && r.json?.error?.message === 'The payout is being transferred. Unlock the statement once the transfer is paid or has failed.'
  && (await statementOf(OCT))?.state === 'sent', r.text);

// Paid: the paid amount stays; a contract corrected afterwards reaches the owner as an owner adjustment in the next open month.
r = await call('PATCH', '/api/payouts', { id: pays[2]?.id, state: 'paid' });
check('the payout is paid', r.status === 200 && (await statementOf(OCT))?.state === 'paid', r.text);
const [su] = await db(`SELECT payout_before_adjustments AS pba, gross_income - deductions AS net FROM statement_units WHERE statement_id = $1 AND unit_id = $2`, (await statementOf(OCT))?.id, U1);
// The unit had no contract (the default fee): a contract giving the owner 10 points more.
const fee = Number((await db(`SELECT value FROM settings WHERE key IN ('locale.managementFeePct', 'finance.default_fee_pct') ORDER BY key DESC LIMIT 1`))[0]?.value ?? 25);
await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, created_at, model, revenue_model)
  VALUES ('ocf-contract', $1, $2, $3, '2026-01-01', $4, 'management', 'management')`, OWNER, U1, fee - 10, now);
await db(`UPDATE units SET contract_id = 'ocf-contract' WHERE id = $1`, U1);
r = await unlockFinal(OCT, 'Owner share corrected to the signed agreement');
const posted = await db(`SELECT amount, occurred_on, description, state FROM owner_adjustments WHERE owner_id = $1 AND reference = $2`, OWNER, `final-unlock:${(await statementOf(OCT))?.id}`);
const company = await db(`SELECT amount, month FROM company_late_changes WHERE reference = $1`, `final-unlock:${(await statementOf(OCT))?.id}`);
const want = Math.round(Number(su?.net) * 0.1);
check('a paid statement keeps its payout and posts the difference', r.status === 200 && r.json?.outcome === 'paid'
  && (await statementOf(OCT))?.state === 'paid' && (await payoutsOf())[2]?.state === 'paid'
  && posted.length === 1 && Math.abs(Number(posted[0].amount) - want) <= 1 && String(posted[0].occurred_on).startsWith('2026-11')
  && posted[0].description === 'Change to Final Court F-01 for October 2026 after it was paid (statement unlocked)'
  // The company views work a final month out with today's contract, so the company's side already follows the corrected
  // contract; a company row as well would count it twice (review I1).
  && company.length === 0, `${r.text} ${JSON.stringify({ posted, company, want })}`);
r = await unlockFinal(OCT, 'Clicked twice');
const twice = await db(`SELECT count(*)::int AS n FROM owner_adjustments WHERE owner_id = $1 AND reference LIKE 'final-unlock:%'`, OWNER);
check('a second unlock of a paid statement posts nothing', r.status === 200 && twice[0]?.n === 1, `${r.text} ${JSON.stringify(twice)}`);

// ── Unlock final is a power given one by one ──
r = await unlockFinal(OCT, 'Check', 'finance_admin');
check('without Unlock final, finance cannot unlock', r.status === 403 && r.json?.error?.message === 'Your access does not include Unlock final.', r.text);
await db(`INSERT INTO access_rules (scope, scope_id, area, level, updated_by) VALUES ('user', $1, 'unlockFinal', 'edit', 'check')
  ON CONFLICT (scope, scope_id, area) DO UPDATE SET level = 'edit'`, FINANCE_ADMIN);
await accessCache();
r = await unlockFinal(OCT, 'Check again', 'finance_admin');
check('given Unlock final, the same person can', r.status === 200 && r.json?.outcome === 'paid', r.text);
await db(`DELETE FROM access_rules WHERE scope = 'user' AND scope_id = $1 AND area = 'unlockFinal'`, FINANCE_ADMIN);
await db(`UPDATE units SET contract_id = NULL WHERE id = $1`, U1);
await db(`DELETE FROM owner_contracts WHERE id = 'ocf-contract'`);

// ── The Overall owner report: Locks, Agent, Company and Final (part 3, spec goal 9) ──
// A contract with an agent's share (10% of GP out of the operator's share), so the unit is on the report and has an agent %.
await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, agent_fee_pct, starts_on, created_at, model, revenue_model)
  VALUES ('ocf-contract2', $1, $2, $3, 10, '2026-01-01', $4, 'management', 'management')`, OWNER, U1, fee, now);
await db(`UPDATE units SET contract_id = 'ocf-contract2' WHERE id = $1`, U1);
r = await call('GET', `/api/portfolio/owner-report?month=${OCT}`);
const row1 = r.json?.rows?.find(x => x.unitId === U1);
const mine = r.json?.owners?.[OWNER];
check('the overall report carries each unit\'s steps, locks and agent %', r.status === 200 && row1?.ownerId === OWNER && row1?.agentPct === 10
  && JSON.stringify(row1?.steps) === JSON.stringify(SIX) && SIX.every(s => !!row1?.locks?.[s]?.by), JSON.stringify(row1));
// Who made it final is the name the history recorded for the latest Make final (the account's name in this database).
const [fin] = await db(`SELECT actor_label FROM audit_log WHERE action = 'statement.finalise' AND entity_id = $1 ORDER BY occurred_at DESC LIMIT 1`, mine?.statementId ?? '');
check("… the owner's statement: final, by whom, paid, nothing waiting", mine?.state === 'final' && !!fin && mine?.by === fin.actor_label && !!mine?.at
  && mine?.waiting === null && mine?.paid === true && mine?.transferring === false && !!mine?.statementId, JSON.stringify(mine));
check('… and who may make and unlock final', r.json?.may?.makeFinal === true && r.json?.may?.unlockFinal === true && r.json?.lockFrom === '2026-10', JSON.stringify({ may: r.json?.may, lockFrom: r.json?.lockFrom }));
r = await call('GET', `/api/portfolio/owner-report?month=${SEP}`);
check('a month before the locks has no Final column to fill', r.status === 200 && r.json?.lockFrom === '2026-10', r.text.slice(0, 200));
await db(`UPDATE units SET contract_id = NULL WHERE id = $1`, U1);
await db(`DELETE FROM owner_contracts WHERE id = 'ocf-contract2'`);

// ── Nothing final below zero ──
// An owner with two units on the default fee, so the owner has the rest of the income and of the costs. In November N-01 has
// a cost of RM 40.00, an owner charge of RM 50.00 and no income; N-02 has nothing yet. N-01 has a stay in December.
{
  const O = 'ocf-owner3', N1 = 'ocf-n1', N2 = 'ocf-n2', NOV = '2026-11', DEC = '2026-12', JAN = '2027-01';
  const own = sen => Math.round(sen * (100 - fee) / 100), COST = own(4000);
  await db(`INSERT INTO owners (id, display_name, email, bank_name, bank_account_last4, created_at, updated_at) VALUES ($1, 'Short Month Owner', 'short-month@example.invalid', 'Check Bank', '4321', $2, $2)`, O, now);
  await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ($1, $3, $4, 'N-01', 0, 0, $5, $5), ($2, $3, $4, 'N-02', 0, 0, $5, $5)`, N1, N2, PROP, O, now);
  await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, charge_to, created_at) VALUES ('ocf-n-c', $1, 'other', 'Check: a short month', 4000, 'MYR', '2026-11-10', 'owner', $2)`, N1, now);
  await stay('ocf-n-r1', N1, '2026-12-05', '2026-12-07', 20000);
  const charge = async (id, amount) => db(`INSERT INTO owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, created_at, updated_at)
    VALUES ($1, $2, $3, 'charge', $4, 'Check: owner charge', '2026-11-12', NULL, 'open', 'manual', $5, $5)`, id, O, N1, -amount, now);
  await charge('ocf-n-a1', 5000);

  const step = (what, stages, unitIds) => Promise.all(stages.map(stage => call('POST', `/api/owner-close/${what}`, { month: NOV, stage, unitIds })));
  const st = async month => (await db(`SELECT id, state, net_payout FROM owner_statements WHERE owner_id = $1 AND period_start = $2`, O, `${month}-01`))[0];
  const make = month => call('POST', '/api/statements/generate', { period: month, ownerIds: [O] });
  const final = async month => { await make(month); return call('POST', '/api/statements/finalise', { statementIds: [(await st(month)).id] }); };
  const open = async () => call('POST', '/api/statements/unlock-final', { statementId: (await st(NOV)).id, reason: 'Check' });
  const moved = async month => (await db(`SELECT unit_id, amount, description FROM statement_lines WHERE statement_id = $1 AND category IN ('carried', 'other_unit') ORDER BY unit_id, amount`, (await st(month)).id)).map(l => [l.unit_id, Number(l.amount), l.description].join());
  const written = async () => (await db(`SELECT unit_id, amount, substr(occurred_on, 1, 7) AS month, state FROM owner_adjustments WHERE owner_id = $1 AND reference = $2 ORDER BY occurred_on, amount`, O, `carry:${NOV}:${N1}`)).map(a => [a.unit_id, Number(a.amount), a.month, a.state].join());
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const reportOf = async month => { const rows = (await call('GET', `/api/portfolio/owner-report?month=${month}`)).json?.rows ?? []; return id => rows.find(x => x.unitId === id); };

  await make(NOV);
  let s = await st(NOV);
  check('a month that cannot take its cost and its charge pays nothing, and says the rest goes on', s?.net_payout === 0 && same(await moved(NOV), [[N1, COST + 5000, 'Balance carried to the next month'].join()]), JSON.stringify([s, await moved(NOV)]));
  check('… and a draft writes nothing on the next month', (await written()).length === 0, JSON.stringify(await written()));
  let row = (await reportOf(NOV))(N1);
  const o2Labels = x => x?.items?.o2?.map(i => i.label);
  check("the Unit report pays the same: the owner's part of the cost, the charge, and what goes on", row?.ownerBaseSen === -COST && row.o2 === COST && same(o2Labels(row), ['Check: owner charge', 'Balance carried to the next month']), JSON.stringify([row?.ownerBaseSen, row?.o2, row?.items?.o2]));

  const [owner, contract] = await Promise.all([call('GET', `/api/owners?id=${O}&month=${NOV}`), call('GET', `/api/units/${N1}/contract?month=${NOV}`)]);
  const ofOwner = owner.json?.data?.[0]?.units?.find(x => x.unitId === N1);
  check("the owner's page and the Contract tab pay nothing too", ofOwner?.net === 0 && ofOwner.figures?.adjustments === COST && contract.json?.example?.netPayout === 0 && contract.json.example.adjustments === COST, JSON.stringify([ofOwner, contract.json?.example]));
  r = await call('POST', `/api/statements/${s.id}/adjust`, { label: 'Check', amount: -100 });
  check('an adjustment typed on the statement cannot take it below zero', r.status === 422 && /More than this statement pays/.test(r.text) && (await st(NOV)).net_payout === 0, r.text);

  await step('lock', SIX, [N1]);
  r = await final(NOV);
  s = await st(NOV);
  check('it is made final, though O2 is locked', r.json?.finalised === 1 && s.state === 'finalised' && s.net_payout === 0, r.text);
  check('… and the rest is one charge on December, which the statement names', same(await written(), [[N1, -(COST + 5000), DEC, 'open'].join()]) && same(await moved(NOV), [[N1, COST + 5000, 'Balance carried to December 2026'].join()]), JSON.stringify([await written(), await moved(NOV)]));
  row = (await reportOf(NOV))(N1);
  const fin = await call('GET', `/api/units/financials?unitId=${N1}&month=${NOV}`), net = fin.json?.pnl?.find(x => x.type === 'net');
  const year = (await call('GET', '/api/finance/yearly-report?year=2026')).json?.rows?.find(x => x.unitId === N1 && x.month === NOV);
  check('the Unit report, the unit page and the year read it as the statement has it', row?.ownerBaseSen + row?.o2 === 0 && same(o2Labels(row), ['Check: owner charge', 'Balance carried to December 2026']) && net?.amount === 0 && year?.ownerBaseSen + year?.o2 === 0,
    JSON.stringify([row?.ownerBaseSen, row?.o2, o2Labels(row), net, year?.ownerBaseSen, year?.o2]));

  await make(DEC);
  const decNet = own(20000) - COST - 5000;
  check('December deducts it', (await st(DEC))?.net_payout === decNet && (await reportOf(DEC))(N1)?.o2 === -(COST + 5000), JSON.stringify(await st(DEC)));
  const listed = async month => ((await call('GET', `/api/finance/deductions?month=${month}`)).json?.data ?? []).filter(x => x.ownerId === O && x.type === 'o2').map(x => [x.amount, x.remarks, x.status].join()).sort();
  check('Deductions lists both sides of it', same(await listed(NOV), [[-5000, 'Check: owner charge', 'final'].join(), [COST + 5000, 'Balance carried to December 2026', 'final'].join()]) && same(await listed(DEC), [[-(COST + 5000), 'Balance carried from November 2026', 'open'].join()]),
    JSON.stringify([await listed(NOV), await listed(DEC)]));
  const [{ id: carriedId }] = await db(`SELECT id FROM owner_adjustments WHERE owner_id = $1 AND reference LIKE 'carry:%'`, O);
  r = await call('DELETE', `/api/owners/${O}/adjustments/${carriedId}`);
  check('it cannot be removed', r.status === 409 && r.json?.error?.code === 'CARRIED', r.text);

  // Sent, there is nothing to pay out.
  r = await call('POST', '/api/statements/send', { statementIds: [(await st(NOV)).id] });
  check('a statement with nothing to pay is sent without a payout', r.json?.sent === 1 && (await db(`SELECT 1 FROM payouts WHERE owner_id = $1`, O)).length === 0, r.text);

  // Opened again without the charge: what is left is what December deducts, once.
  await open();
  check('Unlock final leaves December as it is', same(await written(), [[N1, -(COST + 5000), DEC, 'open'].join()]), JSON.stringify(await written()));
  await step('unlock', ['o2'], [N1]);
  await db(`DELETE FROM owner_adjustments WHERE id = 'ocf-n-a1'`);
  await step('lock', ['o2'], [N1]);
  r = await final(NOV);
  check('made final again with less to deduct, December has the smaller amount only', r.json?.finalised === 1 && same(await written(), [[N1, -COST, DEC, 'open'].join()]), `${r.text} ${JSON.stringify(await written())}`);
  await open();
  r = await final(NOV);
  check('… and made final again with nothing changed, the same one', r.json?.finalised === 1 && same(await written(), [[N1, -COST, DEC, 'open'].join()]), `${r.text} ${JSON.stringify(await written())}`);

  // December's O2 is locked with it (December cannot be locked through the route until it ends), and November gets a charge.
  const [kept] = await db(`SELECT id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state FROM owner_adjustments WHERE owner_id = $1 AND reference LIKE 'carry:%'`, O);
  await db(`INSERT INTO owner_report_locks (id, month, unit_id, stage, frozen, locked_by, locked_by_name, locked_at) VALUES ('ocf-n-o2', $1, $2, 'o2', $3::text::jsonb, 'check', 'Check', $4)`, DEC, N1, JSON.stringify({ adjustments: [kept] }), now);
  await open();
  await step('unlock', ['o2'], [N1]);
  await charge('ocf-n-a2', 1500);
  await step('lock', ['o2'], [N1]);
  r = await final(NOV);
  check("with December's O2 locked, only what is more goes on, to January", r.json?.finalised === 1 && same(await written(), [[N1, -COST, DEC, 'open'].join(), [N1, -1500, JAN, 'open'].join()]) && same(await moved(NOV), [[N1, COST + 1500, 'Balance carried to January 2027'].join()]),
    `${r.text} ${JSON.stringify([await written(), await moved(NOV)])}`);

  // N-02 earned enough: it bears what N-01 is short, so nothing goes on. December, locked, still deducts its part, which
  // January gives back.
  await stay('ocf-n-r2', N2, '2026-11-05', '2026-11-07', 40000);
  await open();
  await step('lock', SIX, [N2]);
  r = await final(NOV);
  s = await st(NOV);
  const short = COST + 1500;
  check("another unit of the owner pays what one is short", r.json?.finalised === 1 && s.net_payout === own(40000) - short
    && same(await moved(NOV), [[N1, short, 'Deducted from Final Court N-02 instead'].join(), [N2, -short, 'Deducted for Final Court N-01'].join()]), `${r.text} ${JSON.stringify([s, await moved(NOV)])}`);
  check('… and what December has already deducted comes back in January', same(await written(), [[N1, -COST, DEC, 'open'].join(), [N1, COST, JAN, 'open'].join()]), JSON.stringify(await written()));
  const at = await reportOf(NOV);
  check('… on the Unit report too: nothing for one, the rest for the other', at(N1)?.ownerBaseSen + at(N1)?.o2 === 0 && at(N2)?.o2 === -short, JSON.stringify([at(N1)?.ownerBaseSen, at(N1)?.o2, at(N2)?.o2]));
}

// ── Races (review I3, I4): Postgres only. PGlite runs one transaction at a time, so nothing can overlap there. ──
const pgReal = !/emscripten|emcc/i.test(String((await db('SELECT version() AS v'))[0]?.v ?? ''));
if (pgReal) {
  const pause = ms => new Promise(res => setTimeout(res, ms));
  // The work hands back the request it started as { p }: postgres.js waits for a returned promise before it commits, which
  // would hold the lock until the request timed out.
  const inTx = async work => { const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } }); try { return await c.begin(work); } finally { await c.end({ timeout: 5 }); } };
  // A second owner with one unit, every October step locked and a draft made after the locks. It earns more than its cost, so
  // that Send has a payout to make.
  await db(`INSERT INTO owners (id, display_name, email, bank_name, bank_account_last4, created_at, updated_at) VALUES ('ocf-owner2', 'Final Race Owner', 'final-race@example.invalid', 'Check Bank', '4321', $1, $1)`, now);
  await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ('ocf-r1', $1, 'ocf-owner2', 'R-01', 0, 0, $2, $2)`, PROP, now);
  await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, charge_to, created_at) VALUES ('ocf-r-c', 'ocf-r1', 'other', 'Check: race cost', 3000, 'MYR', '2026-10-10', 'owner', $1)`, now);
  await stay('ocf-r-race', 'ocf-r1', '2026-10-12', '2026-10-14', 30000);
  // Lock vs generate (final review minor 17; chew, 13 Nov 2026: fix it): a lock taken while the month's statements are
  // being generated waits for them, so it is stamped after the draft and Make final asks for the draft again. The held
  // advisory lock stands in for a generate under way (functions/api/statements/generate.ts takes it first).
  const waited = await inTx(async sql => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('statements:2026-10'))`;
    const p = lock('cleaning', ['ocf-r1']);
    await pause(2500);
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM pos.owner_report_locks WHERE unit_id = 'ocf-r1' AND month = '2026-10' AND stage = 'cleaning'`;
    return { p, early: n };
  });
  const lockedAfter = await waited.p;
  check("a lock waits while the month's statements are being generated", waited.early === 0 && lockedAfter.status === 201
    && (lockedAfter.json?.locked ?? []).includes('ocf-r1'), `locked early: ${waited.early}; ${lockedAfter.text}`);
  for (const stage of SIX) await lock(stage, ['ocf-r1']);
  await call('POST', '/api/statements/generate', { period: OCT, ownerIds: ['ocf-owner2'] });
  const race = async () => (await db(`SELECT id, state FROM owner_statements WHERE owner_id = 'ocf-owner2' AND period_start = '2026-10-01'`))[0];
  // I3: Unlock a step lands while Make final is checking the locks: Make final waits for it and then refuses.
  const st = await race();
  const fin = await inTx(async sql => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('owner-report-late-income'))`;
    const p = call('POST', '/api/statements/finalise', { statementIds: [st.id] });
    await pause(2500);
    await sql`DELETE FROM pos.owner_report_locks WHERE unit_id = 'ocf-r1' AND month = '2026-10' AND stage = 'o2'`;
    return { p };
  }).then(x => x.p);
  check('Make final waits for an unlock under way and then refuses', fin.status === 200 && fin.json?.finalised === 0 && (await race())?.state === 'provisional', fin.text);
  await lock('o2', ['ocf-r1']);
  await call('POST', '/api/statements/generate', { period: OCT, ownerIds: ['ocf-owner2'] });
  r = await call('POST', '/api/statements/finalise', { statementIds: [st.id] });
  check('… and passes once locked again', r.json?.finalised === 1, r.text);
  // I4: Unlock final lands while Send is sending: the statement stays a draft and no payout is made.
  const sent = await inTx(async sql => {
    await sql`SELECT id FROM pos.owner_statements WHERE id = ${st.id} FOR UPDATE`;
    const p = call('POST', '/api/statements/send', { statementIds: [st.id] });
    await pause(2500);
    await sql`UPDATE pos.owner_statements SET state = 'provisional', finalised_at = NULL WHERE id = ${st.id}`;
    return { p };
  }).then(x => x.p);
  const racePays = await db(`SELECT state FROM payouts WHERE owner_id = 'ocf-owner2'`);
  check('Send leaves a statement unlocked meanwhile alone', sent.status === 200 && sent.json?.sent === 0 && (await race())?.state === 'provisional' && racePays.length === 0, `${sent.text} ${JSON.stringify(racePays)}`);
  // I4: a payout marked failed while Unlock final cancels it stays cancelled.
  await db(`UPDATE owner_statements SET state = 'finalised', finalised_at = $2 WHERE id = $1`, st.id, now);
  await call('POST', '/api/statements/send', { statementIds: [st.id] });
  const [pay] = await db(`SELECT id FROM payouts WHERE owner_id = 'ocf-owner2' AND state = 'pending'`);
  const patched = await inTx(async sql => {
    await sql`SELECT id FROM pos.payouts WHERE id = ${pay?.id ?? ''} FOR UPDATE`;
    const p = call('PATCH', '/api/payouts', { id: pay?.id, state: 'failed', failureReason: 'Bank refused' });
    await pause(2500);
    await sql`UPDATE pos.payouts SET state = 'cancelled' WHERE id = ${pay?.id ?? ''}`;
    return { p };
  }).then(x => x.p);
  const [after] = await db(`SELECT state FROM payouts WHERE id = $1`, pay?.id ?? '');
  check('a payout cancelled meanwhile is not marked failed', patched.status === 409 && after?.state === 'cancelled', `${patched.text} ${JSON.stringify(after)}`);
} else console.log('skip the race checks: PGlite runs one transaction at a time');

// Remove everything the check made.
await dropAll();
done();
