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
const near = (a, b) => Math.abs(Number(a) - Number(b)) <= 1;

let r = await call('GET', `/api/owner-close/summary?month=${OCT}`);
check('the month reads (migrations 0302, 0323)', r.status === 200 && !!r.json?.counts?.income, r.text.slice(0, 300));
if (r.status !== 200) done();

const OWNERS = ['oc-owner-a', 'oc-owner-b'], OPROP = 'oc-prop';
const dropOwn = async () => {
  const ofOwners = `SELECT id FROM units WHERE owner_id IN ('oc-owner-a', 'oc-owner-b')`;
  await db(`DELETE FROM company_late_changes WHERE unit_id IN (${ofOwners})`);
  await db(`UPDATE owner_adjustments SET statement_id = NULL WHERE owner_id IN ('oc-owner-a', 'oc-owner-b')`);
  await db(`DELETE FROM statement_lines WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id IN ('oc-owner-a', 'oc-owner-b'))`);
  await db(`DELETE FROM statement_units WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id IN ('oc-owner-a', 'oc-owner-b'))`);
  await db(`DELETE FROM payouts WHERE owner_id IN ('oc-owner-a', 'oc-owner-b')`);
  await db(`DELETE FROM owner_statements WHERE owner_id IN ('oc-owner-a', 'oc-owner-b')`);
  await db(`DELETE FROM owner_adjustments WHERE owner_id IN ('oc-owner-a', 'oc-owner-b')`);
  for (const table of ['owner_report_locks', 'expenses', 'reservations']) await db(`DELETE FROM ${table} WHERE unit_id IN (${ofOwners})`);
  await db(`UPDATE units SET contract_id = NULL WHERE owner_id IN ('oc-owner-a', 'oc-owner-b')`);
  await db(`DELETE FROM owner_contracts WHERE owner_id IN ('oc-owner-a', 'oc-owner-b')`);
  await db(`DELETE FROM units WHERE owner_id IN ('oc-owner-a', 'oc-owner-b')`);
  await db(`DELETE FROM properties WHERE id = $1`, OPROP);
  await db(`DELETE FROM owners WHERE id IN ('oc-owner-a', 'oc-owner-b')`);
};
await dropOwn();
{
  const fee0 = Number(Object.fromEntries((await db(`SELECT key, value FROM settings WHERE key IN ('locale.managementFeePct', 'finance.default_fee_pct')`)).map(s => [s.key, s.value]))['locale.managementFeePct'] ?? 25);
  await db(`INSERT INTO properties (id, name, address_line, city, state, created_at, updated_at) VALUES ($1, 'Close Court', 'Check', 'Check', 'Check', $2, $2)`, OPROP, now);
  for (const [k, owner] of OWNERS.entries()) {
    const unit = `oc-u${'ab'[k]}`;
    await db(`INSERT INTO owners (id, display_name, email, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)`, owner, `Close Owner ${'AB'[k]}`, `${owner}@example.invalid`, now);
    await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, created_at, updated_at) VALUES ($1, $2, $3, $4, 0, 0, $5, $5)`, unit, OPROP, owner, `O-0${k + 1}`, now);
    await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
      VALUES ($1, $2, $3, $4, '2020-01-01', NULL, $5, 'management', 'management', 0, 0, 0)`, `oc-c${'ab'[k]}`, owner, unit, fee0, now);
    await db('UPDATE units SET contract_id = $1 WHERE id = $2', `oc-c${'ab'[k]}`, unit);
  }
}
const open = await db(`SELECT u.id, u.owner_id, u.contract_id, u.split_kind, u.split_value, c.management_fee_pct AS fee FROM units u
  LEFT JOIN owner_contracts c ON c.id = u.contract_id
  WHERE u.owner_id IN ('oc-owner-a', 'oc-owner-b') AND c.id IS NOT NULL AND coalesce(c.revenue_model, c.model) = 'management' AND coalesce(c.minimum_guarantee, 0) = 0
    AND NOT EXISTS (SELECT 1 FROM owner_statements s WHERE s.owner_id = u.owner_id AND substr(s.period_start, 1, 7) IN ('2026-10', '2026-11')
                      AND s.state IN ('finalised', 'sent', 'paid'))
  ORDER BY u.id`);
