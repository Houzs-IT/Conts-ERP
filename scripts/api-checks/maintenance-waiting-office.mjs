// Waiting for office (migration 0462; step 3 of chew's task flow, 9 Dec 2026, "开始"):
//   - damage reported from a clean (the cleaner's phone, or the office's Cleaning page with nobody named) waits for the
//     office: it is not offered to the technicians (their list, the job's page, picking it up, its photos), it cannot
//     be started or closed as a job, the approval rules leave it alone, and the office is told;
//   - the office makes it a job from the job list (the kind sets the title, the report's words move to the notes; with
//     nobody named every technician sees it), or names who does it, or closes it with No job needed (finished, no cost,
//     kept with its reason; Reopen puts it back);
//   - a job only a contractor does (Pest control) with none named waits too;
//   - the menu's Maintenance count is what waits for the office, the same as the Maintenance screen's tab.
// Needs a fresh local database (scripts/dev-pglite.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55459/postgres API_BASE=http://localhost:8795 node scripts/api-checks/maintenance-waiting-office.mjs
import postgres from 'postgres';
import { call, check, done, cookieFor } from './harness.mjs';
import { onOfficeTab } from '../../src/lib/maintenanceOrder.ts';

const BASE = process.env.API_BASE ?? 'http://localhost:8788';
const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
// PGlite serves one connection at a time: open and close one per query.
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
async function photo(jobId) {
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'damage.png');
  const r = await fetch(`${BASE}/api/maintenance/issues/${jobId}/photos`, { method: 'POST', headers: { cookie: cookieFor('management') }, body: form });
  return (await r.json().catch(() => null))?.documentId ?? null;
}
const download = async (docId, role) => (await fetch(`${BASE}/api/documents/${docId}/download`, { headers: { cookie: cookieFor(role) }, redirect: 'manual' })).status;
const row = async id => (await db(`SELECT title, detail, category, state, task_type_id, vendor_name, assignee_kind, owner_approval_required, office_reason, final_amount, resolved_at FROM maintenance_issues WHERE id = $1`, id))[0] ?? null;
const err = r => r.json?.error ?? {};
const listed = async () => (await call('GET', '/api/maintenance/issues')).json?.data ?? [];
const pool = async () => (await call('GET', '/api/field/repairs', undefined, 'technician')).json?.open ?? [];

// 0. A clean of the demo cleaner's, the kinds on the job list, a technician and a contractor.
const NURUL = '11111111-1111-4111-8111-000000000005', HAFIZ = '11111111-1111-4111-8111-000000000006';
let [clean] = await db(`SELECT id, unit_id FROM tasks WHERE assignee_id = $1 ORDER BY id LIMIT 1`, NURUL);
if (!clean) {
  const [u] = await db(`SELECT id FROM units ORDER BY id LIMIT 1`);
  [clean] = await db(`INSERT INTO tasks (id, unit_id, kind, title, state, assignee_id, created_at, updated_at) VALUES ('tk-waiting-office', $1, 'turnover', 'Turnover clean', 'in_progress', $2, now()::text, now()::text)
    ON CONFLICT (id) DO UPDATE SET assignee_id = excluded.assignee_id RETURNING id, unit_id`, u.id, NURUL);
}
check('the demo cleaner has a clean to report from', !!clean?.id, JSON.stringify(clean));
let r = await call('GET', '/api/maintenance/task-types');
const kinds = Object.fromEntries((r.json?.types ?? []).map(t => [t.code, t]));
check('the job list is ready', r.status === 200 && r.json?.jobsReady === true && !!kinds.check_item && !!kinds.pest_control, r.text.slice(0, 200));
await db(`INSERT INTO technicians (id, full_name, employment_type, user_id, is_active, created_at, updated_at)
  VALUES ('tn-add-job-hafiz', 'Hafiz Rahman', 'internal', $1, 1, now()::text, now()::text) ON CONFLICT DO NOTHING`, HAFIZ);
await db(`INSERT INTO technicians (id, full_name, employment_type, is_active, created_at, updated_at)
  VALUES ('tn-add-job-pest', 'Klang Valley Pest Co', 'outsourced', 1, now()::text, now()::text) ON CONFLICT DO NOTHING`);
