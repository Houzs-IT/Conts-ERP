// node --test src/lib/maintenanceOpen.test.mjs. "How many maintenance jobs are open?" (card M15, walk W7-33): the Dashboard
// (GET /api/dashboard/today), the Maintenance header (GET /api/maintenance/issues, first view and full list) and the unit
// page read one fixture on real SQL (PGlite). Open means not done; awaiting owner approval, waiting for the office and a
// pass key for a later day are parts of it. In the walk the three read 2, 0 and 1. Synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const dashboard = (await import('../../functions/api/dashboard/today.ts')).onRequestGet;
const jobs = (await import('../../functions/api/maintenance/issues.ts')).onRequestGet;
const { isOpenJob, OPEN_JOB_SQL, onOpenTab, awaitingOwner, waitingFor, isOffDayPassKey } = await import('./maintenanceOrder.ts');

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
const day = (offset) => new Date(Date.now() + 8 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);
const AGO = `${day(-3)}T02:00:00Z`;

await db.exec(`
  create schema pos; set search_path = pos;
  create table properties (id text primary key, name text);
  create table owners (id text primary key, user_id text);
  create table units (id text primary key, property_id text, owner_id text, unit_number text, unit_code text);
  create table users (id text primary key, full_name text);
  create table reservations (id text primary key, unit_id text, channel text, state text, check_in text, check_out text);
  create table tasks (id text primary key, unit_id text, kind text, state text, scheduled_for text, due_at text, created_at text);
  create table message_threads (id text primary key, is_read int);
  create table maintenance_skus (id text primary key, code text, name text);
  create table documents (id text primary key, maintenance_id text, kind text);
  create table expenses (id text primary key, maintenance_id text, amount int, incurred_on text);
  create table maintenance_windows (id text primary key, issue_id text, starts_at text, ends_at text, note text);
  create table maintenance_issues (id text primary key, unit_id text, title text, detail text, state text, category text, urgency text,
    job_type text, severity text, due_on text, office_reason text, needs_parts int, parts_arrived_at text, support_requested_at text,
    owner_approval_required int, owner_approved_at text, charge_to text, source text, source_task_id text, vendor_name text, assignee_kind text,
    reported_by text, reported_at text, resolved_at text, blocks_unit int, blocked_from text, blocked_to text, sku_id text,
    started_at text, ended_at text, quoted_amount int, final_amount int);

  insert into properties values ('zz-p', 'ZZTEST Residences');
  insert into units (id, property_id, unit_number) values ('zz-u1', 'zz-p', '#B-08-11'), ('zz-u2', 'zz-p', '#2207'), ('zz-u3', 'zz-p', '#A-12-03');
  insert into maintenance_issues (id, unit_id, title, state, category, urgency, job_type, due_on, office_reason, owner_approval_required, owner_approved_at,
      charge_to, vendor_name, reported_at, resolved_at, started_at, blocks_unit) values
    -- The walk's two jobs: both wait for their owner's approval.
    ('zz-m1', 'zz-u1', 'Aircon leaking', 'open', 'aircon', 'normal', 'normal', null, null, 1, null, 'owner', null, '${AGO}', null, null, 0),
    ('zz-m2', 'zz-u2', 'Door lock', 'open', 'other', 'normal', 'normal', null, null, 1, null, 'owner', null, '${AGO}', null, null, 0),
    -- Done: not open anywhere.
    ('zz-m3', 'zz-u1', 'Site check', 'resolved', 'other', 'normal', 'normal', null, null, 0, null, 'the_conts', 'ZZTEST Tech', '${AGO}', '${AGO}', '${AGO}', 0),
    -- Under way, a damage report waiting for the office, and a pass key handover ten days ahead.
    ('zz-m4', 'zz-u3', 'Leaking tap', 'in_progress', 'plumbing', 'urgent', 'urgent', null, null, 0, null, 'owner', 'ZZTEST Tech', '${AGO}', null, '${AGO}', 0),
    ('zz-m5', 'zz-u3', 'Broken lamp', 'open', 'electrical', 'normal', 'normal', null, 'damage_report', 0, null, 'owner', null, '${AGO}', null, null, 0),
    ('zz-m6', 'zz-u2', 'Pass key', 'open', 'other', 'normal', 'pass_key', '${day(10)}', null, 0, null, 'the_conts', null, '${AGO}', null, null, 0);
`);
const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

async function read(handler, path) {
  const token = await signSession(env.SESSION_SECRET, { userId: 'zz-boss', email: 'zztest.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const res = await handler({ request: new Request(`https://erp.zztest.invalid/api/${path}`, { headers: { cookie: `tc_session=${token}` } }), env, params: {}, waitUntil: () => {} });
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}

test('the Dashboard, the Maintenance header and the unit page count the same open jobs', async () => {
  const dash = (await read(dashboard, 'dashboard/today')).rows.find(r => r.key === 'maintenance_open').count;
  const first = (await read(jobs, 'maintenance/issues?view=open&limit=50')).summary;
  const all = (await read(jobs, 'maintenance/issues')).data;
  const open = all.filter(isOpenJob);
  assert.equal(dash, 5);
  assert.equal(first.open, dash, 'the header before the full list lands');
  assert.equal(open.length, dash, 'the header once the full list is in');

  // The unit page counts with the same SQL rule (functions/api/units/detail.ts), one unit at a time.
  const perUnit = Object.fromEntries((await db.query(`SELECT m.unit_id, count(*)::int AS n FROM maintenance_issues m WHERE ${OPEN_JOB_SQL('m')} GROUP BY 1`)).rows.map(r => [r.unit_id, r.n]));
  assert.deepEqual(perUnit, { 'zz-u1': 1, 'zz-u2': 2, 'zz-u3': 2 });
  for (const [unit, n] of Object.entries(perUnit)) assert.equal(open.filter(i => i.unitId === unit).length, n, unit);
  assert.match(readFileSync(new URL('../../functions/api/units/detail.ts', import.meta.url), 'utf8'), /\$\{OPEN_JOB_SQL\('m'\)\}\) AS open_jobs/);
});

test('awaiting owner approval, waiting for the office and a pass key for later are parts of open, beside To work on', async () => {
  const first = (await read(jobs, 'maintenance/issues?view=open&limit=50')).summary;
  assert.equal(first.toWork, 1);
  assert.equal(first.approval, 2);
  assert.equal(first.office, 1);
  assert.equal(first.urgent, 1);
  const all = (await read(jobs, 'maintenance/issues')).data.filter(isOpenJob);
  const tomorrow = day(1);
  const parts = { toWork: all.filter(i => onOpenTab(i, tomorrow)).length, approval: all.filter(awaitingOwner).length,
    office: all.filter(i => !!waitingFor(i)).length, passKeyLater: all.filter(i => isOffDayPassKey(i, tomorrow)).length };
  assert.deepEqual(parts, { toWork: 1, approval: 2, office: 1, passKeyLater: 1 });
  assert.equal(Object.values(parts).reduce((s, n) => s + n, 0), all.length);
});