const day = n => new Date(Date.UTC(2026, 9, n)).toISOString().slice(0, 10);
const windowsOf = async unitId => {
  const busy = await db(`SELECT check_in, check_out FROM reservations WHERE unit_id = $1 AND state <> 'cancelled' AND id NOT IN ('oc-check-a', 'oc-check-b')
    AND check_out > '2026-10-01' AND check_in < '2026-12-01'`, unitId);
  const free = (a, b) => !busy.some(s => String(s.check_in) < b && String(s.check_out) > a);
  let a = 0, b = null;
  for (let d = 2; d <= 26 && !a; d++) if (free(day(d), day(d + 2))) a = d;
  for (let s = 31; s >= 22 && !b; s--) for (let e = s + 8; e >= 33 && !b; e--) if (free(day(s), day(e))) b = { s, e };
  return a && b ? { a, b } : null;
};
let u = null, win = null;
for (const c of open) { const w = await windowsOf(c.id); if (w) { u = c; win = w; break; } }
const lt = open.find(x => x.owner_id !== u?.owner_id);
check("the check's two units of different owners, October and November open, one with free nights", !!u && !!lt, `${open.length} units`);
if (!u || !lt) done();

const settings = Object.fromEntries((await db(`SELECT key, value FROM settings WHERE key IN ('locale.managementFeePct', 'finance.default_fee_pct')`)).map(s => [s.key, s.value]));
const defaultFee = Number(settings['locale.managementFeePct'] ?? settings['finance.default_fee_pct'] ?? 25);
const pct = u.contract_id ? 100 - Number(u.fee ?? defaultFee)
  : /profit share/i.test(u.split_kind ?? '') && u.split_value != null ? Number(u.split_value) : 100 - defaultFee;

const A = 'oc-check-a', B = 'oc-check-b', LTC = 'oc-check-lt';
await db(`DELETE FROM owner_adjustments WHERE source = 'stage_lock' AND unit_id IN ($1, $2)`, u.id, lt.id);
await db(`DELETE FROM owner_report_locks WHERE unit_id IN ($1, $2)`, u.id, lt.id);
await db(`DELETE FROM reservations WHERE id IN ($1, $2)`, A, B);

await db(`INSERT INTO reservations (id, unit_id, channel, external_ref, state, check_in, check_out, gross_booking_value, channel_fee, collected_revenue, created_at, updated_at)
  VALUES ($1, $3, 'direct', $1, 'checked_out', $4, $5, 30000, 0, 30000, $8, $8), ($2, $3, 'direct', $2, 'confirmed', $6, $7, 80000, 0, 80000, $8, $8)`,
  A, B, u.id, day(win.a), day(win.a + 2), day(win.b.s), day(win.b.e), now);
const bNights = win.b.e - win.b.s, bOctNights = 32 - win.b.s;

const report = async (month, role) => (await call('GET', `/api/portfolio/owner-report?month=${month}`, undefined, role)).json;
const summary = async (month, role) => (await call('GET', `/api/owner-close/summary?month=${month}`, undefined, role)).json;
const income = async (month, unitId) => (await report(month))?.rows?.find(x => x.unitId === unitId)?.revenue;
const rentOf = async (month, unitId) => (await report(month))?.rows?.find(x => x.unitId === unitId)?.ltGrr;
const lateOf = unitId => db(`SELECT id, amount, occurred_on, state, reference, description FROM owner_adjustments WHERE unit_id = $1 AND source = 'stage_lock' ORDER BY created_at, id`, unitId);
const generate = (month, ownerId) => call('POST', '/api/statements/generate', { period: month, ownerIds: [ownerId] });
const lock = (unitId, month = OCT, stage = 'income', role) => call('POST', '/api/owner-close/lock', { month, stage, unitIds: [unitId] }, role);
const unlock = (unitId, reason, role) => call('POST', '/api/owner-close/unlock', { month: OCT, stage: 'income', unitIds: [unitId], ...(reason === undefined ? {} : { reason }) }, role);

