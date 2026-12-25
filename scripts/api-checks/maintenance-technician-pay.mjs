// Technician pay (step 6 of chew's task flow, 9-10 Dec 2026; the rules are in src/lib/technicianPay.ts):
//   - GET /api/maintenance/technician-pay?month: each technician's jobs finished in the month (MYT) at the job list's
//     technician pay that day; every Pass key job pays the Pass key kind; a helper's job is split in two; problems handed
//     to the office pay one Check item per unit and day; a job with no kind or no pay is counted, not guessed; test
//     accounts on HR and contractors are left out; office only.
//   - PUT /api/maintenance/issues/:id/kind: the office names what a job was (the 108 repairs finished before the job list),
//     only the kind changes, and the job is then paid.
//   - The phone's helpers leave out test accounts.
//   - public.conts_maintenance_charges (0526), which Profit and loss · Maintenance reads: the same jobs and Checks at the
//     department charge that day, a job two technicians did counted once, and what owners are charged for contractors'
//     repairs.
// Needs a fresh local database (scripts/dev-pglite.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55459/postgres API_BASE=http://localhost:8795 node scripts/api-checks/maintenance-technician-pay.mjs
import postgres from 'postgres';
import { call, check, done } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
// PGlite serves one connection at a time: open and close one per query.
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const err = r => r.json?.error ?? {};
const HAFIZ = '11111111-1111-4111-8111-000000000006';
const pay = month => call('GET', `/api/maintenance/technician-pay?month=${month}`);
const person = (r, name) => (r.json?.technicians ?? []).find(t => t.name === name);
const lineOf = (r, issueId, technicianId) => (r.json?.lines ?? []).find(l => l.issueIds.includes(issueId) && (!technicianId || l.technicianId === technicianId));

// 0. The job list with prices from 1 Nov 2026, two units, Hafiz, a helper, a test account and a contractor.
let r = await call('GET', '/api/maintenance/task-types');
const kinds = Object.fromEntries((r.json?.types ?? []).map(t => [t.code, t]));
check('the job list is ready', r.status === 200 && !!kinds.pass_key && !!kinds.check_item && !!kinds.big_item_helper && !!kinds.defect_check && !!kinds.pest_control, r.text.slice(0, 200));
const price = (kind, effectiveFrom, techPay) => call('PUT', `/api/maintenance/task-types/${kind.id}/prices`, { effectiveFrom, deptCharge: null, techPay });
for (const [kind, from, sen] of [[kinds.pass_key, '2026-11-01', 1000], [kinds.big_item_helper, '2026-11-01', 3001], [kinds.check_item, '2026-11-01', 1500], [kinds.check_item, '2026-12-15', 2000]]) {
  r = await price(kind, from, sen);
  check(`${kind.name} pays RM ${(sen / 100).toFixed(2)} from ${from}`, r.status === 200 || r.status === 201, r.text.slice(0, 200));
}
const [u1, u2] = await db(`SELECT id FROM units ORDER BY id LIMIT 2`);
let [hafiz] = await db(`SELECT id FROM technicians WHERE user_id = $1 ORDER BY is_active DESC, created_at LIMIT 1`, HAFIZ);
if (!hafiz) {
  await db(`INSERT INTO technicians (id, full_name, employment_type, user_id, is_active, created_at, updated_at) VALUES ('tn-pay-hafiz', 'Hafiz Rahman', 'internal', $1, 1, now()::text, now()::text)`, HAFIZ);
  hafiz = { id: 'tn-pay-hafiz' };
}
await db(`INSERT INTO technicians (id, full_name, employment_type, is_active, created_at, updated_at) VALUES
  ('tn-pay-helper', 'Ah Seng', 'internal', 1, now()::text, now()::text),
  ('tn-pay-test', 'Test Tech', 'internal', 1, now()::text, now()::text) ON CONFLICT DO NOTHING`);
await db(`INSERT INTO employees (id, technician_id, status, created_at, updated_at) VALUES ('emp-pay-test', 'tn-pay-test', 'test', now()::text, now()::text) ON CONFLICT DO NOTHING`);

