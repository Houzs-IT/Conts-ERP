/**
 * Store-reviewer mode, the gate (called by functions/api/_middleware.ts before anything else).
 *
 * The side of a request is decided by the server only:
 *  - the two sign-ins (and the requests that name an account) by WHO is named: the reserved reviewer identities;
 *  - the second step of a sign-in (login-2fa) by the signature of the challenge the first step handed out;
 *  - a meeting booking link or booking made in the copy, which a guest opens without signing in, by the signature in
 *    its address (reviewGuest.ts);
 *  - everything else by the session cookie's signature. A reviewer's cookie is signed with a key of its own derived
 *    from SESSION_SECRET, so neither side's cookie verifies on the other.
 * A reviewer request runs the same middleware and the same handlers, with an env built from an allow list: the review
 * database login, a derived session key, the file bucket under its own prefix, the review copy's own engine when one
 * is set (never the live one), and none of the keys that reach
 * outside. There is no fallback: without the REVIEW_HYPERDRIVE binding, or when that login fails its checks or does
 * not answer in time, the reviewer is refused.
 */
import { type Env, fail, one } from './db';
import { readChallenge } from './twoFactor';
import { hmac, readCookie, readSession } from './auth';
import { employeeIdOf } from './fieldPin';
import { routeAreas, reviewClosed } from './access';
import { isReviewEmail, isReviewEmployeeId, runInReview, reviewEngine, engineSet, type EngineSettings } from './reviewSide';
import { isReviewGuestPath } from './reviewGuest';
import { readsBillRequests, sendReviewRows } from './reviewRows';

export type Side = 'real' | 'review' | 'refused';

export const reviewSecret = (sessionSecret: string): Promise<string> => hmac(sessionSecret, 'store-review-session-v1');

/** Requests that name the account in their body, and the field they name it in. */
const NAMED: Record<string, 'email' | 'employeeId'> = {
  '/api/auth/login': 'email',
  '/api/auth/login-pin': 'employeeId',
  '/api/auth/forgot-password': 'email',
  '/api/auth/forgot-pin': 'employeeId',
  '/api/connect/verify-login': 'email',
};

/** As Pages matches it: any letter case, repeated and trailing slashes. */
export const pathOf = (request: Request) => new URL(request.url).pathname.toLowerCase().replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');

async function namesReviewer(request: Request, field: 'email' | 'employeeId'): Promise<boolean> {
  const body = await request.clone().json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return false;
  return field === 'email' ? isReviewEmail(body.email) : isReviewEmployeeId(employeeIdOf(body.employeeId));
}

export async function sideOfRequest(request: Request, env: Env): Promise<Side> {
  const field = request.method === 'POST' ? NAMED[pathOf(request)] : undefined;
  let review: boolean;
  if (request.method === 'POST' && pathOf(request) === '/api/auth/login-2fa') {
    // The challenge says whose password step this finishes; a cookie left in the browser does not.
    const body = await request.clone().json().catch(() => null) as { challenge?: unknown } | null;
    review = !!env.SESSION_SECRET && !await readChallenge(env, body?.challenge)
      && !!await readChallenge({ SESSION_SECRET: await reviewSecret(env.SESSION_SECRET) } as Env, body?.challenge);
  } else if (field) {
    review = await namesReviewer(request, field);
  } else if (env.SESSION_SECRET && pathOf(request).startsWith('/api/public/meetings/') && await isReviewGuestPath(await reviewSecret(env.SESSION_SECRET), pathOf(request))) {
    review = true;
  } else {
    const token = readCookie(request);
    if (!token || !env.SESSION_SECRET || await readSession(env.SESSION_SECRET, token)) return 'real';
    review = !!await readSession(await reviewSecret(env.SESSION_SECRET), token);
  }
  if (!review) return 'real';
  return env.REVIEW_HYPERDRIVE && env.SESSION_SECRET ? 'review' : 'refused';
}

/** Files of the review side live under one prefix of the same bucket; it can name no other key. */
export const REVIEW_PREFIX = 'store-review/';
export function reviewBucket(bucket: R2Bucket): R2Bucket {
  const at = (key: string) => REVIEW_PREFIX + key;
  return {
    get: (key: string, ...more: unknown[]) => (bucket.get as (...a: unknown[]) => unknown)(at(key), ...more),
    head: (key: string) => bucket.head(at(key)),
    put: (key: string, ...more: unknown[]) => (bucket.put as (...a: unknown[]) => unknown)(at(key), ...more),
    delete: (keys: string | string[]) => bucket.delete(Array.isArray(keys) ? keys.map(at) : at(keys)),
  } as unknown as R2Bucket;
}

/** The plain settings a reviewer request keeps. Everything else (every key and address that reaches outside, VIEW_AS,
 *  the real database) is left out, so each integration answers "not set up". A new setting is left out until it is
 *  added here. */
const KEPT = ['APP_NAME', 'DEFAULT_LOCALE', 'TIMEZONE', 'CURRENCY', 'CURRENCY_PREFIX', 'MONEY_MINOR_UNITS', 'RESET_TOKEN_MINUTES',
  'QUIET_HOURS_START', 'QUIET_HOURS_END', 'ASSETS'];

