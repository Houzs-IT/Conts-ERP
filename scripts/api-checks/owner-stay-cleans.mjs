// After an owner's own stay the system plans the cleaning job by itself (chew agreed, 22 Dec 2026), and what that job
// charges is only a record on the unit (chew, 8 Dec 2026: "我要有记录，只是不算owner"):
//   - planned for a stay from the New reservation form, from Block nights on the calendar, and for one that came in any
//     other way (the Cleaning page plans it, or the automatic "Guest has left" at the checkout time); it follows a moved
//     stay and goes with a removed one. A repair or other block gets none, nor does a stay that has ended;
//   - it reads "Owner stay" on the Cleaning board, on Today and on the cleaner's phone;
//   - who pays is no choice: the company's record, refused as the owner's, before and after it is done;
//   - finished, it bills nothing on its job profit, the cleaner is still paid, and it changes no figure of the Unit report,
//     the Unit P&L, the unit's Financials or its contract example, for a share and for a long-term contract. A clean the
//     company pays after a guest's stay still comes off the Unit P&L;
//   - one charged to the owner before this may be made the record, never the other way round.
// Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55441/postgres API_BASE=http://localhost:8788 node scripts/api-checks/owner-stay-cleans.mjs
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { call, check, done, cookieFor } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const BASE = process.env.API_BASE ?? 'http://localhost:8788';
const day = (n) => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
const today = day(0), month = today.slice(0, 7);
const tag = Date.now().toString(36);
const now = () => new Date().toISOString();

