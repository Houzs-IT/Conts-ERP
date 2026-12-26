// node --test src/lib/statementsHeader.test.mjs. Owner statements (walk W7-24): the header read "Sep 2026 period · 3
// statements · 0 not yet sent" while all 3 were drafts, and Lim Chee Keong's row read "Income RM 1,860.00 · operator share
// RM 465.00 · deductions RM 0.00" and ended in RM 0.00 with no word of the RM 1,395.00 Owner Adjustment that took the rest.
// GET /api/statements on real SQL (PGlite) and the page's own rules; ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const statements = (await import('../../functions/api/statements/index.ts')).onRequestGet;
const { notYetSent, statementLine, signedRm } = await import('./statementCounts.ts');

const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
await db.exec(`
  create schema pos; set search_path = pos;
  create table properties (id text primary key, name text);
  create table owners (id text primary key, display_name text, user_id text);
  create table units (id text primary key, owner_id text, property_id text, unit_number text, unit_code text);
  create table owner_statements (id text primary key, owner_id text, period_start text, period_end text, state text,
    gross_booking_value int default 0, management_fee int default 0, expenses_total int default 0, adjustments_total int default 0,
    net_payout int default 0, currency text default 'MYR', generated_at text, finalised_at text, sent_at text, created_at text, source text default 'generated');
  insert into properties values ('zz-p', 'ZZTEST Residences');
  insert into owners values ('zz-o1', 'ZZTEST Lim', null), ('zz-o2', 'ZZTEST Tan', null), ('zz-o3', 'ZZTEST Goh', null);
  insert into units values ('zz-u1', 'zz-o1', 'zz-p', '#2207', null), ('zz-u2', 'zz-o2', 'zz-p', '#A-12-03', null), ('zz-u3', 'zz-o3', 'zz-p', '#B-08-11', null);
  insert into owner_statements (id, owner_id, period_start, period_end, state, gross_booking_value, management_fee, expenses_total, adjustments_total, net_payout, generated_at, created_at) values
    -- The walk's row: 75% of RM 1,860.00 is RM 1,395.00, and an Owner Adjustment of the same amount takes all of it.
    ('zz-s1', 'zz-o1', '2026-09-01', '2026-09-30', 'provisional', 186000, 46500, 0, -139500, 0, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'),
    ('zz-s2', 'zz-o2', '2026-09-01', '2026-09-30', 'provisional', 120000, 30000, 13800, 0, 76200, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'),
    ('zz-s3', 'zz-o3', '2026-09-01', '2026-09-30', 'provisional', 160700, 40175, 0, 20000, 140525, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z');
`);
const env = { SESSION_SECRET: 'zztest-session-secret-0123456789abcdef', TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };

async function read(query) {
  const token = await signSession(env.SESSION_SECRET, { userId: 'zz-boss', email: 'zztest.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const res = await statements({ request: new Request(`https://erp.zztest.invalid/api/statements?${query}`, { headers: { cookie: `tc_session=${token}` } }), env, params: {} });
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}

test('drafts count as not yet sent; the final-only count the Dashboard and the AI Connector read stays as it was', async () => {
  const r = await read('period=2026-09');
  const sep = r.periods.find(p => p.period === '2026-09');
  assert.equal(notYetSent(sep), 3);
  assert.equal(r.summary.notSent, 0, 'summary.notSent is still final and not sent: ready to send');
  assert.equal(notYetSent({ provisional: 1, finalised: 2 }), 3);
  // The page's header and its Net Payout tile read this rule, not the final-only count.
  assert.match(readFileSync(new URL('../pages/StatementsPage.tsx', import.meta.url), 'utf8'), /const notSent = current \? notYetSent\(current\)/);
});

test('each row and the totals close: income less operator share and deductions, plus Owner Adjustments, is the payout', async () => {
  const r = await read('period=2026-09');
  for (const s of r.data) assert.equal(s.grossBookingValue - s.managementFee - s.expensesTotal + s.adjustmentsTotal, s.netPayout, s.ownerName);
  const t = r.totals;
  assert.equal(t.adjustments, -119500);
  assert.equal(t.gross - t.fee - t.expenses + t.adjustments, t.net);
  const lim = r.data.find(s => s.ownerName === 'ZZTEST Lim');
  assert.equal(statementLine(lim), 'Income RM 1,860.00 · operator share RM 465.00 · deductions RM 0.00 · owner adjustments − RM 1,395.00');
  // No adjustment, no extra words.
  assert.equal(statementLine(r.data.find(s => s.ownerName === 'ZZTEST Tan')), 'Income RM 1,200.00 · operator share RM 300.00 · deductions RM 138.00');
  assert.equal(signedRm(20000), '+ RM 200.00');
});