const job = (id, f) => db(`INSERT INTO maintenance_issues (id, unit_id, state, title, category, reported_at, created_at, updated_at, job_type, task_type_id,
    technician_id, helper_technician_id, assignee_kind, vendor_name, started_at, ended_at, resolved_at, handed_over_by, from_issue_id, office_reason, reported_by)
  VALUES ($1, $2, $3, $4, 'other', $5, $5, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) ON CONFLICT (id) DO NOTHING`,
  id, f.unit ?? u1.id, f.state ?? 'in_progress', f.title ?? `Job ${id}`, f.reported ?? f.ended ?? '2026-11-01T02:00:00.000Z', f.jobType ?? 'normal', f.kind ?? null,
  f.tech === undefined ? hafiz.id : f.tech, f.helper ?? null, f.assigneeKind ?? (f.tech === null ? null : 'in_house'), f.vendor ?? (f.tech === null ? null : 'Hafiz Rahman'),
  f.ended ?? null, f.ended ?? null, f.resolved ?? null, f.handedOver ?? null, f.from ?? null, f.officeReason ?? null, f.reporter ?? null);
// Finished in November (MYT): a Pass key job, a Big item + helper job with Ah Seng, an old repair with no kind, a Defect
// check with no pay set, a check that ended in Need outsource (two contractor jobs came from it), the test account's job
// and a contractor's job.
await job('pay-pk', { jobType: 'pass_key', ended: '2026-11-03T02:00:00.000Z', state: 'resolved', resolved: '2026-11-03T02:00:00.000Z', title: 'Pass key: hand over' });
await job('pay-big', { kind: kinds.big_item_helper.id, helper: 'tn-pay-helper', ended: '2026-11-05T04:00:00.000Z', title: 'Big item + helper' });
await job('pay-old', { ended: '2026-11-06T03:00:00.000Z', title: 'Kitchen sink stopper missing' });
await job('pay-defect', { kind: kinds.defect_check.id, ended: '2026-11-07T03:00:00.000Z', title: 'Defect check' });
await job('pay-check', { kind: kinds.check_item.id, ended: '2026-11-08T03:00:00.000Z', title: 'Check item: Plumbing' });
await job('pay-out-1', { tech: null, from: 'pay-check', officeReason: 'need_outsource', state: 'open', reported: '2026-11-08T03:00:00.000Z', title: 'Pipe leak' });
await job('pay-out-2', { tech: null, from: 'pay-check', officeReason: 'need_outsource', state: 'open', reported: '2026-11-08T03:00:00.000Z', title: 'Socket burnt' });
await job('pay-testacct', { tech: 'tn-pay-test', vendor: 'Test Tech', kind: kinds.check_item.id, ended: '2026-11-09T03:00:00.000Z' });
await job('pay-contractor', { tech: null, assigneeKind: 'contractor', vendor: 'Klang Plumbing Works', kind: kinds.pest_control.id, ended: '2026-11-09T03:00:00.000Z' });
// Finished at 01:30 on 1 Dec in Malaysia (17:30 UTC on 30 Nov): December's.
await job('pay-dec', { jobType: 'pass_key', ended: '2026-11-30T17:30:00.000Z', state: 'resolved', resolved: '2026-11-30T17:30:00.000Z', title: 'Pass key: collect' });
// Problems Hafiz handed to the office: three at unit 1 and one at unit 2 on 10 Nov, one at unit 1 on 11 Nov, one at 00:30
// on 1 Dec in Malaysia. None of them is his job.
const hand = (id, unit, reported) => job(id, { tech: null, unit, reported, state: 'open', handedOver: HAFIZ, reporter: HAFIZ, title: `Problem ${id}` });
await hand('pay-h1', u1.id, '2026-11-10T01:00:00.000Z');
await hand('pay-h2', u1.id, '2026-11-10T01:01:00.000Z');
await hand('pay-h3', u1.id, '2026-11-10T09:00:00.000Z');
await hand('pay-h4', u2.id, '2026-11-10T02:00:00.000Z');
await hand('pay-h5', u1.id, '2026-11-11T02:00:00.000Z');
await hand('pay-h6', u1.id, '2026-11-30T16:30:00.000Z');