const row = (await report(OCT))?.rows?.find(x => x.unitId === u.id);
check('the unit is listed, not locked yet', !!row && !row.locks?.income && (await summary(OCT))?.may?.lock?.income === true, JSON.stringify(row));
const oct0 = row?.revenue;
r = await lock(u.id);
check('locking October income locks the ticked unit', r.status === 201 && r.json?.locked?.length === 1 && r.json.locked[0] === u.id, r.text);
r = await lock(u.id);
check('locking it again changes nothing', r.status === 200 && !r.json?.locked?.length && r.json?.already?.includes(u.id), r.text);
const locked = (await report(OCT))?.rows?.find(x => x.unitId === u.id)?.locks?.income;
check('the report shows who locked it', !!locked?.by && !!locked?.at && ((await summary(OCT))?.counts?.income?.locked ?? 0) >= 1, JSON.stringify(locked));
r = await lock(u.id, '2026-09');
check('September cannot be locked', r.status === 422 && r.json?.error?.message === 'Locks start from October 2026.', r.text);
r = await lock(u.id, OCT, 'gp');
check('an unknown category cannot be locked', r.status === 422 && r.json?.error?.message === 'Say which category to lock: income, cleaning, utilities, additional, misc or o2.', r.text);
const thisMonth = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);
const running = `${new Date(`${thisMonth}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })} has not ended yet.`;
r = await lock(u.id, thisMonth);
check('a month that has not ended cannot be locked', r.status === 422 && r.json?.error?.message === running, r.text);
check('… and the summary says so', (await summary(thisMonth))?.lockProblem === running, JSON.stringify((await summary(thisMonth))?.lockProblem));

await db(`UPDATE reservations SET gross_booking_value = gross_booking_value + 10000, collected_revenue = collected_revenue + 10000 WHERE id = $1`, A);
check('a locked month keeps its income', (await income(OCT, u.id)) === oct0, `${await income(OCT, u.id)} vs ${oct0}`);
r = await generate(NOV, u.owner_id);
let late = await lateOf(u.id);
check('the change reaches November as one owner adjustment',
  r.status < 300 && late.length === 1 && String(late[0].occurred_on).startsWith('2026-11-01') && late[0].state === 'open' && near(late[0].amount, Math.round(10000 * pct / 100)),
  `${r.status} ${JSON.stringify(late)}`);
await generate(NOV, u.owner_id);
const again = await lateOf(u.id);
check('generating again posts nothing more', again.length === 1 && Number(again[0].amount) === Number(late[0]?.amount), JSON.stringify(again));

const nov0 = await income(NOV, u.id);
await db(`UPDATE reservations SET gross_booking_value = gross_booking_value + 8000, collected_revenue = collected_revenue + 8000 WHERE id = $1`, B);
await generate(OCT, u.owner_id);
const novId = async () => (await db(`SELECT id FROM owner_statements WHERE owner_id = $1 AND period_start = '2026-11-01'`, u.owner_id))[0]?.id;
const finalise = async () => call('POST', '/api/statements/finalise', { statementIds: [await novId()] });
const backToDraft = async () => db(`UPDATE owner_statements SET state = 'provisional', finalised_at = NULL WHERE id = $1`, await novId());
const STALE = 'An owner adjustment changed after this draft was made. Generate the statement again, then mark it final.';
r = await finalise();
check('a draft whose late difference changed since it was made cannot be marked final', r.status === 200 && r.json?.finalised === 0 && r.json?.failed?.[0]?.reason === STALE, r.text);
await backToDraft();
await generate(NOV, u.owner_id);
late = await lateOf(u.id);
const octPart = (8000 * bOctNights) / bNights;
check('a stay across months sends only its October part', late.length === 1 && near(late[0].amount, Math.round(((10000 + octPart) * pct) / 100)), JSON.stringify(late));
check('November follows the change itself', near((await income(NOV, u.id)) - nov0, 8000 - octPart), `${await income(NOV, u.id)} - ${nov0}`);
r = await finalise();
check('generated again, it is no longer out of date', r.status === 200 && r.json?.finalised === 0 && /^Waiting: /.test(r.json?.failed?.[0]?.reason ?? ''), r.text);
await backToDraft();

r = await unlock(u.id, 'x'.repeat(501));
check('a reason over 500 characters is refused', r.status === 422 && r.json?.error?.message === 'Keep the reason under 500 characters.', r.text);
r = await unlock(u.id, 'Correct the booking');
check('unlocking works', r.status === 200 && (r.json?.unlocked ?? []).includes(u.id), r.text);
check('… and names the November draft to generate again', JSON.stringify(r.json?.regenerate) === JSON.stringify([NOV]), r.text);
check('unlocking withdraws the open difference', (await lateOf(u.id)).length === 0, JSON.stringify(await lateOf(u.id)));
r = await finalise();
check('the November draft that printed it cannot be marked final until generated again', r.status === 200 && r.json?.finalised === 0 && r.json?.failed?.[0]?.reason === STALE, r.text);
await backToDraft();
await generate(NOV, u.owner_id);
r = await finalise();
check('generated again, it is no longer out of date', r.status === 200 && r.json?.finalised === 0 && /^Waiting: /.test(r.json?.failed?.[0]?.reason ?? ''), r.text);
await backToDraft();
check("the month is back to today's data", near(await income(OCT, u.id), oct0 + 10000 + octPart), `${await income(OCT, u.id)} vs ${oct0 + 10000 + octPart}`);
const why = await db(`SELECT after_state FROM audit_log WHERE action = 'owner_report.unlock' AND entity_id = $1 ORDER BY occurred_at DESC LIMIT 1`, u.id);
check('the reason is kept in the history', JSON.stringify(why[0]?.after_state ?? '').includes('Correct the booking'), JSON.stringify(why));

await lock(u.id);
await db(`UPDATE reservations SET gross_booking_value = gross_booking_value + 2000, collected_revenue = collected_revenue + 2000 WHERE id = $1`, A);
await generate(NOV, u.owner_id);
late = await lateOf(u.id);
check('a new lock posts its own difference', late.length === 1 && near(late[0].amount, Math.round((2000 * pct) / 100)), JSON.stringify(late));
await db(`UPDATE owner_statements SET state = 'finalised', finalised_at = $2 WHERE owner_id = $1 AND period_start = '2026-11-01'`, u.owner_id, now);
r = await unlock(u.id, 'Check the balance');
const after = await lateOf(u.id);
const carried = after.find(x => String(x.reference).startsWith('stage-lock-carried:'));
check('with November final, unlocking keeps November and balances October',
  r.status === 200 && after.some(x => x.id === late[0]?.id) && !!carried && Number(carried.amount) === -Number(late[0]?.amount)
    && String(carried.occurred_on).startsWith('2026-10-01') && carried.description === 'Already settled on the November 2026 statement',
  `${r.text} ${JSON.stringify(after)}`);
await lock(u.id);
await generate(OCT, u.owner_id);
await db(`UPDATE owner_statements SET state = 'finalised', finalised_at = $2 WHERE owner_id = $1 AND period_start = '2026-10-01'`, u.owner_id, now);
r = await unlock(u.id, 'This should be refused');
check('a final month cannot be unlocked', r.status === 409 && r.json?.error?.message === 'The October 2026 statement is final. Unlock the final statement first.', r.text);
await db(`DELETE FROM owner_report_locks WHERE unit_id = $1`, u.id);
r = await lock(u.id);
check('a unit whose October statement is final is not locked', r.status === 200 && !r.json?.locked?.length && !!r.json?.final?.includes(u.id), r.text);
const fin = (await report(OCT))?.owners?.[u.owner_id];
check('… and the report shows its statement is final', fin?.state === 'final', JSON.stringify(fin));
await db(`UPDATE owner_statements SET state = 'provisional', finalised_at = NULL WHERE owner_id = $1 AND period_start IN ('2026-10-01', '2026-11-01')`, u.owner_id);

if (/emscripten|emcc/i.test(String((await db('SELECT version() AS v'))[0]?.v ?? ''))) {
  console.log('  (skipped on PGlite: unlock waiting for a running late-income update needs Postgres)');
} else {
  await lock(u.id);
  const lockId = (await db(`SELECT id FROM owner_report_locks WHERE unit_id = $1 AND month = $2 AND stage = 'income'`, u.id, OCT))[0]?.id;
  const side = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  let finished = false, pending = null;
  try {
    await side.begin(async sql => {
      await sql.unsafe(`SELECT pg_advisory_xact_lock(hashtext('owner-report-late-income'))`);
      pending = unlock(u.id, 'Unlocked during an update').then(x => { finished = true; return x; });
      await new Promise(res => setTimeout(res, 1500));
      check('unlock waits for a late-income update that is running', !finished);
      await sql.unsafe(`INSERT INTO owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, created_by, created_at, updated_at)
        VALUES ('oc-check-race', $1, $2, 'credit', 100, 'Written by the running update', '2026-11-01', $3, 'open', 'stage_lock', NULL, $4, $4)`, [u.owner_id, u.id, `stage-lock:${lockId}`, now]);
    });
  } finally { await side.end({ timeout: 5 }); }
  r = await pending;
  check('… then unlocks and withdraws what the update wrote', r?.status === 200 && !(await db(`SELECT 1 AS x FROM owner_adjustments WHERE id = 'oc-check-race'`)).length, r?.text);
}

const ltBefore = lt.contract_id;
await db(`DELETE FROM owner_contracts WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM units WHERE contract_id = $1)`, LTC);
await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
  VALUES ($1, $2, $3, 10, '2026-01-01', '2026-12-31', $4, 'management', 'master_lease', 300000, 0, 0)
  ON CONFLICT (id) DO UPDATE SET ends_on = '2026-12-31', revenue_model = 'master_lease', grr_amount = 300000, management_fee_pct = 10`, LTC, lt.owner_id, lt.id, now);
