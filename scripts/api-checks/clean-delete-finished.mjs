// Deleting a finished cleaning job (chew, 8 Dec 2026: staff mark the wrong job done, so a finished one must be deletable):
//   - only management: an operations manager's delete leaves it, and says why;
//   - a lock that keeps its charge to the unit, or a final owner statement, keeps the job and the charge;
//   - damage reported from it keeps it;
//   - otherwise it goes with its charge to the unit (the answer counts it), the cleaner's pay for it and its photos;
//   - audited: the job as it was (when it was finished, its charge, how many files) and the charge's own delete;
//   - an open job deleted with it keeps the old rules.
// Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55441/postgres API_BASE=http://localhost:8788 node scripts/api-checks/clean-delete-finished.mjs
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
const today = day(0);
const stamp = () => new Date().toISOString();

// Two units with owners, away from the first one (clean-type-price.mjs prices that one).
const units = await db(`SELECT u.id, u.owner_id FROM units u WHERE u.owner_id IS NOT NULL ORDER BY u.id DESC LIMIT 2`);
check('two demo units with owners', units.length === 2, JSON.stringify(units));
const [unitA, unitB] = units;
for (const unit of units) {
  const r = await call('PUT', '/api/housekeeping/unit-prices', { unitId: unit.id, kind: 'turnover', externalCharge: 10000, internalCost: 8500 });
  check('Basic clean priced RM 100 (cleaner RM 85) on the unit', r.status < 300, r.text);
}
const cleaner = (await call('POST', '/api/housekeeping/cleaners', { name: `Delete check ${Date.now()}`, employmentType: 'internal' })).json?.id;
check('a cleaner for the jobs', !!cleaner, '');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
async function newClean(unitId, date = today) {
  const r = await call('POST', '/api/housekeeping/tasks', { unitId, date, kind: 'turnover', title: 'Basic clean' });
  const id = r.json?.id ?? r.json?.task?.id;
  check(`cleaning job added on ${date}`, !!id, r.text);
  return id;
}
async function finishWithPhoto(id) {
  const assigned = await call('POST', `/api/housekeeping/tasks/${id}/assign`, { cleanerIds: [cleaner], force: true });
  check('cleaner given the job', assigned.status < 300, assigned.text);
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'proof.png');
  const up = await fetch(`${BASE}/api/tasks/${id}/photos`, { method: 'POST', headers: { cookie: cookieFor('management') }, body: form });
  check('proof photo added', up.status < 300, await up.text());
  const fin = await call('POST', `/api/tasks/${id}/complete`, { photoIds: [] });
  check('finished and charged to the unit', fin.status < 300 && fin.json?.cost?.created === true, fin.text);
}
const chargeOf = async (id) => (await db(`SELECT id, amount, deduct_month, unit_id FROM expenses WHERE task_id = $1`, id))[0];
const filesOf = async (id) => (await db(`SELECT count(*)::int AS n FROM documents WHERE task_id = $1`, id))[0].n;
const exists = async (id) => (await call('GET', `/api/housekeeping/tasks/${id}`)).status === 200;
const payJobs = async () => {
  const pay = (await call('GET', `/api/housekeeping/pay?month=${today.slice(0, 7)}`)).json;
  return pay?.rows?.find(r => r.cleanerId === cleaner)?.unitJobs ?? 0;
};
const del = (taskIds, role = 'management') => call('POST', '/api/housekeeping/cancel', { taskIds, reason: 'Marked done on the wrong unit' }, role);

const a = await newClean(unitA.id);
await finishWithPhoto(a);
const charge = await chargeOf(a);
check('its charge is RM 100', Number(charge?.amount) === 10000, JSON.stringify(charge));
check('it has its photo', (await filesOf(a)) >= 1);
const paidJobs = await payJobs();
check('the cleaner is paid for it', paidJobs >= 1, String(paidJobs));

// 1. Only management deletes a finished job.
let r = await del([a], 'operations_manager');
check('an operations manager\'s delete leaves it, with why', r.status === 200 && r.json?.deleted === 0 && /only management/.test(r.json?.skipped?.[0]?.reason ?? ''), r.text);
check('the job and its charge are still there', (await exists(a)) && !!(await chargeOf(a)));

