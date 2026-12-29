// node --test src/lib/ownRecords.test.mjs. A record's history, the driver list and the cleaner list follow the same
// rule as the screen of the record itself: the real handlers, a stand-in database. Synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const audit = (await import('../../functions/api/audit/index.ts')).onRequestGet;
const feed = (await import('../../functions/api/system/health/audit-feed.ts')).onRequestGet;
const drivers = (await import('../../functions/api/drivers/index.ts')).onRequestGet;
const cleaners = (await import('../../functions/api/housekeeping/cleaners.ts')).onRequestGet;
const { maskSecrets } = await import('../../functions/_lib/auditMask.ts');

const row = (table, action, before, after) => ({ id: 1, actor_id: 'zz-u', actor_label: 'ZZTEST', action, entity_table: table, entity_id: 'zz-1',
  before_state: before && JSON.stringify(before), after_state: after && JSON.stringify(after), source: 'web', occurred_at: '2026-12-01T00:00:00.000Z', actor_role: null });

let seq = 0;
/** Calls a handler as a person holding `areas` (area -> level). `rows` is what the trail holds; `sent` collects the SQL. */
async function call(handler, path, { areas = {}, role = 'operations_staff', kind = 'staff', rows = [], sent = [] } = {}) {
  const userId = `zz-person-${++seq}`;
  const TX = { unsafe: async sql => {
    sent.push(sql);
    if (/FROM access_rules/.test(sql)) return Object.entries(areas).map(([area, level]) => ({ scope: 'user', scope_id: userId, area, level }));
    if (/FROM audit_log a LEFT JOIN/.test(sql) || /SELECT a\.id, a\.occurred_at/.test(sql)) return rows;
    if (/SELECT 1 AS x FROM tasks|SELECT 1 AS x FROM maintenance_issues/.test(sql)) return [{ x: 1 }];
    if (/FROM drivers/.test(sql)) return [{ id: 'zz-d', driver_code: 'ZZ1', name: 'ZZTEST Driver', phone: '+60100000000', ic_number: '000000-00-0000', vehicle: null, active: 1 }];
    if (/FROM cleaners c/.test(sql) && /ORDER BY/.test(sql)) return [{ id: 'zz-c', full_name: 'ZZTEST Cleaner', employment_type: 'internal', phone: '+60100000001', employee_id: 'ZZ-E1', is_active: 1, busy: 0, overdue: 0 }];
    if (/count\(\*\)/.test(sql)) return [{ n: rows.length }];
    return [];
  } };
  const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX };
  const token = await signSession(env.SESSION_SECRET, { userId, email: 'zz@zztest.invalid', role, kind, fullName: 'ZZTEST' }, 1, 1);
  const res = await handler({ request: new Request(`https://erp.zztest.invalid/api/${path}`, { headers: { cookie: `tc_session=${token}` } }), env, params: {}, waitUntil: () => {} });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  return body;
}
const history = async (table, rows, who) => (await call(audit, `audit?entityTable=${table}&entityId=zz-1&rows=1`, { ...who, rows })).data[0];

const BOSS = { role: 'management', kind: 'management' };
const CLEANER = { role: 'housekeeper', kind: 'cleaning' };

test('guest details in a history are only said to be set or empty, whoever reads', async () => {
  const rows = [row('guests', 'guests.update', { id_number: '000000-00-0000', date_of_birth: null, email: 'a@zztest.invalid', full_name: 'ZZTEST A' },
    { id_number: '111111-11-1111', date_of_birth: '2000-01-01', email: '', full_name: 'ZZTEST B' })];
  for (const who of [{ areas: { guests: 'view' } }, BOSS]) {
    const h = await history('guests', rows, who);
    assert.deepEqual(h.before, { id_number: 'set', date_of_birth: 'empty', email: 'set', full_name: 'ZZTEST A' });
    assert.deepEqual(h.after, { id_number: 'set', date_of_birth: 'set', email: 'empty', full_name: 'ZZTEST B' });
  }
  const app = await history('guests', [row('guests', 'guest.update', { idNumber: 'empty', phone: '+60100000000', notes: 'set' }, null)], BOSS);
  assert.deepEqual(app.before, { idNumber: 'empty', phone: 'set', notes: 'set' });
});

const TASK = [row('tasks', 'tasks.update', null, { state: 'resolved', amount: 5000, cleaner_pay: 3000, cleanerPay: 3000, external_phone: '+60100000000', external: { phone: '+60100000000', address: 'ZZ' } })];

test('cleaner pay needs its own grant; a cleaner sees no money or client phone', async () => {
  const office = await history('tasks', TASK, { areas: { cleaning: 'view' } });
  assert.deepEqual(Object.keys(office.after).sort(), ['amount', 'external', 'external_phone', 'state']);
  const paid = await history('tasks', TASK, { areas: { cleaning: 'view', cleaningPay: 'view' } });
  assert.equal(paid.after.cleaner_pay, 3000);
  const cleaner = await history('tasks', TASK, CLEANER);
  assert.deepEqual(cleaner.after, { state: 'resolved', external: { address: 'ZZ' } });
  assert.equal((await history('tasks', TASK, BOSS)).after.cleanerPay, 3000);
});

