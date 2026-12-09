// The maintenance job list (migration 0459; chew's task flow, 9 Dec 2026, "可以，开始做"):
//   - the office reads it: the spec's 18 kinds of job in its four categories, with what each asks for, no prices yet;
//     cleaners and technicians are refused;
//   - only management changes it, or someone given "Maintenance job list" on Users and roles ("只有管理层"): an
//     operations manager with Full on Maintenance and finance are refused until given it;
//   - a dated price is in force from its date, a later one shows as the next change, the same date sent again replaces
//     it, and taking it away brings the earlier one back;
//   - a new kind goes after the others in its category; its name is unique among the active kinds of the category; a
//     kind sent straight to a contractor cannot ask Need outsource; a retired kind frees its name;
//   - every change is in the kind's history, which the office reads and a technician does not.
// Needs a fresh local database (scripts/dev-pglite.mjs) and DB_URL pointing at it, e.g.
//   DB_URL=postgres://pos_app:local@127.0.0.1:55441/postgres API_BASE=http://localhost:8788 node scripts/api-checks/maintenance-job-list.mjs
import postgres from 'postgres';
import { call, check, done } from './harness.mjs';

const DB_URL = process.env.DB_URL;
if (!DB_URL || !/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL)) { console.error('Set DB_URL to the local test database.'); process.exit(2); }
const db = async (text, ...values) => {
  const c = postgres(DB_URL, { max: 1, onnotice: () => {}, connection: { search_path: 'pos' } });
  try { return await c.unsafe(text, values); } finally { await c.end({ timeout: 5 }); }
};
const day = (offset) => new Date(Date.now() + 8 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);
const today = day(0), tomorrow = day(1);
const OPS_MANAGER = '11111111-1111-4111-8111-000000000001';
const list = async (role = 'management') => (await call('GET', '/api/maintenance/task-types', undefined, role));

// 1. The office reads the list.
let r = await list();
check('management reads the list and may change it', r.status === 200 && r.json?.ready === true && r.json?.mayEdit === true && r.json?.today === today, r.text);
const types = r.json?.types ?? [];
const byCode = Object.fromEntries(types.map(t => [t.code, t]));
check('the spec\'s 18 kinds', types.length === 18, String(types.length));
check('in the order Keys & access, Check, Delivery, Other', JSON.stringify([...new Set(types.map(t => t.category))]) === '["keys","check","delivery","other"]'
  && types[0]?.code === 'pass_key', types.map(t => t.code).join());
check('the Check kinds that may hand a repair to the office', types.filter(t => t.asksOutsource).map(t => t.code).join() === 'defect_check,check_new_unit,site_check,check_item', '');
check('Check item asks what to check', byCode.check_item?.needsCheckTarget === true && types.filter(t => t.needsCheckTarget).length === 1, '');
check('Other (type it) asks for the job in words', byCode.other?.name === 'Other (type it)' && byCode.other?.needsFreeText === true, '');
check('Pest control goes straight to a contractor', byCode.pest_control?.directOutsource === true && byCode.pest_control?.category === 'other', '');
check('Big item + helper takes a helper', byCode.big_item_helper?.withHelper === true && types.filter(t => t.withHelper).length === 1, '');
check('no prices yet, every kind active', types.every(t => t.price === null && t.next === null && t.prices.length === 0 && t.active), '');

r = await list('finance_admin');
check('finance (View on Maintenance) reads it and may not change it', r.status === 200 && r.json?.mayEdit === false && r.json?.types?.length === 18, r.text);
r = await list('operations_manager');
check('an operations manager (Full on Maintenance) reads it and may not change it', r.status === 200 && r.json?.mayEdit === false, r.text);
r = await list('technician');
check('a technician is refused', r.status === 403, r.text);
r = await list('housekeeper');
check('a cleaner is refused', r.status === 403, r.text);

