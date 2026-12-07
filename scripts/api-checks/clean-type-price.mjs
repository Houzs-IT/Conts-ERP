// A clean whose type changes is priced as the new type (chew, 7 Dec 2026: "从dc变bs，从bs变dc，价钱也要跟着更新"):
//   - a charged clean changed Basic -> Deep -> Basic in Cleaning > History: its charge to the unit, its wording and the
//     cleaner's pay follow each time, with a line in the charge's history; the detail shows each type's figures first;
//   - a month whose Cleaning is locked takes the change, and the answer says the locked month keeps the old amount;
//   - a final owner statement refuses it, and nothing changes;
//   - a clean not finished yet drops an amount typed for the old type: it is priced as the new type when finished;
//   - a cleaner switching the type in the field app before finishing gets the new type's price-list item, and the clean
//     is charged as that type when finished;
//   - an external job keeps its own amount.
// Needs a fresh local database (see harness.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55441/postgres API_BASE=http://localhost:8788 node scripts/api-checks/clean-type-price.mjs
import postgres from 'postgres';
import { call, check, done, cookieFor } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const BASE = process.env.API_BASE ?? 'http://localhost:8788';
const NURUL = '11111111-1111-4111-8111-000000000005'; // the housekeeper login in the demo data
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const month = today.slice(0, 7);

const [unit] = await db(`SELECT u.id, u.owner_id FROM units u WHERE u.owner_id IS NOT NULL ORDER BY u.id LIMIT 1`);
check('a demo unit with an owner', !!unit, '');
// The unit's own prices, from the start: Basic RM 80 (cleaner RM 70), Deep RM 138 (cleaner RM 128).
for (const [kind, externalCharge, internalCost] of [['turnover', 8000, 7000], ['deep_clean', 13800, 12800]]) {
  const r = await call('PUT', '/api/housekeeping/unit-prices', { unitId: unit.id, kind, externalCharge, internalCost });
  check(`${kind} price set on the unit`, r.status < 300, r.text);
}
const items = await db(`SELECT id, clean_kind FROM service_items WHERE domain = 'cleaning' AND active = 1 AND clean_kind IN ('turnover', 'deep_clean')`);
const itemOf = Object.fromEntries(items.map(i => [i.clean_kind, i.id]));

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
async function finish(id, role = 'management') {
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'proof.png');
  const up = await fetch(`${BASE}/api/tasks/${id}/photos`, { method: 'POST', headers: { cookie: cookieFor(role) }, body: form });
  check('proof photo added', up.status < 300, await up.text());
  return call('POST', `/api/tasks/${id}/complete`, { photoIds: [] }, role);
}
const newClean = async (kind) => {
  const r = await call('POST', '/api/housekeeping/tasks', { unitId: unit.id, date: today, kind, title: kind === 'deep_clean' ? 'Deep clean' : 'Basic clean' });
  return r.json?.id ?? r.json?.task?.id;
};
const jobRow = async (id) => (await db(`SELECT kind, amount, cleaner_pay, service_item_id FROM tasks WHERE id = $1`, id))[0];
const chargeRow = async (id) => (await db(`SELECT id, amount, description FROM expenses WHERE task_id = $1`, id))[0];

// 1. A charged Basic clean, changed to Deep and back.
const a = await newClean('turnover');
check('Basic clean added', !!a, '');
const fin = await finish(a);
check('finished and charged RM 80', fin.json?.cost?.amount === 8000 && fin.json?.cost?.created === true, fin.text);
let d = await call('GET', `/api/housekeeping/tasks/${a}`);
check('the detail shows each type\'s figures', d.json?.cost?.asKind?.turnover?.amount === 8000 && d.json?.cost?.asKind?.turnover?.cleanerPay === 7000
  && d.json?.cost?.asKind?.deep_clean?.amount === 13800 && d.json?.cost?.asKind?.deep_clean?.cleanerPay === 12800, JSON.stringify(d.json?.cost));