const techs = (await call('GET', '/api/maintenance/technicians')).json?.data ?? [];
const inHouse = techs.find(t => t.kind === 'in_house' && t.userId === HAFIZ)?.name;
const contractor = techs.find(t => t.kind === 'contractor' && t.name === 'Klang Valley Pest Co')?.name;
check('(an in-house technician and a contractor)', !!inHouse && !!contractor, JSON.stringify(techs.slice(0, 4)));
// The cleaner's phone sends this (ReportDamageModal from a clean).
const report = (title, extra = {}, role = 'housekeeper') => call('POST', '/api/maintenance/issues',
  { unitId: clean.unit_id, title, category: 'plumbing', urgency: 'urgent', reportSource: 'cleaner', sourceTaskId: clean.id, source: 'web', ...extra }, role);

// 1. A cleaner's damage report waits for the office.
r = await report('Basin tap leaking under the sink');
const leakId = r.json?.id;
let j = await row(leakId);
check('a damage report from a clean is saved open, nobody on it', r.status === 201 && r.json?.state === 'open' && !j?.vendor_name, r.text);
check('it waits for the office', j?.office_reason === 'damage_report', JSON.stringify(j));
let jobs = await listed();
check('the office list says why it waits', jobs.find(x => x.id === leakId)?.officeReason === 'damage_report', JSON.stringify(jobs.find(x => x.id === leakId) ?? null).slice(0, 300));
check('the technicians are not offered it', !(await pool()).some(x => x.id === leakId));
r = await call('GET', `/api/field/repairs/${leakId}`, undefined, 'technician');
check('nor can they open it', r.status === 403, `${r.status} ${r.text.slice(0, 160)}`);
r = await call('POST', `/api/field/repairs/${leakId}/pick`, {}, 'technician');
check('nor pick it up', r.status === 409 && !(await row(leakId))?.vendor_name, r.text);
const leakPhoto = await photo(leakId);
check('nor see its photos', !!leakPhoto && await download(leakPhoto, 'technician') === 404, String(leakPhoto));
check('(the office sees them)', !!leakPhoto && [200, 302].includes(await download(leakPhoto, 'management')), String(leakPhoto));
r = await call('POST', `/api/maintenance/issues/${leakId}/start`, {});
check('it cannot be started: it is not a job yet', r.status === 409 && /waiting for the office/.test(err(r).message ?? ''), r.text);
r = await call('POST', `/api/maintenance/issues/${leakId}/complete`, { finalAmount: 0 });
check('nor closed as a job', r.status === 409 && (await row(leakId))?.state === 'open', r.text);
const told = await db(`SELECT title FROM user_notifications WHERE dedupe_key = $1`, `repair-office-${leakId}`);
const reported = await db(`SELECT 1 FROM user_notifications WHERE dedupe_key = $1`, `repair-reported-${leakId}`);
check('the office is told it waits for them', told.length > 0 && /^Damage report waiting for the office: /.test(told[0].title) && reported.length === 0, JSON.stringify({ told, reported: reported.length }));

// 2. The menu's count and the screen's tab agree.
jobs = await listed();
let nav = (await call('GET', '/api/nav/badges')).json;
check('the menu counts what waits for the office', nav?.maintenance === jobs.filter(onOfficeTab).length && nav.maintenance >= 1, JSON.stringify({ badge: nav?.maintenance, tab: jobs.filter(onOfficeTab).length }));
check('and the bell lists it', nav?.alerts?.some(a => a.key === 'maintenance_office' && a.count === nav.maintenance && a.target === '/operations/maintenance?tab=office'), JSON.stringify(nav?.alerts ?? null).slice(0, 300));
r = await call('GET', '/api/maintenance/issues?view=open&limit=50');
check('the first view counts it too, and keeps it off Open', r.json?.summary?.office === nav.maintenance && !r.json?.data?.some(x => x.id === leakId), JSON.stringify(r.json?.summary ?? r.text));
r = await call('GET', '/api/nav/badges', undefined, 'technician');
check('a technician has no menu count', r.status === 403 || r.json?.maintenance === 0, r.text.slice(0, 160));