export async function reviewEnv(env: Env): Promise<Env> {
  const all = env as unknown as Record<string, unknown>;
  return {
    ...Object.fromEntries(KEPT.filter(k => all[k] !== undefined).map(k => [k, all[k]])),
    HYPERDRIVE: env.REVIEW_HYPERDRIVE!,
    SESSION_SECRET: await reviewSecret(env.SESSION_SECRET),
    ...(env.MEDIA ? { MEDIA: reviewBucket(env.MEDIA) } : {}),
    // Never the live engine's three: the copy's, under the same names, or nothing.
    ...reviewEngine(env),
    REVIEW: true,
  } as Env;
}

/** Asked on every reviewer request, before anything else is read: the login really is one that cannot reach the real
 *  tables. A config holding the wrong login, or a login since given a real or public table, is refused. */
export async function proveReviewDb(env: Env): Promise<void> {
  const r = await one<{ schema: string | null; unsafe: number }>(env, `
    SELECT current_schema() AS schema, (
      (SELECT count(*) FROM pg_namespace n WHERE n.nspname IN ('pos', 'demo', 'demo_pos', 'scm', 'backup') AND has_schema_privilege(n.oid, 'USAGE'))
      + (SELECT count(*) FROM pg_roles r WHERE r.rolname = current_user AND (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
      + (SELECT count(*) FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = current_user)
      + (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname IN ('public', 'pos') AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
             AND CASE WHEN has_any_column_privilege(c.oid, 'SELECT, INSERT, UPDATE') OR has_table_privilege(c.oid, 'DELETE, TRUNCATE')
               THEN NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
               ELSE false END)
    )::int AS unsafe`);
  if (r?.schema !== 'review' || r.unsafe !== 0) throw new Error(`the review login is not confined (schema ${r?.schema}, ${r?.unsafe} problems)`);
}

/** How long the login may take to prove itself. Behind Hyperdrive the connection opens at once and it is the first
 *  statement that waits for a database that is not there, so connect_timeout (db.ts) alone is not enough. */
const PROOF_MS = 9_000;
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('no answer in time')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** What a reviewer may not use at all: the supply chain engine and its forwards, anything whose only job is another
 *  system, and Demo mode (it reads real rows). */
const REFUSED = /^\/api\/(mcp|ai-connector|public(?!\/meetings\/)|connect|demo|auth\/(view-as|forgot-password|forgot-pin|reset-password))(\/|$)/;
/** The engine's forwards: refused, unless the reviewer has the review copy's engine (reviewSide.ts), and then only the
 *  addresses a screen calls. Claims are not here: without the copy they are answered from the app's review copy. */
const ENGINE = /^\/api\/supply-chain(\/|$)/;
const ENGINE_OPEN = /^\/api\/supply-chain\/(engine|engine-session|mail-waiting)$/;
/** Refused for changes only. */
const REFUSED_WRITES = /^\/api\/(integrations|import|system|account\/(password|2fa)|auth\/change-password)(\/|$)/;
/** Refused because the reserved sign-ins stay as the owner set them: said so, in those words. */
const KEPT_SIGN_IN = /^\/api\/(account\/(password|2fa)|auth\/(change-password|forgot-password|forgot-pin|reset-password))(\/|$)/;
export const SIGN_IN_KEPT = 'This is the demo sign-in for the store review, so its password, PIN and two-step sign-in are kept as they are. Nothing was changed.';

export function reviewRefusal(request: Request, env: EngineSettings = {}): Response | null {
  const path = pathOf(request);
  const read = request.method === 'GET' || request.method === 'HEAD';
  // The one supply chain read the menu needs: it answers "no engine here".
  if (read && path === '/api/supply-chain/engine') return null;
  const areas = routeAreas(request.method, path);
  const on = engineSet(env);
  if (REFUSED.test(path) || (ENGINE.test(path) && !(on && ENGINE_OPEN.test(path))) || (!read && REFUSED_WRITES.test(path)) || (areas?.length && areas.every(area => reviewClosed(area, on)))) {
    const why = KEPT_SIGN_IN.test(path) ? SIGN_IN_KEPT : !read && /^\/api\/(integrations|system)(\/|$)/.test(path)
      ? 'The demo shows this to look at only. Nothing was changed.' : 'Not available in the review account.';
    return fail('REVIEW_ACCOUNT', why, 403);
  }
  return null;
}

export const reviewUnavailable = () => fail('REVIEW_UNAVAILABLE', 'The review account is not available right now.', 503);

/** Runs `handle` for a reviewer request, marked as the reviewer's so that nothing is sent outside. `handle` asks
 *  `gate` first, on the request's own database connection (the login has few): a response from it is the answer. */
export function asReviewer(request: Request, env: Env,
  handle: (env: Env, gate: () => Promise<Response | null>) => Promise<Response>): Promise<Response> {
  return runInReview(async () => {
    const own = await reviewEnv(env);
    return handle(own, async () => {
      try {
        await within(proveReviewDb(own), PROOF_MS);
      } catch (e) {
        console.error('Review database refused', (e as { code?: string }).code ?? (e instanceof Error ? e.message : ''));
        return reviewUnavailable();
      }
      const refusal = reviewRefusal(request, own);
      if (!refusal && engineSet(own) && readsBillRequests(pathOf(request))) {
        const session = await readSession(own.SESSION_SECRET, readCookie(request) ?? '');
        if (session) await sendReviewRows(own, session);
      }
      return refusal;
    });
  }, reviewEngine(env)?.SCM_ENGINE_API ?? null);
}
