// A guest who moved to another unit part way through a stay (chew, 8 Dec 2026; migration 0450h): recorded on the Unit
// report (GET, POST and DELETE /api/reservations/:id/unit-move), the stay's income is split by nights between the two
// units' owners, the reservation itself is left as it is, a month locked before the change keeps its figures and the
// difference goes to the next open month as a late change, and undoing the move puts the whole stay back. The calendar,
// Performance, the owner portal and the reservation itself show each unit's own nights too (chew, 8 Dec 2026), and an
// Airbnb payout still to confirm holds back both units' Revenue lock.
// Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55441/postgres API_BASE=http://localhost:8795 node scripts/api-checks/stay-unit-move.mjs
import postgres from 'postgres';
import { call, check, done } from './harness.mjs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { movedUnits } = await import('../../functions/_lib/unitMoves.ts');

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const NOV = '2026-11', DEC = '2026-12';
const now = new Date().toISOString();
// A rerun on the same database finds the history of earlier runs too: only this run's rows count.
const since = now;

// The check's own owners, building, units and stays: two owners, so the income visibly goes from one to the other.
const PROP = 'mov-prop', A = 'mov-a', B = 'mov-b', OA = 'mov-owner-a', OB = 'mov-owner-b', R1 = 'mov-r1', R2 = 'mov-r2';
const owners = [OA, OB];
const dropAll = async () => {
  await db(`DELETE FROM reservation_unit_moves WHERE reservation_id IN ($1, $2)`, R1, R2);
  for (const o of owners) {
    const ofOwner = 'SELECT id FROM units WHERE owner_id = $1';
    await db(`DELETE FROM company_late_changes WHERE unit_id IN (${ofOwner})`, o);
    await db(`DELETE FROM statement_lines WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, o);
    await db(`DELETE FROM statement_units WHERE statement_id IN (SELECT id FROM owner_statements WHERE owner_id = $1)`, o);
    await db(`DELETE FROM owner_statements WHERE owner_id = $1`, o);
    await db(`DELETE FROM owner_adjustments WHERE owner_id = $1`, o);
    for (const table of ['owner_report_locks', 'expenses', 'reservations', 'owner_contracts']) await db(`DELETE FROM ${table} WHERE unit_id IN (${ofOwner})`, o);
    await db(`UPDATE units SET contract_id = NULL WHERE owner_id = $1`, o);
    await db(`DELETE FROM units WHERE owner_id = $1`, o);
  }
  await db(`DELETE FROM properties WHERE id = $1`, PROP);
  for (const o of owners) await db(`DELETE FROM owners WHERE id = $1`, o);
};
await dropAll();
await db(`INSERT INTO owners (id, display_name, email, created_at, updated_at) VALUES ($1, 'Move Owner A', 'move-a@example.invalid', $3, $3), ($2, 'Move Owner B', 'move-b@example.invalid', $3, $3)`, OA, OB, now);
await db(`INSERT INTO properties (id, name, address_line, city, state, created_at, updated_at) VALUES ($1, 'Move Court', 'Check', 'Check', 'Check', $2, $2)`, PROP, now);
await db(`INSERT INTO units (id, property_id, owner_id, unit_number, base_rate, misc_charges, is_listed, created_at, updated_at) VALUES ($1, $3, $4, 'M-01', 0, 0, 1, $6, $6), ($2, $3, $5, 'M-02', 0, 0, 1, $6, $6)`, A, B, PROP, OA, OB, now);
const settings = Object.fromEntries((await db(`SELECT key, value FROM settings WHERE key IN ('locale.managementFeePct', 'finance.default_fee_pct')`)).map(s => [s.key, s.value]));
const defaultFee = Number(settings['locale.managementFeePct'] ?? settings['finance.default_fee_pct'] ?? 25);
for (const [id, unitId, ownerId] of [['mov-ca', A, OA], ['mov-cb', B, OB]]) {
  await db(`INSERT INTO owner_contracts (id, owner_id, unit_id, management_fee_pct, starts_on, ends_on, created_at, model, revenue_model, grr_amount, minimum_guarantee, misc_charges)
    VALUES ($1, $2, $3, $4, '2020-01-01', NULL, $5, 'management', 'management', 0, 0, 0)`, id, ownerId, unitId, defaultFee, now);
  await db('UPDATE units SET contract_id = $1 WHERE id = $2', id, unitId);
}
const ownerShare = net => Math.round((net * (100 - defaultFee)) / 100);
// chew's examples: RM 1,943.04 over 6 to 18 Nov; RM 1,524.37 over 29 Nov to 6 Dec. Direct stays, so nothing waits on
// an Airbnb payout file before the income can be locked.
const stay = (id, from, to, value) => db(`INSERT INTO reservations (id, unit_id, channel, external_ref, state, check_in, check_out, gross_booking_value, channel_fee, collected_revenue, created_at, updated_at)
  VALUES ($1, $2, 'direct', $1, 'checked_out', $3, $4, $5, 0, $5, $6, $6)`, id, A, from, to, value, now);
await stay(R1, '2026-11-06', '2026-11-18', 194304);
await stay(R2, '2026-11-29', '2026-12-06', 152437);

const report = async (month) => (await call('GET', `/api/portfolio/owner-report?month=${month}`)).json?.rows ?? [];
const rowOf = (rows, unitId) => rows.find(r => r.unitId === unitId);
const path = id => `/api/reservations/${id}/unit-move`;

// ── Reading the stay for the dialog ──
let r = await call('GET', path(R1));
check('the dialog reads the stay and its amount', r.status === 200 && r.json?.stay?.amount === 194304 && r.json?.stay?.nights === 12 && r.json?.move === null
  && r.json?.stay?.unitName === 'Move Court M-01', r.text);
r = await call('GET', path(R1), undefined, 'operations_manager');
check('someone who may not lock income cannot open it', r.status === 403, `${r.status} ${r.text}`);
r = await call('POST', path(R1), { movedOn: '2026-11-10', toUnitId: B }, 'operations_manager');
check('… nor move a stay', r.status === 403, `${r.status} ${r.text}`);

// ── What is refused ──
for (const [why, body] of [
  ['the check-in day', { movedOn: '2026-11-06', toUnitId: B }], ['the checkout day', { movedOn: '2026-11-18', toUnitId: B }],
  ['a day outside the stay', { movedOn: '2026-11-25', toUnitId: B }], ['no date', { toUnitId: B }], ['a date that does not exist', { movedOn: '2026-11-31', toUnitId: B }],
  ['the stay\'s own unit', { movedOn: '2026-11-10', toUnitId: A }], ['no unit', { movedOn: '2026-11-10' }], ['a unit that does not exist', { movedOn: '2026-11-10', toUnitId: 'mov-nope' }],
]) {
  r = await call('POST', path(R1), body);
  check(`a move on ${why} is refused`, r.status === 422, `${r.status} ${r.text}`);
}
check('nothing was recorded by the refused moves', (await db(`SELECT count(*)::int AS n FROM reservation_unit_moves WHERE reservation_id = $1`, R1))[0].n === 0);

// ── Moving: B-31-02 keeps 4 nights, C-20-08 takes 8 ──
r = await call('POST', path(R1), { movedOn: '2026-11-10', toUnitId: B, note: 'Check: aircon broken' });
check('the move is recorded', r.status === 201 && r.json?.move?.movedOn === '2026-11-10' && r.json?.move?.fromCode === 'MOVE-M01' && r.json?.move?.toCode === 'MOVE-M02'
  && r.json?.move?.note === 'Check: aircon broken', r.text);
r = await call('POST', path(R1), { movedOn: '2026-11-12', toUnitId: B });
check('a second move is refused until the first is undone', r.status === 409, `${r.status} ${r.text}`);
const [res] = await db(`SELECT unit_id, check_in, check_out, gross_booking_value FROM reservations WHERE id = $1`, R1);
check('the reservation itself is left as it is', res.unit_id === A && res.check_in === '2026-11-06' && res.check_out === '2026-11-18' && Number(res.gross_booking_value) === 194304, JSON.stringify(res));
const audited = await db(`SELECT action, actor_label FROM audit_log WHERE entity_table = 'reservations' AND entity_id = $1 AND action = 'reservation.unit_move' AND occurred_at >= $2`, R1, since);
check('the move is in the history', audited.length === 1, JSON.stringify(audited));

let nov = await report(NOV);
let a = rowOf(nov, A), b = rowOf(nov, B);
// M-01 also has the second stay's 29 and 30 Nov (2 of its 7 nights, RM 435.53) until that one is moved too.
check('November: M-01 has its 4 nights, RM 1,943.04 / 12 x 4', a?.items?.income?.find(x => x.stayId === R1)?.amount === 64768
  && a?.revenue === 64768 + 43553 && a?.nights === 4 + 2, JSON.stringify({ revenue: a?.revenue, nights: a?.nights }));
check('November: M-02 has the other 8 nights, RM 1,295.36', b?.revenue === 129536 && b?.nights === 8, JSON.stringify({ revenue: b?.revenue, nights: b?.nights }));
const itemA = a?.items?.income?.find(x => x.stayId === R1), itemB = b?.items?.income?.find(x => x.stayId === R1);
check('the drawer says where the guest went and how the part is worked out',
  itemA?.moved?.side === 'from' && itemA?.moved?.otherCode === 'MOVE-M02' && itemA?.moved?.nights === 4 && itemA?.moved?.stayNights === 12 && itemA?.moved?.amount === 64768
    && itemA?.on === '2026-11-06' && itemA?.to === '2026-11-10'
    && itemB?.moved?.side === 'to' && itemB?.moved?.otherCode === 'MOVE-M01' && itemB?.moved?.amount === 129536 && itemB?.on === '2026-11-10' && itemB?.to === '2026-11-18',
  JSON.stringify({ itemA, itemB }));
check('every income line can be opened to move it', (a?.items?.income ?? []).every(x => !!x.stayId), JSON.stringify(a?.items?.income));

// ── The calendar, Performance, the owner portal and the reservation follow the move (chew, 8 Dec 2026) ──
r = await call('GET', `/api/reservations/calendar?from=2026-11-01&to=2026-11-30&property=${PROP}`);
const bars = (r.json?.blocks ?? []).filter(x => x.id === R1);
const barA = bars.find(x => x.unitId === A), barB = bars.find(x => x.unitId === B);
const payoutOf = x => (x?.grossBookingValue ?? 0) - (x?.channelFee ?? 0);
check('the calendar shows M-01 until 10 Nov and M-02 from 10 Nov, each with its share of the payout', r.status === 200 && bars.length === 2
  && barA?.checkIn === '2026-11-06' && barA?.checkOut === '2026-11-10' && payoutOf(barA) === 64768 && barA?.moved?.side === 'from' && barA?.moved?.unit === 'M-02'
  && barB?.checkIn === '2026-11-10' && barB?.checkOut === '2026-11-18' && payoutOf(barB) === 129536 && barB?.moved?.side === 'to' && barB?.moved?.unit === 'M-01'
  && barB?.moved?.on === '2026-11-10' && barB?.moved?.stay?.checkIn === '2026-11-06' && barB?.moved?.stay?.checkOut === '2026-11-18' && barB?.moved?.stay?.grossBookingValue === 194304,
  JSON.stringify(bars));
const plainBars = (r.json?.blocks ?? []).filter(x => x.id === R2);
check('a reservation not moved is one bar, as before', plainBars.length === 1 && plainBars[0].unitId === A && !plainBars[0].moved && payoutOf(plainBars[0]) === 152437, JSON.stringify(plainBars));

r = await call('GET', `/api/portfolio/performance?period=${NOV}`);
const perfA = r.json?.rows?.find(x => x.unitId === A), perfB = r.json?.rows?.find(x => x.unitId === B);
check('Performance: M-01 has its 4 nights (and 2 of the other reservation), M-02 the 8 it hosted', perfA?.nights === 6 && perfB?.nights === 8
  && Math.abs(perfB?.revenue - 129536) <= 1 && Math.abs(perfA?.revenue - (64768 + 43553)) <= 1, JSON.stringify({ perfA, perfB }));

r = await call('GET', `/api/owner/summary?period=${NOV}&ownerId=${OB}`);
check("the owner portal gives M-02's owner its 8 nights", r.status === 200 && r.json?.stats?.bookings === 1 && Math.abs(r.json?.stats?.occupancy - 26.7) < 0.05
  && r.json?.stats?.adr === Math.round(129536 / 8), JSON.stringify(r.json?.stats));
r = await call('GET', `/api/owner/summary?period=${NOV}&ownerId=${OA}`);
check("… and M-01's owner keeps 4 (with the other reservation's 7)", r.status === 200 && r.json?.stats?.bookings === 2 && Math.abs(r.json?.stats?.occupancy - 36.7) < 0.05, JSON.stringify(r.json?.stats));

r = await call('GET', `/api/reservations/${R1}`);
check('the reservation says where the guest moved, and stays on its own unit', r.status === 200 && r.json?.unitId === A && r.json?.unitMove?.movedOn === '2026-11-10'
  && r.json?.unitMove?.from?.unit === 'M-01' && r.json?.unitMove?.to?.unit === 'M-02' && r.json?.unitMove?.counts === true, JSON.stringify(r.json?.unitMove));
r = await call('GET', `/api/reservations/${R2}`);
check('… and one not moved says nothing', r.status === 200 && r.json?.unitMove === null, JSON.stringify(r.json?.unitMove));

const env = { HYPERDRIVE: { connectionString: DB_URL }, DB_SEARCH_PATH: 'pos' };
const shared = await movedUnits(env, [R1, R2]);
check('both units sharing a moved reservation are found, so an Airbnb payout still to confirm holds back both Revenue locks', shared.get(R1)?.join() === `${A},${B}` && !shared.has(R2), JSON.stringify([...shared]));

// ── Across the month end: 1 night in M-01, 6 in M-02, M-02's part shared by night between November and December ──
r = await call('POST', path(R2), { movedOn: '2026-11-30', toUnitId: B });
check('the second example is recorded', r.status === 201, r.text);
nov = await report(NOV);
const dec = await report(DEC);
a = rowOf(nov, A); b = rowOf(nov, B);
check('November: M-01 RM 647.68 + RM 217.77, M-02 RM 1,295.36 + RM 217.77', a?.revenue === 64768 + 21777 && b?.revenue === 129536 + 21777, JSON.stringify({ a: a?.revenue, b: b?.revenue }));
check('December: M-02 has the last 5 nights, RM 1,088.83; M-01 nothing', rowOf(dec, B)?.revenue === 108883 && !(rowOf(dec, A)?.revenue), JSON.stringify({ a: rowOf(dec, A)?.revenue, b: rowOf(dec, B)?.revenue }));
check('the two units add up to both stays', a.revenue + b.revenue + rowOf(dec, B).revenue === 194304 + 152437);

// ── A locked month keeps its figures; the difference is a late change on December ──
r = await call('POST', '/api/statements/generate', { period: NOV, ownerIds: [OA] });
check("M-01's November draft is generated", r.status < 300, r.text);
r = await call('POST', '/api/owner-close/lock', { month: NOV, stage: 'income', unitIds: [A] });
check("M-01's November income is locked", r.status === 201, r.text);
const late = () => db(`SELECT amount, occurred_on, description FROM owner_adjustments WHERE unit_id = $1 AND source = 'stage_lock' ORDER BY occurred_on`, A);
check('no late change while nothing changed', (await late()).length === 0, JSON.stringify(await late()));
r = await call('DELETE', path(R1));
check('the move is undone', r.status === 200 && r.json?.move === null && r.json?.lateUpdated === true, r.text);
nov = await report(NOV);
check('the locked month keeps its figure', rowOf(nov, A)?.revenue === 64768 + 21777, JSON.stringify(rowOf(nov, A)?.revenue));
check('M-02 no longer has that stay', rowOf(nov, B)?.revenue === 21777, JSON.stringify(rowOf(nov, B)?.revenue));
let rows = await late();
check("M-01's owner gets the 8 nights back as a late change on December", rows.length === 1 && String(rows[0].occurred_on).slice(0, 7) === DEC
  && Math.abs(Number(rows[0].amount) - ownerShare(129536)) <= 1, `${JSON.stringify(rows)} want ${ownerShare(129536)}`);
check('the undo is in the history', (await db(`SELECT 1 FROM audit_log WHERE entity_id = $1 AND action = 'reservation.unit_move_undo' AND occurred_at >= $2`, R1, since)).length === 1);
r = await call('POST', path(R1), { movedOn: '2026-11-10', toUnitId: B });
rows = await late();
check('moving it again takes the late change back', r.status === 201 && rows.length === 0, JSON.stringify(rows));
r = await call('DELETE', path(R1));
r = await call('DELETE', path(R1));
check('undoing a stay that is not moved says so', r.status === 404, `${r.status} ${r.text}`);

await dropAll();
done();