// 1. Office only; a month is a month.
r = await call('GET', '/api/maintenance/technician-pay?month=2026-11', undefined, 'technician');
check('a technician never sees it', r.status === 403, r.text);
r = await call('GET', '/api/maintenance/technician-pay?month=2026-11', undefined, 'housekeeper');
check('nor a cleaner', r.status === 403, r.text);
r = await fetch(`${process.env.API_BASE ?? 'http://localhost:8788'}/api/maintenance/technician-pay?month=2026-11`);
check('nor anyone signed out', r.status === 401, String(r.status));
r = await pay('2026-13');
check('a month that is not one is refused', r.status === 422 && !!err(r).fields?.month, r.text);

// 2. November.
r = await pay('2026-11');
check('November is ready', r.status === 200 && r.json?.ready === true && r.json?.month === '2026-11', r.text.slice(0, 200));
const h = person(r, 'Hafiz Rahman'), seng = person(r, 'Ah Seng');
check('Hafiz: 5 jobs and 3 Checks', h?.jobs === 5 && h?.checks === 3, JSON.stringify(h));
check('Hafiz is paid RM 85.01: Pass key 10.00 + his half of 30.01 + the check 15.00 + 3 Checks of 15.00', h?.pay === 1000 + 1501 + 1500 + 3 * 1500, JSON.stringify(h));
check('one job has no job picked and one has no pay set', h?.noKind === 1 && h?.noPrice === 1, JSON.stringify(h));
check('Ah Seng gets the other half', seng?.jobs === 1 && seng?.checks === 0 && seng?.pay === 1500, JSON.stringify(seng));
check('the test account is left out', !person(r, 'Test Tech'), JSON.stringify((r.json?.technicians ?? []).map(t => t.name)));
check('so is the contractor', !(r.json?.lines ?? []).some(l => l.issueIds.includes('pay-contractor')), '');
check('and a job finished at 01:30 on 1 Dec in Malaysia', !(r.json?.lines ?? []).some(l => l.issueIds.includes('pay-dec')), '');
let l = lineOf(r, 'pay-big', hafiz.id);
check('the helper job says who with', l?.pay === 1501 && l?.splitWithName === 'Ah Seng' && l?.helped === false, JSON.stringify(l));
l = lineOf(r, 'pay-big', 'tn-pay-helper');
check('and that Ah Seng helped', l?.pay === 1500 && l?.splitWithName === 'Hafiz Rahman' && l?.helped === true, JSON.stringify(l));
l = lineOf(r, 'pay-check');
check('the check that ended in Need outsource pays and shows its 2 contractor jobs', l?.pay === 1500 && l?.outsourced === 2 && l?.kindName === 'Check item', JSON.stringify(l));
check('the contractor jobs it made are not his', !lineOf(r, 'pay-out-1') && !lineOf(r, 'pay-out-2'), '');
l = lineOf(r, 'pay-old');
check('the old repair with no kind: counted, not paid', l?.status === 'no_kind' && l?.pay === null && l?.kindName === null, JSON.stringify(l));
l = lineOf(r, 'pay-defect');
check('the Defect check with no pay set: counted, not paid', l?.status === 'no_price' && l?.pay === null && l?.kindName === 'Defect check', JSON.stringify(l));
l = lineOf(r, 'pay-h1');
check('three problems at one unit on one day are one Check', l?.type === 'check' && l?.problems === 3 && l?.issueIds.length === 3 && l?.pay === 1500 && l?.day === '2026-11-10', JSON.stringify(l));
check('another unit that day is another Check', lineOf(r, 'pay-h4')?.issueIds.length === 1 && lineOf(r, 'pay-h4')?.key !== l?.key, '');
check('the next day at the same unit is another', lineOf(r, 'pay-h5')?.day === '2026-11-11', JSON.stringify(lineOf(r, 'pay-h5')));
l = lineOf(r, 'pay-pk');
check('a Pass key job pays the Pass key kind', l?.kindName === 'Pass key' && l?.pay === 1000 && l?.day === '2026-11-03', JSON.stringify(l));