let r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { kind: 'deep_clean', title: 'Deep clean' });
check('changed to Deep: the answer says the charge went RM 80 -> RM 138', r.status === 200 && r.json?.charge?.was === 8000 && r.json?.charge?.now === 13800 && r.json?.notice == null, r.text);
d = await call('GET', `/api/housekeeping/tasks/${a}`);
check('the detail shows Deep, charged RM 138, cleaner RM 128', d.json?.kind === 'deep_clean' && d.json?.cost?.charged === true && d.json?.cost?.amount === 13800 && d.json?.cost?.cleanerPay === 12800, JSON.stringify(d.json?.cost));
let job = await jobRow(a), ch = await chargeRow(a);
check('the job keeps RM 138 / RM 128 and the Deep item', Number(job.amount) === 13800 && Number(job.cleaner_pay) === 12800 && job.service_item_id === itemOf.deep_clean, JSON.stringify(job));
check('the charge reads "Deep clean" RM 138', Number(ch.amount) === 13800 && ch.description === 'Deep clean', JSON.stringify(ch));
const hist = await db(`SELECT before_state, after_state FROM audit_log WHERE entity_table = 'expenses' AND entity_id = $1 AND action = 'expense.update' ORDER BY occurred_at`, ch.id);
check('the charge\'s history has the change', hist.length === 1 && JSON.parse(hist[0].before_state).amount === 8000 && JSON.parse(hist[0].after_state).amount === 13800, JSON.stringify(hist));
const taskHist = await db(`SELECT after_state FROM audit_log WHERE entity_table = 'tasks' AND entity_id = $1 AND action = 'task.edit' ORDER BY occurred_at DESC LIMIT 1`, a);
check('the job\'s history has the new type and figures', /"kind":"deep_clean"/.test(taskHist[0]?.after_state ?? '') && /"cleanerPay":12800/.test(taskHist[0]?.after_state ?? ''), JSON.stringify(taskHist));

r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { kind: 'turnover', title: 'Basic clean' });
check('changed back to Basic: RM 138 -> RM 80', r.status === 200 && r.json?.charge?.was === 13800 && r.json?.charge?.now === 8000, r.text);
job = await jobRow(a); ch = await chargeRow(a);
check('the job and its charge are Basic again', job.kind === 'turnover' && Number(job.amount) === 8000 && Number(job.cleaner_pay) === 7000 && job.service_item_id === itemOf.turnover
  && Number(ch.amount) === 8000 && ch.description === 'Basic clean', JSON.stringify({ job, ch }));
r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { kind: 'turnover', title: 'Basic clean' });
check('the same type again changes no money', r.status === 200 && r.json?.charge == null, r.text);

// 2. The month's Cleaning locked for the unit: the change goes through and the answer says the month keeps the old amount.
const lockId = `ctp-lock-${Date.now()}`;
await db(`INSERT INTO owner_report_locks (id, month, unit_id, stage, frozen, locked_by, locked_by_name, locked_at) VALUES ($1, $2, $3, 'cleaning', '{}'::jsonb, 'check', 'Check', $4)`,
  lockId, month, unit.id, new Date().toISOString());
r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { kind: 'deep_clean', title: 'Deep clean' });
check('locked Cleaning: changed, and told the month keeps the old amount', r.status === 200 && r.json?.charge?.now === 13800 && /keeps the old amount/.test(r.json?.notice ?? ''), r.text);
await db(`DELETE FROM owner_report_locks WHERE id = $1`, lockId);
r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { kind: 'turnover', title: 'Basic clean' });
check('back to Basic once unlocked', r.status === 200 && r.json?.charge?.now === 8000 && r.json?.notice == null, r.text);

// 3. A final owner statement for the month: refused, nothing changes.
const stId = `ctp-st-${Date.now()}`;
const [y, m] = month.split('-').map(Number);
const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
await db(`INSERT INTO owner_statements (id, owner_id, period_start, period_end, state, generated_at, finalised_at, created_at) VALUES ($1, $2, $3, $4, 'finalised', $5, $5, $5)`,
  stId, unit.owner_id, `${month}-01`, last, new Date().toISOString());
