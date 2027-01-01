import { type Env, fail, inDemo, json } from './db';
import { type Session, isFieldRole } from './auth';
import { levelsFor } from './access';
import { reviewOwnerPay } from './reviewClaims';
import { engineFetch } from './systemUpgrade';

/** The areas whose screens come from the engine. Keep in step with engine/backend/src/conts/access.ts. */
const ENGINE_AREAS = ['scSales', 'scQuotations', 'scPackages', 'scVariationOrders', 'scDeliveryOrders', 'scDeliveryReturns', 'soPickSalesperson', 'soSeeAllOrders', 'renoTerms', 'renoTermsSigned', 'renoBillOwn', 'soPriceOverride', 'soRemoveProcessingDate', 'skuCreate', 'skuEdit', 'productSetupEdit', 'scInvoices', 'scConsignment', 'scProcurement', 'scProducts', 'scSuppliers', 'scGoodsReceipt', 'poAmendRaise', 'poAmendApprove', 'scProduction', 'scHinlimStock', 'scTransportPlan', 'scWarehouse', 'scStockAdjustments', 'scStockTransfers', 'scStockTakes', 'stockTakeSupervise', 'serviceCases', 'serviceMetrics', 'serviceSettings', 'serviceMyCases', 'projects', 'projectDefects', 'projectHandover', 'projectFinances', 'projectSettings', 'designOverride', 'ledger', 'mail'];

/** The supply chain engine is Houzs's code run as its own server and site (see engine/ and CLAUDE.md).
 *  It is in use on an environment only when all three settings are present. */
export const scmEngineConfigured = (env: Env) => !!(env.SCM_ENGINE_API && env.SCM_ENGINE_SITE && env.SCM_ENGINE_SSO_SECRET);

/** The same rule as the supply chain API gate in _middleware.ts: field accounts and owners have no supply chain. */
export const mayUseScmEngine = (session: Session) => !isFieldRole(session.role) && session.role !== 'owner';

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The engine areas' part of a person's levels: what every statement about their rights carries. */
export const engineLevels = (levels: Record<string, string>): Record<string, string> =>
  Object.fromEntries(ENGINE_AREAS.map(k => [k, levels[k]]));

/** The mark an engine session keeps of the browser session it was opened from: a fingerprint, never the session id.
 *  Signing out here ends the sessions carrying it (engineAccessEnd.ts endEngineSignIn). */
export async function sessionRef(sid: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`engine-session:${sid}`));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** A one-minute statement of who is signed in here, signed with the secret only the two servers hold.
 *  The engine checks it and opens a session for that person (engine/backend/src/conts/sso.ts). `extra` adds the
 *  browser's sessionRef, or marks a statement made for something else (the Dream Crafter AI Connector's `purpose`,
 *  api/supply-chain/mcp-*.ts), which the engine never takes as a sign-on. */
export async function scmEngineAssertion(env: Env, session: Session, extra: Record<string, unknown> | null = null): Promise<string> {
  const enc = new TextEncoder();
  // The role's level in each engine area travels with the sign-on, so the engine enforces the same chart.
  const levels = await levelsFor(env, session);
  const access = engineLevels(levels);
  const body = b64url(enc.encode(JSON.stringify({ email: session.email, name: session.fullName, role: session.role, access, exp: Date.now() + 45_000, ...(extra ?? {}) })));
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SCM_ENGINE_SSO_SECRET!), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${body}.${b64url(await crypto.subtle.sign('HMAC', key, enc.encode(body)))}`;
}

/** Any statement the two servers exchange, in the sign-on's shape (`base64url(JSON).base64url(HMAC-SHA256)`), for the
 *  Dream Crafter AI Connector's answers that have no signed-in session behind them (api/supply-chain/mcp-recheck.ts). */
export async function signEngineStatement(secret: string, claims: Record<string, unknown>): Promise<string> {
  const enc = new TextEncoder();
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${body}.${b64url(await crypto.subtle.sign('HMAC', key, enc.encode(body)))}`;
}

/** A statement the engine signed for `aud`, at most a minute old, naming an email; null for anything else. */
export async function verifyEngineStatement(secret: string, token: string, aud: string, now = Date.now()): Promise<{ email: string } | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const bytes = (v: string) => Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0));
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    if (!(await crypto.subtle.verify('HMAC', key, bytes(sig), enc.encode(body)))) return null;
    const a = JSON.parse(new TextDecoder().decode(bytes(body))) as { aud?: unknown; email?: unknown; exp?: unknown };
    if (a.aud !== aud || typeof a.email !== 'string' || !a.email || typeof a.exp !== 'number') return null;
    if (a.exp < now || a.exp > now + 60_000) return null;
    return { email: a.email.trim().toLowerCase() };
  } catch {
    return null;
  }
}

