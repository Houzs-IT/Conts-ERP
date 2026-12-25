// node --experimental-strip-types --test src/lib/readMeter.test.mjs. What each request reads from the database
// (functions/_lib/readMeter.ts, counted in functions/_lib/db.ts). A stand-in database; synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The functions code imports its siblings without an extension (the bundler adds it); let Node try `.ts`.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { ReadMeter, resultBytes, sqlTable } = await import('../../functions/_lib/readMeter.ts');
const { all, withRequestDb, requestReads } = await import('../../functions/_lib/db.ts');

const ROW = { a: 'abcd', b: null };
const envWith = rows => ({ TX: { unsafe: async () => rows } });
const nothing = () => {};

test('a row counts its text plus 7 per row and 4 per cell', () => {
  assert.equal(resultBytes([ROW]), 19);
});

test('a long result is sampled to the same figure', () => {
  const n = resultBytes(Array.from({ length: 1000 }, () => ({ ...ROW })));
  assert.ok(Math.abs(n - 19000) <= 190, String(n));
});

test('the table of a statement', () => {
  assert.equal(sqlTable('SELECT * FROM units WHERE id = ?'), 'units');
  assert.equal(sqlTable('insert into expenses (id) values (?)'), 'expenses');
  assert.equal(sqlTable('UPDATE owners SET name = ?'), 'owners');
  assert.equal(sqlTable('select * from "Reviews"'), 'reviews');
  assert.equal(sqlTable('select * from pos.payouts'), 'payouts');
});

test('a strange value does not make counting throw', () => {
  const meter = new ReadMeter();
  const bad = {};
  Object.defineProperty(bad, 'x', { enumerable: true, get() { throw new Error('no'); } });
  assert.doesNotThrow(() => meter.add('select 1', [bad]));
  assert.equal(meter.statements, 0);
});

test('every statement of a request is counted', async () => {
  const env = envWith([ROW]);
  await withRequestDb(async () => {
    await all(env, 'SELECT * FROM units');
    await all(env, 'SELECT * FROM owners');
    assert.equal(requestReads().statements, 2);
    assert.equal(requestReads().bytes, 38);
    assert.deepEqual(requestReads().largest(1), [['units', 19]]);
  }, nothing);
});

test('requests side by side do not mix, and nothing is counted outside one', async () => {
  const run = times => withRequestDb(async () => {
    for (let i = 0; i < times; i++) await all(envWith([ROW]), 'SELECT * FROM units');
    return requestReads().statements;
  }, nothing);
  assert.deepEqual(await Promise.all([run(1), run(3)]), [1, 3]);
  assert.equal(requestReads(), undefined);
});
