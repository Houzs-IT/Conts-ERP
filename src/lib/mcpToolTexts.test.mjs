// node --test src/lib/mcpToolTexts.test.mjs. Drill, 25 Dec 2026: the AI was told the wrong approval step, offered a
// checkout time it could not send, and had to guess the words a field takes. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const X = await import('../../functions/_lib/mcpChange.ts');
const { CATALOG, WRITE_MODULES, catalogEntry } = await import('../../functions/_lib/mcpCatalog.ts');
const read = f => readFileSync(new URL(`../../functions/${f}`, import.meta.url), 'utf8');
const tool = n => X.CHANGE_TOOLS.find(t => t.name === n);
const ON = { main: true, high: true, modules: Object.fromEntries(WRITE_MODULES.map(m => [m, true])) };
const reservation = { id: 'ZZTEST-R1', externalRef: 'ZZTEST-1', state: 'confirmed', checkInTime: '15:00', checkOutTime: '12:00' };
const deps = rows => {
  const get = async () => ({ ok: true, status: 200, value: structuredClone(reservation) });
  return { switches: async () => ON, ready: async () => true, can: async () => true, read: get, readRaw: get, audit: async () => {}, createPending: async x => { rows.push(x); return { id: 'mcpx_zztest1', expiresAt: '2099-01-01T00:00:00Z' }; } };
};

test('the values offered are the ones the routes take', () => {
  const src = read('_lib/maintenance.ts');
  const taken = name => [...src.match(new RegExp(`const ${name} = \\[([^\\]]+)`))[1].matchAll(/'([^']+)'/g)].map(m => m[1]).sort();
  for (const id of ['maintenance_job_update', 'maintenance_issues_create']) {
    const v = catalogEntry(id).values;
    for (const [k, name] of [['urgency', 'URGENCIES'], ['severity', 'SEVERITIES'], ['jobType', 'JOB_TYPES']]) assert.deepEqual([...v[k]].sort(), taken(name), `${id} ${k}`);
  }
  for (const e of CATALOG.filter(x => x.values && Array.isArray(x.body))) for (const k of Object.keys(e.values)) assert.ok(e.body.includes(k), `${e.id} ${k}`);
  assert.deepEqual(tool('propose_maintenance_update').inputSchema.properties.state.enum, ['reopened']);
  assert.deepEqual(tool('propose_maintenance_job').inputSchema.properties.urgency.enum, ['normal', 'urgent']);
});

test('the checkout time can be changed, with before and after', async () => {
  const rows = [];
  assert.ok(tool('propose_reservation_details').inputSchema.properties.checkOutTime);
  const p = await X.proposeChange(deps(rows), { action_id: 'reservation_details', target: { id: 'ZZTEST-R1' }, changes: { checkOutTime: '14:00' } });
  assert.equal(p.ok, true, p.message);
  assert.match(rows[0].summary, /Checkout time: 12:00 -> 14:00/);
  assert.match(catalogEntry('reservation_details').summary, /free of charge/);
  assert.match(tool('propose_reservation_details').inputSchema.properties.checkOutTime.description, /reservations_late_checkout_create/);
});

test('the approval step is described as it really is', () => {
  assert.doesNotMatch(tool('list_write_actions').description, /typed second confirmation/);
  assert.match(tool('list_write_actions').description, /clicks Approve in The Conts ERP/);
  assert.match(tool('propose_reservation_status').description, /Checking out, cancelling, a no-show/);
  const high = catalogEntry('reservation_status').highWhen.state;
  assert.ok(['cancelled', 'no_show', 'checked_out'].every(s => high.includes(s)));
});

test('a plain meeting has one way in; one only this action can make keeps its Approve', async () => {
  const rows = [], plain = { title: 'ZZTEST', start: '2099-01-01T10:00', end: '2099-01-01T11:00' };
  const p = await X.proposeChange(deps(rows), { action_id: 'meeting_book', changes: plain });
  assert.equal(p.ok, false);
  assert.match(p.message, /propose_meeting/);
  const r = await X.proposeChange(deps(rows), { action_id: 'meeting_book', changes: { ...plain, repeat: 'weekly' } });
  assert.equal(r.ok, true, r.message);
  assert.equal(rows[0].tier, 'high');
});

test('whoami and the module list name the system and say whether changes are on', () => {
  const s = read('_lib/mcpServer.ts');
  assert.match(s, /system: 'The Conts ERP', address: originOf\(request\), name: id\.user\.fullName/);
  assert.match(s, /system: 'The Conts ERP', readOnly: !actions, changes:/);
});