/** A one-minute statement, for the engine's staff claim routes, of which staff member a forwarded call is for: their
 *  Property OS user id and email, signed with the same secret as the sign-on and marked `aud: 'claims'` so neither
 *  can be used as the other (engine/backend/src/conts/staff-identity.ts). Field accounts and office staff alike:
 *  every claim call goes through here, so no one needs an engine account to hand in a receipt. */
export async function claimsAssertion(env: Env, session: Session): Promise<string> {
  const enc = new TextEncoder();
  const body = b64url(enc.encode(JSON.stringify({ aud: 'claims', userId: session.userId, email: session.email, exp: Date.now() + 45_000 })));
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SCM_ENGINE_SSO_SECRET!), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${body}.${b64url(await crypto.subtle.sign('HMAC', key, enc.encode(body)))}`;
}

/** One supply chain record found by the top-bar search: the engine's own answer (engine/backend/src/services/renovation/
 *  renovationSearch.ts). `path` is the engine screen that opens it. */
export interface EngineSearchHit { kind: string; id: string; label: string; sub: string; date: string | null; path: string }
export type EngineSearch = { hits: EngineSearchHit[]; degraded: string[]; failed?: boolean };

/** A one-minute statement for the engine's search, marked `aud: 'search'` so it opens nothing else, carrying the levels
 *  the person's role holds in each engine area: the engine searches only the kinds those open. */
async function searchAssertion(env: Env, session: Session, levels: Record<string, string>): Promise<string> {
  const enc = new TextEncoder();
  const access = Object.fromEntries(ENGINE_AREAS.map(k => [k, levels[k] ?? 'none']));
  const body = b64url(enc.encode(JSON.stringify({ aud: 'search', email: session.email, access, exp: Date.now() + 45_000 })));
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SCM_ENGINE_SSO_SECRET!), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${body}.${b64url(await crypto.subtle.sign('HMAC', key, enc.encode(body)))}`;
}

/** A one-minute statement for the engine's Mail Center waiting count (engine/backend/src/conts/mail-waiting-route.ts),
 *  marked `aud: 'mail-waiting'` so it opens nothing else, carrying the person's levels (the engine checks Mail). The
 *  engine only reads with it: no account, session or mailbox is ever made (AI Connector round 4, 27 Nov 2026). */
