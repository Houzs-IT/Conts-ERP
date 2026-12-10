// Arrange a contractor (step 4 of chew's task flow, 10 Dec 2026, the money model confirmed with "对"):
//   - a job waiting for a contractor (a kind only a contractor does, or a technician's Need outsource) is arranged with
//     one Assign: the contractor (never one of our technicians), the visit (a repair window) and, by management only,
//     what we pay the contractor, the quote (it may be more: the difference is the company's) and who pays;
//   - on a contractor job the rest of the office may not set those, nor its items, nor close it, even with Full on
//     Maintenance and Finance view; on a technician's job nothing changes;
//   - "Contractor jobs: price and who pays", given one by one, opens it to someone else.
// Needs a fresh local database (scripts/dev-pglite.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55459/postgres API_BASE=http://localhost:8795 node scripts/api-checks/maintenance-arrange-outsource.mjs
import postgres from 'postgres';
import { call, check, done } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
// PGlite serves one connection at a time: open and close one per query.
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const row = async id => (await db(`SELECT state, vendor_name, assignee_kind, office_reason, quoted_amount, contractor_amount, charge_to, final_amount
  FROM maintenance_issues WHERE id = $1`, id))[0];
const err = r => r.json?.error ?? {};
const OPS_MANAGER = '11111111-1111-4111-8111-000000000001', HAFIZ = '11111111-1111-4111-8111-000000000006';
const OPS = 'operations_manager';
const NOT_HIS = /Only management sets the contractor's price, the quote and who pays/;

// 0. The kinds on the job list, a unit, an in-house technician and a contractor; nobody given the power yet.
await db(`DELETE FROM access_rules WHERE scope = 'user' AND scope_id = $1 AND area = 'maintenanceOutsource'`, OPS_MANAGER);
let r = await call('GET', '/api/maintenance/task-types');
const kinds = Object.fromEntries((r.json?.types ?? []).map(t => [t.code, t]));
check('the job list is ready', r.status === 200 && r.json?.jobsReady === true && !!kinds.pest_control && !!kinds.check_item, r.text.slice(0, 200));
const [unit] = await db(`SELECT id FROM units ORDER BY id LIMIT 1`);
await db(`INSERT INTO technicians (id, full_name, employment_type, user_id, is_active, created_at, updated_at)
  VALUES ('tn-add-job-hafiz', 'Hafiz Rahman', 'internal', $1, 1, now()::text, now()::text) ON CONFLICT DO NOTHING`, HAFIZ);
await db(`INSERT INTO technicians (id, full_name, employment_type, is_active, created_at, updated_at)
  VALUES ('tn-add-job-pest', 'Klang Valley Pest Co', 'outsourced', 1, now()::text, now()::text) ON CONFLICT DO NOTHING`);
const techs = (await call('GET', '/api/maintenance/technicians')).json?.data ?? [];
const inHouse = techs.find(t => t.kind === 'in_house' && t.userId === HAFIZ)?.name;
const contractor = techs.find(t => t.kind === 'contractor' && t.name === 'Klang Valley Pest Co')?.name;
check('(an in-house technician and a contractor)', !!unit && !!inHouse && !!contractor, JSON.stringify(techs.slice(0, 4)));
const pest = kinds.pest_control;
const addPest = (extra = {}, role = OPS) => call('POST', '/api/maintenance/issues', {
  unitId: unit.id, taskTypeId: pest.id, ...(pest.needsFreeText ? { title: 'Cockroaches in the kitchen' } : {}),
  jobType: 'normal', reportSource: 'staff', source: 'web', ...extra }, role);

// 1. A Pest control job with nobody named waits for a contractor.
r = await addPest();
const pestId = r.json?.id;
let j = await row(pestId);
check('a Pest control job with nobody named is added, open', r.status === 201 && j?.state === 'open' && !j?.vendor_name, r.text);

