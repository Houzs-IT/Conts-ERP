/**
 * Store-reviewer mode: which side a piece of work is on. Apple and Google reviewers sign in to the live address and
 * see invented data kept in the Postgres schema `review` (scripts/review-setup.mjs), reached through a database login
 * of its own (the binding REVIEW_HYPERDRIVE) that has no rights on the real tables. The session middleware decides
 * the side (functions/_lib/review.ts); this file holds what everything else needs to know about it and imports
 * nothing, so db.ts can use it.
 */
// @ts-expect-error -- node:async_hooks comes from the nodejs_compat flag (wrangler.toml); the project has no @types/node.
import { AsyncLocalStorage as ALS } from 'node:async_hooks';

/** The reserved sign-ins. They exist only in the review schema; no real account may use them (the setup script
 *  refuses to run while one does). Not secrets: the password and PINs are what the owner sets. */
export const REVIEW_EMAIL = 'store.reviewer@theconts.com';
export const REVIEW_CLEANER_ID = 'EMP-9001';
export const REVIEW_TECHNICIAN_ID = 'EMP-9002';

export const isReviewEmail = (email: unknown): boolean => typeof email === 'string' && email.toLowerCase().trim() === REVIEW_EMAIL;
export const isReviewEmployeeId = (id: string | null): boolean => id === REVIEW_CLEANER_ID || id === REVIEW_TECHNICIAN_ID;

/** The names the engine is read from (functions/_lib/scmEngine.ts). */
export type EngineSettings = { SCM_ENGINE_API?: string; SCM_ENGINE_SITE?: string; SCM_ENGINE_SSO_SECRET?: string };
type ReviewEngineSettings = EngineSettings & {
  REVIEW_SCM_ENGINE_API?: string; REVIEW_SCM_ENGINE_SITE?: string; REVIEW_SCM_ENGINE_SSO_SECRET?: string;
};

export const engineSet = (env: EngineSettings): boolean => !!(env.SCM_ENGINE_API && env.SCM_ENGINE_SITE && env.SCM_ENGINE_SSO_SECRET);

/** The live engine's own addresses, refused as a review engine whether or not the live settings are present. */
const LIVE_ENGINE_HOST = /^(conts-scm-engine\.|([a-z0-9-]+\.)?theconts-scm-live\.pages\.dev$)/i;

const httpsOrigin = (address: string | undefined): string | null => {
  try {
    const url = new URL(address ?? '');
    return url.protocol === 'https:' && !url.username && !url.password && !LIVE_ENGINE_HOST.test(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
};

const originOf = (address: string | undefined): string | null => {
  try {
    return new URL(address ?? '').origin;
  } catch {
    return null;
  }
};

/** The review copy's engine, under the names the app reads, or null. All three settings, https, and none of them the
 *  same as the live engine's: anything less and the reviewer has no supply chain, as without these settings. */
export function reviewEngine(env: ReviewEngineSettings): Required<EngineSettings> | null {
  const api = httpsOrigin(env.REVIEW_SCM_ENGINE_API);
  const site = httpsOrigin(env.REVIEW_SCM_ENGINE_SITE);
  const secret = env.REVIEW_SCM_ENGINE_SSO_SECRET ?? '';
  const live = [originOf(env.SCM_ENGINE_API), originOf(env.SCM_ENGINE_SITE)];
  if (!api || !site || live.includes(api) || live.includes(site) || secret.length < 32 || secret === env.SCM_ENGINE_SSO_SECRET) return null;
  return { SCM_ENGINE_API: api, SCM_ENGINE_SITE: site, SCM_ENGINE_SSO_SECRET: secret };
}

interface Scope<T> { run<R>(store: T, fn: () => R): R; getStore(): T | undefined }
/** `engine` is the one origin a reviewer's work may call: the review copy's engine, or none. */
const scope: Scope<{ engine: string | null }> = new ALS();

/** Whether this request (or work it started) is the reviewer's. */
export const inReview = (): boolean => scope.getStore() !== undefined;

/** Runs `fn` as the reviewer: nothing it does may reach outside (fetch refuses), except the review copy's engine at
 *  `engine` when there is one. Left out, nothing at all is reached. */
export function runInReview<T>(fn: () => Promise<T>, engine: string | null = null): Promise<T> {
  guardFetch();
  return scope.run({ engine }, fn);
}

let guarded = false;
/** Installed the first time a reviewer request arrives; every other request goes on as before. */
function guardFetch() {
  if (guarded) return;
  guarded = true;
  const real = globalThis.fetch;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
    const store = scope.getStore();
    if (!store) return real(...args);
    const [input, init] = args;
    const address = typeof input === 'string' || input instanceof URL ? String(input) : input.url;
    // A redirect is handed back, never followed: it could point anywhere.
    if (store.engine && originOf(address) === store.engine) return real(input, { ...init, redirect: 'manual' });
    return Promise.reject(new Error('Not available in the review account: nothing is sent outside.'));
  }) as typeof fetch;
}

/** For anything a worker keeps in memory between requests: the two sides never share an entry. */
export const sideKey = (env: { REVIEW?: true }): 'real' | 'review' => (env.REVIEW ? 'review' : 'real');

/** The app's SQL names the real schema in a few places (pos.owners_owed, information_schema's table_schema = 'pos');
 *  on the review side those mean `review`. The one outside table the app reads has an empty copy there. This only
 *  makes the screens work: what keeps real rows out of reach is that the login has no rights on them. */
export const reviewSql = (sql: string): string => sql
  .replace(/\bpublic\.renovation_brands\b/g, 'review.renovation_brands')
  .replace(/(?<![\w.])pos\./g, 'review.')
  .replace(/\b(table_schema|schemaname|nspname)(\s*=\s*)'pos'/g, "$1$2'review'");