// 2. A lock that keeps its charge, then a final owner statement for the charge's month: kept, nothing changes.
const lockId = `cdf-lock-${Date.now()}`;
await db(`INSERT INTO owner_report_locks (id, month, unit_id, stage, frozen, locked_by, locked_by_name, locked_at) VALUES ($1, $2, $3, 'cleaning', $4::text::jsonb, 'check', 'Check', $5)`,
  lockId, charge.deduct_month, charge.unit_id, JSON.stringify({ costs: [{ id: charge.id, amount: Number(charge.amount) }] }), stamp());
r = await del([a]);
check('a locked charge keeps the job, with why', r.status === 200 && r.json?.deleted === 0 && /locked on the unit report/.test(r.json?.skipped?.[0]?.reason ?? ''), r.text);
await db(`DELETE FROM owner_report_locks WHERE id = $1`, lockId);

const stId = `cdf-st-${Date.now()}`;
const [y, m] = charge.deduct_month.split('-').map(Number);
await db(`INSERT INTO owner_statements (id, owner_id, period_start, period_end, state, generated_at, finalised_at, created_at) VALUES ($1, $2, $3, $4, 'finalised', $5, $5, $5)`,
  stId, unitA.owner_id, `${charge.deduct_month}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), stamp());
r = await del([a]);
check('a final owner statement keeps the job, with why', r.status === 200 && r.json?.deleted === 0 && /final owner statement/.test(r.json?.skipped?.[0]?.reason ?? ''), r.text);
await db(`DELETE FROM owner_statements WHERE id = $1`, stId);
check('still there after both', (await exists(a)) && Number((await chargeOf(a))?.amount) === 10000);

// 3. Damage reported from a finished job keeps it.
const b = await newClean(unitB.id);
await finishWithPhoto(b);
const issue = await call('POST', '/api/maintenance/issues', { unitId: unitB.id, title: 'Delete check: broken lamp', category: 'electrical', urgency: 'normal', source: 'staff', sourceTaskId: b });
check('damage reported from it', issue.status < 300, issue.text);
r = await del([b]);
check('the job with damage is kept, with why', r.status === 200 && r.json?.deleted === 0 && /damage/.test(r.json?.skipped?.[0]?.reason ?? ''), r.text);

// 4. Management deletes the finished job with an open one: both go, the charge, the photo and the pay with the finished one.
const open = await newClean(unitB.id, day(1));
const payBefore = await payJobs();
r = await del([a, open]);
check('both deleted, one charge of RM 100 taken off', r.status === 200 && r.json?.deleted === 2 && r.json?.uncharged?.count === 1 && r.json?.uncharged?.amount === 10000 && !r.json?.skipped?.length, r.text);
check('the jobs are gone', !(await exists(a)) && !(await exists(open)));
check('its charge to the unit is gone', !(await db(`SELECT 1 FROM expenses WHERE id = $1`, charge.id)).length);
check('its photo is gone', (await filesOf(a)) === 0);
check('the cleaner is no longer paid for it', (await payJobs()) === payBefore - 1, String(payBefore));
const taskAudit = (await db(`SELECT before_state, after_state FROM audit_log WHERE entity_table = 'tasks' AND entity_id = $1 AND action = 'task.cancel'`, a))[0];
const before = JSON.parse(taskAudit?.before_state ?? '{}');
check('audited: when it was finished, its charge and its files', !!before.completedAt && before.charge?.id === charge.id && before.charge?.amount === 10000 && before.files >= 1
  && JSON.parse(taskAudit.after_state).reason === 'Marked done on the wrong unit', JSON.stringify(taskAudit));
const chargeAudit = (await db(`SELECT before_state, after_state, actor_label FROM audit_log WHERE entity_table = 'expenses' AND entity_id = $1 AND action = 'expense.delete'`, charge.id))[0];
check('the charge\'s delete is in its own history', JSON.parse(chargeAudit?.before_state ?? '{}').amount === 10000 && chargeAudit.after_state == null, JSON.stringify(chargeAudit));
r = await del([a]);
check('a second delete finds nothing', r.status === 200 && r.json?.deleted === 0 && /not a cleaning job/.test(r.json?.skipped?.[0]?.reason ?? ''), r.text);
done();
