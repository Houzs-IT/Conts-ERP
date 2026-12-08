// Who pays for a clean, on the cleaning job (migration 0455; chew, 8 Dec 2026: "Paid by: Owner / The Conts" on the job,
// changeable after it is done too; "我要有记录，只是不算owner"):
//   - picked before the clean is done (any office role), the clean is charged to that payer when finished: a company
//     clean keeps its charge on the unit's costs, paid by The Conts, bills nothing on its job profit, and the unit's
//     Costs card does not offer to charge it again;
//   - a charged clean changes payer with Full Operations access, with a line in the charge's and the job's history;
//   - a month whose Cleaning is locked takes the change, and the answer says what the locked month keeps or where the
//     charge went; a final owner statement refuses it and nothing changes;
//   - cleaners, other payers and external jobs are refused.
// Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55441/postgres API_BASE=http://localhost:8788 node scripts/api-checks/clean-paid-by.mjs
import postgres from 'postgres';
import { call, callAsUser, check, done, cookieFor } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const BASE = process.env.API_BASE ?? 'http://localhost:8788';
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const month = today.slice(0, 7);
const nextMonth = (() => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7); })();

const [unit] = await db(`SELECT u.id, u.owner_id FROM units u WHERE u.owner_id IS NOT NULL ORDER BY u.id LIMIT 1`);
// Operations staff as the database has them (the demo data and CI's seed give the test logins different roles).
const [staffUser] = await db(`SELECT id, email, full_name FROM users WHERE role = 'operations_staff' AND is_active = 1 ORDER BY id LIMIT 1`);
check('an operations staff login', !!staffUser, '');
const asStaff = (method, path, body) => callAsUser({ userId: staffUser.id, email: staffUser.email, role: 'operations_staff', fullName: staffUser.full_name }, method, path, body);
check('a demo unit with an owner', !!unit, '');
const r0 = await call('PUT', '/api/housekeeping/unit-prices', { unitId: unit.id, kind: 'turnover', externalCharge: 10000, internalCost: 8500 });
check('Basic clean RM 100 on the unit', r0.status < 300, r0.text);

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
async function finish(id, role = 'management') {
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'proof.png');
  const up = await fetch(`${BASE}/api/tasks/${id}/photos`, { method: 'POST', headers: { cookie: cookieFor(role) }, body: form });
  check('proof photo added', up.status < 300, await up.text());
  return call('POST', `/api/tasks/${id}/complete`, { photoIds: [] }, role);
}
const newClean = async () => {
  const r = await call('POST', '/api/housekeeping/tasks', { unitId: unit.id, date: today, kind: 'turnover', title: 'Basic clean' });
  return r.json?.id ?? r.json?.task?.id;
};
const jobPayer = async (id) => (await db(`SELECT charge_to FROM tasks WHERE id = $1`, id))[0]?.charge_to ?? null;
const chargeRow = async (id) => (await db(`SELECT id, amount, charge_to, deduct_month, rolled FROM expenses WHERE task_id = $1`, id))[0];
const history = async (table, id, action) => db(`SELECT before_state, after_state FROM audit_log WHERE entity_table = $1 AND entity_id = $2 AND action = $3 ORDER BY occurred_at`, table, id, action);

// 1. Company picked before the clean is done, by operations staff: the job keeps it, and the clean is charged to The Conts.
const a = await newClean();
check('Basic clean added', !!a, '');
let d = await call('GET', `/api/housekeeping/tasks/${a}`);
check('the detail says the owner pays, changeable', d.json?.cost?.payer?.chargeTo === 'owner' && d.json?.cost?.payer?.ready === true && d.json?.cost?.payer?.mayChange === true
  && d.json?.cost?.payer?.chargeId == null && d.json?.cost?.payer?.fixed == null, JSON.stringify(d.json?.cost));
let r = await asStaff('PATCH', `/api/housekeeping/tasks/${a}`, { chargeTo: 'the_conts' });
check('operations staff picks Company before it is done', r.status === 200 && r.json?.chargeTo === 'the_conts' && r.json?.notice == null, r.text);
check('the job keeps the_conts', await jobPayer(a) === 'the_conts', '');
r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { chargeTo: 'the_conts' });
check('the same payer again: nothing to change', r.status === 422, r.text);
const fin = await finish(a);
check('finished: recorded at RM 100', fin.json?.cost?.amount === 10000 && fin.json?.cost?.created === true, fin.text);
let ch = await chargeRow(a);
check('its charge is paid by The Conts, in this month', ch && ch.charge_to === 'the_conts' && Number(ch.amount) === 10000 && ch.deduct_month === month, JSON.stringify(ch));
d = await call('GET', `/api/housekeeping/tasks/${a}`);
check('the detail shows it charged, paid by the company', d.json?.cost?.charged === true && d.json?.cost?.payer?.chargeTo === 'the_conts' && d.json?.cost?.payer?.chargeId === ch.id, JSON.stringify(d.json?.cost));
let money = await call('GET', `/api/operations/job-money?kind=cleaning&id=${a}`);
check('job profit: nothing billed, paid by The Conts', money.status === 200 && money.json?.billed === 0 && money.json?.billedSource === 'none', money.text);
const costs = await call('GET', `/api/expenses/breakdown?month=${month}&unitId=${unit.id}`);
check('the unit\'s costs list it paid by The Conts, and do not offer to charge it', costs.status === 200
  && (costs.json?.items ?? []).some(i => i.taskId === a && i.chargeTo === 'the_conts')
  && !(costs.json?.unchargedCleans ?? []).some(c => c.taskId === a), costs.text.slice(0, 400));

