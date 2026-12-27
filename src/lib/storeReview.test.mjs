// node --test src/lib/storeReview.test.mjs. Store-reviewer mode's gate (functions/_lib/review.ts): which side a request
// is, what the reviewer's env holds, and that with no setting a real request takes the path it always took. The same
// rules against a real server and database: scripts/api-checks/store-review.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { sideOfRequest, reviewEnv, reviewSecret, reviewBucket, reviewRefusal } = await import('../../functions/_lib/review.ts');
const { reviewSql, runInReview, inReview, REVIEW_EMAIL } = await import('../../functions/_lib/reviewSide.ts');
const { signSession } = await import('../../functions/_lib/auth.ts');
const { all } = await import('../../functions/_lib/db.ts');
const { levelsFor } = await import('../../functions/_lib/access.ts');

const SECRET = 'zztest-session-secret';
const who = { userId: 'u1', email: 'someone@theconts.com', role: 'management', fullName: 'Someone' };
const real = `tc_session=${await signSession(SECRET, who, 1, 1)}`;
const rev = `tc_session=${await signSession(await reviewSecret(SECRET), who, 1, 1)}`;
const unset = { SESSION_SECRET: SECRET, HYPERDRIVE: { connectionString: 'postgres://pos_app@localhost/x' } };
const set = { ...unset, REVIEW_DATABASE_URL: 'postgres://pos_review@localhost/x' };
const req = (path, cookie, body) => new Request(`https://erp.example${path}`, {
  method: body ? 'POST' : 'GET', headers: cookie ? { cookie } : {}, body: body ? JSON.stringify(body) : undefined,
});

test('a real person is the real side, setting or not', async () => {
  for (const env of [unset, set]) {
    for (const r of [req('/api/units', real), req('/api/units'), req('/api/units', 'tc_session=nonsense.x'),
      req('/api/auth/login', null, { email: 'someone@theconts.com', password: 'x' }),
      req('/api/auth/login', rev, { email: 'someone@theconts.com', password: 'x' }),
      req('/api/auth/login-pin', null, { employeeId: '0001', pin: '1' })]) {
      assert.equal(await sideOfRequest(r, env), 'real', r.url);
    }
  }
});

test('the body of a sign-in is still there for the handler', async () => {
  const r = req('/api/auth/login', null, { email: 'someone@theconts.com', password: 'x' });
  await sideOfRequest(r, set);
  assert.equal((await r.json()).password, 'x');
});

test('the reserved sign-ins and the reviewer\'s cookie are the review side', async () => {
  for (const r of [req('/api/auth/login', null, { email: ` ${REVIEW_EMAIL.toUpperCase()} ` }), req('/api/AUTH//login/', real, { email: REVIEW_EMAIL }),
    req('/api/auth/login-pin', null, { employeeId: '9001' }), req('/api/auth/login-pin', null, { employeeId: 'emp-9002' }), req('/api/units', rev)]) {
    assert.equal(await sideOfRequest(r, set), 'review', r.url);
  }
});

test('without the setting the reviewer is refused, never sent to the real side', async () => {
  for (const r of [req('/api/auth/login', null, { email: REVIEW_EMAIL }), req('/api/auth/login-pin', null, { employeeId: '9002' }), req('/api/units', rev)]) {
    assert.equal(await sideOfRequest(r, unset), 'refused', r.url);
  }
});

test('the reviewer\'s env holds no key or address that reaches outside, and not the real database', async () => {
  const secrets = ['MAIL_API_KEY', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'CHANNEX_API_KEY', 'HOSTPLATFORM_ACCESS_TOKEN', 'SCM_ENGINE_API', 'SCM_ENGINE_SITE',
    'SCM_ENGINE_SSO_SECRET', 'CONTS_CRON_SECRET', 'IT_HUB_URL', 'IT_HUB_API_KEY', 'CONNECT_LOGIN_KEY', 'CONNECT_BASE_URL', 'ANTHROPIC_API_KEY', 'VIEW_AS', 'TOTP_ENC_KEY', 'SOMETHING_NEW'];
  const own = await reviewEnv({ ...set, ...Object.fromEntries(secrets.map((k) => [k, 'real-value'])), APP_NAME: 'Conts ERP' });
  assert.deepEqual(Object.keys(own).sort(), ['APP_NAME', 'HYPERDRIVE', 'REVIEW', 'SESSION_SECRET']);
  assert.equal(own.HYPERDRIVE.connectionString, set.REVIEW_DATABASE_URL);
  assert.notEqual(own.SESSION_SECRET, SECRET);
});

test('the reviewer\'s files are kept under their own prefix', async () => {
  const seen = [];
  const bucket = reviewBucket(Object.fromEntries(['get', 'put', 'head', 'delete'].map((op) => [op, async (key) => { seen.push([op, key].flat()); }])));
  await bucket.get('documents/a'); await bucket.put('documents/a', 'x'); await bucket.head('a'); await bucket.delete(['a', 'b']);
  assert.deepEqual(seen.flat().filter((s) => !['get', 'put', 'head', 'delete'].includes(s)), ['store-review/documents/a', 'store-review/documents/a', 'store-review/a', 'store-review/a', 'store-review/b']);
  assert.equal(bucket.list, undefined);
});

test('nothing goes outside from a reviewer\'s work, and it cannot open the real database', async () => {
  await runInReview(async () => {
    assert.equal(inReview(), true);
    await assert.rejects(fetch('https://example.com/'), /nothing is sent outside/);
    await assert.rejects(all(unset, 'SELECT 1'), /may not use the real database/);
  });
  assert.equal(inReview(), false);
});

test('the schema the app names is the copy\'s on the review side', () => {
  assert.equal(reviewSql("SELECT * FROM pos.owners_owed($1) WHERE table_schema = 'pos'"), "SELECT * FROM review.owners_owed($1) WHERE table_schema = 'review'");
  assert.equal(reviewSql("SELECT repos.a FROM public.renovation_brands"), 'SELECT repos.a FROM review.renovation_brands');
});

test('the engine and the other systems are closed, on the server and in the menu', async () => {
  for (const [method, path] of [['GET', '/api/supply-chain/sso'], ['POST', '/api/supply-chain/engine'], ['GET', '/api/Supply-Chain//sso/'], ['GET', '/api/claims'],
    ['GET', '/api/mcp'], ['POST', '/api/demo'], ['POST', '/api/integrations'], ['POST', '/api/account/2fa/setup'], ['GET', '/api/meetings']]) {
    assert.equal(reviewRefusal(new Request(`https://erp.example${path}`, { method }))?.status, 403, `${method} ${path}`);
  }
  for (const path of ['/api/units', '/api/supply-chain/engine', '/api/field/tasks', '/api/reservations', '/api/owners', '/api/session']) {
    assert.equal(reviewRefusal(new Request(`https://erp.example${path}`)), null, path);
  }
  const env = { REVIEW: true, TX: { unsafe: async () => [] } };
  const levels = await levelsFor(env, { userId: 'u1', role: 'management', departmentId: 'd', positionId: 'p', kind: 'management', side: 'conts' });
  assert.equal(levels.serviceCases, 'none');
  assert.equal(levels.ledger, 'none');
  assert.notEqual(levels.units, 'none');
});
