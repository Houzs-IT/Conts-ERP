// node --test src/lib/contsUnits.test.mjs (npm test). The engine's view of the units says which unit a second listing is
// (migration 0556, public.conts_units), by the Unit report's own rule: when the two have one owner. Made-up units.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { secondListings } = await import('../../functions/_lib/unitReport.ts');
const { PGlite } = await import('@electric-sql/pglite');
const migration = name => `begin; ${readFileSync(new URL(`../../migrations-pg/${name}.sql`, import.meta.url), 'utf8')} commit;`;

const db = new PGlite();
const rows = async sql => (await db.query(sql)).rows;
await db.exec(`
  create role scm_engine; create schema pos;
  create table pos.properties (id text, name text); insert into pos.properties values ('t', 'TOWER');
  create table pos.units (id text, property_id text, parent_unit_id text, owner_id text, unit_number text, unit_code text);
  insert into pos.units values
    ('1', 't', null, 'one', 'A1', 'A-1'), ('1b', 't', '1', 'one', 'A1(2)', 'A-1 (2)'),
    ('2', 't', null, 'one', 'A2', ' '), ('2b', 't', '2', 'one', 'A2(2)', null),
    ('3', 't', null, 'one', 'A3', 'A-3'), ('3b', 't', '3', 'another', 'A3(2)', 'A-3 (2)');
  ${migration('0350_conts_units_code')} grant select on public.conts_units to scm_engine; ${migration('0556_conts_units_main_listing')}
  set search_path = pos, public;
`);

test('a second listing of the same owner names its unit, every unit keeps its own code, and the engine still reads them', async () => {
  await db.exec('set role scm_engine');
  const units = await rows('select id, building, unit_code, main_unit_code from public.conts_units order by id');
  await db.exec('reset role');
  assert.deepEqual(units.map(u => [u.id, u.building, u.unit_code, u.main_unit_code]), [
    ['1', 'TOWER', 'A-1', null], ['1b', 'TOWER', 'A-1 (2)', 'A-1'],
    ['2', 'TOWER', 'A2', null], ['2b', 'TOWER', 'A2(2)', 'A2'],
    ['3', 'TOWER', 'A-3', null], ['3b', 'TOWER', 'A-3 (2)', null],
  ]);
  const env = { TX: { unsafe: async (sql, args) => (await db.query(sql, args)).rows } };
  const asOnTheUnitReport = await secondListings(env, await rows('select id, owner_id from pos.units'));
  assert.deepEqual(units.filter(u => u.main_unit_code).map(u => u.id), [...asOnTheUnitReport.keys()].sort());
});
