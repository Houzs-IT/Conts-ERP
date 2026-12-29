// The app's way to the review copy: the Hyperdrive config `conts-erp-review`, bound as REVIEW_HYPERDRIVE in
// wrangler.toml (scripts/review-setup.mjs makes it). Made through Cloudflare's API, so the login's password travels in
// a request body and never on a command line. Nothing here prints it.
import { readFileSync } from 'node:fs';

export const NAME = 'conts-erp-review';
/** The login allows 10 (lib/review-clone.mjs). */
const ORIGIN_CONNECTIONS = 5;

/** The review login on the same server as the admin connection: a Supabase session pooler string, or a database on
 *  this machine. Null for anything else (the direct db.<ref>.supabase.co address). */
export function reviewLogin(adminUrl) {
  const u = new URL(adminUrl);
  const ref = u.username.match(/^postgres\.([a-z0-9]{20})$/)?.[1];
  const pooled = !!ref && /\.pooler\.supabase\.com$/.test(u.hostname);
  if (!pooled && !/^(127\.0\.0\.1|localhost)$/.test(u.hostname)) return null;
  return {
    scheme: 'postgres', host: u.hostname, port: pooled ? 5432 : Number(u.port || 5432),
    database: decodeURIComponent(u.pathname.slice(1)) || 'postgres', user: pooled ? `pos_review.${ref}` : 'pos_review',
  };
}

export function loginUrl({ host, port, database, user }, password) {
  const u = new URL(`postgres://${host}:${port}/${database}`);
  u.username = user;
  u.password = password;
  if (user !== 'pos_review') u.search = '?sslmode=require';
  return u.toString();
}

/** The "Conts ERP" Cloudflare account, as the workflow that publishes the app names it. */
const account = () => process.env.CLOUDFLARE_ACCOUNT_ID
  || readFileSync(new URL('../../.github/workflows/deploy-property-os.yml', import.meta.url), 'utf8').match(/CLOUDFLARE_ACCOUNT_ID: ([0-9a-f]{32})/)?.[1];

async function cloudflare(path = '', method = 'GET', body) {
  // The check (api-checks/store-review.mjs) stands in for Cloudflare on this machine; nothing else is accepted.
  const stand = process.env.REVIEW_CF_API ?? '';
  const api = /^http:\/\/127\.0\.0\.1:\d+$/.test(stand) ? stand : 'https://api.cloudflare.com/client/v4';
  const res = await fetch(`${api}/accounts/${account()}/hyperdrive/configs${path}`, {
    method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok && !!json?.success, result: json?.result,
    why: `${res.status} ${(json?.errors ?? []).map((e) => `${e.code} ${e.message}`).join('; ')}` };
}

/** 'create', 'read' or 'none', found out without making anything: an empty request to create a config is turned away
 *  for its content (400 or 422) when the token may create, and for the token (401 or 403) when it may not. */
export async function tokenRights() {
  const listed = await cloudflare();
  if (!listed.ok && ![401, 403].includes(listed.status)) throw new Error(`Cloudflare answered ${listed.why} to the list of Hyperdrive configs.`);
  const made = await cloudflare('', 'POST', {});
  if ([401, 403].includes(made.status)) return listed.ok ? 'read' : 'none';
  if (![400, 422].includes(made.status) || !listed.ok) throw new Error(`Cloudflare did not say whether the token may create Hyperdrive configs (list ${listed.status}, create ${made.status}).`);
  return 'create';
}

export async function findConfig() {
  const list = await cloudflare();
  if (!list.ok || !Array.isArray(list.result)) throw new Error(`Cloudflare did not list the Hyperdrive configs (${list.why}).`);
  return list.result.find((c) => c.name === NAME) ?? null;
}

/** Makes the config, or gives the one with `id` the new password. Returns its id. */
export async function saveConfig(id, login, password) {
  const body = { name: NAME, origin: { ...login, password }, caching: { disabled: true }, origin_connection_limit: ORIGIN_CONNECTIONS };
  const res = await cloudflare(id ? `/${id}` : '', id ? 'PATCH' : 'POST', body);
  if (!res.ok || !res.result?.id) throw new Error(`Cloudflare refused the Hyperdrive config (${res.why}).`);
  return res.result.id;
}

/** What Cloudflare holds, asked again: an empty list is as planned. */
export async function configProblems(id, login) {
  const { ok, result, why } = await cloudflare(`/${id}`);
  if (!ok) return [`it could not be read back (${why})`];
  return [
    result.origin?.user !== login.user && 'it does not log in as the review login',
    result.caching?.disabled !== true && 'caching is on',
    result.origin_connection_limit !== ORIGIN_CONNECTIONS && 'its connection limit is not the one set',
  ].filter(Boolean);
}

/** What wrangler.toml still needs, or that it has it. */
export function bindingNote(id) {
  const toml = readFileSync(new URL('../../wrangler.toml', import.meta.url), 'utf8');
  if (toml.includes(`binding = "REVIEW_HYPERDRIVE"\nid = "${id}"`)) return `wrangler.toml binds it (Hyperdrive config ${NAME}, id ${id}).`;
  return [`NOT BOUND YET. Add this to wrangler.toml under Production, merge it (the merge publishes the app):`,
    '[[hyperdrive]]', 'binding = "REVIEW_HYPERDRIVE"', `id = "${id}"`].join('\n');
}
