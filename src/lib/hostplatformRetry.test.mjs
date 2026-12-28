// node --test src/lib/hostplatformRetry.test.mjs. hpGet retries a request that hangs or dies mid-flight
// (AbortSignal.timeout THROWS; it never returns a status), the same way it already retried an answered
// 429/5xx. Before this, one hung call failed the whole scheduled HostPlatform pull: audit_log carried
// "cron.failed hostplatformPull: The operation was aborted due to timeout" 1-4 times a day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { hpGet } = await import('../../functions/_lib/hostplatform.ts');

const env = { HOSTPLATFORM_BASE_URL: 'https://hp.example', HOSTPLATFORM_ACCESS_TOKEN: 't' };
const realFetch = globalThis.fetch;

test('a timeout on the first try is retried and the second answer is returned', async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return new Response(JSON.stringify([{ ok: true }]), { status: 200 });
  };
  const r = await hpGet(env, '/v2/properties');
  assert.equal(calls, 2);
  assert.equal(r.ok, true);
  assert.equal(r.status, 200);
});

test('a request that times out on every try still fails loudly', async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  };
  await assert.rejects(() => hpGet(env, '/v2/properties'), (e) => e.name === 'TimeoutError');
  assert.equal(calls, 3);
});
