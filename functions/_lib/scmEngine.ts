import { type Env } from './db';
import { type Session, isFieldRole } from './auth';
import { levelsFor } from './access';

/** The areas whose screens come from the engine. Keep in step with engine/backend/src/conts/access.ts. */
const ENGINE_AREAS = ['scSales', 'scQuotations', 'scPackages', 'scVariationOrders', 'scDeliveryOrders', 'scDeliveryReturns', 'soPickSalesperson', 'soSeeAllOrders', 'renoTerms', 'renoBillOwn', 'soPriceOverride', 'soRemoveProcessingDate', 'skuCreate', 'skuEdit', 'productSetupEdit', 'scInvoices', 'scConsignment', 'scProcurement', 'scProducts', 'scSuppliers', 'scGoodsReceipt', 'poAmendRaise', 'poAmendApprove', 'scProduction', 'scHinlimStock', 'scTransportPlan', 'scWarehouse', 'scStockAdjustments', 'scStockTransfers', 'scStockTakes', 'stockTakeSupervise', 'serviceCases', 'serviceMetrics', 'serviceSettings', 'serviceMyCases', 'projects', 'projectDefects', 'projectHandover', 'projectFinances', 'projectSettings', 'designOverride', 'ledger', 'mail'];

/** The supply chain engine is Houzs's code run as its own server and site (see engine/ and CLAUDE.md).
 *  It is in use on an environment only when all three settings are present. */
export const scmEngineConfigured = (env: Env) => !!(env.SCM_ENGINE_API && env.SCM_ENGINE_SITE && env.SCM_ENGINE_SSO_SECRET);

/** The same rule as the supply chain API gate in _middleware.ts: field accounts and owners have no supply chain. */
export const mayUseScmEngine = (session: Session) => !isFieldRole(session.role) && session.role !== 'owner';

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A one-minute statement of who is signed in here, signed with the secret only the two servers hold.
 *  The engine checks it and opens a session for that person (engine/backend/src/conts/sso.ts). `extra` marks a
 *  statement made for something else (the Dream Crafter AI Connector's `purpose`, api/supply-chain/mcp-*.ts), which the
 *  engine never takes as a sign-on. */
export async function scmEngineAssertion(env: Env, session: Session, extra: Record<string, unknown> | null = null): Promise<string> {
  const enc = new TextEncoder();
  // The role's level in each engine area travels with the sign-on, so the engine enforces the same chart.
  const levels = await levelsFor(env, session);
  const access = Object.fromEntries(ENGINE_AREAS.map(k => [k, levels[k]]));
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

export type EngineRows = { ok: true; rows: Record<string, unknown>[] } | { ok: false; status: number; message: string };

// Signed on as the person, like the Supply chain screens, so the engine applies their company, sales scope and finance gate.
export async function readEngineRows(env: Env, session: Session, listPath: string, rowsKey: string): Promise<EngineRows> {
  if (!mayUseScmEngine(session)) return { ok: false, status: 403, message: 'Your account does not have access to supply chain records.' };
  if (!scmEngineConfigured(env)) return { ok: false, status: 501, message: 'The supply chain engine is not set up on this environment.' };
  const base = (env.SCM_ENGINE_API ?? '').replace(/\/+$/, '');
  try {
    // `once`: a five-minute session for this one read, signed out straight after it (DC-02). Each read used to leave
    // a fresh 7-day session behind.
    const signOn = await fetch(`${base}/api/conts-sso`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ assertion: await scmEngineAssertion(env, session), once: true }), signal: AbortSignal.timeout(8000),
    });
    const signed = await signOn.json<{ token?: unknown; error?: unknown }>().catch(() => null);
    if (!signOn.ok || typeof signed?.token !== 'string') {
      return { ok: false, status: signOn.status === 403 ? 403 : 502, message: typeof signed?.error === 'string' ? signed.error : `The supply chain engine did not sign you in (${signOn.status}).` };
    }
    const bearer = { authorization: `Bearer ${signed.token}` };
    const res = await fetch(`${base}/api/scm/${listPath}`, { headers: bearer, signal: AbortSignal.timeout(15000) })
      .finally(() => fetch(`${base}/api/auth/logout`, { method: 'POST', headers: bearer, signal: AbortSignal.timeout(5000) }).catch(() => undefined));
    const body = await res.json<Record<string, unknown>>().catch(() => null);
    if (res.status === 401 || res.status === 403) return { ok: false, status: 403, message: 'Your supply chain role does not open this list.' };
    const rows = body?.[rowsKey];
    if (!res.ok || !Array.isArray(rows)) return { ok: false, status: 502, message: `The supply chain engine could not read this list (${res.status}).` };
    return { ok: true, rows: rows.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null) };
  } catch {
    return { ok: false, status: 502, message: 'The supply chain engine could not be reached. Try again in a moment.' };
  }
}

/** The engine areas the person may search at all. */
export const engineSearchOpen = (levels: Record<string, string>) => ENGINE_AREAS.some(k => k !== 'ledger' && k !== 'mail' && k !== 'designOverride' && (levels[k] ?? 'none') !== 'none');

/** Asks the engine, server to server, for the supply chain records matching `q`. Never throws and never holds the
 *  search up for long: an engine that is down or slow answers `failed`, and the box still shows the rental records. A
 *  person with no engine account yet (never opened Supply chain) is signed on once, which makes it, and asked again. */
export async function searchEngine(env: Env, session: Session, levels: Record<string, string>, q: string, opts: { only?: string | null; limit: number }): Promise<EngineSearch> {
  const base = env.SCM_ENGINE_API!.replace(/\/+$/, '');
  const ask = async () => fetch(`${base}/api/conts-search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-conts-search': await searchAssertion(env, session, levels) },
    body: JSON.stringify({ q, only: opts.only ?? null, limit: opts.limit }),
    signal: AbortSignal.timeout(6000),
  });
  try {
    let res = await ask();
    if (res.status === 409) {
      // Only to make the account: the session it answers with is a five-minute one, signed out at once.
      const signOn = await fetch(`${base}/api/conts-sso`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ assertion: await scmEngineAssertion(env, session), once: true }), signal: AbortSignal.timeout(6000),
      });
      if (!signOn.ok) return { hits: [], degraded: [], failed: signOn.status !== 403 };
      const made = await signOn.json<{ token?: unknown }>().catch(() => null);
      if (typeof made?.token === 'string') {
        await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${made.token}` }, signal: AbortSignal.timeout(5000) }).catch(() => undefined);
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
