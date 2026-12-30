// Cloudflare for the engine store review copy (scripts/review-engine-publish.mjs). Secrets travel in request bodies or
// on wrangler's standard input, never on a command line. Every write is checked against a short list of exact names, so
// nothing here can change a live Worker, screens site, store or database connection.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const WORKER = 'conts-scm-engine-review';
export const HYPERDRIVE = 'conts-scm-engine-review';
export const KV = 'conts-scm-engine-review';
export const BUCKET = 'conts-store-review';
export const SITE = 'theconts-scm-review';
/** The live app. Only one secret of this name may be written on it. */
export const APP = 'theconts-os';
export const APP_SECRET = 'REVIEW_SCM_ENGINE_SSO_SECRET';
export const SSO_NAME = 'REVIEW_SSO_SECRET';
export const WORKER_SECRETS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SESSION_SIGNING_KEY', SSO_NAME, 'REVIEW_PROJECT_REF', 'PUBLIC_APP_URL'];
/** The account's workers.dev name, as in the live engine's address. */
export const SUBDOMAIN = 'conts-erp';
export const WORKER_URL = `https://${WORKER}.${SUBDOMAIN}.workers.dev`;

const root = (p) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

/** A stand-in for Cloudflare on this machine (the tests); nothing else is accepted. */
export const standIn = () => (/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.REVIEW_CF_API ?? '') ? process.env.REVIEW_CF_API : null);

/** The "Conts ERP" Cloudflare account, as the workflow that publishes the app names it. */
export const account = () => process.env.CLOUDFLARE_ACCOUNT_ID
  || readFileSync(root('.github/workflows/deploy-property-os.yml'), 'utf8').match(/CLOUDFLARE_ACCOUNT_ID: ([0-9a-f]{32})/)?.[1];

/** The writes this script may make. Anything else is refused before it is sent. The permission probes carry an empty
 *  body, which creates nothing. */
function allowedWrite(method, path, body, ownHyperdrive) {
  const empty = !!body && Object.keys(body).length === 0;
  if (method === 'POST' && path === '/hyperdrive/configs') return empty || body?.name === HYPERDRIVE;
  if (method === 'PATCH' && ownHyperdrive && path === `/hyperdrive/configs/${ownHyperdrive}`) return body?.name === HYPERDRIVE;
  if (method === 'POST' && path === '/storage/kv/namespaces') return empty || body?.title === KV;
  if (method === 'POST' && path === '/r2/buckets') return empty || body?.name === BUCKET;
  if (method === 'POST' && path === '/pages/projects') return empty || body?.name === SITE;
  if (method === 'PUT' && path === `/workers/scripts/${WORKER}/secrets`) return empty;
  return method === 'DELETE' && path === `/workers/scripts/${WORKER}/secrets/${SSO_NAME}`;
}

