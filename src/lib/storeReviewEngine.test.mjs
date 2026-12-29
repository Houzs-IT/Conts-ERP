// node --test src/lib/storeReviewEngine.test.mjs. Which supply chain engine a request may reach: a member of staff only
// the live one, a store reviewer only the review copy, and nothing at all while the copy's settings are not all there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createHmac } from 'node:crypto';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));

// Put in place before any reviewer work, so the review side's guard wraps this recorder.
const calls = [];
globalThis.fetch = async (input, init) => {
  calls.push({ url: String(input?.url ?? input), init });
  return Response.json({ ok: true });
};

const { reviewEnv, reviewRefusal } = await import('../../functions/_lib/review.ts');
const { reviewEngine, runInReview } = await import('../../functions/_lib/reviewSide.ts');
const { forwardClaims } = await import('../../functions/_lib/claimsForward.ts');
const { levelsFor } = await import('../../functions/_lib/access.ts');
const { recordBillsWhenQuiet } = await import('../../functions/_lib/ownerLedger.ts');

const LIVE = {
  SCM_ENGINE_API: 'https://live-engine.example', SCM_ENGINE_SITE: 'https://live-screens.example',
  SCM_ENGINE_SSO_SECRET: 'live-sign-on-secret-0123456789012345',
};
const COPY = {
  REVIEW_SCM_ENGINE_API: 'https://copy-engine.example', REVIEW_SCM_ENGINE_SITE: 'https://copy-screens.example',
  REVIEW_SCM_ENGINE_SSO_SECRET: 'copy-sign-on-secret-0123456789012345',
};
const base = { SESSION_SECRET: 'zztest-session-secret', HYPERDRIVE: {}, REVIEW_HYPERDRIVE: {}, ...LIVE };
const withCopy = { ...base, ...COPY };
const person = { userId: 'u1', email: 'someone@theconts.com', role: 'management', fullName: 'Someone', sid: 's1' };

const signedWith = (header, secret) => {
  const [body, sig] = header.split('.');
  return createHmac('sha256', secret).update(body).digest('base64url') === sig;
};

test('the review engine needs all three settings, its own, on https', () => {
  assert.deepEqual(reviewEngine(withCopy), {
    SCM_ENGINE_API: 'https://copy-engine.example', SCM_ENGINE_SITE: 'https://copy-screens.example',
    SCM_ENGINE_SSO_SECRET: COPY.REVIEW_SCM_ENGINE_SSO_SECRET,
  });
  assert.equal(reviewEngine(base), null);
  for (const name of Object.keys(COPY)) assert.equal(reviewEngine({ ...withCopy, [name]: undefined }), null, name);
  for (const wrong of [
    { REVIEW_SCM_ENGINE_API: LIVE.SCM_ENGINE_API }, { REVIEW_SCM_ENGINE_API: `${LIVE.SCM_ENGINE_API.toUpperCase()}/` },
    { REVIEW_SCM_ENGINE_API: LIVE.SCM_ENGINE_SITE }, { REVIEW_SCM_ENGINE_SITE: LIVE.SCM_ENGINE_SITE },
    { REVIEW_SCM_ENGINE_SITE: LIVE.SCM_ENGINE_API }, { REVIEW_SCM_ENGINE_SSO_SECRET: LIVE.SCM_ENGINE_SSO_SECRET },
    { REVIEW_SCM_ENGINE_SSO_SECRET: 'short' }, { REVIEW_SCM_ENGINE_API: 'http://copy-engine.example' },
    { REVIEW_SCM_ENGINE_SITE: 'not an address' },
  ]) assert.equal(reviewEngine({ ...withCopy, ...wrong }), null, JSON.stringify(wrong));
  // The live engine's own names are refused even where the live settings are absent.
  for (const host of ['conts-scm-engine.account.workers.dev', 'theconts-scm-live.pages.dev', 'abc.theconts-scm-live.pages.dev']) {
    assert.equal(reviewEngine({ ...COPY, REVIEW_SCM_ENGINE_API: `https://${host}` }), null, host);
    assert.equal(reviewEngine({ ...COPY, REVIEW_SCM_ENGINE_SITE: `https://${host}` }), null, host);
  }
});

test('a reviewer is given the copy\'s engine, never the live one', async () => {
  const own = await reviewEnv(withCopy);
  assert.equal(own.SCM_ENGINE_API, COPY.REVIEW_SCM_ENGINE_API);
  assert.equal(own.SCM_ENGINE_SITE, COPY.REVIEW_SCM_ENGINE_SITE);
  assert.equal(own.SCM_ENGINE_SSO_SECRET, COPY.REVIEW_SCM_ENGINE_SSO_SECRET);
  assert.ok(!Object.values(own).some((v) => Object.values(LIVE).includes(v)));
  for (const env of [base, { ...withCopy, REVIEW_SCM_ENGINE_SITE: LIVE.SCM_ENGINE_SITE }]) {
    const closed = await reviewEnv(env);
    for (const name of Object.keys(LIVE)) assert.equal(closed[name], undefined, name);
  }
});