// 3. December so far, and a problem handed over on the phone today.
r = await pay('2026-12');
check('December: the job finished on 1 Dec in Malaysia and the problem handed over then', person(r, 'Hafiz Rahman')?.jobs === 1 && person(r, 'Hafiz Rahman')?.checks === 1
  && person(r, 'Hafiz Rahman')?.pay === 1000 + 1500, JSON.stringify(person(r, 'Hafiz Rahman')));
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const report = body => call('POST', '/api/maintenance/issues', { unitId: u2.id, handToOffice: true, category: 'plumbing', urgency: 'normal', ...body }, 'technician');
r = await report({ title: 'Water stain on the ceiling' });
const handedId = r.json?.id;
check('the phone hands a problem to the office', r.status === 201 && !!handedId, r.text.slice(0, 200));
r = await report({ title: 'Toilet seat loose' });
check('and another at the same unit', r.status === 201, r.text.slice(0, 200));
r = await pay(today.slice(0, 7));
l = lineOf(r, handedId);
check("today's two problems at one unit are one Check, at today's price", l?.type === 'check' && l?.problems === 2 && l?.day === today && l?.pay === (today >= '2026-12-15' ? 2000 : 1500), JSON.stringify(l));

// 4. The office names what the old repair was: only the kind changes, and it is paid.
const kind = (id, taskTypeId, role) => call('PUT', `/api/maintenance/issues/${id}/kind`, { taskTypeId }, role);
r = await kind('pay-old', kinds.check_item.id, 'technician');
check('a technician cannot name it', r.status === 403, r.text);
r = await kind('pay-old', kinds.pass_key.id);
check('not Pass key', r.status === 422 && !!err(r).fields?.taskTypeId, r.text);
r = await kind('pay-old', kinds.pest_control.id);
check('nor one only a contractor does', r.status === 422, r.text);
r = await kind('pay-old', 'mtt-nope');
check('nor one not on the list', r.status === 422, r.text);
r = await kind('pay-pk', kinds.check_item.id);
check('a Pass key job is always Pass key', r.status === 422 && /always Pass key/.test(err(r).message ?? ''), r.text);
r = await kind('pay-contractor', kinds.check_item.id);
check("a contractor's job keeps its own", r.status === 422 && /contractor/.test(err(r).message ?? ''), r.text);
r = await kind('pay-missing', kinds.check_item.id);
check('a job that is gone', r.status === 404, r.text);
r = await kind('pay-old', kinds.check_item.id);
check('the office names it Check item', r.status === 200 && r.json?.taskType === 'Check item', r.text);
const [old] = await db(`SELECT task_type_id, title, category FROM maintenance_issues WHERE id = 'pay-old'`);
check('only the kind changed: the title and category stay', old.task_type_id === kinds.check_item.id && old.title === 'Kitchen sink stopper missing' && old.category === 'other', JSON.stringify(old));
// The database writes a row of its own for the same change, in the same millisecond (0473): this is the office's.
const [hist] = await db(`SELECT action, before_state, after_state FROM audit_log WHERE entity_id = 'pay-old' AND action = 'maintenance.update' ORDER BY occurred_at DESC LIMIT 1`);
check('History has it', /Check item/.test(String(hist?.after_state)), JSON.stringify(hist));
r = await kind('pay-old', kinds.check_item.id);
check('naming it again changes nothing', r.status === 200, r.text);
r = await pay('2026-11');
check('it is paid in the month he finished it', person(r, 'Hafiz Rahman')?.noKind === 0 && person(r, 'Hafiz Rahman')?.pay === 1000 + 1501 + 1500 + 3 * 1500 + 1500
  && lineOf(r, 'pay-old')?.status === 'paid', JSON.stringify(person(r, 'Hafiz Rahman')));
r = await call('GET', '/api/maintenance/issues');
const listed = (r.json?.data ?? []).find(i => i.id === 'pay-old');
check('the job list shows the kind by name', listed?.taskTypeName === 'Check item' && listed?.taskTypeId === kinds.check_item.id, JSON.stringify({ id: listed?.id, name: listed?.taskTypeName }));

// 5. The phone never offers a test account as a helper.
r = await call('GET', '/api/field/repair-options', undefined, 'technician');
const helpers = (r.json?.helpers ?? []).map(x => x.name);
check('helpers: Ah Seng, not the test account', helpers.includes('Ah Seng') && !helpers.includes('Test Tech'), JSON.stringify(helpers));

