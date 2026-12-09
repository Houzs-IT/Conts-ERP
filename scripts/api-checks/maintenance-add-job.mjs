// Add maintenance job from the job list (migration 0461; step 2 of chew's task flow, 9 Dec 2026, "开始"):
//   - the office adds a job from a kind on Maintenance > Job list: the kind sets the title and category; Check item asks
//     what to check (a repair category, kept as the job's category); Other (type it) takes the office's words;
//   - Pass key keeps its own form, a retired or unknown kind is refused, and a job from the list has no items, quote or
//     owner approval: the approval rules are about a repair's cost, so they do not hold it for the owner;
//   - with nobody named every technician sees it, and the first to pick it up gets it;
//   - Pest control goes straight to a contractor: a contractor or nobody, never an in-house technician, and never offered
//     to the technicians (their list, the job's page, picking it up, its photos);
//   - a technician cannot add one; a job from the list may turn Urgent but not into a Pass key job; its kind is in the
//     job's History by name, and on the office's list by id.
// Needs a fresh local database (scripts/dev-pglite.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55459/postgres API_BASE=http://localhost:8795 node scripts/api-checks/maintenance-add-job.mjs
import postgres from 'postgres';
import { call, check, done, cookieFor } from './harness.mjs';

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
  form.append('file', new Blob([png], { type: 'image/png' }), 'problem.png');
  const r = await fetch(`${BASE}/api/maintenance/issues/${jobId}/photos`, { method: 'POST', headers: { cookie: cookieFor('management') }, body: form });
  return (await r.json().catch(() => null))?.documentId ?? null;
}
const download = async (docId, role) => (await fetch(`${BASE}/api/documents/${docId}/download`, { headers: { cookie: cookieFor(role) }, redirect: 'manual' })).status;
const row = async id => (await db(`SELECT title, category, state, task_type_id, vendor_name, assignee_kind, owner_approval_required, job_type FROM maintenance_issues WHERE id = $1`, id))[0] ?? null;
const err = r => r.json?.error ?? {};

// 0. The list says jobs can be added from it.
let r = await call('GET', '/api/maintenance/task-types');
check('the job list is ready to add jobs from', r.status === 200 && r.json?.ready === true && r.json?.jobsReady === true, r.text);
const kinds = Object.fromEntries((r.json?.types ?? []).map(t => [t.code, t]));
const [unit] = await db(`SELECT id FROM units ORDER BY id LIMIT 1`);
const add = (body, role = 'management') => call('POST', '/api/maintenance/issues', { unitId: unit.id, ...body }, role);
// The technician list is filled from the users when its migration runs (0144), before the demo users exist: add the
// demo technician (in-house, with the app) and a contractor.
const HAFIZ = '11111111-1111-4111-8111-000000000006';
await db(`INSERT INTO technicians (id, full_name, employment_type, user_id, is_active, created_at, updated_at)
  VALUES ('tn-add-job-hafiz', 'Hafiz Rahman', 'internal', $1, 1, now()::text, now()::text) ON CONFLICT DO NOTHING`, HAFIZ);
await db(`INSERT INTO technicians (id, full_name, employment_type, is_active, created_at, updated_at)
  VALUES ('tn-add-job-pest', 'Klang Valley Pest Co', 'outsourced', 1, now()::text, now()::text) ON CONFLICT DO NOTHING`);
const techs = (await call('GET', '/api/maintenance/technicians')).json?.data ?? [];
const inHouse = techs.find(t => t.kind === 'in_house' && t.userId === HAFIZ)?.name;
const contractor = techs.find(t => t.kind === 'contractor' && t.name === 'Klang Valley Pest Co')?.name;
check('the list has an in-house technician and a contractor', !!inHouse && !!contractor, JSON.stringify(techs.slice(0, 4)));

// 1. A job from a kind: its name, filed as Other, open to any technician.
r = await add({ taskTypeId: kinds.duplicate_key.id, detail: 'Key at the guard house' });
const dupId = r.json?.id;
let j = await row(dupId);
check('a job from the list is open, with nobody named', r.status === 201 && r.json?.state === 'open', r.text);
check('it takes the kind\'s name and files as Other, with its kind', j?.title === 'Duplicate key' && j?.category === 'other' && j?.task_type_id === kinds.duplicate_key.id && !j?.vendor_name, JSON.stringify(j));
r = await call('GET', '/api/maintenance/issues?state=open&limit=200');
check('the office list carries its kind', r.status === 200 && r.json?.data?.find(x => x.id === dupId)?.taskTypeId === kinds.duplicate_key.id, r.text.slice(0, 300));

