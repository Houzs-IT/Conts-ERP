// Publishes the engine store review copy (docs/STORE-REVIEW.md, "Switch the engine copy on"): its Hyperdrive config,
// KV namespace and bucket, its Worker and secrets, its screens site, and the one sign-on secret on the app's Pages
// project. Run by .github/workflows/review-engine-publish.yml. The database is built first by review-engine/build.mjs.
//
//   node scripts/review-engine-publish.mjs
//
//   MODE     plan (default) changes nothing and says what is missing; apply publishes
//   CONFIRM  apply only: PUBLISH THE ENGINE REVIEW COPY
//   SSO      keep (default) leaves the shared sign-on secret when both sides hold one; new replaces both
//   CLOUDFLARE_API_TOKEN, REVIEW_ENGINE_DATABASE_URL, REVIEW_ENGINE_PROJECT_REF, REVIEW_ENGINE_APP_PASSWORD,
//   REVIEW_ENGINE_SERVICE_KEY   the repository secrets
//
// The log is public: no secret, address of the database or project ref is printed.
//
// RE-RUN: safe, also after a run that stopped half way. What exists is found by its name and kept or updated.
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLoopback, targetProblem } from './review-engine/lib.mjs';
import * as cf from './lib/review-engine-cloudflare.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIRM_PHRASE = 'PUBLISH THE ENGINE REVIEW COPY';
const say = (m) => console.log(m);
const env = (name) => String(process.env[name] ?? '').trim();
const SECRETS = ['REVIEW_ENGINE_DATABASE_URL', 'REVIEW_ENGINE_PROJECT_REF', 'REVIEW_ENGINE_APP_PASSWORD', 'REVIEW_ENGINE_SERVICE_KEY'];

/** Taken out of every message. */
const hidden = new Set();
const scrub = (text) => [...hidden].sort((a, b) => b.length - a.length).reduce((t, v) => t.replaceAll(v, '***'), String(text));
const hide = (...values) => {
  for (const v of values) if (v && v.length >= 6) {
    hidden.add(v);
    if (process.env.GITHUB_ACTIONS) say(`::add-mask::${v}`);
  }
};

class Stop extends Error {}
const stop = (m) => { throw new Stop(m); };

/** Why this is not the copy's service key; null when it may be. */
export function keyProblem(key, ref) {
  if (key.startsWith('sb_secret_')) return null;
  let claims;
  try { claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()); } catch { return 'it is not a service_role or sb_secret_ key'; }
  if (claims.role !== 'service_role') return 'it is not the service_role key';
  return claims.ref === ref ? null : 'it belongs to another project';
}

/** The review_app login on the server of the admin address, which targetProblem has already tied to the project. */
export function reviewOrigin(adminUrl, ref, password) {
  const u = new URL(adminUrl);
  const host = u.hostname.toLowerCase();
  const pooled = host.endsWith('.pooler.supabase.com');
  return { scheme: 'postgres', host, port: pooled ? 5432 : Number(u.port || 5432),
    database: decodeURIComponent(u.pathname.slice(1)) || 'postgres', user: pooled ? `review_app.${ref}` : 'review_app', password };
}

/** Which of the given secrets cannot be used; refuses outright what would touch another project. */
function checkSecrets() {
  const [url, ref, password, key] = SECRETS.map(env);
  if (url || ref) {
    const live = url ? targetProblem(url, ref) : targetProblem('postgres://x@127.0.0.1/x', ref);
    if (live === 'that is the live or the staging project') stop(`REVIEW_ENGINE_DATABASE_URL or REVIEW_ENGINE_PROJECT_REF: ${live}.`);
    if (url && ref && (live || isLoopback(url))) stop(`REVIEW_ENGINE_DATABASE_URL: ${live ?? 'it is not a hosted project'}.`);
  }
  if (ref && !/^[a-z0-9]{20}$/.test(ref)) stop('REVIEW_ENGINE_PROJECT_REF is not a project ref.');
  if (password && !/^[A-Za-z0-9_-]{24,}$/.test(password)) stop('REVIEW_ENGINE_APP_PASSWORD needs 24 or more letters, digits, - or _.');
  if (key && ref && keyProblem(key, ref)) stop(`REVIEW_ENGINE_SERVICE_KEY: ${keyProblem(key, ref)}.`);
}