export async function mailWaitingAssertion(env: Env, session: Session, levels: Record<string, string>): Promise<string> {
  const enc = new TextEncoder();
  const access = Object.fromEntries(ENGINE_AREAS.map(k => [k, levels[k] ?? 'none']));
  const body = b64url(enc.encode(JSON.stringify({ aud: 'mail-waiting', email: session.email, access, exp: Date.now() + 45_000 })));
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SCM_ENGINE_SSO_SECRET!), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${body}.${b64url(await crypto.subtle.sign('HMAC', key, enc.encode(body)))}`;
}

type Refused = { ok: false; status: number; message: string };
export type EngineRows = { ok: true; rows: Record<string, unknown>[] } | Refused;
const UNREACHABLE = 'The supply chain engine could not be reached. Try again in a moment.';

/** One call to the engine signed on as the person, like the Supply chain screens, so the engine applies their company,
 *  sales scope, finance gate and rights. `once`: a five-minute session for this one call, signed out straight after it
 *  (DC-02). Each read used to leave a fresh 7-day session behind. Throws when the engine does not answer. */
async function callAsPerson(env: Env, session: Session, path: string, waitMs: number, init: RequestInit = {}): Promise<Response | Refused> {
  if (!mayUseScmEngine(session)) return { ok: false, status: 403, message: 'Your account does not have access to supply chain records.' };
  if (!scmEngineConfigured(env)) return { ok: false, status: 501, message: 'The supply chain engine is not set up on this environment.' };
  const base = (env.SCM_ENGINE_API ?? '').replace(/\/+$/, '');
  const signOn = await engineFetch(`${base}/api/conts-sso`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assertion: await scmEngineAssertion(env, session), once: true }), signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!signOn) return { ok: false, status: 502, message: UNREACHABLE };
  const signed = await signOn.json<{ token?: unknown; error?: unknown }>().catch(() => null);
  if (!signOn.ok || typeof signed?.token !== 'string') {
    return { ok: false, status: signOn.status === 403 ? 403 : 502, message: typeof signed?.error === 'string' ? signed.error : `The supply chain engine did not sign you in (${signOn.status}).` };
  }
  const bearer = { authorization: `Bearer ${signed.token}` };
  return engineFetch(`${base}/api/scm/${path}`, { ...init, headers: { ...init.headers, ...bearer }, signal: AbortSignal.timeout(waitMs) })
    .finally(() => engineFetch(`${base}/api/auth/logout`, { method: 'POST', headers: bearer, signal: AbortSignal.timeout(5000) }).catch(() => undefined));
}

/** One write on the engine as the person: it checks their own rights and keeps their name on it. The engine carries on
 *  after a caller gives up, so an answer that never came says that it may have been saved. */
export async function writeAsPerson(env: Env, session: Session, path: string, body: unknown, waitMs: number): Promise<Response> {
  if (env.REVIEW && !scmEngineConfigured(env) && path === 'payment-vouchers/owners') return reviewOwnerPay(body);
  if (inDemo()) return fail('DEMO_MODE', 'Demo: nothing is recorded in the accounts while Demo mode is on.', 409);
  // An engine 5xx goes out as 424: Cloudflare puts its own page in place of a 502 (claimsForward.ts).
  const statusOf = (status: number) => (status >= 500 && status !== 501 ? 424 : status);
  try {
    const res = await callAsPerson(env, session, path, waitMs, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!(res instanceof Response)) return fail('ENGINE_REFUSED', res.message, statusOf(res.status));
    const data = await res.json<Record<string, unknown>>().catch(() => null);
    if (res.ok && data) return json(data);
    return fail(String(data?.error ?? 'ENGINE_REFUSED').toUpperCase(), String(data?.message ?? data?.reason ?? data?.error ?? `The accounts refused this (${res.status}).`), statusOf(res.ok ? 502 : res.status));
  } catch {
    return fail('NO_ANSWER', 'The accounts did not answer in time, so this may still have been saved. Check before trying again.', 424);
  }
}

export async function readEngineRows(env: Env, session: Session, listPath: string, rowsKey: string): Promise<EngineRows> {
  try {
    const res = await callAsPerson(env, session, listPath, 15000);
    if (!(res instanceof Response)) return res;
    const body = await res.json<Record<string, unknown>>().catch(() => null);
    if (res.status === 401 || res.status === 403) return { ok: false, status: 403, message: 'Your supply chain role does not open this list.' };
    const rows = body?.[rowsKey];
    if (!res.ok || !Array.isArray(rows)) return { ok: false, status: 502, message: `The supply chain engine could not read this list (${res.status}).` };
    return { ok: true, rows: rows.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null) };
  } catch {
    return { ok: false, status: 502, message: UNREACHABLE };
  }
}

/** The engine areas the person may search at all. */
export const engineSearchOpen = (levels: Record<string, string>) => ENGINE_AREAS.some(k => k !== 'ledger' && k !== 'mail' && k !== 'designOverride' && (levels[k] ?? 'none') !== 'none');

/** Asks the engine, server to server, for the supply chain records matching `q`. Never throws and never holds the
 *  search up for long: an engine that is down or slow answers `failed`, and the box still shows the rental records. A
 *  person with no engine account yet (never opened Supply chain) is signed on once, which makes it, and asked again. */
export async function searchEngine(env: Env, session: Session, levels: Record<string, string>, q: string, opts: { only?: string | null; limit: number }): Promise<EngineSearch> {
  const base = env.SCM_ENGINE_API!.replace(/\/+$/, '');
  const ask = async () => engineFetch(`${base}/api/conts-search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-conts-search': await searchAssertion(env, session, levels) },
    body: JSON.stringify({ q, only: opts.only ?? null, limit: opts.limit }),
    signal: AbortSignal.timeout(6000),
  });
  try {
    let res = await ask();
    if (res.status === 409) {
      // Only to make the account: the session it answers with is a five-minute one, signed out at once.
      const signOn = await engineFetch(`${base}/api/conts-sso`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ assertion: await scmEngineAssertion(env, session), once: true }), signal: AbortSignal.timeout(6000),
      });
      if (!signOn.ok) return { hits: [], degraded: [], failed: signOn.status !== 403 };
      const made = await signOn.json<{ token?: unknown }>().catch(() => null);
      if (typeof made?.token === 'string') {
        await engineFetch(`${base}/api/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${made.token}` }, signal: AbortSignal.timeout(5000) }).catch(() => undefined);
      }
      res = await ask();
    }
    if (!res.ok) return { hits: [], degraded: [], failed: true };
    const body = await res.json<{ hits?: EngineSearchHit[]; degraded?: string[] }>();
    return { hits: Array.isArray(body.hits) ? body.hits : [], degraded: Array.isArray(body.degraded) ? body.degraded : [] };
  } catch {
    return { hits: [], degraded: [], failed: true };
  }
}