// 2. Check item asks what to check; Other (type it) asks for the job in words.
r = await add({ taskTypeId: kinds.check_item.id });
check('Check item asks what to check', r.status === 422 && err(r).fields?.checkTarget === 'Pick what to check.', r.text);
r = await add({ taskTypeId: kinds.check_item.id, checkTarget: 'aircon', title: 'not this' });
j = await row(r.json?.id);
check('Check item: Aircon, filed under Aircon', r.status === 201 && j?.title === 'Check item: Aircon' && j?.category === 'aircon', r.text + JSON.stringify(j));
r = await add({ taskTypeId: kinds.other.id });
check('Other (type it) asks for the job in words', r.status === 422 && err(r).fields?.title === 'Say what the job is.', r.text);
r = await add({ taskTypeId: kinds.other.id, title: '  Collect   parcel from the guard house ', checkTarget: 'plumbing' });
j = await row(r.json?.id);
check('and takes them as its title', r.status === 201 && j?.title === 'Collect parcel from the guard house' && j?.category === 'other', r.text + JSON.stringify(j));

// 3. What a job from the list is not.
r = await add({ taskTypeId: kinds.pass_key.id });
check('Pass key keeps its own form', r.status === 422 && /its own form/.test(err(r).message ?? ''), r.text);
r = await add({ taskTypeId: 'mtt-no-such-kind' });
check('an unknown kind is refused', r.status === 422 && !!err(r).fields?.taskTypeId, r.text);
r = await add({ taskTypeId: 42 });
check('a kind that is not an id is refused', r.status === 422, r.text);
r = await call('PATCH', `/api/maintenance/task-types/${kinds.record_video.id}`, { active: false });
check('(Record video retired)', r.status === 200, r.text);
r = await add({ taskTypeId: kinds.record_video.id });
check('a retired kind is refused', r.status === 422 && /retired/.test(err(r).message ?? ''), r.text);
r = await call('PATCH', `/api/maintenance/task-types/${kinds.record_video.id}`, { active: true });
check('(Record video back)', r.status === 200, r.text);
for (const [what, extra] of [['no quote', { quotedAmount: 5000 }], ['no items', { items: [{ description: 'Lock', qty: 1, unitPrice: 10000 }] }], ['no contractor amount', { contractorAmount: 3000 }], ['no request for the owner\'s approval', { ownerApprovalRequired: true }]]) {
  r = await add({ taskTypeId: kinds.open_door.id, ...extra });
  check(`a job from the list takes ${what}`, r.status === 422, r.text);
}
r = await add({ taskTypeId: kinds.open_door.id, jobType: 'pass_key' });
check('nor is it a Pass key job', r.status === 422, r.text);
r = await add({ taskTypeId: kinds.open_door.id }, 'technician');
check('a technician cannot add a job from the list', r.status === 403, r.text);
r = await add({ taskTypeId: kinds.open_door.id }, 'housekeeper');
check('nor a cleaner', r.status === 403, r.text);

