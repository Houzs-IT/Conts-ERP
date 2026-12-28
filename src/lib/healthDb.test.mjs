// node --test src/lib/healthDb.test.mjs. GET /api/health/db, the public address the IT Hub asks: 200 when the database
// answers, 503 with no details when it fails or hangs, and let through the session middleware without a sign-in.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { onRequestGet, HEALTH_DB_TIMEOUT_MS } = await import('../../functions/api/health/db.ts');

// env.TX is the path every all/one/run takes to a given connection, so it stands in for the database here.
const ask = async unsafe => {
  const res = await onRequestGet({ env: { TX: { unsafe } } });
  return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
};

test('200 when the database answers, asking now()', async () => {
  let asked = '';
  const r = await ask(async sql => { asked = sql; return [{ now: 'x' }]; });
  assert.equal(r.status, 200);
  assert.equal(r.cache, 'no-store');
  assert.deepEqual(Object.keys(r.body), ['ok', 'db_ms']);
  assert.equal(r.body.ok, true);
  assert.match(asked, /now\(\)/);
});

test('503 without details when the database fails', async t => {
  t.mock.method(console, 'error', () => {});
  const r = await ask(async () => { throw new Error('ZZTEST could not reach some-host'); });
  assert.equal(r.status, 503);
  assert.deepEqual(Object.keys(r.body), ['ok', 'db_ms']);
  assert.equal(r.body.ok, false);
});

test('503 after the deadline when the database hangs', async t => {
  t.mock.method(console, 'error', () => {});
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const pending = ask(() => new Promise(() => {}));
  await new Promise(r => setImmediate(r));
  mock.timers.tick(HEALTH_DB_TIMEOUT_MS);
  const r = await pending;
  assert.equal(r.status, 503);
  assert.equal(r.body.ok, false);
});
