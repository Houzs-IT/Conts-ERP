// node --test src/lib/stayMonths.test.mjs (npm test). What guests paid goes to the months they stayed (chew, 21 Dec 2026: how
// much is the payout, which month is the nights). Two halves on real SQL (PGlite): the view that says which booking each
// ledger line is for (migration 0555, public.conts_stay_income), and the engine's entries made from it (engine/backend/src/
// conts/stay-months.ts, whose rule has its own tests there). Made-up bookings, dated around today: the view leaves old ones out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { outputFiles: [bundle] } = await build({
  stdin: { contents: `export * from './conts/stay-months'; export { reverseJournal } from './acc/engine'; export { pgTransactionSupabase } from './scm/lib/pg-supabase-transaction';`, resolveDir: join(root, 'engine/backend/src'), loader: 'ts' },
  bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error',
});
const engine = await import(`data:text/javascript;base64,${Buffer.from(bundle.text).toString('base64')}`);

const db = new PGlite();
const rows = async (sql, ...args) => (await db.query(sql, args)).rows;
await db.exec(`
  create role anon; create role authenticated; create role service_role; create role scm_engine;
  create schema scm; create schema pos;
  create table public.companies (id int, code text); insert into public.companies values (1, 'CONTS');
  create table scm.acc_company_settings (company_id int, ledger_start_date date, fiscal_year_end_month int); insert into scm.acc_company_settings values (1, '2026-09-01', 8);
  create table scm.accounts (company_id int, account_code text, account_name text, account_type text, parent_code text, section text, is_active boolean default true, unique (company_id, account_code));
  insert into scm.accounts (company_id, account_code, account_type) values (1, '310-0010', 'ASSET'), (1, '550-0010', 'INCOME'), (1, '550-0020', 'INCOME'), (1, '550-0040', 'INCOME');
  create table scm.journal_entries (id uuid primary key default gen_random_uuid(), company_id int, je_no text, entry_date date, source_type text, source_doc_no text, narration text,
    total_debit_sen int, total_credit_sen int, posted boolean default false, reversed boolean default false, reversed_by_je uuid);
  create table scm.journal_entry_lines (id uuid primary key default gen_random_uuid(), company_id int, journal_entry_id uuid, line_no int, account_code text, debit_sen int, credit_sen int,
    party_type text, party_code text, party_name text, notes text, department text, project_id int, unit_id text, sub_department_id uuid);
  create sequence scm.doc_no; create function scm.next_doc_no_n(text, int) returns int language sql as $$ select nextval('scm.doc_no')::int $$;
  create view scm.v_gl_entries as select l.id as line_id, j.je_no, j.entry_date, j.source_type, j.source_doc_no, l.account_code, l.debit_sen, l.credit_sen, l.notes, j.posted, j.company_id, j.reversed, j.reversed_by_je, l.sub_department_id, l.unit_id
    from scm.journal_entry_lines l join scm.journal_entries j on j.id = l.journal_entry_id where j.posted;
  create table pos.reservations (id text primary key, unit_id text, channel text, external_ref text, state text default 'confirmed', check_in text, check_out text, gross_booking_value int, channel_fee int, collected_revenue int, guest_id text);
  create table pos.reservation_unit_moves (reservation_id text, moved_on text, from_unit_id text, to_unit_id text);
  begin; ${readFileSync(join(root, 'migrations-pg/0555_stay_income_by_month.sql'), 'utf8')} commit;
`);

/** A day counted from the 1st of this month: day(-2) is the last but one of last month. */
const now = new Date(Date.now() + 8 * 3600e3), day = n => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1 + n)).toISOString().slice(0, 10);
const [last, here] = [day(-1).slice(0, 7), day(0).slice(0, 7)], end = month => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10);
const spoken = d => `${+d.slice(8)}/${+d.slice(5, 7)}`, monthName = d => new Date(`${d.slice(0, 7)}-01`).toLocaleString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase();
const stay = (id, unit, channel, ref, from, to, host) => rows(`insert into pos.reservations (id, unit_id, channel, external_ref, check_in, check_out, gross_booking_value, channel_fee, guest_id) values ($1, $2, $3, $4, $5, $6, $7, 100, 'a-guest')`, id, unit, channel, ref, from, to, host + 100);
/** Money in the bank for stays: [account, sen, unit, words]. */
async function paid(on, source, ...lines) {
  const sum = lines.reduce((n, l) => n + l[1], 0);
  const [{ id }] = await rows(`insert into scm.journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, posted) values (1, gen_random_uuid()::text, $1, $2, gen_random_uuid()::text, true) returning id`, on, source);
  for (const [account, sen, unit, words] of [['310-0010', -sum, null, null], ...lines]) await rows(`insert into scm.journal_entry_lines (company_id, journal_entry_id, account_code, debit_sen, credit_sen, unit_id, notes, department) values (1, $1, $2, $3, $4, $5, $6, 'rental')`, id, account, Math.max(0, -sen), Math.max(0, sen), unit, words);
}
const sb = engine.pgTransactionSupabase({ unsafe: (sql, args = []) => rows(sql, ...args) });
/** In a transaction, as the engine runs. */
async function inTx(work) { await db.exec('begin'); const out = await work(); await db.exec('commit'); return out; }
/** The engine's run, and how many entries it wrote. */
async function run() {
  const count = async () => (await rows(`select count(*)::int as n from scm.journal_entries where source_type = 'STM'`))[0].n, before = await count();
  await inTx(() => engine.saveStays(sb, 1));
  return await count() - before;
}
/** Income by month of the lines whose unit this is, and what is left between the months. */
const income = async unit => Object.fromEntries((await rows(`select to_char(entry_date, 'YYYY-MM') as month, sum(credit_sen - debit_sen)::int as sen from scm.v_gl_entries
  where unit_id = $1 and account_code like '550%' and not reversed and reversed_by_je is null group by 1 having sum(credit_sen - debit_sen) <> 0 order by 1`, unit)).map(r => [r.month, r.sen]));