// 4. The owner approval rules are about a repair's cost: a job from the list is not held for the owner.
const [saved] = await db(`SELECT value FROM settings WHERE key = 'maintenance.approvalRules'`);
await db(`INSERT INTO settings (key, value, updated_at) VALUES ('maintenance.approvalRules', $1, now()::text)
  ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, JSON.stringify({ other: { mode: 'always' }, aircon: { mode: 'always' } }));
r = await add({ title: 'A repair, for comparison', category: 'other' });
check('(an ordinary repair of the category waits for the owner)', r.status === 201 && r.json?.state === 'waiting', r.text);
r = await add({ taskTypeId: kinds.open_door.id, jobType: 'urgent' });
const doorId = r.json?.id;
check('a job from the list does not', r.status === 201 && r.json?.state === 'open' && r.json?.ownerApprovalRequired === false && (await row(doorId))?.job_type === 'urgent', r.text);
r = await add({ taskTypeId: kinds.check_item.id, checkTarget: 'aircon' });
const checkId = r.json?.id;
check('nor does a Check item under a category the rules hold', r.status === 201 && r.json?.state === 'open', r.text);
r = await call('PATCH', `/api/maintenance/issues/${checkId}`, { category: 'other', severity: 'major' });
check('nor when it is edited', r.status === 200 && (await row(checkId))?.state === 'open', r.text);
if (saved) await db(`UPDATE settings SET value = $1 WHERE key = 'maintenance.approvalRules'`, saved.value);
else await db(`DELETE FROM settings WHERE key = 'maintenance.approvalRules'`);

// 5. Pest control goes straight to a contractor.
r = await add({ taskTypeId: kinds.pest_control.id, assigneeName: inHouse });
check('Pest control is not given to an in-house technician', r.status === 422 && /straight to a contractor/.test(err(r).fields?.assigneeName ?? ''), r.text);
r = await add({ taskTypeId: kinds.pest_control.id, assigneeName: contractor });
j = await row(r.json?.id);
check('it is given to a contractor', r.status === 201 && r.json?.state === 'assigned' && j?.assignee_kind === 'contractor' && j?.vendor_name === contractor, r.text + JSON.stringify(j));
r = await add({ taskTypeId: kinds.pest_control.id, assigneeName: `Bug Busters ${Date.now()}` });
check('or to a new contractor', r.status === 201 && (await row(r.json?.id))?.assignee_kind === 'contractor', r.text);
r = await add({ taskTypeId: kinds.pest_control.id });
const pestId = r.json?.id;
check('or to nobody: it stays with the office', r.status === 201 && r.json?.state === 'open', r.text);

const pool = await call('GET', '/api/field/repairs', undefined, 'technician');
check('a job from the list with nobody named is offered to the technicians', pool.status === 200 && pool.json?.open?.some(x => x.id === dupId), pool.text.slice(0, 300));
check('Pest control with nobody named is not', pool.status === 200 && !pool.json?.open?.some(x => x.id === pestId), pool.text.slice(0, 300));
r = await call('GET', `/api/field/repairs/${pestId}`, undefined, 'technician');
check('nor opened on the phone', r.status === 403, r.text.slice(0, 300));
r = await call('POST', `/api/field/repairs/${pestId}/pick`, {}, 'technician');
check('nor picked up', r.status === 409 && (await row(pestId))?.vendor_name === null, r.text);
const pestPhoto = await photo(pestId), dupPhoto = await photo(dupId);
check('nor are its photos', !!pestPhoto && await download(pestPhoto, 'technician') === 404, String(pestPhoto));
check('(the photos of a job to pick up are)', !!dupPhoto && await download(dupPhoto, 'technician') === 200, String(dupPhoto));
r = await call('GET', `/api/field/repairs/${dupId}`, undefined, 'technician');
check('a technician opens a job from the list before picking it up', r.status === 200 && r.json?.mayPick === true, r.text.slice(0, 300));
r = await call('POST', `/api/field/repairs/${dupId}/pick`, {}, 'technician');
check('the first to pick it up gets it', r.status === 200 && r.json?.state === 'assigned' && (await row(dupId))?.vendor_name === 'Hafiz Rahman', r.text);
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { assigneeName: inHouse });
check('the office cannot give Pest control to an in-house technician later either', r.status === 422 && /straight to a contractor/.test(err(r).message ?? '') && (await row(pestId))?.vendor_name === null, r.text);
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { assigneeName: contractor });
check('it names the contractor later', r.status === 200 && (await row(pestId))?.vendor_name === contractor, r.text);

// 6. Edits keep it the kind of job it is.
r = await call('PATCH', `/api/maintenance/issues/${doorId}`, { jobType: 'pass_key' });
check('a job from the list does not become a Pass key job', r.status === 422 && (await row(doorId))?.job_type === 'urgent', r.text);
r = await call('PATCH', `/api/maintenance/issues/${doorId}`, { jobType: 'normal' });
check('it turns Normal or Urgent', r.status === 200 && (await row(doorId))?.job_type === 'normal', r.text);

// 7. History names the kind.
r = await call('GET', `/api/audit?entityTable=maintenance_issues&entityId=${dupId}&pageSize=100`);
const created = (r.json?.data ?? []).find(e => e.action === 'maintenance.create');
check('the job\'s History says which job on the list it is', created?.after?.taskType === 'Duplicate key' && created?.after?.taskTypeId === kinds.duplicate_key.id, JSON.stringify(created ?? r.text).slice(0, 300));

// 8. A repair from the old form keeps working, with no kind.
r = await add({ title: 'Tap dripping', category: 'plumbing' });
check('a repair from the repair form is added as before, with no kind', r.status === 201 && (await row(r.json?.id))?.task_type_id === null, r.text);

done();
