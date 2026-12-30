// node --test src/lib/storeReviewEnginePublish.test.mjs. The workflow that publishes the engine store review copy
// (scripts/review-engine-publish.mjs), run against a stand-in on this machine for Cloudflare, the copy's REST API, its
// Worker and wrangler. Nothing hosted is called.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cloudflare } from '../../scripts/lib/review-engine-cloudflare.mjs';
import { keyProblem, reviewOrigin } from '../../scripts/review-engine-publish.mjs';

const REF = 'abcdefghijklmnopqrst';
const jwt = (claims) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.zz`;
const SECRET = {
  REVIEW_ENGINE_DATABASE_URL: `postgresql://postgres.${REF}:zz-admin-password@region.pooler.supabase.com:6543/postgres`,
  REVIEW_ENGINE_PROJECT_REF: REF,
  REVIEW_ENGINE_APP_PASSWORD: 'zz-app-password-0123456789',
  REVIEW_ENGINE_SERVICE_KEY: jwt({ ref: REF, role: 'service_role' }),
};
const WORKER = 'conts-scm-engine-review';

// What the stand-in holds, and every request and wrangler call made to it.
let world, dir, base, server;
const reset = () => {
  world = { rights: 'all', hyperdrive: [], kv: [], buckets: [], projects: { 'theconts-os': { deployment_configs: { production: { env_vars: {} } } } },
    worker: null, app: {}, writes: [], calls: [], fail: '', restStatus: 200 };
};

const send = (res, status, result) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ success: status === 200, result, errors: status === 200 ? [] : [{ code: status, message: 'refused' }] }));
};

/** The stand-in wrangler's call: what it was given, applied to the stand-in's state. */
function wranglerCall(call) {
  world.calls.push(call);
  const what = call.args.filter((a) => !a.startsWith('-')).slice(0, 3).join(' ');
  if (world.fail && what.startsWith(world.fail)) return 1;
  if (call.args[0] === 'deploy') world.worker ??= {};
  if (call.args[0] === 'secret') Object.assign(world.worker, JSON.parse(call.input));
  if (what.startsWith('pages secret put')) {
    world.app[call.args[3]] = call.input.trim();
    world.projects['theconts-os'].deployment_configs.production.env_vars[call.args[3]] = { type: 'secret_text' };
  }
  return 0;
}

