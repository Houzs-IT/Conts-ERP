// The phone's Report a problem, Done and Need outsource (step 5 of chew's task flow, migration 0465):
//   - Report a problem: "I'll do it" names a kind from the job list (not Pass key, not one only a contractor does) and the
//     job is the technician's at once; "Hand to the office" has no kind and waits for the office, keeping who handed it
//     over (his checking pays one Check a unit a day, stage 6);
//   - Need outsource ends his check and makes one job per kind of repair, waiting for the office to arrange a
//     contractor, each linked to the check and reported by him (so his photos go on it); only a kind that asks for it,
//     or a job with no kind (it becomes a Check item);
//   - Done names the kind of a job that has none, and the helper on a "Big item + helper" job (an in-house technician,
//     not himself);
//   - the phone's options carry the kinds and the helpers, never a price.
// Needs a fresh local database (scripts/dev-pglite.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55459/postgres API_BASE=http://localhost:8795 node scripts/api-checks/maintenance-phone-outcomes.mjs
import postgres from 'postgres';
import { call, check, done, cookieFor } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const BASE = process.env.API_BASE ?? 'http://localhost:8788';
// PGlite serves one connection at a time: open and close one per query.
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const row = async id => (await db(`SELECT state, title, category, urgency, job_type, vendor_name, assignee_kind, assignee_user_id, technician_id, task_type_id,
  office_reason, handed_over_by, from_issue_id, helper_technician_id, reported_by, started_at, ended_at FROM maintenance_issues WHERE id = $1`, id))[0];
const err = r => r.json?.error ?? {};
const HAFIZ = '11111111-1111-4111-8111-000000000006';
const TECH = 'technician';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const photo = async (id, kind = 'after', role = TECH) => {
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'shot.png');
  form.append('kind', kind);
  return (await fetch(`${BASE}/api/maintenance/issues/${id}/photos`, { method: 'POST', headers: { cookie: cookieFor(role) }, body: form })).status;
};
const report = (body, role = TECH) => call('POST', '/api/maintenance/issues', { unitId: unit.id, ...body }, role);

// 0. The job list, a unit, Hafiz on the technician list, an in-house helper and a contractor.
let r = await call('GET', '/api/maintenance/task-types');
const kinds = Object.fromEntries((r.json?.types ?? []).map(t => [t.code, t]));
check('the job list is ready', r.status === 200 && !!kinds.check_item && !!kinds.defect_check && !!kinds.big_item_helper && !!kinds.pest_control && !!kinds.pass_key, r.text.slice(0, 200));
const [unit] = await db(`SELECT id FROM units ORDER BY id LIMIT 1`);
await db(`INSERT INTO technicians (id, full_name, employment_type, user_id, is_active, created_at, updated_at)
  VALUES ('tn-phone-hafiz', 'Hafiz Rahman', 'internal', $1, 1, now()::text, now()::text) ON CONFLICT DO NOTHING`, HAFIZ);
await db(`INSERT INTO technicians (id, full_name, employment_type, is_active, created_at, updated_at)
  VALUES ('tn-phone-helper', 'Ah Seng', 'internal', 1, now()::text, now()::text) ON CONFLICT DO NOTHING`);
await db(`INSERT INTO technicians (id, full_name, employment_type, is_active, created_at, updated_at)
  VALUES ('tn-phone-contractor', 'Klang Plumbing Works', 'outsourced', 1, now()::text, now()::text) ON CONFLICT DO NOTHING`);
const [hafizRow] = await db(`SELECT id FROM technicians WHERE user_id = $1 ORDER BY is_active DESC, created_at LIMIT 1`, HAFIZ);

// 1. The phone's options: the kinds he may name (no Pass key, nothing only a contractor does), no price, and his helpers.
r = await call('GET', '/api/field/repair-options', undefined, TECH);
const codes = (r.json?.kinds ?? []).map(k => k.code);
check('the phone is ready for the new outcomes', r.status === 200 && r.json?.ready === true, r.text.slice(0, 200));
check('it offers Check item, Defect check and Big item + helper', ['check_item', 'defect_check', 'big_item_helper'].every(c => codes.includes(c)), JSON.stringify(codes));
check('not Pass key, nor Pest control (only a contractor does it)', !codes.includes('pass_key') && !codes.includes('pest_control'), JSON.stringify(codes));
check('and never a price', !/deptCharge|techPay|price|sen/i.test(JSON.stringify(r.json?.kinds ?? [])), JSON.stringify(r.json?.kinds?.[0]));
const helperNames = (r.json?.helpers ?? []).map(h => h.name);
check('his helpers: in-house technicians, not himself, not a contractor', helperNames.includes('Ah Seng') && !helperNames.includes('Hafiz Rahman') && !helperNames.includes('Klang Plumbing Works'), JSON.stringify(helperNames));

