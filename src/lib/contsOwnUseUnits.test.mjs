// node --test src/lib/contsOwnUseUnits.test.mjs (npm test). The engine's view of the showrooms and warehouses (migration
// 0557, public.conts_own_use_units): the units the Unit report lists as Own use, by its own rule, and who uses each. The
// engine books what one costs by it (engine conts/own-use.ts). Made-up units.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { nonRentalUnits } = await import('../../functions/_lib/unitReport.ts');
const { PGlite } = await import('@electric-sql/pglite');

const db = new PGlite();
const rows = async (sql, args) => (await db.query(sql, args)).rows;
await db.exec(`
  create role anon; create role authenticated; create role service_role; create role scm_engine; create schema pos;
  create table pos.units (id text, purpose text, used_by text);
  insert into pos.units values
    ('1', 'rental', 'the_conts'), ('2', 'rental', 'inhouse_reno'), ('3', null, 'dream_crafter'),
    ('4', 'showroom', 'dream_crafter'), ('5', 'warehouse', 'inhouse_reno'), ('6', 'showroom', 'the_conts'), ('7', 'warehouse', null);
  begin; ${readFileSync(new URL('../../migrations-pg/0557_conts_own_use_units.sql', import.meta.url), 'utf8')} commit;
  set search_path = pos, public;
`);
const as = async (role, sql) => { await db.exec(`set role ${role}`); try { return await rows(sql); } finally { await db.exec('reset role'); } };

test('the units the Unit report lists as Own use, each with who uses it; a rental is not one, whoever uses it', async () => {
  const units = await as('scm_engine', 'select id, used_by from public.conts_own_use_units order by id');
  assert.deepEqual(units.map(u => [u.id, u.used_by]), [['4', 'dream_crafter'], ['5', 'inhouse_reno'], ['6', 'the_conts'], ['7', null]]);
  const env = { TX: { unsafe: rows } };
  assert.deepEqual(units.map(u => u.id), [...await nonRentalUnits(env)].sort());
});

test('nobody reads it from the browser', async () => {
  for (const role of ['anon', 'authenticated']) await assert.rejects(as(role, 'select id from public.conts_own_use_units'), /permission denied/);
});
