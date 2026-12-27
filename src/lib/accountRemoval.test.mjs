// node --test src/lib/accountRemoval.test.mjs. Request account removal (functions/_lib/accountRemoval.ts): filed in
// the IT Hub as the signed-in person, one open at a time, and a hub that does not answer is a failure. Hub faked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { fileAccountRemoval, accountRemovalStatus } = await import('../../functions/_lib/accountRemoval.ts');
const { sentDay } = await import('./accountRemovalDay.ts');
const { date } = await import('./format.ts');

const ENV = { IT_HUB_URL: 'https://hub.example/', IT_HUB_API_KEY: 'hub_conts_key' };
const ANA = { userId: 'u-ana', email: 'ana@example.com', fullName: 'Ana', role: 'operations_staff' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const req = () => new Request('https://erp.example/api/account/removal-request?userId=someone-else', { method: 'POST', body: JSON.stringify({ reporter_name: 'Boss' }) });

function fakeHub(t, answer) {
  const filed = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (answer) return answer();
    const reporter = new Headers(init.headers).get('X-Reporter-Id');
    if (init.method === 'POST') {
      filed.push({ reporter, title: init.body.get('title'), name: init.body.get('reporter_name'), created_at: '2026-12-27T01:00:00.000Z' });
      return json({ code: 'CT-0001', created_at: '2026-12-27T01:00:00.000Z' }, 201);
    }
    return json({ tickets: filed.filter(f => f.reporter === reporter) });
  };
  t.after(() => { globalThis.fetch = real; });
  t.mock.method(console, 'error', () => {});
  return filed;
}

test('filed as the session person, and a second press does not file another', async (t) => {
  const filed = fakeHub(t);
  assert.equal((await fileAccountRemoval(ENV, ANA, req())).status, 201);
  const again = await fileAccountRemoval(ENV, ANA, req());
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { sentAt: '2026-12-27T01:00:00.000Z' });
  assert.deepEqual(filed, [{ reporter: 'u-ana', title: 'Account removal request', name: 'Ana', created_at: '2026-12-27T01:00:00.000Z' }]);
  assert.deepEqual(await (await accountRemovalStatus(ENV, ANA)).json(), { sentAt: '2026-12-27T01:00:00.000Z' });
});

test('a hub that does not answer is a failure, never a sent request', async (t) => {
  fakeHub(t, () => { throw new Error('network'); });
  assert.equal((await fileAccountRemoval(ENV, ANA, req())).status, 502);
  assert.equal((await accountRemovalStatus(ENV, ANA)).status, 502);
});

test('an owner login is refused and nothing is filed', async (t) => {
  const filed = fakeHub(t);
  assert.equal((await fileAccountRemoval(ENV, { ...ANA, role: 'owner' }, req())).status, 403);
  assert.deepEqual(filed, []);
});

test('a request sent at 23:30 UTC shows the Malaysia date, the next day', () => {
  assert.equal(sentDay('2026-12-27T23:30:00.000Z'), '2026-12-28');
  assert.equal(date('2026-12-27T23:30:00.000Z'), '28/12/2026');
});