// 2. Arrange a contractor: one of our technicians is refused, and so is the money from anyone but management.
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { outsource: true }, OPS);
check('Assign with no contractor is refused', r.status === 422 && err(r).fields?.assigneeName === 'Pick the contractor.', r.text);
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { assigneeName: inHouse, outsource: true }, OPS);
check('one of our technicians is not a contractor', r.status === 422 && /is one of our technicians/.test(err(r).fields?.assigneeName ?? ''), r.text);
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { assigneeName: contractor, outsource: true, quotedAmount: 60000 }, OPS);
check('the operations manager cannot price it while assigning', r.status === 403 && NOT_HIS.test(err(r).message ?? ''), r.text);
check('(nothing was saved)', !(await row(pestId))?.vendor_name);
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { assigneeName: contractor, outsource: true }, OPS);
j = await row(pestId);
check('the operations manager names the contractor: assigned', r.status === 200 && r.json?.state === 'assigned' && j?.vendor_name === contractor && j?.assignee_kind === 'contractor', `${r.text} ${JSON.stringify(j)}`);
r = await call('POST', `/api/maintenance/issues/${pestId}/windows`, { startsAt: '2026-12-15T10:00', endsAt: '2026-12-15T13:00' }, OPS);
check('and the visit, as a repair window', r.status === 201, r.text);

// 3. On the contractor job the money is management's: not the quote, who pays, the contractor's price, the items or the close.
for (const [what, body] of [['the quote', { quotedAmount: 60000 }], ['who pays', { chargeTo: 'the_conts' }], ["the contractor's price", { contractorAmount: 50000 }]]) {
  r = await call('PATCH', `/api/maintenance/issues/${pestId}`, body, OPS);
  check(`the operations manager cannot set ${what} on a contractor job`, r.status === 403 && NOT_HIS.test(err(r).message ?? ''), r.text);
}
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { billingDate: '2026-12-16' }, OPS);
check('(the billing date stays with finance view)', r.status === 200, r.text);
r = await call('PUT', `/api/maintenance/issues/${pestId}/items`, { items: [{ itemId: null, name: 'Spray', qty: 1, ownerPrice: 30000 }] }, OPS);
check('nor its items (their total is the quote)', r.status === 403, r.text);
r = await call('POST', `/api/maintenance/issues/${pestId}/complete`, { finalAmount: 60000 }, OPS);
check('nor mark it done', r.status === 403 && /Only management marks a contractor job done/.test(err(r).message ?? '') && (await row(pestId))?.state !== 'resolved', r.text);

// 4. Management: the contractor charges RM 500, the owner's quote is RM 600, the owner pays (sharing).
r = await call('PATCH', `/api/maintenance/issues/${pestId}`, { contractorAmount: 50000, quotedAmount: 60000, chargeTo: 'owner' });
j = await row(pestId);
check('management sets the contractor\'s price, a bigger quote and who pays', r.status === 200 && j?.contractor_amount === 50000 && j?.quoted_amount === 60000 && j?.charge_to === 'owner', `${r.text} ${JSON.stringify(j)}`);
r = await call('POST', `/api/maintenance/issues/${pestId}/complete`, { finalAmount: 60000 });
const [cost] = await db(`SELECT amount, charge_to FROM expenses WHERE maintenance_id = $1`, pestId);
check('management marks it done: RM 600 on the unit\'s costs, the owner (sharing) pays', r.status === 200 && cost?.amount === 60000 && cost?.charge_to === 'owner', `${r.text} ${JSON.stringify(cost)}`);

// 5. A technician's Need outsource waits for a contractor the same way (made here by hand: the phone's comes in step 5).
r = await call('POST', '/api/maintenance/issues', { unitId: unit.id, title: 'Water heater not heating', category: 'plumbing', reportSource: 'staff', source: 'web' });
const heaterId = r.json?.id;
await db(`UPDATE maintenance_issues SET office_reason = 'need_outsource' WHERE id = $1`, heaterId);
r = await call('PATCH', `/api/maintenance/issues/${heaterId}`, { chargeTo: 'the_conts' }, OPS);
check('a Need outsource is a contractor job before anyone is named', r.status === 403, r.text);
r = await call('PATCH', `/api/maintenance/issues/${heaterId}`, { assigneeName: 'Ah Seng Plumbing', outsource: true }, OPS);
j = await row(heaterId);
check('a new contractor typed in: assigned, no longer waiting', r.status === 200 && j?.state === 'assigned' && !j?.office_reason && j?.assignee_kind === 'contractor', `${r.text} ${JSON.stringify(j)}`);
check('(and on the list of contractors)', ((await call('GET', '/api/maintenance/technicians')).json?.data ?? []).some(t => t.name === 'Ah Seng Plumbing' && t.kind === 'contractor'));