const between = async () => (await rows(`select coalesce(sum(credit_sen - debit_sen), 0)::int as sen from scm.v_gl_entries where account_code = '472-0000' and not reversed and reversed_by_je is null`))[0].sen;
const seen = async unit => [...new Set((await rows('select code from public.conts_stay_income where unit_id = $1 order by code', unit)).map(r => r.code))];

test('a payout stays where it was booked, and what is for other nights goes to their month, once', async () => {
  await stay('r1', 'u1', 'airbnb', 'HMZZTEST01', day(-2), day(3), 50000);
  await paid(day(-2), 'ABNB', ['550-0010', 50000, 'u1', 'Reservation: HMZZTEST01 · A GUEST']);
  await stay('r2', 'u2', 'booking_com', '9000000001', day(-4), day(-1), 30000);
  await paid(day(4), 'BKG', ['550-0020', 30000, 'u2', 'Booking.com: 9000000001 · somebody']);
  await stay('r3', 'u3', 'airbnb', 'HMZZTEST03', day(5), day(8), 30000);
  await paid(day(6), 'ABNB', ['550-0010', 30000, 'u3', 'Reservation: HMZZTEST03 · A GUEST']);
  assert.equal(await run(), 2, 'an entry for each of the two months');
  assert.deepEqual([await income('u1'), await income('u2'), await income('u3')], [{ [last]: 20000, [here]: 30000 }, { [last]: 30000 }, { [here]: 30000 }]);
  const made = await rows(`select j.source_doc_no, j.entry_date::text as on_day, l.account_code, l.debit_sen, l.credit_sen, l.unit_id, l.notes, l.department from scm.journal_entries j join scm.journal_entry_lines l on l.journal_entry_id = j.id where j.source_type = 'STM' order by 1, l.line_no`);
  assert.deepEqual([...new Set(made.map(l => `${l.source_doc_no} ${l.on_day}`))], [`STM-${last}-1 ${end(last)}`, `STM-${here}-1 ${end(here)}`]);
  assert.deepEqual(made.filter(l => l.unit_id === 'u1').map(l => [l.account_code, l.debit_sen, l.credit_sen, l.department]), [['550-0010', 30000, 0, 'rental'], ['472-0000', 0, 30000, 'rental'], ['472-0000', 30000, 0, 'rental'], ['550-0010', 0, 30000, 'rental']]);
  assert.ok(made.every(l => l.unit_id && !/guest|somebody/i.test(l.notes)), 'each names its unit and booking, and no guest');
  assert.equal(made[0].notes, `Reservation: HMZZTEST01 · stay ${day(-2)} to ${day(3)}`);
  assert.deepEqual([await between(), await run()], [0, 0]);
});

test('a guest who moved: each unit keeps the nights spent in it', async () => {
  await stay('r4', 'u4', 'airbnb', 'HMZZTEST04', day(-1), day(6), 70000);
  await rows(`insert into pos.reservation_unit_moves values ('r4', $1, 'u4', 'u5')`, day(1));
  await paid(day(-1), 'ABNB', ['550-0010', 20000, 'u4', 'Reservation: HMZZTEST04 · A GUEST'], ['550-0010', 50000, 'u5', 'Reservation: HMZZTEST04 · A GUEST']);
  await run();
  assert.deepEqual([await income('u4'), await income('u5'), await between()], [{ [last]: 10000, [here]: 10000 }, { [here]: 50000 }, 0]);
});

