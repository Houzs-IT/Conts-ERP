/**
 * Store-reviewer mode: which side a piece of work is on. Apple and Google reviewers sign in to the live address and
 * see invented data kept in the Postgres schema `review` (scripts/review-setup.mjs), reached through a database login
 * of its own (the secret REVIEW_DATABASE_URL) that has no rights on the real tables. The session middleware decides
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

interface Scope<T> { run<R>(store: T, fn: () => R): R; getStore(): T | undefined }
const scope: Scope<true> = new ALS();

/** Whether this request (or work it started) is the reviewer's. */
export const inReview = (): boolean => scope.getStore() === true;

/** Runs `fn` as the reviewer: nothing it does may reach outside (fetch refuses). */
export function runInReview<T>(fn: () => Promise<T>): Promise<T> {
  guardFetch();
  return scope.run(true, fn);
}

let guarded = false;
/** Installed the first time a reviewer request arrives; every other request goes on as before. */
function guardFetch() {
  if (guarded) return;
  guarded = true;
  const real = globalThis.fetch;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => (inReview()
    ? Promise.reject(new Error('Not available in the review account: nothing is sent outside.'))
    : real(...args))) as typeof fetch;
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