// 3. Make it a job from the job list.
r = await call('PATCH', `/api/maintenance/issues/${leakId}`, { taskTypeId: kinds.check_item.id });
check('Check item asks what to check', r.status === 422 && err(r).fields?.checkTarget === 'Pick what to check.' && (await row(leakId))?.office_reason === 'damage_report', r.text);
r = await call('PATCH', `/api/maintenance/issues/${leakId}`, { taskTypeId: kinds.pass_key.id });
check('it does not become a Pass key job', r.status === 422 && (await row(leakId))?.task_type_id === null, r.text);
r = await call('PATCH', `/api/maintenance/issues/${leakId}`, { taskTypeId: 'mtt-no-such-kind' });
check('an unknown kind is refused', r.status === 422 && !!err(r).fields?.taskTypeId, r.text);
r = await call('PATCH', `/api/maintenance/issues/${leakId}`, { taskTypeId: kinds.check_item.id, checkTarget: 'plumbing', jobType: 'normal', title: 'ignored' });
j = await row(leakId);
check('made a job: Check item: Plumbing, Normal', r.status === 200 && j?.task_type_id === kinds.check_item.id && j?.title === 'Check item: Plumbing' && j?.category === 'plumbing', r.text + JSON.stringify(j));
check('the report\'s words move to its notes', j?.detail?.startsWith('Basin tap leaking under the sink'), JSON.stringify(j?.detail));
check('it no longer waits: every technician sees it', j?.office_reason === null && j?.state === 'open' && (await pool()).some(x => x.id === leakId), JSON.stringify(j));
check('(and its photos)', await download(leakPhoto, 'technician') === 200);
r = await call('GET', `/api/audit?entityTable=maintenance_issues&entityId=${leakId}&pageSize=100`);
const made = (r.json?.data ?? []).find(e => e.action === 'maintenance.edit' && e.after?.taskType === 'Check item');
check('History shows the job it became and that it stopped waiting', made?.before?.officeReason === 'damage_report' && made?.after?.officeReason === null, JSON.stringify(made ?? r.text).slice(0, 300));
r = await call('PATCH', `/api/maintenance/issues/${leakId}`, { taskTypeId: kinds.other.id });
check('Other (type it) asks for the job in words', r.status === 422 && err(r).fields?.title === 'Say what the job is.', r.text);
r = await call('PATCH', `/api/maintenance/issues/${leakId}`, { taskTypeId: kinds.other.id, title: 'Replace the basin tap' });
j = await row(leakId);
check('a job\'s kind can change: Other takes the words', r.status === 200 && j?.title === 'Replace the basin tap' && j?.category === 'other' && j?.detail?.includes('Check item: Plumbing'), JSON.stringify(j));

// 4. Naming who does it sorts a report too.
r = await report('Bathroom light flickering');
const lightId = r.json?.id;
r = await call('PATCH', `/api/maintenance/issues/${lightId}`, { assigneeName: inHouse });
j = await row(lightId);
check('a report given to a technician no longer waits', r.status === 200 && j?.office_reason === null && j?.state === 'assigned' && j?.vendor_name === inHouse && j?.task_type_id === null, JSON.stringify(j));
r = await report('Kitchen cabinet hinge loose', { assigneeName: contractor }, 'management');
j = await row(r.json?.id);
check('a damage report the office names someone for never waits', r.status === 201 && j?.office_reason === null && j?.state === 'assigned', r.text + JSON.stringify(j));
r = await report('Wardrobe door off its track', {}, 'management');
check('one from the Cleaning page with nobody named does', r.status === 201 && (await row(r.json?.id))?.office_reason === 'damage_report', r.text);

// 5. Only a contractor: a report made a Pest control job waits for its contractor.
r = await report('Cockroaches in the kitchen');
const pestId = r.json?.id;
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { taskTypeId: kinds.pest_control.id });
j = await row(pestId);
jobs = await listed();
check('made Pest control with nobody named, it waits for a contractor', r.status === 200 && j?.office_reason === null && jobs.find(x => x.id === pestId)?.contractorOnly === true && onOfficeTab(jobs.find(x => x.id === pestId)), JSON.stringify(j));
check('(and is not offered to the technicians)', !(await pool()).some(x => x.id === pestId));
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { assigneeName: contractor });
jobs = await listed();
check('a contractor named, it no longer waits', r.status === 200 && !onOfficeTab(jobs.find(x => x.id === pestId)), r.text);
r = await call('PATCH', `/api/maintenance/issues/${lightId}`, { taskTypeId: kinds.pest_control.id });
check('a job a technician has cannot become Pest control', r.status === 422 && /straight to a contractor/.test(err(r).fields?.taskTypeId ?? '') && (await row(lightId))?.task_type_id === null, r.text);