// 2. "I'll do it".
r = await report({ mine: true });
check('"I\'ll do it" needs a job from the list', r.status === 422 && !!err(r).fields?.taskTypeId, r.text);
r = await report({ mine: true, taskTypeId: kinds.pest_control.id, ...(kinds.pest_control.needsFreeText ? { title: 'Ants' } : {}) });
check('not one only a contractor does', r.status === 422 && /done by a contractor/.test(err(r).message ?? ''), r.text);
r = await report({ mine: true, taskTypeId: kinds.check_item.id });
check('a Check item asks what to check', r.status === 422 && !!err(r).fields?.checkTarget, r.text);
r = await report({ mine: true, handToOffice: true, taskTypeId: kinds.check_item.id, checkTarget: 'plumbing' });
check('not both ways at once', r.status === 422 && !!err(r).fields?.mine, r.text);
r = await report({ mine: false, title: 'x', category: 'other' });
check('nor "mine: false"', r.status === 422 && !!err(r).fields?.mine, r.text);
r = await report({ mine: true, taskTypeId: kinds.check_item.id, checkTarget: 'plumbing' }, 'housekeeper');
check('a cleaner cannot', r.status === 403, r.text);
r = await report({ mine: true, taskTypeId: kinds.check_item.id, checkTarget: 'plumbing' }, 'management');
check('nor the office (it assigns instead)', r.status === 403, r.text);
r = await report({ mine: true, taskTypeId: kinds.check_item.id, checkTarget: 'plumbing' });
const checkId = r.json?.id;
let j = await row(checkId);
check('a Check item: Plumbing is his at once', r.status === 201 && j?.state === 'assigned' && j?.vendor_name === 'Hafiz Rahman' && j?.assignee_kind === 'in_house'
  && j?.assignee_user_id === HAFIZ && j?.technician_id === hafizRow.id && j?.task_type_id === kinds.check_item.id && j?.title === 'Check item: Plumbing'
  && j?.category === 'plumbing' && !j?.office_reason && !j?.handed_over_by, `${r.text} ${JSON.stringify(j)}`);
let mineList = await call('GET', '/api/field/repairs', undefined, TECH);
const onPhone = (mineList.json?.mine ?? []).find(x => x.id === checkId);
check('on his phone with its kind', !!onPhone && onPhone.kind?.id === kinds.check_item.id && onPhone.kind?.asksOutsource === true && !(mineList.json?.open ?? []).some(x => x.id === checkId), JSON.stringify(onPhone));

// 3. "Hand to the office".
r = await report({ handToOffice: true, title: 'Ceiling stain in the bathroom', category: 'plumbing', taskTypeId: kinds.defect_check.id });
check('a problem handed over has no job from the list', r.status === 422 && !!err(r).fields?.taskTypeId, r.text);
r = await report({ handToOffice: true, title: 'Ceiling stain in the bathroom', category: 'plumbing', urgency: 'normal' });
const handedId = r.json?.id;
j = await row(handedId);
check('it waits for the office, keeping who handed it over', r.status === 201 && j?.state === 'open' && j?.office_reason === 'hand_over' && j?.handed_over_by === HAFIZ && !j?.vendor_name, `${r.text} ${JSON.stringify(j)}`);
mineList = await call('GET', '/api/field/repairs', undefined, TECH);
check('no technician sees it to pick up', ![...(mineList.json?.open ?? []), ...(mineList.json?.mine ?? [])].some(x => x.id === handedId));
let office = (await call('GET', '/api/maintenance/issues')).json?.data ?? [];
let o = office.find(x => x.id === handedId);
check('the office sees who handed it over', o?.officeReason === 'hand_over' && o?.handedOverBy === 'Hafiz Rahman', JSON.stringify(o));
r = await call('PATCH', `/api/maintenance/issues/${handedId}`, { taskTypeId: kinds.defect_check.id });
j = await row(handedId);
check('made a job: no longer waiting, still handed over by him', r.status === 200 && !j?.office_reason && j?.handed_over_by === HAFIZ, `${r.text} ${JSON.stringify(j)}`);