/** Asks the copy's REST API, with its key, for one row of each schema the engine reads. Writes nothing. */
async function restProblems(ref, key) {
  const base = cf.standIn() ? `${cf.standIn()}/rest-api` : `https://${ref}.supabase.co`;
  const problems = [];
  for (const [schema, table] of [['public', 'review_copy_marker'], ['scm', 'categories']]) {
    const res = await fetch(`${base}/rest/v1/${table}?select=*&limit=1`, {
      headers: { apikey: key, authorization: `Bearer ${key}`, 'accept-profile': schema }, signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (!res?.ok) problems.push(`schema ${schema} (${res ? `the REST API answered ${res.status}` : 'no answer'})`);
  }
  return problems;
}
const REST_HELP = 'Run "Build the engine store review copy" (apply) first. If it has run: check REVIEW_ENGINE_SERVICE_KEY, and in the project\'s API settings expose the schemas public and scm.';

/** The copy's wrangler file with the two ids written in, kept outside the repository. */
function workerConfig(dir, hyperdriveId, kvId) {
  const backend = path.join(ROOT, 'engine/backend');
  let t = readFileSync(path.join(backend, 'wrangler.review.toml'), 'utf8')
    .replace(/(binding = "HYPERDRIVE"\s*\nid = ")[^"]*(")/, `$1${hyperdriveId}$2`)
    .replace(/(binding = "SESSION_CACHE"\s*\nid = ")[^"]*(")/, `$1${kvId}$2`)
    .replace(/^main = "(.*)"$/m, (_, p) => `main = ${JSON.stringify(path.join(backend, p))}`)
    .replace(/^zod = "(.*)"$/m, (_, p) => `zod = ${JSON.stringify(path.join(backend, p))}`);
  const lines = t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const names = [...lines.matchAll(/^name = "([^"]*)"/gm)].map((m) => m[1]);
  const buckets = [...lines.matchAll(/bucket_name = "([^"]*)"/g)].map((m) => m[1]);
  const liveIds = ['wrangler.toml', 'engine/backend/wrangler.production.toml', 'engine/backend/wrangler.toml']
    .flatMap((f) => readFileSync(path.join(ROOT, f), 'utf8').match(/\b[0-9a-f]{32}\b/g) ?? []);
  if (names.join() !== cf.WORKER || buckets.some((b) => b !== cf.BUCKET) || /set-when-the-copy/.test(lines)
    || /^\s*(route|routes|account_id)\b|^\s*\[+(triggers|queues|services|d1_databases|durable_objects|env)\b/m.test(lines)
    || liveIds.includes(hyperdriveId) || liveIds.includes(kvId)) {
    stop('engine/backend/wrangler.review.toml does not name only the review copy\'s own things.');
  }
  const file = path.join(dir, 'wrangler.review.toml');
  writeFileSync(file, t);
  return file;
}

/** The screens as they will be published: the build, its functions, and settings that name the copy. */
function stageScreens(dir, dist) {
  const stage = path.join(dir, 'screens');
  mkdirSync(stage);
  cpSync(dist, path.join(stage, 'dist'), { recursive: true });
  cpSync(path.join(ROOT, 'engine/frontend/functions'), path.join(stage, 'functions'), { recursive: true, filter: (f) => !f.endsWith('.test.ts') });
  writeFileSync(path.join(stage, 'wrangler.toml'), `name = "${cf.SITE}"\ncompatibility_date = "2024-12-01"\npages_build_output_dir = "./dist"\n\n[vars]\nAPI_ORIGIN = "${cf.WORKER_URL}"\nDEMO_COPY = "1"\n`);
  return stage;
}

function run(what, dir, args, options) {
  const res = cf.wrangler(dir, args, options);
  // What is sent on standard input is secret, and so is anything wrangler might say about it.
  if (!res.ok) stop(`${what} failed.${options?.input ? '' : `\n${res.out.trim().split('\n').slice(-20).join('\n')}`}`);
  say(`${what}: done.`);
}

/** The Worker answers /health only once its settings, database login, key and marker are all proved. */
async function answers() {
  const url = `${cf.standIn() ? `${cf.standIn()}/worker` : cf.WORKER_URL}/health`;
  const tries = cf.standIn() ? 2 : 12;
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (res?.ok && (await res.json().catch(() => null))?.ok === true) return true;
    if (i < tries - 1) await new Promise((r) => setTimeout(r, cf.standIn() ? 10 : 5000));
  }
  return false;
}

function appNote(site, replaced) {
  const lines = [['REVIEW_SCM_ENGINE_API', cf.WORKER_URL], ['REVIEW_SCM_ENGINE_SITE', site]].map(([k, v]) => `${k} = "${v}"`);
  const toml = readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8').split(/^\[env\.preview/m)[0];
  if (lines.every((l) => toml.split('\n').includes(l))) {
    return replaced ? 'wrangler.toml names the copy already. The sign-on secret is new: run "Deploy Property OS" now, the app reads it at its next publish.'
      : 'wrangler.toml names the copy already. Try it; if a run since the last publish of the app set a new sign-on secret, run "Deploy Property OS" first.';
  }
  return ['LAST STEP: add these lines to wrangler.toml under [vars] (Production, not env.preview) in a reviewed change and merge.',
    'The merge publishes the app, which also picks up the sign-on secret.', ...lines].join('\n');
}

async function plan() {
  say('mode: plan (nothing is changed)');
  const token = env('CLOUDFLARE_API_TOKEN');
  say(`Secret CLOUDFLARE_API_TOKEN: ${token ? 'set' : 'MISSING'}`);
  for (const name of SECRETS) say(`Secret ${name}: ${env(name) ? 'set' : 'MISSING'}`);
  if (token) {
    for (const [name, method, at] of cf.PERMISSIONS) say(`Token permission ${name}: ${await cf.mayWrite(method, at)}`);
    // What is there already, as far as the token can see.
    for (const [what, find] of [[`Hyperdrive config ${cf.HYPERDRIVE}`, cf.findHyperdrive], [`KV namespace ${cf.KV}`, cf.findKv],
      [`R2 bucket ${cf.BUCKET}`, cf.findBucket], [`Pages project ${cf.SITE}`, () => cf.findProject(cf.SITE)]]) {
      say(`${what}: ${await find().then((x) => (x ? 'there' : 'not made yet'), () => 'cannot be read with this token')}`);
    }
  }
  const [, ref, , key] = SECRETS.map(env);
  if (ref && key) {
    const problems = await restProblems(ref, key);
    say(problems.length ? `The copy's database is NOT READY: ${problems.join(', ')}. ${REST_HELP}` : 'The copy\'s database answers through its REST API.');
  }
  say('plan finished. Nothing was changed.');
}

/** Set once the app holds a new sign-on secret: it takes effect only at the app's next publish. */
let afterStop = '';

async function apply(dir) {
  say('mode: apply');
  if (env('CONFIRM') !== CONFIRM_PHRASE) stop(`Apply needs confirm = ${CONFIRM_PHRASE}`);
  if (process.env.GITHUB_ACTIONS && process.env.GITHUB_REF !== 'refs/heads/main' && !cf.standIn()) stop('Apply runs from main only. Merge first.');
  const sso = env('SSO') || 'keep';
  if (!['keep', 'new'].includes(sso)) stop('SSO is keep or new.');
  const missing = ['CLOUDFLARE_API_TOKEN', ...SECRETS].filter((n) => !env(n));
  if (missing.length) stop(`Missing secrets: ${missing.join(', ')}.`);
  for (const [name, method, at] of cf.PERMISSIONS) {
    const got = await cf.mayWrite(method, at);
    if (got !== 'yes') stop(`Token permission ${name}: ${got}.`);
  }
  const [url, ref, password, key] = SECRETS.map(env);
  const origin = reviewOrigin(url, ref, password);
  hide(origin.host.startsWith('db.') ? origin.host : null, `https://${ref}.supabase.co`, ref);
  const dist = (cf.standIn() && env('REVIEW_SCREENS_DIST')) || path.join(ROOT, 'engine/frontend/dist');
  if (!existsSync(path.join(dist, 'index.html'))) stop('The screens are not built (engine/frontend: npm ci, npm run build).');
  const sub = await cf.workersSubdomain();
  if (sub !== cf.SUBDOMAIN) stop(`The account's workers.dev name is not ${cf.SUBDOMAIN} (or cannot be read), so this is not the expected account.`);
  const rest = await restProblems(ref, key);
  if (rest.length) stop(`The copy's database is not ready: ${rest.join(', ')}. ${REST_HELP}`);
  const appHas = await cf.appHasSecret();

  const hyperdriveId = await cf.saveHyperdrive(await cf.findHyperdrive(), origin);
  say(`Hyperdrive config ${cf.HYPERDRIVE}: set.`);
  const kvId = (await cf.findKv())?.id ?? await cf.makeKv();
  say(`KV namespace ${cf.KV}: there.`);
  if (!await cf.findBucket()) await cf.makeBucket();
  say(`R2 bucket ${cf.BUCKET}: there.`);
  const project = await cf.findProject(cf.SITE) ?? await cf.makeSite();
  // Cloudflare adds letters to the address when the name is taken elsewhere.
  const site = `https://${project.subdomain ?? `${cf.SITE}.pages.dev`}`;
  if (!/^https:\/\/theconts-scm-review(-[a-z0-9]+)?\.pages\.dev$/.test(site)) stop('The screens project has an address that is not its own.');
  say(`Pages project ${cf.SITE}: there.`);

  const config = workerConfig(dir, hyperdriveId, kvId);
  run(`Publish Worker ${cf.WORKER}`, 'engine/backend', ['deploy', '-c', config]);

  /* The sign-on secret is on two sides and cannot be read back. The Worker's copy is the sign that both were set: it is
     removed first and written last, so a run that stops in between is put right by running again. */
  const held = await cf.workerSecretNames();
  const replace = sso === 'new' || !appHas || !held.includes(cf.SSO_NAME);
  const values = { SUPABASE_URL: `https://${ref}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: key, REVIEW_PROJECT_REF: ref, PUBLIC_APP_URL: site };
  if (!held.includes('SESSION_SIGNING_KEY')) { values.SESSION_SIGNING_KEY = randomBytes(32).toString('base64url'); hide(values.SESSION_SIGNING_KEY); }
  if (replace) {
    const secret = randomBytes(48).toString('base64url');
    hide(secret);
    if (held.includes(cf.SSO_NAME)) await cf.dropSso();
    run(`Set ${cf.APP_SECRET} on Pages project ${cf.APP}`, '.', ['pages', 'secret', 'put', cf.APP_SECRET, '--project-name', cf.APP], { input: `${secret}\n` });
    values[cf.SSO_NAME] = secret;
    afterStop = '\nThe sign-on secret was replaced: once this succeeds, run Deploy Property OS so the app uses the new one.';
  } else say('Sign-on secret: both sides hold one, left as it is.');
  run(`Set the secrets of ${cf.WORKER}`, 'engine/backend', ['secret', 'bulk', '-c', config], { input: JSON.stringify(values) });

  const stage = stageScreens(dir, dist);
  run(`Publish screens ${cf.SITE}`, 'engine/frontend', ['pages', 'deploy', '--branch', 'main', '--commit-dirty=true'], { cwd: stage });

  if (!await answers()) stop(`${cf.WORKER_URL}/health does not answer ok. Look at the Worker's log in Cloudflare for what it refuses, then run this again.`);
  say(`The Worker answers at ${cf.WORKER_URL} and has proved its database.`);
  say(appNote(site, replace));
}

async function main() {
  const mode = env('MODE') || 'plan';
  hide(...SECRETS.filter((n) => n !== 'REVIEW_ENGINE_PROJECT_REF').map(env), env('CLOUDFLARE_API_TOKEN'), env('REVIEW_ENGINE_PROJECT_REF'));
  try {
    const u = new URL(env('REVIEW_ENGINE_DATABASE_URL'));
    hide(u.password, u.hostname.startsWith('db.') ? u.hostname : null);
  } catch { /* none given */ }
  if (!['plan', 'apply'].includes(mode)) stop('MODE is plan or apply.');
  checkSecrets();
  if (mode === 'plan') return plan();
  const dir = mkdtempSync(path.join(tmpdir(), 'review-engine-'));
  try {
    await apply(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(scrub(`STOPPED: ${e?.message ?? e}\nNothing further was done. Running it again is safe.${afterStop}`));
    process.exit(1);
  });
}