// 6. No job needed.
r = await report('Small scratch on the dining table');
const scratchId = r.json?.id;
r = await call('POST', `/api/maintenance/issues/${scratchId}/no-job`, {}, 'technician');
check('a technician cannot close a report', r.status === 403, r.text);
r = await call('POST', `/api/maintenance/issues/${scratchId}/no-job`, {}, 'housekeeper');
check('nor a cleaner', r.status === 403, r.text);
r = await call('POST', `/api/maintenance/issues/${scratchId}/no-job`, {}, 'operations_manager');
j = await row(scratchId);
check('the office closes it with no job: finished, no cost, its reason kept', r.status === 200 && j?.state === 'resolved' && !!j?.resolved_at && j?.final_amount === null && j?.office_reason === 'damage_report', r.text + JSON.stringify(j));
check('no cost on the unit', (await db(`SELECT 1 FROM expenses WHERE maintenance_id = $1`, scratchId)).length === 0);
jobs = await listed();
check('it leaves the office\'s list and stays under History', !onOfficeTab(jobs.find(x => x.id === scratchId)) && jobs.find(x => x.id === scratchId)?.officeReason === 'damage_report', JSON.stringify(jobs.find(x => x.id === scratchId) ?? null).slice(0, 200));
r = await call('POST', `/api/maintenance/issues/${scratchId}/no-job`, {});
check('closing it again says it is closed', r.status === 409, r.text);
r = await call('GET', `/api/audit?entityTable=maintenance_issues&entityId=${scratchId}&pageSize=100`);
check('History says no job was needed', (r.json?.data ?? []).some(e => e.action === 'maintenance.no_job'), r.text.slice(0, 200));
r = await call('PATCH', `/api/maintenance/issues/${scratchId}`, { state: 'reopened' });
jobs = await listed();
check('Reopen puts it back on the office\'s list', r.status === 200 && onOfficeTab(jobs.find(x => x.id === scratchId)), r.text);
r = await call('POST', `/api/maintenance/issues/${leakId}/no-job`, {});
check('a job (not a report) is not closed with no job', r.status === 409 && (await row(leakId))?.state === 'open', r.text);
r = await call('POST', '/api/maintenance/issues/no-such-job/no-job', {});
check('a job that does not exist', r.status === 404, r.text);

// 7. The approval rules wait until the office has made the report a job.
const [saved] = await db(`SELECT value FROM settings WHERE key = 'maintenance.approvalRules'`);
await db(`INSERT INTO settings (key, value, updated_at) VALUES ('maintenance.approvalRules', $1, now()::text)
  ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, JSON.stringify({ plumbing: { mode: 'always' }, other: { mode: 'always' } }));
r = await report('Shower drain blocked');
const drainId = r.json?.id;
check('a report is not held for the owner while it waits', r.status === 201 && r.json?.state === 'open' && r.json?.ownerApprovalRequired === false, r.text);
r = await call('PATCH', `/api/maintenance/issues/${drainId}`, { category: 'other', severity: 'major' });
check('nor when the office edits it', r.status === 200 && (await row(drainId))?.state === 'open' && (await row(drainId))?.office_reason === 'damage_report', r.text);
r = await call('POST', '/api/maintenance/issues', { unitId: clean.unit_id, title: 'A repair, for comparison', category: 'plumbing' });
check('(an office repair of the category is held as before)', r.status === 201 && r.json?.state === 'waiting', r.text);
if (saved) await db(`UPDATE settings SET value = $1 WHERE key = 'maintenance.approvalRules'`, saved.value);
else await db(`DELETE FROM settings WHERE key = 'maintenance.approvalRules'`);

// 8. Unchanged: a technician's own report and an office job still go to the technicians.
r = await call('POST', '/api/maintenance/issues', { unitId: clean.unit_id, title: 'Door closer loose', category: 'furniture' }, 'technician');
check('a technician\'s report does not wait for the office (a later step)', r.status === 201 && (await row(r.json?.id))?.office_reason === null, r.text);
r = await call('POST', '/api/maintenance/issues', { unitId: clean.unit_id, taskTypeId: kinds.duplicate_key.id });
check('nor does a job the office adds', r.status === 201 && (await row(r.json?.id))?.office_reason === null && (await pool()).some(x => x.id === r.json?.id), r.text);

jobs = await listed();
nav = (await call('GET', '/api/nav/badges')).json;
check('the menu and the tab still agree', nav?.maintenance === jobs.filter(onOfficeTab).length, JSON.stringify({ badge: nav?.maintenance, tab: jobs.filter(onOfficeTab).length }));

done();