r = await call('PATCH', `/api/housekeeping/tasks/${a}`, { kind: 'deep_clean', title: 'Deep clean' });
check('final statement: refused', r.status === 409 && r.json?.error?.code === 'PERIOD_LOCKED' && /is final/.test(r.json?.error?.message ?? ''), r.text);
job = await jobRow(a); ch = await chargeRow(a);
check('nothing changed', job.kind === 'turnover' && Number(job.amount) === 8000 && Number(ch.amount) === 8000 && ch.description === 'Basic clean', JSON.stringify({ job, ch }));
await db(`DELETE FROM owner_statements WHERE id = $1`, stId);

// 4. Not finished yet: an amount typed for Basic goes with the type, and the clean is priced as Deep when finished.
const b = await newClean('turnover');
r = await call('PATCH', `/api/housekeeping/tasks/${b}`, { amount: 9900 });
check('RM 99 typed on the Basic job', r.status === 200, r.text);
r = await call('PATCH', `/api/housekeeping/tasks/${b}`, { kind: 'deep_clean', title: 'Deep clean' });
check('changed to Deep before it is finished: no charge yet', r.status === 200 && r.json?.charge == null, r.text);
job = await jobRow(b);
check('the typed RM 99 is gone; the Deep item is kept', job.amount == null && job.cleaner_pay == null && job.service_item_id === itemOf.deep_clean, JSON.stringify(job));
d = await call('GET', `/api/housekeeping/tasks/${b}`);
check('the detail shows the Deep price, not a typed one', d.json?.cost?.amount === 13800 && d.json?.cost?.source !== 'job', JSON.stringify(d.json?.cost));
const finB = await finish(b);
check('finished: charged as Deep, RM 138', finB.json?.cost?.amount === 13800 && finB.json?.cost?.created === true, finB.text);

// 5. A cleaner switches the type in the field app before finishing.
const roster = await call('GET', '/api/housekeeping/cleaners?active=1');
let nurul = roster.json?.data?.find(c => c.userId === NURUL)?.id;
if (!nurul) nurul = (await call('POST', '/api/housekeeping/cleaners', { name: 'Nurul Huda', employmentType: 'internal', userId: NURUL })).json?.id;
const c = await newClean('deep_clean');
r = await call('POST', `/api/housekeeping/tasks/${c}/assign`, { cleanerIds: [nurul], force: true });
check('Deep clean given to Nurul', r.status < 300, r.text);
r = await call('PATCH', `/api/field/tasks/${c}/kind`, { kind: 'turnover' }, 'housekeeper');
check('Nurul switches it to Basic', r.status === 200 && r.json?.kind === 'turnover', r.text);
job = await jobRow(c);
check('the job is Basic with the Basic item', job.kind === 'turnover' && job.service_item_id === itemOf.turnover && job.amount == null, JSON.stringify(job));
const finC = await finish(c, 'housekeeper');
check('finished: charged as Basic, RM 80', finC.json?.cost?.amount === 8000 && finC.json?.cost?.created === true, finC.text);
r = await call('PATCH', `/api/field/tasks/${c}/kind`, { kind: 'deep_clean' }, 'housekeeper');
check('a cleaner cannot change a finished job', r.status === 409, r.text);

// 6. An external job keeps its own amount when its type changes.
const ext = await call('POST', '/api/housekeeping/tasks', { external: { address: 'Type change street' }, date: today, kind: 'turnover', amount: 12300 });
const e = ext.json?.id ?? ext.json?.task?.id;
check('external job added', !!e, ext.text);
r = await call('PATCH', `/api/housekeeping/tasks/${e}`, { kind: 'deep_clean', title: 'Deep clean' });
job = await jobRow(e);
check('the external job keeps RM 123', r.status === 200 && r.json?.charge == null && Number(job.amount) === 12300 && job.kind === 'deep_clean', JSON.stringify({ r: r.json, job }));

done();