test('a member of staff reaches the live engine only, with the copy set or not', async () => {
  for (const env of [base, withCopy]) {
    calls.length = 0;
    assert.equal((await forwardClaims(env, person, 'GET', '/me')).status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${LIVE.SCM_ENGINE_API}/api/claims-forward/me`);
    const statement = calls[0].init.headers['x-conts-staff'];
    assert.ok(signedWith(statement, LIVE.SCM_ENGINE_SSO_SECRET));
    assert.ok(!signedWith(statement, COPY.REVIEW_SCM_ENGINE_SSO_SECRET));
  }
});

test('a reviewer\'s claims go to the copy only, signed with its own secret', async () => {
  calls.length = 0;
  const own = await reviewEnv(withCopy);
  const answered = await runInReview(() => forwardClaims(own, person, 'GET', '/me'), own.SCM_ENGINE_API);
  assert.equal(answered.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${COPY.REVIEW_SCM_ENGINE_API}/api/claims-forward/me`);
  assert.equal(calls[0].init.redirect, 'manual');
  const statement = calls[0].init.headers['x-conts-staff'];
  assert.ok(signedWith(statement, COPY.REVIEW_SCM_ENGINE_SSO_SECRET));
  assert.ok(!signedWith(statement, LIVE.SCM_ENGINE_SSO_SECRET));
});

test('nothing else is reached from a reviewer\'s work: not the live engine, not anywhere', async () => {
  calls.length = 0;
  await runInReview(async () => {
    for (const address of [`${LIVE.SCM_ENGINE_API}/api/claims-forward/me`, `${LIVE.SCM_ENGINE_SITE}/`, 'https://example.com/',
      'https://copy-engine.example.elsewhere.example/', 'http://copy-engine.example/', `${COPY.REVIEW_SCM_ENGINE_SITE}/`]) {
      await assert.rejects(fetch(address), /nothing is sent outside/, address);
      await assert.rejects(fetch(new Request(address)), /nothing is sent outside/, address);
    }
  }, COPY.REVIEW_SCM_ENGINE_API);
  await runInReview(async () => assert.rejects(fetch(`${COPY.REVIEW_SCM_ENGINE_API}/`), /nothing is sent outside/));
  assert.equal(calls.length, 0);
});

test('without the copy the reviewer has no supply chain, and claims are answered from the app\'s own copy', async () => {
  const own = await reviewEnv(base);
  for (const [method, path] of [['POST', '/api/supply-chain/engine-session'], ['GET', '/api/supply-chain/mail-waiting']]) {
    assert.equal(reviewRefusal(new Request(`https://erp.example${path}`, { method }), own)?.status, 403, `${method} ${path}`);
  }
  for (const [method, path] of [['GET', '/api/claims/me'], ['POST', '/api/claims/receipts']]) {
    assert.equal(reviewRefusal(new Request(`https://erp.example${path}`, { method }), own), null, `${method} ${path}`);
  }
  // Answered from the copy: the store is asked, and nothing is fetched.
  calls.length = 0;
  const me = await runInReview(() => forwardClaims(own, { ...person, role: 'management' }, 'GET', '/me'));
  assert.equal(me.status, 200);
  assert.equal(calls.length, 0);
});

test('with the copy, claims and the engine\'s screens open; the rest stays closed', async () => {
  const own = await reviewEnv(withCopy);
  const refused = (method, path) => reviewRefusal(new Request(`https://erp.example${path}`, { method }), own)?.status;
  for (const [method, path] of [['GET', '/api/claims/me'], ['POST', '/api/claims/receipts'], ['GET', '/api/supply-chain/engine'],
    ['POST', '/api/supply-chain/engine-session'], ['GET', '/api/supply-chain/mail-waiting']]) {
    assert.equal(refused(method, path), undefined, `${method} ${path}`);
  }
  for (const [method, path] of [['POST', '/api/supply-chain/mcp-consent'], ['POST', '/api/supply-chain/mcp-recheck'],
    ['POST', '/api/supply-chain/pnl-rental-split'], ['POST', '/api/supply-chain/content-report'], ['GET', '/api/mcp'],
    ['POST', '/api/integrations'], ['POST', '/api/system'], ['POST', '/api/demo']]) {
    assert.equal(refused(method, path), 403, `${method} ${path}`);
  }
  const who = { userId: 'u1', role: 'management', departmentId: 'd', positionId: 'p', kind: 'management', side: 'both' };
  const open = await levelsFor({ ...own, TX: { unsafe: async () => [] } }, who);
  const closed = await levelsFor({ ...(await reviewEnv(base)), TX: { unsafe: async () => [] } }, who);
  for (const area of ['serviceCases', 'mail', 'ledger']) {
    assert.notEqual(open[area], 'none', area);
    assert.equal(closed[area], 'none', area);
  }
  // Meetings, integrations and system health are answered from the app's own copy, with or without the engine's.
  for (const area of ['meetingRooms', 'integrations', 'health']) assert.equal(open[area], closed[area], area);
  assert.equal(open.aiConnector, 'none');
});

test('a reviewer\'s write never stands in for a staff one in the books, nor the other way round', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const empty = { unsafe: async () => [] };
  const staff = { ...withCopy, TX: empty };
  const own = { ...(await reviewEnv(withCopy)), TX: empty };
  const record = (env) => (env.REVIEW ? runInReview(() => recordBillsWhenQuiet(env, person), env.SCM_ENGINE_API) : recordBillsWhenQuiet(env, person));
  const bills = () => calls.filter((c) => c.url.endsWith('/owner-ledger/bills')).map((c) => new URL(c.url).origin).sort();
  for (const order of [[staff, own], [own, staff]]) {
    calls.length = 0;
    const first = record(order[0]);
    t.mock.timers.tick(1000);
    const second = record(order[1]);
    t.mock.timers.tick(6000);
    await Promise.all([first, second]);
    assert.deepEqual(bills(), [COPY.REVIEW_SCM_ENGINE_API, LIVE.SCM_ENGINE_API]);
  }
});