test('outside billing amounts in a history need the outside billing grant', async () => {
  const rows = [row('tasks', 'cleaning.payment', { cleaning_billed_sen: 7000 }, { invoiceNo: 'ZZ-1', amountSen: 7000, totalSen: 7000 })];
  const without = await history('tasks', rows, { areas: { cleaning: 'view', cleaningPay: 'view' } });
  assert.deepEqual([without.before, without.after], [{}, { invoiceNo: 'ZZ-1' }]);
  const granted = await history('tasks', rows, { areas: { cleaning: 'view', cleaningBilling: 'view' } });
  assert.equal(granted.after.amountSen, 7000);
  assert.equal(granted.before.cleaning_billed_sen, 7000);
  assert.equal((await history('tasks', rows, BOSS)).after.totalSen, 7000);
});

test('a cleaner or technician does not get the raw row entries', async () => {
  const sent = [];
  await call(audit, 'audit?entityTable=tasks&entityId=zz-1&rows=1', { ...CLEANER, sent });
  assert.ok(sent.some(s => /a\.source <> 'row'/.test(s)));
  const office = [];
  await call(audit, 'audit?entityTable=tasks&entityId=zz-1&rows=1', { ...BOSS, sent: office });
  assert.ok(!office.some(s => /a\.source <> 'row'/.test(s)));
});

test('a unit\'s cleaner pay follows the same grant', async () => {
  const rows = [row('units', 'cleaning.unit_price', null, { internalCost: 3000, externalCharge: 5000 })];
  assert.deepEqual((await history('units', rows, { areas: { properties: 'view' } })).after, { externalCharge: 5000 });
  assert.equal((await history('units', rows, BOSS)).after.internalCost, 3000);
});

const JOB = [row('maintenance_issues', 'maintenance.items', { quoted_amount: 1, final_amount: 2, contractor_amount: 3 },
  { quotedAmount: 100, internalCost: 50, finalAmount: 90, items: [{ name: 'ZZ part', qty: 1, owner_price: 100, internal_cost: 50 }] })];

test('repair amounts need Finance', async () => {
  for (const who of [{ areas: { maintenance: 'view' } }, { role: 'technician', kind: 'maintenance' }]) {
    const h = await history('maintenance_issues', JOB, who);
    assert.deepEqual(h.before, {});
    assert.deepEqual(h.after, { items: [{ name: 'ZZ part', qty: 1 }] });
  }
  const finance = await history('maintenance_issues', JOB, { areas: { maintenance: 'view', finance: 'view' } });
  assert.equal(finance.after.quotedAmount, 100);
  assert.equal(finance.after.items[0].internal_cost, 50);
});

test('the System health feed follows the same rule', async () => {
  const rows = [row('guests', 'guests.update', null, { id_number: '000000-00-0000' })];
  const { data } = await call(feed, 'system/health/audit-feed', { ...BOSS, rows });
  assert.deepEqual(data[0].after, { id_number: 'set' });
});

test('driver phone and IC number are for Transportation; everyone still picks by name', async () => {
  const other = (await call(drivers, 'drivers')).data[0];
  assert.deepEqual([other.name, other.phone, other.icNumber], ['ZZTEST Driver', '', '']);
  const transport = (await call(drivers, 'drivers', { areas: { scTransportPlan: 'view' } })).data[0];
  assert.deepEqual([transport.phone, transport.icNumber], ['+60100000000', '000000-00-0000']);
});

test('cleaner phone and employee ID are for Cleaning and HR; everyone still picks by name', async () => {
  const other = (await call(cleaners, 'housekeeping/cleaners')).data[0];
  assert.deepEqual([other.name, other.phone, other.employeeId], ['ZZTEST Cleaner', null, null]);
  for (const areas of [{ cleaning: 'view' }, { hr: 'view' }]) {
    const c = (await call(cleaners, 'housekeeping/cleaners', { areas })).data[0];
    assert.deepEqual([c.phone, c.employeeId], ['+60100000001', 'ZZ-E1']);
  }
});

test('the trigger (0473 then 0575) and the app mask the same ID fields, and keep "set" and "empty"', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec('create schema pos; set search_path = pos;');
  const fn = file => readFileSync(new URL(`../../migrations-pg/${file}`, import.meta.url), 'utf8')
    .match(/create or replace function pos\.audit_secret_key[\s\S]*?\$\$;?[\s\S]*?\$\$;/)[0];
  await db.exec(fn('0473_audit_trail.sql'));
  await db.exec(fn('0575_audit_mask_id_number.sql'));
  const secret = async k => (await db.query('select pos.audit_secret_key($1) as s', [k])).rows[0].s;
  for (const k of ['id_number', 'idNo', 'date_of_birth', 'dateOfBirth', 'ic_number', 'password_hash']) {
    assert.equal(await secret(k), true, k);
    assert.equal(maskSecrets({ [k]: 'x' })[k], '***', k);
  }
  for (const k of ['id_type', 'bank_account_id', 'bank_account_last4']) assert.equal(await secret(k), false, k);
  assert.deepEqual(maskSecrets({ idNumber: 'set', date_of_birth: 'empty' }), { idNumber: 'set', date_of_birth: 'empty' });
  await db.close();
});
