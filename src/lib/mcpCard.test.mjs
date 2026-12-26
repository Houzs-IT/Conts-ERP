// node --test src/lib/mcpCard.test.mjs. Drill, 25 Dec 2026: the cards for owners, units, cleaning jobs and inventory
// showed an internal id, "(not shown)" or "new record". The real propose and approve code, on answers shaped as the
// routes give them. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const X = await import('../../functions/_lib/mcpChange.ts');
const { WRITE_MODULES } = await import('../../functions/_lib/mcpCatalog.ts');
const ON = { main: true, high: true, modules: Object.fromEntries(WRITE_MODULES.map(m => [m, true])) };

const start = {
  '/api/owners': { month: '2026-12', detailsReady: true, data: [{ id: 'ZZTEST-O1', displayName: 'ZZTEST Tan', email: 'zztest@example.invalid', bankName: 'ZZTEST Bank', bankAccountLast4: '9876', icLast4: '5432', units: [] }] },
  '/api/units/detail': { unit: { id: 'ZZTEST-U1', unitNumber: 'A-1', propertyName: 'ZZTEST Tower', bedrooms: 1 }, stays: [], tasks: [] },
  '/api/units/ZZTEST-U1/contract': { month: '2026-11', unit: { id: 'ZZTEST-U1', label: 'ZZTEST Tower A-1' }, current: { contractCode: 'PS' }, history: [] },
  '/api/housekeeping/tasks/ZZTEST-T1': { id: 'ZZTEST-T1', kind: 'turnover', state: 'open', unitNumber: 'A-1', propertyName: 'ZZTEST Tower', title: 'ZZTEST clean', day: '2026-12-26', scheduledFor: '2026-12-26T03:00:00.000Z', dueAt: '2026-12-26T05:00:00.000Z', cleaners: [{ cleanerId: 'zz-c1', name: 'ZZTEST Ali' }] },
  '/api/housekeeping/cleaners': { data: [{ id: 'zz-c1', name: 'ZZTEST Ali', isActive: true }, { id: 'zz-c2', name: 'ZZTEST Siti', userId: 'zz-u2', isActive: true }, { id: 'zz-c3', name: 'ZZTEST Siti', vendorName: 'ZZTEST Clean Co', isActive: true }, { id: 'zz-c4', name: 'ZZTEST Gone', isActive: false }] },
  '/api/inventory': { data: [{ id: 'ZZTEST-I0', name: 'ZZTEST Sofa', unitNumber: 'A-1', propertyName: 'ZZTEST Tower', condition: 'good' }, { id: 'ZZTEST-I1', name: 'ZZTEST TV', unitNumber: 'A-2', propertyName: 'ZZTEST Tower', condition: 'fair', notes: '' }] },
};

function erp(edit = () => {}) {
  const data = structuredClone(start), rows = new Map(), sent = [];
  edit(data);
  const read = async path => (data[path] ? { ok: true, status: 200, value: structuredClone(data[path]) } : { ok: false, status: 404, message: 'Not found' });
  const deps = {
    switches: async () => ON, read, readRaw: read, audit: async () => {}, finishPending: async () => {}, ready: async () => true, can: async () => true,
    write: async (id, req) => { sent.push(req.body); return { status: 200, body: { ok: true } }; },
    createPending: async x => { rows.set('mcpx_zztest1', x); return { id: 'mcpx_zztest1', expiresAt: '2099-01-01T00:00:00Z' }; },
    peekPending: async () => null, arm: async () => null, consumePending: async () => null, reject: async () => false,
    claim: async id => { const x = rows.get(id); rows.delete(id); return x ? { id, kind: 'change', ...x } : null; },
  };
  return { data, sent, deps, card: () => rows.get('mcpx_zztest1'), propose: (action_id, target, changes) => X.proposeChange(deps, { action_id, target, changes }) };
}

test('an owner is named, with the current value, and no bank or IC detail', async () => {
  const t = erp();
  assert.equal((await t.propose('owners_update', { id: 'ZZTEST-O1' }, { displayName: 'ZZTEST New' })).ok, true);
  assert.match(t.card().summary, /owner ZZTEST Tan\n[\s\S]*Name: ZZTEST Tan -> ZZTEST New/);
  assert.equal((await t.propose('owners_delete', { id: 'ZZTEST-O1' }, {})).ok, true);
  assert.equal(t.card().payload.label, 'ZZTEST Tan');
  assert.equal(t.card().payload.before.email, 'zztest@example.invalid');
  assert.doesNotMatch(JSON.stringify(t.card()), /9876|5432|ZZTEST Bank/);
});

test('a unit is named with its building, on a change, a contract and a delete', async () => {
  for (const [action, changes] of [['units_update', { bedrooms: 2 }], ['units_delete', {}], ['units_contract_extend', { startsOn: '2027-01-01', endsOn: '2027-12-31' }]]) {
    const t = erp(), p = await t.propose(action, { id: 'ZZTEST-U1' }, changes);
    assert.equal(p.ok, true, p.message);
    assert.equal(t.card().payload.label, 'ZZTEST Tower A-1', action);
  }
});

