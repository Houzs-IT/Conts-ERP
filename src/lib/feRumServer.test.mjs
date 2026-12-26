// node --experimental-strip-types --test src/lib/feRumServer.test.mjs. Front-end telemetry on the server
// (functions/_lib/feRum.ts): what a browser's event becomes in Analytics Engine, and the percentiles read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { dataPoint, timings } = await import('../../functions/_lib/feRum.ts');

test('an event is masked again on the server and laid out as the readers expect', () => {
  assert.deepEqual(dataPoint({ kind: 'api', route: '/book/SECRET', endpoint: '/api/public/meetings/SECRET', method: 'GET', status: 0, value: 4000 }, 'u1'), {
    indexes: ['fe_api'], blobs: ['fe_api', '/book/~', '/api/public/meetings/~', 'GET', 'u1', '0'], doubles: [4000],
  });
  assert.deepEqual(dataPoint({ kind: 'stuck', route: '/login', value: 15000 }, '').blobs, ['fe_stuck', '/login', '', '', '']);
});

test('what is not an event is dropped', () => {
  for (const e of [null, 'x', {}, { kind: 'other', value: 1 }, { kind: 'perf', value: 'slow' }, { kind: 'stuck', value: -1 }]) assert.equal(dataPoint(e, ''), null);
});

test('percentiles count what each sampled row stands for', () => {
  const [g] = timings([{ value: 100, weight: 1 }, { value: 900, weight: 9 }], () => 'k');
  assert.deepEqual([g.hits, g.p50, g.p95, g.max], [10, 900, 900, 900]);
});