// Its own building and units, so nothing else on the demo data is in the way.
const building = await call('POST', '/api/properties', { name: `Own Stay ${tag}`, state: 'Kuala Lumpur', city: 'Kuala Lumpur' });
const ownerId = (await call('GET', '/api/owners')).json?.data?.[0]?.id;
const makeUnit = async (n) => {
  const r = await call('POST', '/api/units', { buildingId: building.json?.id, ownerId, unitCode: `OS${n}-${tag}`, unitNumber: `OS${n}-${tag}`, listingName: `Own Stay ${n} ${tag}` });
  check(`unit ${n} made`, r.status < 300 && !!r.json?.id, r.text);
  return r.json?.id;
};
const [A, B, C, D, E] = [await makeUnit(1), await makeUnit(2), await makeUnit(3), await makeUnit(4), await makeUnit(5)];
// Every unit's Basic clean: RM 126.00 charged, RM 73.00 to the cleaner. A and D share the income with the owner, C is a
// long-term contract at RM 1,230.00.
for (const id of [A, B, C, D, E]) await call('PUT', '/api/housekeeping/unit-prices', { unitId: id, kind: 'turnover', externalCharge: 12600, internalCost: 7300 });
for (const [id, model, grr] of [[A, 'management', 0], [C, 'long_term', 123000], [D, 'management', 0]]) {
  await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
    VALUES ($1, $2, $3, 20, '2020-01-01', NULL, $4, 'management', $5, $6, 0, 0)`, `osc-${id}`, ownerId, id, now(), model, grr);
  await db(`UPDATE units SET contract_id = $1 WHERE id = $2`, `osc-${id}`, id);
}
const jobsOf = (stayId) => db(`SELECT id, unit_id, kind, state, title, scheduled_for, charge_to, guest_left_at FROM tasks WHERE reservation_id = $1`, stayId);
const chargeOf = async (taskId) => (await db(`SELECT id, amount, charge_to FROM expenses WHERE task_id = $1`, taskId))[0];
const board = async (d) => (await call('GET', `/api/housekeeping/board?date=${d}`)).json;
const ownStay = (unitId, checkIn, checkOut, extra = {}) => call('POST', '/api/reservations', { unitId, channel: 'owner_stay', checkIn, checkOut, guestsCount: 2, ...extra });

// 1. From the New reservation form: one job on the day the owner leaves, at the checkout time. It follows a moved stay and
//    goes with a removed one.
let r = await ownStay(B, day(10), day(12), { checkOutTime: '12:00' });
check('an owner stay is saved', r.status === 201, r.text);
const form = r.json?.id;
let jobs = await jobsOf(form);
check('its cleaning job is planned for the day the owner leaves', jobs.length === 1 && jobs[0].kind === 'turnover' && jobs[0].state === 'open' && jobs[0].unit_id === B
  && jobs[0].scheduled_for === `${day(12)}T12:00:00+08:00`, JSON.stringify(jobs));
r = await call('PATCH', `/api/reservations/${form}/dates`, { checkIn: day(10), checkOut: day(14), confirm: true });
jobs = await jobsOf(form);
check('the stay moved: still one job, on the new day', r.status === 200 && jobs.length === 1 && jobs[0].scheduled_for.startsWith(day(14)), `${r.text} ${JSON.stringify(jobs)}`);
r = await call('POST', `/api/reservations/${form}/cancel`, { reason: 'Owner is not coming' });
check('the stay removed: its job goes too', r.status === 200 && (await jobsOf(form)).length === 0, r.text);

// 2. From Block nights on the calendar: an owner stay gets the job, a repair or another block does not.
r = await call('POST', '/api/blocks', { unitId: B, from: day(20), to: day(22), kind: 'owner_stay', reason: 'Owner and family' });
const [held] = await db(`SELECT id, channel FROM reservations WHERE unit_id = $1 AND check_in = $2`, B, day(20));
jobs = held ? await jobsOf(held.id) : [];
check('an owner stay from Block nights: planned for the day the owner leaves, at 11:00', r.status === 201 && held?.channel === 'owner_stay' && jobs.length === 1
  && jobs[0].scheduled_for === `${day(22)}T11:00:00+08:00`, `${r.text} ${JSON.stringify(jobs)}`);
for (const [kind, from] of [['maintenance', 30], ['other', 40]]) {
  r = await call('POST', '/api/blocks', { unitId: B, from: day(from), to: day(from + 2), kind, reason: 'Works' });
  const made = await db(`SELECT t.id FROM tasks t WHERE t.unit_id = $1 AND t.scheduled_for LIKE $2`, B, `${day(from + 2)}%`);
  const b = await board(day(from + 2));
  check(`a block for ${kind === 'other' ? 'another reason' : 'a repair'} gets no cleaning job, on the board either`, r.status === 201 && made.length === 0 && !(b?.departures ?? []).some(d => d.unitId === B) && !(b?.rows ?? []).some(x => x.unitId === B), `${r.text} ${JSON.stringify(made)}`);
}

// 3. One that came in another way (an import, before this): the board lists it, plans it, and calls it an owner stay. A stay
//    that has already ended is left as it was.
const row = async (unitId, checkIn, checkOut, state = 'confirmed') => {
  const id = randomUUID();
  await db(`INSERT INTO reservations (id, unit_id, channel, external_ref, state, check_in, check_out, guests_count, gross_booking_value, currency, created_at, updated_at)
    VALUES ($1, $2, 'owner_stay', $3, $4, $5, $6, 1, 0, 'MYR', $7, $7)`, id, unitId, `OS-${id.slice(0, 8)}`, state, checkIn, checkOut, now());
  return id;
};
const imported = await row(B, day(3), day(5));
const ended = await row(B, day(-5), day(-1), 'checked_out');
let b = await board(day(5));
const gap = b?.departures?.find(d => d.reservationId === imported);
check('an imported owner stay shows as a checkout to plan, or already as its job', gap ? gap.guestName === 'Owner stay' && gap.channel === 'owner_stay' : (b?.rows ?? []).some(x => x.previous?.reservationId === imported), JSON.stringify(b?.departures));
for (let i = 0; i < 40 && !(await jobsOf(imported)).length; i++) await new Promise(ok => setTimeout(ok, 250));
b = await board(day(5));
const planned = b?.rows?.find(x => x.previous?.reservationId === imported);
check('the Cleaning page plans it: on the board as a job after an owner stay', planned?.previous?.channel === 'owner_stay' && planned?.previous?.guestName === 'Owner stay' && !(b?.departures ?? []).some(d => d.reservationId === imported), JSON.stringify(planned?.previous));
b = await board(day(-1));
check('an owner stay that has ended is not listed as a gap, and gets no job', !(b?.departures ?? []).some(d => d.reservationId === ended) && (await jobsOf(ended)).length === 0, JSON.stringify(b?.departures));
r = await ownStay(E, day(-3), day(-1));
check('nor does one entered after it ended', r.status === 201 && (await jobsOf(r.json.id)).length === 0, r.text);
// A job the office cancelled stays cancelled.
const cancelledJob = (await jobsOf(imported))[0];
r = await call('POST', '/api/housekeeping/cancel', { taskIds: [cancelledJob?.id], reason: 'The owner cleans it' });
b = await board(day(5));
await new Promise(ok => setTimeout(ok, 1000));
check('a job the office deleted is not planned again', r.status < 300 && (await jobsOf(imported)).length === 0 && !(b?.departures ?? []).some(d => d.reservationId === imported), r.text);

// 4. Finished: the record on the unit, and nothing else changes. A share (A) and a long-term contract (C).
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
async function finish(id) {
  const data = new FormData();
  data.append('file', new Blob([png], { type: 'image/png' }), 'proof.png');
  const up = await fetch(`${BASE}/api/tasks/${id}/photos`, { method: 'POST', headers: { cookie: cookieFor('management') }, body: data });
  check('proof photo added', up.status < 300, await up.text());
  return call('POST', `/api/tasks/${id}/complete`, { photoIds: [] });
}
/** What the pages say of one unit this month. */
const figures = async (unitId) => {
  const report = (await call('GET', `/api/portfolio/owner-report?month=${month}`)).json?.rows?.find(x => x.unitId === unitId);
  const pnl = (await call('GET', `/api/finance/unit-pnl?from=${month}&to=${month}`)).json?.rows?.find(x => x.unitId === unitId);
  const money = (await call('GET', `/api/units/financials?unitId=${unitId}&month=${month}`)).json;
  const contract = (await call('GET', `/api/units/${unitId}/contract?month=${month}`)).json;
  return { report, pnl, financials: money && { pnl: money.pnl, companyPnl: money.companyPnl }, example: contract?.example };
};
const said = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, JSON.stringify(v ?? null)]));
const changed = (x, y) => Object.keys(x).filter(k => said(x)[k] !== said(y)[k]);
for (const id of [A, C, D]) await db(`INSERT INTO expenses (id, unit_id, category, description, amount, currency, incurred_on, deduct_month, charge_to, created_at)
  VALUES ($1, $2, 'electricity', 'Own stay check', 5000, 'MYR', $3, $4, 'owner', $5)`, randomUUID(), id, today, month, now());
const FIXED = /not on the owner statement.*owner adjustment \(O2\).*Money received/;
let record = null;
for (const [unitId, what] of [[A, 'a share'], [C, 'a long-term contract']]) {
  r = await ownStay(unitId, day(-2), today, { guest: { fullName: `Own Stay Family ${tag}` } });
  const stayId = r.json?.id, job = (await jobsOf(stayId))[0];
  check(`${what}: an owner leaving today has the job`, r.status === 201 && !!job, r.text);
  if (!job) continue;
  // Even a job someone marked as the owner's before it was known to be an owner stay's.
  if (unitId === C) await db(`UPDATE tasks SET charge_to = 'owner' WHERE id = $1`, job.id);
  const detail = await call('GET', `/api/housekeeping/tasks/${job.id}`);
  const p = detail.json?.cost?.payer;
  check(`${what}: who pays is not a choice, and says how the owner is charged`, p?.chargeTo === 'the_conts' && p?.ownStay === true && FIXED.test(p?.fixed ?? ''), JSON.stringify(p));
  r = await call('PATCH', `/api/housekeeping/tasks/${job.id}`, { chargeTo: 'owner' });
  check(`${what}: refused as the owner's`, r.status === 422 && FIXED.test(r.json?.error?.fields?.chargeTo ?? ''), r.text);
  const before = await figures(unitId);
  check(`${what}: the unit is on the Unit report and the Unit P&L`, !!before.report && before.pnl?.electricity === 5000 && !!before.financials?.companyPnl && !!before.example, JSON.stringify(said(before)).slice(0, 300));
  const fin = await finish(job.id);
  const cost = await chargeOf(job.id);
  check(`${what}: finished, RM 126.00 is recorded on the unit as paid by The Conts`, fin.json?.cost?.created === true && Number(cost?.amount) === 12600 && cost?.charge_to === 'the_conts', `${fin.text} ${JSON.stringify(cost)}`);
  const after = await figures(unitId);
  check(`${what}: no figure of the Unit report, Unit P&L, Financials or contract example changes`, changed(before, after).length === 0,
    changed(before, after).map(k => `${k}: ${said(before)[k].slice(0, 160)} -> ${said(after)[k].slice(0, 160)}`).join(' | '));
  const money = (await call('GET', `/api/operations/job-money?kind=cleaning&id=${job.id}`)).json;
  check(`${what}: its job profit bills nothing and keeps the cleaner's pay`, money?.billed === 0 && money?.billedSource === 'own_stay' && money?.actual === 7300, JSON.stringify(money));
  const costs = (await call('GET', `/api/expenses/breakdown?month=${month}&unitId=${unitId}`)).json;
  const item = costs?.items?.find(i => i.taskId === job.id);
  check(`${what}: the unit's costs keep the record as the owner's own stay`, item?.ownStay === true && item?.chargeTo === 'the_conts' && item?.amount === 12600 && !(costs?.unchargedCleans ?? []).some(c => c.taskId === job.id), JSON.stringify(item));
  if (unitId === A) record = { job: job.id, charge: cost?.id, before };
}