// 6. Maintenance's income on its P&L (public.conts_maintenance_charges, 0526): the same jobs at the department charge.
for (const [kind, from, dept, tech] of [[kinds.pass_key, '2026-11-01', 2500, 1000], [kinds.big_item_helper, '2026-11-01', 9000, 3001], [kinds.check_item, '2026-11-01', 4000, 1500], [kinds.check_item, '2026-12-15', 5000, 2000]]) {
  r = await call('PUT', `/api/maintenance/task-types/${kind.id}/prices`, { effectiveFrom: from, deptCharge: dept, techPay: tech });
  check(`${kind.name} is charged RM ${(dept / 100).toFixed(2)} from ${from}`, r.status === 200, r.text.slice(0, 200));
}
const charge = (id, amount, f = {}) => db(`INSERT INTO expenses (id, unit_id, category, description, amount, incurred_on, deduct_month, charge_to, record_only, maintenance_id, created_at)
  VALUES ($1, $2, $3, 'Repair', $4, $5, $6, $7, $8, $9, now()::text) ON CONFLICT (id) DO NOTHING`,
  id, u1.id, f.category ?? 'maintenance', amount, f.day ?? '2026-11-20', f.month ?? '2026-11', f.to ?? 'owner', f.recordOnly ?? false, f.job ?? null);
await charge('pay-r1', 35000, { job: 'pay-contractor' });
await charge('pay-r2', 12000, { day: '2026-11-28', month: '2026-12' });
await charge('pay-r3', 8000, { job: 'pay-old' });
await charge('pay-r4', 7000, { recordOnly: true });
await charge('pay-r5', 6000, { to: 'operator' });
await charge('pay-r6', 5000, { category: 'consumables' });
const charges = new Map((await db(`SELECT source, id, day, kind, charge_sen FROM public.conts_maintenance_charges WHERE id LIKE 'pay-%'`))
  .map(c => [c.id, `${c.source} ${c.day} ${c.kind ?? '-'} ${c.charge_sen ?? '-'}`]));
const charged = (name, id, want) => check(name, charges.get(id) === want, `${id}: ${charges.get(id)}`);
charged('a Pass key job is charged as Pass key', 'pay-pk', 'job 2026-11-03 Pass key 2500');
charged('a job two technicians did is charged once', 'pay-big', `job 2026-11-05 ${kinds.big_item_helper.name} 9000`);
charged('the repair the office named is charged as what it named', 'pay-old', 'job 2026-11-06 Check item 4000');
charged('a job with no department charge has none, and says what it was', 'pay-defect', 'job 2026-11-07 Defect check -');
charged('a check that ended in Need outsource is a job too', 'pay-check', 'job 2026-11-08 Check item 4000');
charged('three problems at one unit on one day are one Check item', 'pay-h1', 'check 2026-11-10 Check item 4000');
charged('another unit that day is another', 'pay-h4', 'check 2026-11-10 Check item 4000');
charged('the next day at the same unit is another', 'pay-h5', 'check 2026-11-11 Check item 4000');
charged('01:30 on 1 Dec in Malaysia is December', 'pay-dec', 'job 2026-12-01 Pass key 2500');
charged("a contractor's repair is what the owner is charged, in the month it comes off", 'pay-r1', 'repair 2026-11-01 - 35000');
charged('one that comes off the next month is that month', 'pay-r2', 'repair 2026-12-01 - 12000');
check("nothing else is Maintenance's: test accounts, contractors' own jobs, an owner charge for a technician's job, record only, the company's own, other categories",
  ['pay-testacct', 'pay-contractor', 'pay-out-1', 'pay-out-2', 'pay-h2', 'pay-h3', 'pay-r3', 'pay-r4', 'pay-r5', 'pay-r6'].every(id => !charges.has(id)), JSON.stringify([...charges.keys()]));
const [grants] = await db(`SELECT has_table_privilege('scm_engine', 'public.conts_maintenance_charges', 'select') AS engine,
  has_table_privilege('anon', 'public.conts_maintenance_charges', 'select') OR has_table_privilege('authenticated', 'public.conts_maintenance_charges', 'select') AS anyone`);
check('the engine alone reads it', grants.engine === true && grants.anyone === false, JSON.stringify(grants));

done();