// 2. Only management changes it, until given.
const door = byCode.open_door;
r = await call('PUT', `/api/maintenance/task-types/${door.id}/prices`, { effectiveFrom: '2026-11-01', deptCharge: 3000, techPay: 1500 }, 'operations_manager');
check('an operations manager may not set prices', r.status === 403 && /Maintenance job list/.test(r.json?.error?.message ?? ''), r.text);
r = await call('PATCH', `/api/maintenance/task-types/${door.id}`, { name: 'Open the door' }, 'finance_admin');
check('finance may not edit a kind', r.status === 403, r.text);
r = await call('POST', '/api/maintenance/task-types', { category: 'other', name: 'Anything' }, 'technician');
check('a technician may not add one', r.status === 403, r.text);
r = await call('DELETE', `/api/maintenance/task-types/${door.id}/prices?from=2026-11-01`, undefined, 'operations_manager');
check('an operations manager may not take a price away', r.status === 403, r.text);
check('nothing was written', Number((await db(`SELECT count(*) AS n FROM maintenance_task_prices`))[0].n) === 0, '');

// 3. Dated prices.
r = await call('PUT', `/api/maintenance/task-types/${door.id}/prices`, { effectiveFrom: '2026-11-01', deptCharge: 3000, techPay: 1500 });
let t = r.json?.type;
check('the first prices from 1 Nov 2026 are in force today', r.status === 200 && t?.price?.effectiveFrom === '2026-11-01' && t?.price?.deptCharge === 3000 && t?.price?.techPay === 1500 && t?.next === null, r.text);
r = await call('PUT', `/api/maintenance/task-types/${door.id}/prices`, { effectiveFrom: tomorrow, deptCharge: 3500, techPay: null });
t = r.json?.type;
check('a change from tomorrow is the next change; today keeps the first', r.status === 200 && t?.price?.deptCharge === 3000 && t?.next?.effectiveFrom === tomorrow && t?.next?.deptCharge === 3500 && t?.next?.techPay === null, r.text);
r = await call('PUT', `/api/maintenance/task-types/${door.id}/prices`, { effectiveFrom: tomorrow, deptCharge: 3600, techPay: 1800 });
t = r.json?.type;
check('the same date again replaces its prices', r.status === 200 && t?.prices?.length === 2 && t?.next?.deptCharge === 3600 && t?.next?.techPay === 1800, r.text);
r = await call('PUT', `/api/maintenance/task-types/${door.id}/prices`, { effectiveFrom: tomorrow, deptCharge: null, techPay: null });
check('a price with neither amount is refused', r.status === 422 && !!r.json?.error?.fields?.deptCharge, r.text);
r = await call('PUT', `/api/maintenance/task-types/${door.id}/prices`, { effectiveFrom: '2026-13-01', deptCharge: 100 });
check('a date that does not exist is refused', r.status === 422 && !!r.json?.error?.fields?.effectiveFrom, r.text);
r = await call('PUT', `/api/maintenance/task-types/${door.id}/prices`, { effectiveFrom: tomorrow, deptCharge: -1 });
check('a negative amount is refused', r.status === 422 && !!r.json?.error?.fields?.deptCharge, r.text);
r = await call('PUT', '/api/maintenance/task-types/no-such-kind/prices', { effectiveFrom: tomorrow, deptCharge: 100 });
check('an unknown kind is not found', r.status === 404, r.text);
r = await call('DELETE', `/api/maintenance/task-types/${door.id}/prices?from=${tomorrow}`);
t = r.json?.type;
check('taking the change away leaves the first prices, with no next change', r.status === 200 && t?.prices?.length === 1 && t?.next === null && t?.price?.deptCharge === 3000, r.text);
r = await call('DELETE', `/api/maintenance/task-types/${door.id}/prices?from=${tomorrow}`);
check('taking it away again finds nothing', r.status === 404, r.text);

// 4. Adding, editing and retiring kinds.
r = await call('POST', '/api/maintenance/task-types', { category: 'other', name: '  Aircon   wash ', price: { effectiveFrom: '2026-11-01', deptCharge: 5000, techPay: 2500 } });
const wash = r.json?.type;
check('a new kind with its first prices, after the others in its category', r.status === 201 && wash?.name === 'Aircon wash' && wash?.category === 'other' && wash?.code === null
  && wash?.sortOrder === 40 && wash?.price?.deptCharge === 5000 && wash?.price?.techPay === 2500 && wash?.active === true, r.text);