// 5. For comparison: the clean after a guest's stay is the owner's by default, and one the company pays comes off the P&L.
r = await call('POST', '/api/reservations', { unitId: D, channel: 'direct', guest: { fullName: `Own Stay Guest ${tag}` }, checkIn: day(-2), checkOut: today, guestsCount: 2, grossBookingValue: 30000 });
const guestJob = (await jobsOf(r.json?.id))[0];
let detail = await call('GET', `/api/housekeeping/tasks/${guestJob?.id}`);
check('after a guest\'s stay who pays is a choice, the owner by default', detail.json?.cost?.payer?.chargeTo === 'owner' && detail.json?.cost?.payer?.ownStay === false && detail.json?.cost?.payer?.fixed == null, JSON.stringify(detail.json?.cost?.payer));
const was = await figures(D);
r = await call('PATCH', `/api/housekeeping/tasks/${guestJob?.id}`, { chargeTo: 'the_conts' });
await finish(guestJob?.id);
const is = await figures(D);
check('one the company pays is on the Unit P&L as its cost, RM 126.00', r.status === 200 && is.pnl?.companyPaid - (was.pnl?.companyPaid ?? 0) === 12600, JSON.stringify({ was: was.pnl, is: is.pnl }));

// 6. A finished one not charged yet is charged from the unit's costs as the same record; one an earlier statement had
//    charged to the owner may be made the record, and not back.
if (record) {
  await db(`DELETE FROM expenses WHERE id = $1`, record.charge);
  let costs = (await call('GET', `/api/expenses/breakdown?month=${month}&unitId=${A}`)).json;
  check('not charged yet: the unit\'s costs offer it, as an owner stay\'s', costs?.unchargedCleans?.some(c => c.taskId === record.job && c.ownStay === true), JSON.stringify(costs?.unchargedCleans));
  r = await call('POST', '/api/expenses/clean-charges', { unitId: A, month });
  let cost = await chargeOf(record.job);
  check('charged from there, it is the record too', r.status === 201 && cost?.charge_to === 'the_conts', `${r.text} ${JSON.stringify(cost)}`);
  await db(`UPDATE expenses SET charge_to = 'owner' WHERE id = $1`, cost?.id);
  detail = await call('GET', `/api/housekeeping/tasks/${record.job}`);
  check('charged to the owner earlier: shown so, and may be changed', detail.json?.cost?.payer?.chargeTo === 'owner' && detail.json?.cost?.payer?.fixed == null && detail.json?.cost?.payer?.mayChange === true, JSON.stringify(detail.json?.cost?.payer));
  r = await call('PATCH', `/api/housekeeping/tasks/${record.job}`, { chargeTo: 'the_conts' });
  cost = await chargeOf(record.job);
  check('made the record', r.status === 200 && cost?.charge_to === 'the_conts', r.text);
  r = await call('PATCH', `/api/housekeeping/tasks/${record.job}`, { chargeTo: 'owner' });
  check('and not back to the owner', r.status === 422 && (await chargeOf(record.job))?.charge_to === 'the_conts', r.text);
  r = await call('PATCH', `/api/expenses/${cost?.id}`, { chargeTo: 'owner' });
  check('nor from the list of costs', r.status === 422 && FIXED.test(r.json?.error?.fields?.chargeTo ?? '') && (await chargeOf(record.job))?.charge_to === 'the_conts', r.text);
  const end = changed(record.before, await figures(A));
  check('and the unit\'s figures are as they were', end.length === 0, end.join(', '));
}