// 2. Charged: operations staff may not change it; management may, both ways, with history lines.
const staff = await asStaff('GET', `/api/housekeeping/tasks/${a}`);
r = await asStaff('PATCH', `/api/housekeeping/tasks/${a}`, { chargeTo: 'owner' });
check('operations staff: the detail and the change agree', staff.json?.cost?.payer?.mayChange === (r.status === 200) && (r.status === 200 || r.status === 403), `${JSON.stringify(staff.json?.cost?.payer)} ${r.text}`);
if (r.status === 200) await call('PATCH', `/api/housekeeping/tasks/${a}`, { chargeTo: 'the_conts' });
r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { chargeTo: 'owner' });
check('management makes it the owner\'s', r.status === 200 && r.json?.chargeTo === 'owner' && r.json?.notice == null, r.text);
ch = await chargeRow(a);
check('the charge is the owner\'s, same month', ch.charge_to === 'owner' && ch.deduct_month === month, JSON.stringify(ch));
check('the job says owner', await jobPayer(a) === 'owner', '');
money = await call('GET', `/api/operations/job-money?kind=cleaning&id=${a}`);
check('job profit: billed RM 100 on the statement', money.json?.billed === 10000 && money.json?.billedSource === 'statement', money.text);
let eh = await history('expenses', ch.id, 'expense.update');
check('the charge\'s history has the change', eh.length >= 1 && JSON.parse(eh[eh.length - 1].before_state).chargeTo === 'the_conts' && JSON.parse(eh[eh.length - 1].after_state).chargeTo === 'owner', JSON.stringify(eh));
const th = await history('tasks', a, 'task.edit');
check('the job\'s history has the change', th.some(h => /"chargeTo":"owner"/.test(h.after_state ?? '')) && th.some(h => /"chargeTo":"the_conts"/.test(h.after_state ?? '')), JSON.stringify(th));

// 3. The month's Cleaning locked: made the company's, the month keeps the old amount; made the owner's again, the charge
//    goes on the next open month.
const lockId = `cpb-lock-${Date.now()}`;
await db(`INSERT INTO owner_report_locks (id, month, unit_id, stage, frozen, locked_by, locked_by_name, locked_at) VALUES ($1, $2, $3, 'cleaning', '{}'::jsonb, 'check', 'Check', $4)`,
  lockId, month, unit.id, new Date().toISOString());
r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { chargeTo: 'the_conts' });
check('locked Cleaning: made the company\'s, told the month keeps the old amount', r.status === 200 && /keeps the old amount/.test(r.json?.notice ?? ''), r.text);
ch = await chargeRow(a);
check('the charge stays in its month, paid by The Conts', ch.charge_to === 'the_conts' && ch.deduct_month === month, JSON.stringify(ch));
r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { chargeTo: 'owner' });
ch = await chargeRow(a);
check('made the owner\'s again: the charge goes on next month, and the answer says so', r.status === 200 && ch.charge_to === 'owner' && ch.deduct_month === nextMonth && ch.rolled === true
  && /goes on the/.test(r.json?.notice ?? ''), `${r.text} ${JSON.stringify(ch)}`);
await db(`DELETE FROM owner_report_locks WHERE id = $1`, lockId);

// 4. A final owner statement for the charge's month: refused, nothing changes, and the detail says why.
const [y, m] = ch.deduct_month.split('-').map(Number);
const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const stId = `cpb-st-${Date.now()}`;
await db(`INSERT INTO owner_statements (id, owner_id, period_start, period_end, state, generated_at, finalised_at, created_at) VALUES ($1, $2, $3, $4, 'finalised', $5, $5, $5)`,
  stId, unit.owner_id, `${ch.deduct_month}-01`, last, new Date().toISOString());
r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { chargeTo: 'the_conts' });
check('final statement: refused', r.status === 409 && r.json?.error?.code === 'PERIOD_LOCKED' && /is final/.test(r.json?.error?.message ?? ''), r.text);
check('nothing changed', (await chargeRow(a)).charge_to === 'owner' && await jobPayer(a) === 'owner', '');
d = await call('GET', `/api/housekeeping/tasks/${a}`);
check('the detail says why it cannot change', /is final/.test(d.json?.cost?.payer?.fixed ?? ''), JSON.stringify(d.json?.cost?.payer));
await db(`DELETE FROM owner_statements WHERE id = $1`, stId);

// 5. Refused: another payer, a cleaner, an external job.
const b = await newClean();
r = await call('PATCH', `/api/housekeeping/tasks/${b}`, { chargeTo: 'guest_deposit' });
check('another payer is refused', r.status === 422 && r.json?.error?.fields?.chargeTo, r.text);
r = await call('PATCH', `/api/housekeeping/tasks/${b}`, { chargeTo: 'the_conts' }, 'housekeeper');
check('a cleaner cannot change who pays', r.status === 403, r.text);
check('the job still has no payer', await jobPayer(b) == null, '');
const ext = await call('POST', '/api/housekeeping/tasks', { external: { address: 'Paid by street' }, date: today, kind: 'turnover', amount: 12300 });
const e = ext.json?.id ?? ext.json?.task?.id;
r = await call('PATCH', `/api/housekeeping/tasks/${e}`, { chargeTo: 'the_conts' });
check('an external job is paid by its client', r.status === 422 && /external job/.test(r.json?.error?.message ?? ''), r.text);
d = await call('GET', `/api/housekeeping/tasks/${e}`);
check('an external job shows no payer', d.json?.cost != null && d.json?.cost?.payer == null, JSON.stringify(d.json?.cost));

done();