// 6. A technician's job: unchanged, the operations manager quotes, picks who pays and closes it.
r = await call('POST', '/api/maintenance/issues', { unitId: unit.id, title: 'Loose cabinet door', category: 'furniture', assigneeName: inHouse, reportSource: 'staff', source: 'web' });
const doorId = r.json?.id;
r = await call('PATCH', `/api/maintenance/issues/${doorId}`, { quotedAmount: 8000, chargeTo: 'the_conts' }, OPS);
check('on a technician\'s job the operations manager still sets the quote and who pays', r.status === 200, r.text);
r = await call('POST', `/api/maintenance/issues/${doorId}/complete`, { finalAmount: 8000 }, OPS);
check('and marks it done', r.status === 200 && (await row(doorId))?.state === 'resolved', r.text);

// 7. Adding a job straight to a contractor: named by anyone, priced by management.
// (A job from the job list takes no quote when it is added, from anyone: step 2. The repair form's job does.)
const addRepair = (extra, role = OPS) => call('POST', '/api/maintenance/issues', {
  unitId: unit.id, title: 'Ceiling leak in the bathroom', category: 'plumbing', assigneeName: contractor, reportSource: 'staff', source: 'web', ...extra }, role);
r = await addRepair({ quotedAmount: 30000 });
check('adding a contractor job with a quote is management\'s', r.status === 403 && NOT_HIS.test(err(r).message ?? ''), r.text);
r = await addRepair({ chargeTo: 'the_conts' });
check('so is another payer', r.status === 403, r.text);
r = await addRepair({ items: [{ itemId: null, name: 'Sealant', qty: 1, ownerPrice: 12000 }] });
check('and items (their total is the quote)', r.status === 403, r.text);
r = await addRepair({ chargeTo: 'owner' });
check('with the payer left as it is, the operations manager adds it for the contractor', r.status === 201 && !!r.json?.id, r.text);
r = await addRepair({ quotedAmount: 30000 }, 'management');
check('management adds one with its quote', r.status === 201, r.text);
r = await addPest({ assigneeName: contractor });
check('a Pest control job named to its contractor when added is assigned', r.status === 201 && r.json?.state === 'assigned', r.text);
const addedId = r.json?.id;

// 8. Given the power one by one, the operations manager prices a contractor job.
await db(`INSERT INTO access_rules (scope, scope_id, area, level) VALUES ('user', $1, 'maintenanceOutsource', 'edit')
  ON CONFLICT (scope, scope_id, area) DO UPDATE SET level = 'edit'`, OPS_MANAGER);
await new Promise(resolve => setTimeout(resolve, 11_000)); // each person's access is remembered for 10 seconds
r = await call('GET', '/api/auth/session', undefined, OPS);
check('the session carries the power', (r.json?.user ?? r.json)?.access?.maintenanceOutsource === 'edit', r.text.slice(0, 300));
r = await call('PATCH', `/api/maintenance/issues/${addedId}`, { contractorAmount: 20000, quotedAmount: 25000 }, OPS);
check('given "Contractor jobs: price and who pays", the operations manager prices one', r.status === 200 && (await row(addedId))?.quoted_amount === 25000, r.text);
await db(`DELETE FROM access_rules WHERE scope = 'user' AND scope_id = $1 AND area = 'maintenanceOutsource'`, OPS_MANAGER);

// 9. History: the assignment names the contractor.
const [assign] = await db(`SELECT after_state FROM audit_log WHERE entity_table = 'maintenance_issues' AND entity_id = $1 AND action = 'maintenance.assign' ORDER BY occurred_at LIMIT 1`, heaterId);
const after = typeof assign?.after_state === 'string' ? JSON.parse(assign.after_state) : assign?.after_state;
check('the history keeps who was named and that it stopped waiting', after?.assignee === 'Ah Seng Plumbing' && after?.assigneeKind === 'contractor' && after?.officeReason === null, JSON.stringify(after));

done();