// 7. Nobody opened the board: at the checkout time "Guest has left" marks the owner out by itself and makes the job. It shows
//    as an owner stay on Today and on the cleaner's phone.
const quiet = await row(E, day(-1), today, 'checked_in');
execFileSync(process.execPath, ['scripts/cron-dry-run.mjs', '--job=auto-guest-left', '--apply', `--db=${DB_URL}`, `--at=${today}T03:05:00Z`], { stdio: 'pipe' });
jobs = await jobsOf(quiet);
const [left] = await db(`SELECT state FROM reservations WHERE id = $1`, quiet);
check('at the checkout time the owner is marked out and the job is there, ready to clean', jobs.length === 1 && jobs[0].guest_left_at === `${today}T11:00:00+08:00` && left?.state === 'checked_out', `${JSON.stringify(jobs)} ${left?.state}`);
const seen = (await call('GET', `/api/operations/day?date=${today}`)).json?.departures?.find(d => d.reservationId === quiet);
check('Today lists it with its job, as an owner stay', seen?.guestName === 'Owner stay' && seen?.channel === 'owner_stay' && seen?.taskId === jobs[0]?.id, JSON.stringify(seen));
const phone = (await call('GET', `/api/field/tasks?date=${today}`, undefined, 'housekeeper')).json;
const mine = [...(phone?.rows ?? []), ...(phone?.open ?? []), ...(phone?.team ?? [])].find(x => x.id === jobs[0]?.id);
check('the cleaner\'s phone says owner stay', mine?.previous?.guestName === 'Owner stay', JSON.stringify(mine?.previous ?? phone?.open?.length));

done();