await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, LTC, lt.id);
await db(`INSERT INTO owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, created_by, created_at, updated_at)
  VALUES ('oc-check-ml', $1, $2, 'credit', 1000, 'Check credit', '2026-10-15', NULL, 'open', 'manual', NULL, $3, $3) ON CONFLICT (id) DO NOTHING`, lt.owner_id, lt.id, now);
const ml = (await report(OCT))?.rows?.find(x => x.unitId === lt.id);
check('a master-lease unit is not on the income step', !!ml && !(ml.steps ?? []).includes('income') && (ml.steps ?? []).includes('o2'), JSON.stringify(ml));
r = await lock(lt.id);
check('… and is not locked', r.status === 200 && !r.json?.locked?.length && !!r.json?.notLockable?.includes(lt.id), r.text);
await db(`DELETE FROM owner_adjustments WHERE id = 'oc-check-ml'`);
await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
  VALUES ($1, $2, $3, 10, '2026-01-01', '2026-12-31', $4, 'management', 'long_term', 300000, 0, 0)
  ON CONFLICT (id) DO UPDATE SET ends_on = '2026-12-31', revenue_model = 'long_term', grr_amount = 300000, management_fee_pct = 10`, LTC, lt.owner_id, lt.id, now);
await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, LTC, lt.id);
check('a long-term let pays its owner the rent', (await rentOf(OCT, lt.id)) === 270000, String(await rentOf(OCT, lt.id)));
r = await lock(lt.id);
await db(`UPDATE owner_contracts SET ends_on = '2026-10-15', not_renewed = 1 WHERE id = $1`, LTC);
check('its locked rent stays when the tenancy dates change', (await rentOf(OCT, lt.id)) === 270000, String(await rentOf(OCT, lt.id)));
await generate(NOV, lt.owner_id);
const ltLate = await lateOf(lt.id);
// Live October: the contract now ends on 15 Oct and is not renewed, so its cut-short last month has no rent (a month is
// paid in full or not at all, chew agreed on 21 Dec 2026); the owner was paid 90% of the RM 3,000 rent, so the owner's
// difference is -RM 2,700.00.
check('the rent difference reaches November', ltLate.length === 1 && Number(ltLate[0].amount) === -270000, JSON.stringify(ltLate));
await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, ltBefore ?? null, lt.id);

r = await lock(u.id, OCT, 'income', 'finance_admin');
check('a finance admin without Lock income is refused', r.status === 403, r.text);
r = await unlock(u.id, 'No power', 'finance_admin');
check('a finance admin without Unlock a step is refused', r.status === 403, r.text);
const fa = await summary(OCT, 'finance_admin');
check('a finance admin reads the summary but may lock and unlock nothing until management opens it',
  fa?.may?.lock?.income === false && fa?.may?.lock?.misc === false && fa?.may?.unlock === false, JSON.stringify(fa?.may));
await dropOwn();
done();