r = await call('POST', '/api/maintenance/task-types', { category: 'other', name: 'AIRCON WASH' });
check('the same name again in the category is refused', r.status === 409 && !!r.json?.error?.fields?.name, r.text);
r = await call('POST', '/api/maintenance/task-types', { category: 'other', name: 'Fumigation', directOutsource: true, asksOutsource: true });
check('straight to a contractor and Need outsource together are refused', r.status === 422 && !!r.json?.error?.fields?.asksOutsource, r.text);
r = await call('PATCH', `/api/maintenance/task-types/${byCode.pest_control.id}`, { withHelper: true });
check('a helper on a kind sent straight to a contractor is refused', r.status === 422 && !!r.json?.error?.fields?.withHelper, r.text);
r = await call('PATCH', `/api/maintenance/task-types/${byCode.site_check.id}`, { name: '' });
check('an empty name is refused', r.status === 422 && !!r.json?.error?.fields?.name, r.text);
r = await call('PATCH', `/api/maintenance/task-types/${byCode.site_check.id}`, { name: 'Defect check' });
check('renaming to another active kind\'s name in the category is refused', r.status === 409, r.text);
r = await call('PATCH', `/api/maintenance/task-types/${wash.id}`, { category: 'check', asksOutsource: true });
check('a kind moves category and asks Need outsource', r.status === 200 && r.json?.type?.category === 'check' && r.json?.type?.asksOutsource === true, r.text);
r = await call('PATCH', `/api/maintenance/task-types/${wash.id}`, { active: false });
check('retired', r.status === 200 && r.json?.type?.active === false, r.text);
r = await call('POST', '/api/maintenance/task-types', { category: 'check', name: 'aircon wash' });
const wash2 = r.json?.type;
check('a retired kind frees its name', r.status === 201 && wash2?.name === 'aircon wash', r.text);
r = await call('PATCH', `/api/maintenance/task-types/${wash.id}`, { active: true });
check('bringing it back while its name is taken is refused', r.status === 409, r.text);
r = await list();
check('the list shows 20 kinds, the retired one too', r.json?.types?.length === 20 && r.json.types.some(k => k.id === wash.id && !k.active), String(r.json?.types?.length));

// 5. Given the power, an operations manager may change it.
await db(`INSERT INTO access_rules (scope, scope_id, area, level) VALUES ('user', $1, 'maintenanceJobList', 'edit')
  ON CONFLICT (scope, scope_id, area) DO UPDATE SET level = 'edit'`, OPS_MANAGER);
await new Promise(resolve => setTimeout(resolve, 11_000)); // each person's access is remembered for 10 seconds
r = await list('operations_manager');
check('given "Maintenance job list", an operations manager may change it', r.status === 200 && r.json?.mayEdit === true, r.text);
r = await call('PUT', `/api/maintenance/task-types/${byCode.pass_key.id}/prices`, { effectiveFrom: '2026-11-01', deptCharge: 2000, techPay: 1000 }, 'operations_manager');
check('and sets the Pass key prices', r.status === 200 && r.json?.type?.price?.techPay === 1000, r.text);

// 6. History.
const actions = (await db(`SELECT action FROM audit_log WHERE entity_table = 'maintenance_task_types' AND entity_id = $1 ORDER BY occurred_at, id`, door.id)).map(x => x.action);
check('the prices set, replaced and taken away are in the history', JSON.stringify(actions) === JSON.stringify(['maintenance.job_list.price', 'maintenance.job_list.price', 'maintenance.job_list.price', 'maintenance.job_list.price_remove']), actions.join());
const washActions = (await db(`SELECT action FROM audit_log WHERE entity_table = 'maintenance_task_types' AND entity_id = $1 ORDER BY occurred_at, id`, wash.id)).map(x => x.action);
check('added, edited and retired are in the history', JSON.stringify(washActions) === JSON.stringify(['maintenance.job_list.add', 'maintenance.job_list.update', 'maintenance.job_list.retire']), washActions.join());
r = await call('GET', `/api/audit?entityTable=maintenance_task_types&entityId=${door.id}`, undefined, 'finance_admin');
check('the office reads a kind\'s history', r.status === 200 && r.json?.data?.length === 4, r.text);
r = await call('GET', `/api/audit?entityTable=maintenance_task_types&entityId=${door.id}`, undefined, 'technician');
check('a technician does not', r.status === 403, r.text);

done();