export async function cloudflare(path, { method = 'GET', body, ownHyperdrive } = {}) {
  if (method !== 'GET' && !allowedWrite(method, path, body, ownHyperdrive)) throw new Error(`Refused: ${method} ${path} is not one of the review copy's own resources.`);
  const res = await fetch(`${standIn() ?? 'https://api.cloudflare.com/client/v4'}/accounts/${account()}${path}`, {
    method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok && !!json?.success, result: json?.result,
    why: `${res.status} ${(json?.errors ?? []).map((e) => `${e.code} ${e.message}`).join('; ')}`.trim() };
}

/** The permissions of the token, each asked with a request that makes nothing: an empty one is turned away for its
 *  content when the token may write, and for the token (401 or 403) when it may not. */
export const PERMISSIONS = [
  ['Hyperdrive: Edit', 'POST', '/hyperdrive/configs'],
  ['Workers KV Storage: Edit', 'POST', '/storage/kv/namespaces'],
  ['Workers R2 Storage: Edit', 'POST', '/r2/buckets'],
  ['Workers Scripts: Edit', 'PUT', `/workers/scripts/${WORKER}/secrets`],
  ['Cloudflare Pages: Edit', 'POST', '/pages/projects'],
];

/** 'yes', 'MISSING', or a sentence when Cloudflare did not say. */
export async function mayWrite(method, path) {
  const res = await cloudflare(path, { method, body: {} });
  if ([401, 403].includes(res.status)) return 'MISSING';
  if ([400, 404, 405, 415, 422].includes(res.status)) return 'yes';
  return `could not tell (Cloudflare answered ${res.status})`;
}

/** A list that must answer; every page of it where Cloudflare pages it. */
async function list(path, paged = false) {
  const all = [];
  for (let page = 1; page <= 50; page++) {
    const res = await cloudflare(paged ? `${path}?page=${page}&per_page=100` : path);
    if (!res.ok || !Array.isArray(res.result)) throw new Error(`Cloudflare did not list ${path} (${res.why}).`);
    all.push(...res.result);
    if (!paged || res.result.length < 100) break;
  }
  return all;
}

/** One thing that may not be there yet: null when it is not. */
async function one(path) {
  const res = await cloudflare(path);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Cloudflare did not answer for ${path} (${res.why}).`);
  return res.result;
}

export const findHyperdrive = async () => (await list('/hyperdrive/configs', true)).find((c) => c.name === HYPERDRIVE) ?? null;
export const findKv = async () => (await list('/storage/kv/namespaces', true)).find((n) => n.title === KV) ?? null;
export const findBucket = () => one(`/r2/buckets/${BUCKET}`);
export const findProject = (name) => one(`/pages/projects/${name}`);
/** Names only: Cloudflare never gives a secret's value back. */
export const workerSecretNames = async () => ((await one(`/workers/scripts/${WORKER}/secrets`)) ?? []).map((s) => s.name);
export const appHasSecret = async () => {
  const project = await findProject(APP);
  if (!project) throw new Error(`There is no Pages project ${APP} in this account.`);
  return !!project.deployment_configs?.production?.env_vars?.[APP_SECRET];
};

export async function workersSubdomain() {
  const res = await cloudflare('/workers/subdomain');
  return res.ok ? res.result?.subdomain ?? null : null;
}

function made(res, what) {
  if (!res.ok || !res.result) throw new Error(`Cloudflare refused ${what} (${res.why}).`);
  return res.result;
}

/** Makes the config, or gives the one of that name the present password. Returns its id. */
export async function saveHyperdrive(found, origin) {
  if (found && !String(found.origin?.user ?? '').startsWith('review_app')) {
    throw new Error(`A Hyperdrive config called ${HYPERDRIVE} exists and does not log in as review_app. Delete it in Cloudflare first.`);
  }
  const body = { name: HYPERDRIVE, origin, caching: { disabled: true }, origin_connection_limit: 5 };
  const saved = made(await cloudflare(found ? `/hyperdrive/configs/${found.id}` : '/hyperdrive/configs',
    { method: found ? 'PATCH' : 'POST', body, ownHyperdrive: found?.id }), 'the Hyperdrive config (has the engine copy\'s database been built?)');
  const back = made(await cloudflare(`/hyperdrive/configs/${saved.id}`), 'to read the Hyperdrive config back');
  if (back.name !== HYPERDRIVE || back.origin?.user !== origin.user || back.caching?.disabled !== true) throw new Error('The Hyperdrive config did not read back as set.');
  return saved.id;
}

export const makeKv = async () => made(await cloudflare('/storage/kv/namespaces', { method: 'POST', body: { title: KV } }), 'the KV namespace').id;
export const makeBucket = async () => made(await cloudflare('/r2/buckets', { method: 'POST', body: { name: BUCKET } }), 'the R2 bucket');
export const makeSite = async () => made(await cloudflare('/pages/projects', { method: 'POST', body: { name: SITE, production_branch: 'main' } }), 'the screens project');
export const dropSso = async () => {
  const res = await cloudflare(`/workers/scripts/${WORKER}/secrets/${SSO_NAME}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Cloudflare did not remove ${SSO_NAME} from ${WORKER} (${res.why}).`);
};

/** wrangler, installed in `dir`, handed the Cloudflare token and nothing else that is secret. `input` goes to its
 *  standard input. Returns what it said; the caller decides what of it may be shown. */
export function wrangler(dir, args, { cwd = root(dir), input } = {}) {
  const stand = standIn();
  if (stand && !process.env.REVIEW_WRANGLER) throw new Error('With a stand-in for Cloudflare, name a stand-in for wrangler too.');
  const bin = stand ? process.env.REVIEW_WRANGLER : root(`${dir === '.' ? '' : `${dir}/`}node_modules/wrangler/bin/wrangler.js`);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CI: 'true', WRANGLER_SEND_METRICS: 'false',
    CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: account(),
    ...(stand ? { STAND_URL: stand } : {}) };
  const run = spawnSync(process.execPath, [bin, ...args], { cwd, input, env, encoding: 'utf8', timeout: 10 * 60_000, maxBuffer: 32 * 1024 * 1024 });
  return { ok: run.status === 0, out: `${run.stdout ?? ''}${run.stderr ?? ''}` };
}
