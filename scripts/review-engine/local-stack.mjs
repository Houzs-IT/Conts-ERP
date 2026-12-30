// The review copy on this machine: PostgREST over a local Postgres database, the two REST paths the engine calls,
// and the engine itself (wrangler dev) with made-up settings written to a temporary folder. Used by the screens check
// (screens-check.mjs); nothing here can reach a hosted database: only loopback addresses are accepted.
import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { createServer, request } from 'node:http';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BACKEND = path.join(ROOT, 'engine/backend');
const b64url = (b) => Buffer.from(b).toString('base64url');

export const isLoopback = (url) => { try { return ['127.0.0.1', 'localhost'].includes(new URL(url).hostname); } catch { return false; } };

const jwt = (secret, claims) => {
  const head = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
  return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`;
};

/** wrangler refuses a local connection string with no password; a trusting local server takes any. */
const withPassword = (url) => { const u = new URL(url); u.password ||= 'local'; return u.href; };

/** The engine, with nothing sent off this machine: the outside stock list is answered here (one invented line for each
 *  item asked about), an AI reading as the copy's Worker answers it, and any other outside address is refused. The app's
 *  units and repairs are taken as the copy's Worker takes them (src/review/handler.ts). */
const entry = (engine, rows, ai) => `export * from ${JSON.stringify(engine)};
import app from ${JSON.stringify(engine)};
import { ROWS_PATH, takeRows } from ${JSON.stringify(rows)};
import { aiAnswer } from ${JSON.stringify(ai)};
export default { ...app, fetch: (request, env, ctx) => (new URL(request.url).pathname === ROWS_PATH ? takeRows(request, env, env.CONTS_SSO_SECRET) : app.fetch(request, env, ctx)) };
const send = globalThis.fetch;
const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === '127.0.0.1') return send(request);
  if (url.hostname === 'api.anthropic.com') return aiAnswer(request);
  if (url.hostname !== 'pim.hinlim.com') throw new Error('the local review check calls no outside service');
  if (url.pathname.endsWith('/login')) return json({ result: true, token: 'local' });
  const { id = [] } = await request.json();
  return json({ result: true, products: id.map((value) => ({ Id: String(value), Name: 'Demo item ' + value, Qty: 10, POQty: 0, RRPRM: 100 })) });
};
`;

async function answers(url, child, seconds, log) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    if (child.exitCode !== null) break;
    try { await fetch(url, { signal: AbortSignal.timeout(2000) }); return; } catch { await new Promise((r) => setTimeout(r, 300)); }
  }
  throw new Error(`no answer at ${url}\n${log.join('').slice(-2000)}`);
}

/** `databaseUrl` is what the engine signs in with, `restUrl` what PostgREST does (a login that may switch to the REST
 *  roles): the same loopback database. Ports: rest, gate, engine and inspector are port..port+3. */
export async function startStack({ databaseUrl, restUrl = databaseUrl, port = 55691, wranglerBin = null, quiet = true }) {
  if (!isLoopback(databaseUrl) || !isLoopback(restUrl)) throw new Error('the local stack runs on a database on this machine only');
  const [restPort, gatePort, enginePort] = [port, port + 1, port + 2];
  const tmp = mkdtempSync(path.join(tmpdir(), 'review-engine-'));
  const jwtSecret = randomBytes(32).toString('hex');
  const ssoSecret = randomBytes(32).toString('hex');
  const serviceKey = jwt(jwtSecret, { role: 'service_role' });
  const children = [];
  const log = [];
  const run = (cmd, args, options) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true, ...options });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { log.push(String(d)); if (!quiet) process.stdout.write(d); });
    child.on('error', (e) => log.push(String(e)));
    children.push(child);
    return child;
  };
  let gate = null;
  const stop = async () => {
    gate?.closeAllConnections?.();
    gate?.close();
    // The group, so that what wrangler started goes with it. Only the processes started here.
    for (const child of children) { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ } }
    await new Promise((r) => setTimeout(r, 500));
    rmSync(tmp, { recursive: true, force: true });
  };
  try {
    const conf = path.join(tmp, 'postgrest.conf');
    writeFileSync(conf, `db-uri = "${restUrl}"\ndb-schemas = "scm,public"\ndb-anon-role = "anon"\ndb-extra-search-path = "public,extensions"\njwt-secret = "${jwtSecret}"\nserver-host = "127.0.0.1"\nserver-port = ${restPort}\ndb-pool = 10\n`);
    const rest = run('postgrest', [conf]);
    await answers(`http://127.0.0.1:${restPort}/`, rest, 30, log);
    // supabase-js asks <url>/rest/v1/...; PostgREST serves the root.
    gate = createServer((req, res) => {
      const to = request({ host: '127.0.0.1', port: restPort, method: req.method, path: req.url.replace(/^\/rest\/v1/, ''), headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      });
      to.on('error', () => { res.writeHead(502); res.end(); });
      req.pipe(to);
    });
    await new Promise((resolve, reject) => gate.once('error', reject).listen(gatePort, '127.0.0.1', resolve));

    const vars = {
      SUPABASE_URL: `http://127.0.0.1:${gatePort}`, SUPABASE_SERVICE_ROLE_KEY: serviceKey, SUPABASE_ANON_KEY: serviceKey,
      CONTS_SSO_SECRET: ssoSecret, SESSION_SIGNING_KEY: randomBytes(32).toString('hex'), DASHBOARD_API_KEY: randomBytes(16).toString('hex'),
      HINLIM_API_USER: 'local-stand-in', HINLIM_API_PASSWORD: 'local-stand-in', ANTHROPIC_API_KEY: 'local-stand-in', AUTOCOUNT_API_URL: 'https://autocount.invalid/', AUTOCOUNT_SYNC_DISABLED: 'true', AUTOCOUNT_API_KEY: 'none', COSTING_DISPLAY_ENABLED: 'true',
      SESSION_FALLBACK_ENABLED: 'false', HOUZS_OWNS_2990: 'true', PUBLIC_APP_URL: 'http://127.0.0.1', MAIL_EXTRA_DOMAINS: 'example.com',
    };
    const toml = [
      'name = "review-engine-local"', `main = ${JSON.stringify(path.join(tmp, 'entry.mjs'))}`,
      'compatibility_date = "2024-12-01"', 'compatibility_flags = ["nodejs_compat"]',
      '[vars]', ...Object.entries(vars).map(([k, v]) => `${k} = ${JSON.stringify(v)}`),
      '[[hyperdrive]]', 'binding = "HYPERDRIVE"', 'id = "local"', `localConnectionString = ${JSON.stringify(withPassword(databaseUrl))}`,
      ...['POD_BUCKET', 'SO_ITEM_PHOTOS', 'PUBLIC_ASSETS', 'SLIPS'].flatMap((b) => ['[[r2_buckets]]', `binding = "${b}"`, 'bucket_name = "review-engine-local"']),
      '[[kv_namespaces]]', 'binding = "SESSION_CACHE"', 'id = "local"',
      '[alias]', `zod = ${JSON.stringify(path.join(BACKEND, 'node_modules/zod'))}`,
    ].join('\n');
    writeFileSync(path.join(tmp, 'wrangler.toml'), `${toml}\n`);
    writeFileSync(path.join(tmp, 'entry.mjs'), entry(path.join(BACKEND, 'src/index.ts'), path.join(BACKEND, 'src/review/rows.ts'), path.join(BACKEND, 'src/review/stand-ins/ai.ts')));
    const bin = wranglerBin ?? path.join(BACKEND, 'node_modules/wrangler/bin/wrangler.js');
    if (!existsSync(bin)) throw new Error('wrangler is not installed: run npm ci in engine/backend');
    const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: 'true' };
    delete env.CLOUDFLARE_API_TOKEN;
    delete env.DATABASE_URL;
    const engine = run(process.execPath, [bin, 'dev', '-c', path.join(tmp, 'wrangler.toml'), '--ip', '127.0.0.1', '--port', String(enginePort),
      '--inspector-port', String(port + 3), '--local', '--persist-to', path.join(tmp, 'state'), '--log-level', 'log'], { cwd: tmp, env });
    await answers(`http://127.0.0.1:${enginePort}/api/conts-sso`, engine, 120, log);
    return { url: `http://127.0.0.1:${enginePort}`, ssoSecret, log, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}