test('money for a direct booking is for the stay its words name, the one worth it, or the next to begin', async () => {
  // Named by the day it begins, though another is worth the money. "Z-25-11" is a unit and no day.
  await stay('d1', 'u6', 'direct', 'ZZ-DIRECT-1', day(1), day(3), 40000);
  await stay('d2', 'u6', 'direct', null, day(20), day(24), 12300);
  await paid(day(-3), 'RCT', ['550-0040', 40000, 'u6', `Z-25-11 STAY ${spoken(day(20))} - ${spoken(day(24))}`]);
  assert.deepEqual(await seen('u6'), ['d2']);
  await stay('d8', 'u12', 'direct', 'ZZ-DIRECT-8', day(4), day(6), 9000);
  await stay('d9', 'u12', 'direct', 'ZZ-DIRECT-9', day(13), day(15), 33300);
  await paid(day(-3), 'RCT', ['550-0040', 9000, 'u12', `Z-25-11 FROM ${+day(13).slice(8)}TH ${monthName(day(13))}`]);
  assert.deepEqual(await seen('u12'), ['ZZ-DIRECT-9']);
  // No day named: the one worth it, though another begins first. A line with a unit's code reads as none.
  await stay('d3', 'u7', 'direct', 'ZZ-DIRECT-3', day(1), day(3), 40000);
  await stay('d4', 'u7', 'direct', 'ZZ-DIRECT-4', day(9), day(12), 22200);
  await paid(day(-3), 'RCT', ['550-0040', 22200, 'u7', 'Z-25-11 BOOKING']);
  assert.deepEqual(await seen('u7'), ['ZZ-DIRECT-4']);
  // None is worth it: the next to begin.
  await stay('d5', 'u8', 'direct', 'ZZ-DIRECT-5', day(-2), day(28), 65000);
  await paid(day(-2), 'RCT', ['550-0040', 60000, 'u8', 'Z-25-11 OFFLINE']);
  await run();
  assert.deepEqual(await income('u8'), { [last]: 4333, [here]: 55667 });
  // Keyed on Airbnb's account: only for the stay it names.
  await stay('d10', 'u13', 'direct', 'ZZ-DIRECT-10', day(1), day(3), 7700);
  await paid(day(-2), 'RCT', ['550-0010', 7700, 'u13', 'Z-25-11 PAYOUT']);
  assert.deepEqual(await seen('u13'), []);
  await paid(day(-2), 'RCT', ['550-0010', 7700, 'u13', `STAY ${spoken(day(1))}`]);
  await run();
  assert.deepEqual([await seen('u13'), await income('u13')], [['ZZ-DIRECT-10'], { [last]: 7700, [here]: 7700 }]);
  // A day named that no stay begins on, a refund that names none, and a cancelled stay: they stay where they are.
  await stay('d6', 'u9', 'direct', 'ZZ-DIRECT-6', day(2), day(5), 11100);
  await paid(day(-3), 'RCT', ['550-0040', 11100, 'u9', `Z-25-11 STAY ${spoken(day(3))}`], ['550-0040', -500, 'u9', 'REFUND']);
  await stay('d7', 'u10', 'direct', 'ZZ-DIRECT-7', day(2), day(5), 11100);
  await rows(`update pos.reservations set state = 'cancelled' where id = 'd7'`);
  await paid(day(-3), 'RCT', ['550-0040', 11100, 'u10', 'ZZ-DIRECT-7']);
  assert.deepEqual([await run(), await seen('u9'), await seen('u10'), await between()], [0, [], [], 0]);
});

test('what changes afterwards is put right by the difference: a stay cancelled, a day more, an entry taken back', async () => {
  await rows(`update pos.reservations set state = 'cancelled' where id = 'r1'`);
  await rows(`update pos.reservations set check_out = $1 where id = 'r4'`, day(7));
  assert.equal(await run(), 2);
  assert.deepEqual([await income('u1'), await income('u4')], [{ [last]: 50000 }, { [last]: 10000, [here]: 10000 }]);
  const [{ id }] = await rows(`select id from scm.journal_entries where source_doc_no = $1`, `STM-${here}-1`), was = [await income('u4'), await income('u5'), await income('u8')];
  await inTx(() => engine.reverseJournal(sb, { companyId: 1, sourceType: 'STM', jeId: id, onOriginalDate: true, narration: () => 'by hand' }));
  assert.deepEqual([await run(), await between(), await run()], [1, 0, 0]);
  assert.deepEqual([await income('u4'), await income('u5'), await income('u8')], was);
  const s = await inTx(() => engine.stayStanding(sb, 1, [], here));
  // Given to this month: 100 + 500 (the guest who moved), 400, 222, 556.67, 90 and 77 (direct); taken out of it: the 300 of Booking.com.
  assert.deepEqual([s.ref, s.state, s.units, s.totalSen], [`STAY ${monthName(here)}${here.slice(2, 4)}`, 'recorded', 8, 164567]);
});

test('an old booking keeps what it has, and the view shows no guest and is for the engine only', async () => {
  await stay('r9', 'u11', 'airbnb', 'HMZZTEST09', day(-190), day(-150), 80000);
  await paid(day(-189), 'ABNB', ['550-0010', 80000, 'u11', 'Reservation: HMZZTEST09 · A GUEST']);
  assert.deepEqual([await seen('u11'), await run()], [[], 0]);
  assert.deepEqual(Object.keys((await rows('select * from public.conts_stay_income limit 1'))[0]),
    ['channel', 'code', 'unit_id', 'account_code', 'sub_department_id', 'month', 'booked_sen', 'moved_sen', 'counted', 'check_in', 'check_out', 'from_day', 'to_day', 'host_sen']);
  const may = await rows(`select r.rolname, has_table_privilege(r.rolname, 'public.conts_stay_income', 'select') as reads from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role', 'scm_engine') order by 1`);
  assert.deepEqual(may.map(m => m.reads), [false, false, true, true]);
});
