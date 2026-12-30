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
const { signChallenge } = await import('../../functions/_lib/twoFactor.ts');
const { setDefaultUplifts, levelPrices, upliftFor, channelFromDirect, defaultUpliftShare, UPLIFT_FALLBACK } = await import('../../functions/_lib/channelPrice.ts');
await import('../../functions/_lib/unitPricing.ts');
const { describeTarget } = await import('../../scripts/lib/describe-target.mjs');
const { namesSchema, scramVerifier } = await import('../../scripts/lib/review-clone.mjs');

const SECRET = 'zztest-session-secret';
const who = { userId: 'u1', email: 'someone@theconts.com', role: 'management', fullName: 'Someone' };
const real = `tc_session=${await signSession(SECRET, who, 1, 1)}`;
const rev = `tc_session=${await signSession(await reviewSecret(SECRET), who, 1, 1)}`;
const unset = { SESSION_SECRET: SECRET, HYPERDRIVE: { connectionString: 'postgres://pos_app@localhost/x' } };
const set = { ...unset, REVIEW_HYPERDRIVE: { connectionString: 'postgres://pos_review@localhost/x' } };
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
    // The Pages secret an earlier version connected with may still be in Cloudflare: it opens nothing.
    assert.equal(await sideOfRequest(r.clone(), { ...unset, REVIEW_DATABASE_URL: 'postgres://pos_review@localhost/x' }), 'refused', r.url);
  }
});

test('the reviewer\'s env holds no key or address that reaches outside, and not the real database', async () => {
  const secrets = ['MAIL_API_KEY', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'CHANNEX_API_KEY', 'HOSTPLATFORM_ACCESS_TOKEN', 'SCM_ENGINE_API', 'SCM_ENGINE_SITE',
    'SCM_ENGINE_SSO_SECRET', 'CONTS_CRON_SECRET', 'IT_HUB_URL', 'IT_HUB_API_KEY', 'CONNECT_LOGIN_KEY', 'CONNECT_BASE_URL', 'ANTHROPIC_API_KEY', 'VIEW_AS', 'TOTP_ENC_KEY', 'SOMETHING_NEW'];
  const own = await reviewEnv({ ...set, REVIEW_DATABASE_URL: 'real-value', ...Object.fromEntries(secrets.map((k) => [k, 'real-value'])), APP_NAME: 'Conts ERP' });
  assert.deepEqual(Object.keys(own).sort(), ['APP_NAME', 'HYPERDRIVE', 'REVIEW', 'SESSION_SECRET']);
  assert.equal(own.HYPERDRIVE, set.REVIEW_HYPERDRIVE);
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
  for (const [method, path] of [['GET', '/api/supply-chain/sso'], ['POST', '/api/supply-chain/engine'], ['GET', '/api/Supply-Chain//sso/'], ['GET', '/api/public/meetings'],
    ['GET', '/api/mcp'], ['POST', '/api/demo'], ['POST', '/api/integrations'], ['POST', '/api/account/2fa/setup'], ['POST', '/api/system/health/hub-report']]) {
    assert.equal(reviewRefusal(new Request(`https://erp.example${path}`, { method }))?.status, 403, `${method} ${path}`);
  }
  for (const path of ['/api/units', '/api/supply-chain/engine', '/api/field/tasks', '/api/reservations', '/api/owners', '/api/session',
    '/api/claims/me', '/api/meetings/bootstrap', '/api/it-support/tickets', '/api/integrations', '/api/system/health']) {
    assert.equal(reviewRefusal(new Request(`https://erp.example${path}`)), null, path);
  }
  const env = { REVIEW: true, TX: { unsafe: async () => [] } };
  const levels = await levelsFor(env, { userId: 'u1', role: 'management', departmentId: 'd', positionId: 'p', kind: 'management', side: 'conts' });
  assert.equal(levels.serviceCases, 'none');
  assert.equal(levels.ledger, 'none');
  assert.notEqual(levels.units, 'none');
});

test('the second sign-in step goes where its challenge came from, whatever cookie is left over', async () => {
  const mine = await signChallenge({ SESSION_SECRET: SECRET }, 'u1');
  const theirs = await signChallenge({ SESSION_SECRET: await reviewSecret(SECRET) }, 'review-login-office');
  const step = (cookie, challenge) => req('/api/auth/login-2fa', cookie, { challenge, code: '1' });
  for (const env of [unset, set]) {
    for (const r of [step(rev, mine), step(real, mine), step(null, mine), step(rev, 'nonsense.x'), step(rev, undefined)]) assert.equal(await sideOfRequest(r, env), 'real');
  }
  assert.equal(await sideOfRequest(step(real, theirs), set), 'review');
  assert.equal(await sideOfRequest(step(null, theirs), unset), 'refused');
});

test('a real uplift setting never reaches a reviewer\'s price', async () => {
  setDefaultUplifts({ airbnb: 0.5, booking_com: 0.5, agoda: 0.5 });
  const unit = { base: 10000, weekend: 20000, holiday: 30000, holidayEve: false };
  const all3 = () => [levelPrices('airbnb', unit), upliftFor('airbnb', 10000, null), channelFromDirect('airbnb', 10000, { mode: 'default' }), defaultUpliftShare('airbnb')];
  assert.deepEqual(all3(), [{ base: 15000, weekend: 30000, holiday: 45000 }, 5000, 15000, 0.5]);
  await runInReview(async () => {
    assert.deepEqual(all3(), [{ base: 11200, weekend: 22400, holiday: 33600 }, 1200, 11200, 0.12]);
  });
  setDefaultUplifts(UPLIFT_FALLBACK);
});

test('a connection string is named without any of its user or password', () => {
  assert.equal(describeTarget('postgresql://postgres.abcdefghij0123456789:p@ss:w0rd@pooler.example.com:5432/postgres'), 'abcdefghij0123456789');
  assert.equal(describeTarget('postgres://admin:se@cr@et@db.example.com/postgres'), 'db.example.com');
  for (const odd of ['postgres://admin:12/se@cret@db.example.com/x', 'postgres://admin:12?se@cret@db.example.com/x', 'postgres://admin:12#se@cret@db.example.com/x']) {
    assert.doesNotMatch(describeTarget(odd) ?? '', /12|se|cret|admin/);
  }
  for (const bad of ['postgres://admin:pa/ss@host', 'host=x password=hunter2', 'hunter2', '']) assert.equal(describeTarget(bad), null);
});

test('text that names another schema is caught, whichever schema it is', () => {
  const outside = ['scm', 'zz_elsewhere'];
  for (const t of ['select * from zz_elsewhere.money', 'from "zz_elsewhere" . "money"', 'SET search_path TO \'pg_temp\', \'zz_elsewhere\'', 'scm.staff']) assert.equal(namesSchema(t, outside), true, t);
  for (const t of ['select * from money', 'select x.scm from t x', 'my_scm.a', 'zz_elsewhere_2.a']) assert.equal(namesSchema(t, outside), false, t);
  assert.match(scramVerifier('abc', Buffer.from('0123456789abcdef')), /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
});