// 4. Need outsource on his Check item.
r = await call('POST', `/api/maintenance/issues/${checkId}/need-outsource`, { categories: ['plumbing'], title: 'Pipe leaking' }, TECH);
check('not before it is started', r.status === 409 && /Start the job/.test(err(r).message ?? ''), r.text);
r = await call('POST', `/api/maintenance/issues/${checkId}/start`, {}, TECH);
check('(started)', r.status === 200, r.text);
r = await call('POST', `/api/maintenance/issues/${checkId}/need-outsource`, { categories: [], title: 'Pipe leaking' }, TECH);
check('it needs a kind of repair', r.status === 422 && !!err(r).fields?.categories, r.text);
r = await call('POST', `/api/maintenance/issues/${checkId}/need-outsource`, { categories: ['roofing'], title: 'Pipe leaking' }, TECH);
check('one of the repair categories', r.status === 422 && !!err(r).fields?.categories, r.text);
r = await call('POST', `/api/maintenance/issues/${checkId}/need-outsource`, { categories: ['plumbing'], title: '  ' }, TECH);
check('and what is wrong', r.status === 422 && !!err(r).fields?.title, r.text);
r = await call('POST', `/api/maintenance/issues/${checkId}/need-outsource`, { categories: ['plumbing'], title: 'Pipe leaking' }, 'management');
check('only the technician, from the phone', r.status === 403, r.text);
r = await call('POST', `/api/maintenance/issues/${checkId}/need-outsource`, { categories: ['plumbing'], title: 'Pipe leaking' }, 'housekeeper');
check('not a cleaner', r.status === 403, r.text);
r = await call('POST', `/api/maintenance/issues/${checkId}/need-outsource`,
  { categories: ['plumbing', 'electrical', 'plumbing'], title: 'Pipe leaking onto the socket', detail: 'Under the sink', urgency: 'urgent' }, TECH);
const newIds = r.json?.ids ?? [];
j = await row(checkId);
check('his check ends', r.status === 201 && newIds.length === 2 && !!j?.ended_at && j?.state !== 'resolved', `${r.text} ${JSON.stringify(j)}`);
const made = await Promise.all(newIds.map(row));
check('one job per kind of repair, waiting for a contractor, from his check', made.map(m => m?.category).sort().join() === 'electrical,plumbing'
  && made.every(m => m?.office_reason === 'need_outsource' && m?.from_issue_id === checkId && m?.reported_by === HAFIZ && m?.state === 'open'
    && m?.urgency === 'urgent' && m?.job_type === 'urgent' && m?.title === 'Pipe leaking onto the socket' && !m?.vendor_name), JSON.stringify(made));
r = await call('POST', `/api/maintenance/issues/${checkId}/need-outsource`, { categories: ['aircon'], title: 'Again' }, TECH);
const linked = await db(`SELECT count(*)::int AS n FROM maintenance_issues WHERE from_issue_id = $1`, checkId);
check('a second tap makes no more jobs', r.status === 409 && linked[0].n === 2, `${r.text} ${linked[0].n}`);
check('his photos of the problem go on each new job', (await photo(newIds[0], 'before')) === 201 && (await photo(newIds[1], 'before')) === 201);
office = (await call('GET', '/api/maintenance/issues')).json?.data ?? [];
o = office.find(x => x.id === newIds[0]);
check('the office sees the check it came from', o?.officeReason === 'need_outsource' && o?.fromIssue?.id === checkId && o?.fromIssue?.title === 'Check item: Plumbing'
  && o?.fromIssue?.by === 'Hafiz Rahman', JSON.stringify(o?.fromIssue));
const sheet = await call('GET', `/api/field/repairs/${checkId}`, undefined, TECH);
check('his phone keeps what he sent as the finishing note', (sheet.json?.notes ?? []).some(n => n.done && n.note === 'Pipe leaking onto the socket'), JSON.stringify(sheet.json?.notes));

