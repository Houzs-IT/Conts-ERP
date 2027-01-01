// node --test src/lib/apiRetried.test.mjs (NODE_OPTIONS=--experimental-strip-types). A read that failed first and worked
// on the second try is reported as its own kind with the first status (lib/api.ts, lib/errorReporter.ts).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));

let said = [];
let answers = [];
globalThis.window = { dispatchEvent: e => { if (e.type === 'conts:request-problem') said.push(e.detail); return true; }, addEventListener: () => {} };
globalThis.fetch = async () => {
  const a = answers.shift();
  if (a === 'dropped') throw new TypeError('ZZTEST dropped');
  return new Response('{}', { status: a });
};
const { api } = await import('./api.ts');
const { ERROR_KINDS } = await import('./errorText.ts');

beforeEach(() => { said = []; });

test('a failed first try that then works is said once, as its own kind, with the first status', async () => {
  answers = [503, 200];
  await api.get('/units');
  assert.deepEqual(said, [{ kind: 'retried', api: '/units', status: 503 }]);
  assert.ok(ERROR_KINDS.includes('retried'), 'the server would drop it');
});

test('a read that fails both times is the error it was, and one that works first says nothing', async () => {
  answers = [500, 500];
  await assert.rejects(api.get('/units'));
  assert.deepEqual(said.map(e => e.kind), ['5xx']);
  said = [];
  answers = [200];
  await api.get('/units');
  assert.deepEqual(said, []);
});

test('a second try that is refused did not work, so it is not called that', async () => {
  answers = [503, 404];
  await assert.rejects(api.get('/units'));
  assert.deepEqual(said, []);
});

test("a dropped connection is the person's own, and a write is never tried twice", async () => {
  answers = ['dropped', 200];
  await api.get('/units');
  answers = [503];
  await assert.rejects(api.post('/zz', {}));
  assert.deepEqual(said.map(e => e.kind), ['5xx']);
});