test('an owner or unit with no name to show is never proposed for deletion', async () => {
  assert.equal((await erp(d => { d['/api/owners'].data[0].displayName = ''; }).propose('owners_delete', { id: 'ZZTEST-O1' }, {})).status, 403);
  assert.equal((await erp(d => { Object.assign(d['/api/units/detail'].unit, { unitNumber: '', propertyName: '' }); }).propose('units_delete', { id: 'ZZTEST-U1' }, {})).status, 403);
});

test('assigning a clean names who has it and who gets it, and still sends the ids', async () => {
  const t = erp(), p = await t.propose('housekeeping_tasks_assign', { id: 'ZZTEST-T1' }, { cleanerIds: ['zz-c3'], mode: 'replace' });
  assert.equal(p.ok, true, p.message);
  assert.match(t.card().summary, /ZZTEST Tower A-1, ZZTEST clean, 2026-12-26/);
  assert.match(t.card().summary, /Cleaners: ZZTEST Ali -> ZZTEST Siti \(ZZTEST Clean Co, zz-c3\)/);
  assert.equal((await X.approveChange(t.deps, 'mcpx_zztest1')).ok, true);
  assert.deepEqual(t.sent, [{ cleanerIds: ['zz-c3'], mode: 'replace' }]);
});

test('taking everyone off says so; an unknown or inactive cleaner is refused', async () => {
  const t = erp();
  assert.equal((await t.propose('housekeeping_tasks_assign', { id: 'ZZTEST-T1' }, { cleanerIds: [] })).ok, true);
  assert.match(t.card().summary, /Cleaners: ZZTEST Ali -> nobody/);
  for (const changes of [{ cleanerIds: ['zz-c1', 'zz-none'] }, { cleanerId: 'zz-c4' }, { assigneeId: 'zz-c2' }, { cleanerIds: [null] }]) {
    assert.equal((await t.propose('housekeeping_tasks_assign', { id: 'ZZTEST-T1' }, changes)).status, 400, JSON.stringify(changes));
  }
  assert.equal((await t.propose('housekeeping_tasks_assign', { id: 'ZZTEST-T1' }, { assigneeId: 'zz-u2' })).ok, true);
});

test('moving a clean shows the time it has now, and a time changed meanwhile is refused', async () => {
  const t = erp();
  assert.equal((await t.propose('cleaning_job_update', { id: 'ZZTEST-T1' }, { scheduledFor: '14:00', dueAt: '16:00' })).ok, true);
  assert.match(t.card().summary, /Start time: 26\/12\/2026 11:00 -> 14:00/);
  t.data['/api/housekeeping/tasks/ZZTEST-T1'].scheduledFor = '2026-12-26T04:00:00.000Z';
  assert.equal((await X.approveChange(t.deps, 'mcpx_zztest1')).ok, false);
  assert.equal(t.sent.length, 0);
  const src = readFileSync(new URL('../../functions/api/housekeeping/tasks/[id].ts', import.meta.url), 'utf8');
  assert.match(src, /title: t\.title \?\? null, scheduledFor: t\.scheduled_for \?\? null, dueAt: t\.due_at \?\? null/);
});

test('an inventory change names the item and its unit, and shows what it is now', async () => {
  const t = erp();
  assert.equal((await t.propose('inventory_update', {}, { id: 'ZZTEST-I1', condition: 'damaged' })).ok, true);
  assert.match(t.card().summary, /: ZZTEST TV, ZZTEST Tower A-2\n[\s\S]*Condition: Fair -> Damaged/);
  assert.equal(t.card().payload.entityId, 'ZZTEST-I1');
  assert.equal(t.card().payload.watch.condition, 'fair');
  assert.equal((await t.propose('inventory_update', {}, { condition: 'damaged' })).status, 400);
  assert.equal((await t.propose('inventory_update', {}, { id: 'ZZTEST-NONE', condition: 'damaged' })).status, 404);
  const bad = await t.propose('inventory_update', {}, { id: 'ZZTEST-I1', condition: 'replaced' });
  assert.equal(bad.status, 400);
  assert.match(bad.message, /Good, Fair, Replace soon or Damaged/);
});

test('the AI is told the values a field takes, and they are the ones the route takes', async () => {
  const list = await X.listWriteActions(erp().deps, { module: 'units' });
  const values = list.body.actions.find(a => a.id === 'inventory_update').allowedValues;
  const src = readFileSync(new URL('../../functions/api/inventory/index.ts', import.meta.url), 'utf8');
  const taken = name => [...src.match(new RegExp(`const ${name} = \\[([^\\]]+)`))[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(values.condition, taken('CONDITIONS'));
  assert.deepEqual(list.body.actions.find(a => a.id === 'inventory_create').allowedValues.category, taken('CATEGORIES'));
});

test('switching a guest message rule names the rule and shows it going from on to off', async () => {
  const t = erp(d => { d['/api/automations'] = { data: [{ id: 'zz-rule', name: 'ZZTEST welcome message', isActive: true }, { id: 'zz-other', name: 'ZZTEST other', isActive: false }] }; });
  const p = await t.propose('automations_update', {}, { id: 'zz-rule', isActive: false });
  assert.equal(p.ok, true, p.message);
  assert.match(t.card().summary, /ZZTEST welcome message/);
  assert.match(t.card().summary, /Yes -> No|On -> Off/i);
  assert.equal((await t.propose('automations_update', {}, { isActive: false })).ok, false);
  assert.equal((await t.propose('automations_update', {}, { id: 'zz-gone', isActive: false })).ok, false);
});