// 5. Done on a "Big item + helper" job names who helped; it has no Need outsource.
r = await report({ mine: true, taskTypeId: kinds.big_item_helper.id, ...(kinds.big_item_helper.needsFreeText ? { title: 'Move the wardrobe' } : {}) });
const bigId = r.json?.id;
check('(a Big item + helper job of his)', r.status === 201, r.text);
await call('POST', `/api/maintenance/issues/${bigId}/start`, {}, TECH);
r = await call('POST', `/api/maintenance/issues/${bigId}/need-outsource`, { categories: ['furniture'], title: 'Broken hinge' }, TECH);
check('a kind without Need outsource refuses it', r.status === 409 && /has no Need outsource/.test(err(r).message ?? ''), r.text);
check('(an After photo)', (await photo(bigId)) === 201);
r = await call('POST', `/api/maintenance/issues/${bigId}/end`, {}, TECH);
check('Done asks who helped', r.status === 422 && !!err(r).fields?.helperTechnicianId, r.text);
r = await call('POST', `/api/maintenance/issues/${bigId}/end`, { helperTechnicianId: hafizRow.id }, TECH);
check('not himself', r.status === 422 && !!err(r).fields?.helperTechnicianId, r.text);
r = await call('POST', `/api/maintenance/issues/${bigId}/end`, { helperTechnicianId: 'tn-phone-contractor' }, TECH);
check('not a contractor', r.status === 422 && !!err(r).fields?.helperTechnicianId, r.text);
r = await call('POST', `/api/maintenance/issues/${bigId}/end`, { helperTechnicianId: 'tn-phone-helper', note: 'Wardrobe moved to bedroom 2' }, TECH);
j = await row(bigId);
check('Done with Ah Seng: he is kept as the helper', r.status === 200 && !!j?.ended_at && j?.helper_technician_id === 'tn-phone-helper', `${r.text} ${JSON.stringify(j)}`);
office = (await call('GET', '/api/maintenance/issues')).json?.data ?? [];
check('the office sees who helped', office.find(x => x.id === bigId)?.helperName === 'Ah Seng');

// 6. A job with no kind (added before the job list) gets one at Done, or becomes a Check item at Need outsource.
const oldJob = async title => {
  const res = await call('POST', '/api/maintenance/issues', { unitId: unit.id, title, category: 'aircon', urgency: 'normal', assigneeName: 'Hafiz Rahman' });
  await call('POST', `/api/maintenance/issues/${res.json?.id}/start`, {}, TECH);
  return res.json?.id;
};
const oldId = await oldJob('Aircon not cooling');
check('(an old job with no kind, his, started)', !!oldId && !(await row(oldId))?.task_type_id && !!(await row(oldId))?.started_at);
check('(an After photo)', (await photo(oldId)) === 201);
r = await call('POST', `/api/maintenance/issues/${oldId}/end`, {}, TECH);
check('Done asks what the job was', r.status === 422 && !!err(r).fields?.taskTypeId, r.text);
r = await call('POST', `/api/maintenance/issues/${oldId}/end`, { taskTypeId: kinds.pest_control.id }, TECH);
check('not a kind only a contractor does', r.status === 422 && !!err(r).fields?.taskTypeId, r.text);
r = await call('POST', `/api/maintenance/issues/${oldId}/end`, { taskTypeId: kinds.pass_key.id }, TECH);
check('nor Pass key', r.status === 422 && !!err(r).fields?.taskTypeId, r.text);
r = await call('POST', `/api/maintenance/issues/${oldId}/end`, { taskTypeId: kinds.defect_check.id }, TECH);
j = await row(oldId);
check('Done as a Defect check: the kind is kept, the title as it was', r.status === 200 && j?.task_type_id === kinds.defect_check.id && j?.title === 'Aircon not cooling', `${r.text} ${JSON.stringify(j)}`);
const oldOutId = await oldJob('Water heater');
r = await call('POST', `/api/maintenance/issues/${oldOutId}/need-outsource`, { categories: ['appliance'], title: 'Heater element burnt' }, TECH);
j = await row(oldOutId);
check('Need outsource on a job with no kind: it becomes a Check item', r.status === 201 && j?.task_type_id === kinds.check_item.id && !!j?.ended_at, `${r.text} ${JSON.stringify(j)}`);

// 7. The office ending a job (or a cleaner on the phone) is unchanged: no kind or helper asked.
const deskId = (await call('POST', '/api/maintenance/issues', { unitId: unit.id, title: 'Door hinge', category: 'furniture', urgency: 'normal', assigneeName: 'Hafiz Rahman' })).json?.id;
await call('POST', `/api/maintenance/issues/${deskId}/start`, {});
r = await call('POST', `/api/maintenance/issues/${deskId}/end`, {});
check('the office ends a job with no kind as before', r.status === 200 && !(await row(deskId))?.task_type_id, r.text);

done();