function answer(req, res, text) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/wrangler') return send(res, 200, wranglerCall(JSON.parse(text)));
  if (url.pathname.startsWith('/rest-api/')) return res.writeHead(world.restStatus).end('[]');
  if (url.pathname === '/worker/health') {
    const ready = world.worker && ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SESSION_SIGNING_KEY', 'REVIEW_SSO_SECRET', 'REVIEW_PROJECT_REF', 'PUBLIC_APP_URL'].every((n) => world.worker[n]);
    res.writeHead(ready ? 200 : 503).end(JSON.stringify({ ok: !!ready }));
    return undefined;
  }
  const at = url.pathname.replace(/^\/accounts\/[0-9a-f]{32}/, '');
  const body = text ? JSON.parse(text) : undefined;
  const write = req.method !== 'GET';
  if (write) world.writes.push({ method: req.method, at, body });
  if (world.rights === 'none' || (write && world.rights === 'read')) return send(res, 403);
  const empty = !!body && !Object.keys(body).length;
  if (empty) return send(res, 400);
  let m;
  if (at === '/workers/subdomain') return send(res, 200, { subdomain: 'conts-erp' });
  // Twenty at a time unless asked otherwise, as Cloudflare does.
  const size = Number(url.searchParams.get('per_page') ?? 20);
  const from = (Number(url.searchParams.get('page') ?? 1) - 1) * size;
  if (at === '/hyperdrive/configs' && !write) return send(res, 200, world.hyperdrive.slice(from, from + size));
  if ((m = at.match(/^\/hyperdrive\/configs(?:\/(\w+))?$/))) {
    if (!write) return send(res, 200, world.hyperdrive.find((c) => c.id === m[1]));
    const { password, ...origin } = body.origin;
    const config = { ...body, origin, id: m[1] ?? 'a'.repeat(32) };
    world.hyperdrive = [config];
    world.password = password;
    return send(res, 200, config);
  }
  if (at === '/storage/kv/namespaces') {
    if (write) world.kv.push({ id: 'b'.repeat(32), title: body.title });
    return send(res, 200, write ? world.kv.at(-1) : world.kv);
  }
  if (at === '/r2/buckets') { world.buckets.push(body.name); return send(res, 200, body); }
  if ((m = at.match(/^\/r2\/buckets\/(.+)$/))) return world.buckets.includes(m[1]) ? send(res, 200, { name: m[1] }) : send(res, 404);
  if (at === '/pages/projects') { world.projects[body.name] = { ...body, subdomain: `${body.name}.pages.dev` }; return send(res, 200, world.projects[body.name]); }
  if ((m = at.match(/^\/pages\/projects\/(.+)$/))) return world.projects[m[1]] ? send(res, 200, world.projects[m[1]]) : send(res, 404);
  if (at === `/workers/scripts/${WORKER}/secrets`) return world.worker ? send(res, 200, Object.keys(world.worker).map((name) => ({ name }))) : send(res, 404);
  if (req.method === 'DELETE' && (m = at.match(/\/secrets\/(\w+)$/))) { delete world.worker[m[1]]; return send(res, 200, {}); }
  return send(res, 404);
}

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'publish-test-'));
  writeFileSync(path.join(dir, 'index.html'), '<head></head>');
  writeFileSync(path.join(dir, 'wrangler.mjs'), `
    import { existsSync, readFileSync } from 'node:fs';
    const args = process.argv.slice(2);
    const config = args.includes('-c') ? args[args.indexOf('-c') + 1] : 'wrangler.toml';
    const input = /^(secret|pages secret)/.test(args.slice(0, 2).join(' ')) ? readFileSync(0, 'utf8') : '';
    const call = { args, input, env: Object.keys(process.env), config: existsSync(config) ? readFileSync(config, 'utf8') : '' };
    const res = await fetch(process.env.STAND_URL + '/wrangler', { method: 'POST', body: JSON.stringify(call) });
    console.log('stand-in wrangler', input);
    process.exit((await res.json()).result);
  `);
  server = createServer((req, res) => {
    let text = '';
    req.on('data', (d) => { text += d; });
    req.on('end', () => answer(req, res, text));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

// Not execFileSync: the stand-in above answers from this process.
const workflow = (env = {}) => new Promise((resolve) => {
  const run = spawn(process.execPath, ['scripts/review-engine-publish.mjs'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GITHUB_ACTIONS: 'true', REVIEW_CF_API: base, REVIEW_WRANGLER: path.join(dir, 'wrangler.mjs'),
      REVIEW_SCREENS_DIST: dir, CLOUDFLARE_API_TOKEN: 'zz-cloudflare-token', ...env },
  });
  let out = '';
  run.stdout.on('data', (d) => { out += d; });
  run.stderr.on('data', (d) => { out += d; });
  run.on('close', (code) => resolve({ code, out, shown: out.split('\n').filter((l) => !l.startsWith('::add-mask::')).join('\n') }));
});
const apply = (more = {}) => workflow({ ...SECRET, MODE: 'apply', CONFIRM: 'PUBLISH THE ENGINE REVIEW COPY', ...more });
/** Writes that could make or change something (the permission probes carry an empty body). */
const changes = () => world.writes.filter((w) => !w.body || Object.keys(w.body).length);
const nothingDone = () => assert.deepEqual([changes(), world.calls], [[], []]);
const leaked = (run) => [...Object.values(SECRET), 'zz-cloudflare-token', 'zz-admin-password', world.password, world.worker?.REVIEW_SSO_SECRET, world.worker?.SESSION_SIGNING_KEY]
  .filter((v) => v && run.shown.includes(v));

test('plan with nothing set succeeds, names what is missing and writes nothing', async () => {
  reset();
  const run = await workflow({ CLOUDFLARE_API_TOKEN: '' });
  assert.equal(run.code, 0, run.out);
  for (const name of ['CLOUDFLARE_API_TOKEN', ...Object.keys(SECRET)]) assert.match(run.out, new RegExp(`Secret ${name}: MISSING`));
  assert.deepEqual(world.writes, []);
  nothingDone();
});

test('plan with a weak token says which permissions are missing', async () => {
  reset();
  world.rights = 'read';
  const run = await workflow();
  assert.equal(run.code, 0, run.out);
  for (const name of ['Hyperdrive', 'Workers KV Storage', 'Workers R2 Storage', 'Workers Scripts', 'Cloudflare Pages']) assert.match(run.out, new RegExp(`Token permission ${name}: Edit: MISSING`));
  nothingDone();
  const refused = await apply();
  assert.equal(refused.code, 1);
  assert.match(refused.out, /Token permission Hyperdrive: Edit: MISSING/);
  nothingDone();
});

test('apply needs the phrase, every secret and a database that answers', async () => {
  reset();
  assert.match((await apply({ CONFIRM: 'yes' })).out, /Apply needs confirm/);
  assert.match((await apply({ REVIEW_ENGINE_SERVICE_KEY: '' })).out, /Missing secrets: REVIEW_ENGINE_SERVICE_KEY/);
  world.restStatus = 406;
  const run = await apply();
  assert.equal(run.code, 1);
  assert.match(run.out, /not ready: schema public .*406.*schema scm/);
  nothingDone();
});

test('the live and staging projects and another project\'s key are refused', async () => {
  reset();
  for (const ref of ['cweomoenhsjvsxfsmiiw', 'ecgyrmblqfxvbfjlqkdq']) {
    for (const MODE of ['plan', 'apply']) {
      const run = await apply({ MODE, REVIEW_ENGINE_PROJECT_REF: ref, REVIEW_ENGINE_DATABASE_URL: `postgresql://postgres.${ref}:x@region.pooler.supabase.com/postgres` });
      assert.equal(run.code, 1);
      assert.match(run.out, /live or the staging project/);
    }
  }
  assert.match((await apply({ REVIEW_ENGINE_DATABASE_URL: 'postgresql://postgres@127.0.0.1/x' })).out, /not a hosted project/);
  assert.match((await apply({ REVIEW_ENGINE_SERVICE_KEY: jwt({ ref: 'z'.repeat(20), role: 'service_role' }) })).out, /another project/);
  nothingDone();
});

test('first apply publishes everything; a second keeps the sign-on secret; sso = new replaces both', async () => {
  reset();
  const first = await apply();
  assert.equal(first.code, 0, first.out);
  const [hyperdrive] = world.hyperdrive;
  assert.equal(hyperdrive.name, WORKER);
  assert.deepEqual(hyperdrive.origin, { scheme: 'postgres', host: 'region.pooler.supabase.com', port: 5432, database: 'postgres', user: `review_app.${REF}` });
  assert.deepEqual([hyperdrive.caching.disabled, hyperdrive.origin_connection_limit, world.password], [true, 5, SECRET.REVIEW_ENGINE_APP_PASSWORD]);
  assert.deepEqual([world.kv.map((n) => n.title), world.buckets], [[WORKER], ['conts-store-review']]);
  assert.equal(world.worker.SUPABASE_URL, `https://${REF}.supabase.co`);
  assert.equal(world.worker.PUBLIC_APP_URL, 'https://theconts-scm-review.pages.dev');
  const sso = world.worker.REVIEW_SSO_SECRET;
  assert.ok(sso.length >= 32 && world.app.REVIEW_SCM_ENGINE_SSO_SECRET === sso);
  assert.deepEqual(Object.keys(world.app), ['REVIEW_SCM_ENGINE_SSO_SECRET']);
  const [deploy, pagesSecret, bulk, screens] = world.calls;
  assert.match(deploy.config, /^name = "conts-scm-engine-review"$/m);
  assert.match(deploy.config, new RegExp(`id = "${'a'.repeat(32)}"`));
  assert.ok(!/set-when-the-copy/.test(deploy.config.replace(/^#.*$/gm, '')));
  assert.deepEqual(pagesSecret.args, ['pages', 'secret', 'put', 'REVIEW_SCM_ENGINE_SSO_SECRET', '--project-name', 'theconts-os']);
  assert.equal(bulk.args[0], 'secret');
  assert.match(screens.config, /name = "theconts-scm-review"[\s\S]*API_ORIGIN = "https:\/\/conts-scm-engine-review\.conts-erp\.workers\.dev"[\s\S]*DEMO_COPY = "1"/);
  // wrangler is given the Cloudflare token and no other secret.
  for (const call of world.calls) assert.deepEqual(call.env.filter((n) => /REVIEW_ENGINE|DATABASE|SERVICE/.test(n)), []);
  assert.match(first.out, /REVIEW_SCM_ENGINE_API = "https:\/\/conts-scm-engine-review\.conts-erp\.workers\.dev"\nREVIEW_SCM_ENGINE_SITE = "https:\/\/theconts-scm-review\.pages\.dev"|names the copy already\. The sign-on secret is new: run "Deploy Property OS"/);
  assert.match(first.out, /::add-mask::/);
  assert.deepEqual(leaked(first), []);
  // Nothing outside the copy's own names, but for the one secret on the app.
  assert.ok(changes().every((w) => [WORKER, 'conts-store-review', 'theconts-scm-review'].includes(w.body?.name ?? w.body?.title)), JSON.stringify(changes().map((w) => w.at)));

  const signing = world.worker.SESSION_SIGNING_KEY;
  world.calls = [];
  world.writes = [];
  const second = await apply();
  assert.equal(second.code, 0, second.out);
  assert.match(second.out, /left as it is/);
  assert.deepEqual([world.worker.REVIEW_SSO_SECRET, world.worker.SESSION_SIGNING_KEY], [sso, signing]);
  assert.ok(!world.calls.some((c) => c.args[0] === 'pages' && c.args[1] === 'secret'));
  assert.deepEqual(changes().map((w) => w.method), ['PATCH']);
  assert.deepEqual(leaked(second), []);

  const third = await apply({ SSO: 'new' });
  assert.equal(third.code, 0, third.out);
  assert.notEqual(world.worker.REVIEW_SSO_SECRET, sso);
  assert.equal(world.app.REVIEW_SCM_ENGINE_SSO_SECRET, world.worker.REVIEW_SSO_SECRET);
});

test('a run that stops half way says so, leaves the app alone or unpaired, and running again puts it right', async () => {
  reset();
  world.fail = 'deploy';
  let run = await apply();
  assert.equal(run.code, 1);
  assert.match(run.out, /Publish Worker .* failed[\s\S]*Running it again is safe/);
  assert.deepEqual(world.app, {});

  // The app's secret is written, the Worker's is not.
  world.fail = 'secret bulk';
  run = await apply();
  assert.equal(run.code, 1);
  assert.match(run.out, /run Deploy Property OS/);
  assert.deepEqual(leaked(run), []);
  const orphan = world.app.REVIEW_SCM_ENGINE_SSO_SECRET;
  assert.ok(orphan && !world.worker.REVIEW_SSO_SECRET);
  world.fail = '';
  run = await apply();
  assert.equal(run.code, 0, run.out);
  assert.ok(world.worker.REVIEW_SSO_SECRET !== orphan && world.app.REVIEW_SCM_ENGINE_SSO_SECRET === world.worker.REVIEW_SSO_SECRET);

  // A replacement that stops between the two sides is seen by the next ordinary run.
  world.fail = 'pages secret';
  assert.equal((await apply({ SSO: 'new' })).code, 1);
  assert.ok(!world.worker.REVIEW_SSO_SECRET);
  world.fail = '';
  run = await apply();
  assert.equal(run.code, 0, run.out);
  assert.equal(world.app.REVIEW_SCM_ENGINE_SSO_SECRET, world.worker.REVIEW_SSO_SECRET);
});

test('a Hyperdrive config of the name that is somebody else\'s is left alone', async () => {
  reset();
  world.hyperdrive = [{ id: 'c'.repeat(32), name: WORKER, origin: { user: 'scm_engine.x' } }];
  const run = await apply();
  assert.equal(run.code, 1);
  assert.match(run.out, /does not log in as review_app/);
  nothingDone();
});

test('writes to anything but the copy\'s own resources are refused before they are sent', async () => {
  for (const [method, at, body] of [['PATCH', '/hyperdrive/configs/live', { name: WORKER }], ['POST', '/hyperdrive/configs', { name: 'conts-scm-engine-prod' }],
    ['POST', '/storage/kv/namespaces', { title: 'conts-scm-session' }], ['POST', '/r2/buckets', { name: 'theconts-scm' }],
    ['POST', '/pages/projects', { name: 'theconts-scm-live' }], ['PATCH', '/pages/projects/theconts-os', {}],
    ['PUT', '/workers/scripts/conts-scm-engine/secrets', {}], ['DELETE', '/workers/scripts/conts-scm-engine/secrets/REVIEW_SSO_SECRET'], ['DELETE', '/r2/buckets/conts-store-review']]) {
    await assert.rejects(cloudflare(at, { method, body }), /Refused/, `${method} ${at}`);
  }
});

test('the login and the key are the copy\'s own', () => {
  assert.equal(reviewOrigin(`postgresql://postgres:x@db.${REF}.supabase.co/postgres`, REF, 'p').user, 'review_app');
  assert.equal(keyProblem('sb_secret_zz', REF), null);
  assert.match(keyProblem('sb_publishable_zz', REF), /not a service_role/);
  assert.match(keyProblem(jwt({ ref: REF, role: 'anon' }), REF), /not the service_role/);
  assert.equal(readFileSync('.github/workflows/review-engine-publish.yml', 'utf8').includes('PUBLISH THE ENGINE REVIEW COPY'), true);
});

test('its own Hyperdrive config is found behind more than a page of others', async () => {
  reset();
  assert.equal((await apply()).code, 0);
  const own = world.hyperdrive[0];
  world.hyperdrive = [...Array.from({ length: 130 }, (_, i) => ({ id: String(i).padStart(32, '0'), name: `other-${i}`, origin: { user: 'x' } })), own];
  world.writes = [];
  const run = await apply();
  assert.equal(run.code, 0, run.out);
  const made = world.writes.filter((w) => w.at.startsWith('/hyperdrive/configs') && Object.keys(w.body ?? {}).length);
  assert.deepEqual(made.map((w) => [w.method, w.at]), [['PATCH', `/hyperdrive/configs/${own.id}`]]);
});
