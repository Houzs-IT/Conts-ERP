/**
 * AI Connector: runs one request through the real API in-process (a GET for every read; the one write a confirmed
 * action makes, which the session middleware admits only for its write catalog entry, see mcpActions.ts), the way Cloudflare Pages would run it: the session
 * middleware first (functions/api/_middleware.ts), then the handler the route table matches (apiRoutes.generated.ts,
 * in Pages' own order; an unknown path reaches the catch-all 404). Nothing goes over the network, so the per-isolate
 * secret on the request (mcpInner.ts) is only ever seen by this isolate.
 *
 * It runs inside the connector request's own database client (withRequestDb in the middleware's onRequest), so a read
 * costs no extra connection; an error is answered here the way the middleware's onRequest would answer it.
 */
import { type Env, fail, json, transientDb } from './db';
import { apiRoutes, apiWriteRoutes } from './apiRoutes.generated';
import { matchRoute } from './mcpRoutes';
import { connectorLandingOk } from './mcpCatalog';
import { handleApiRequest } from '../api/_middleware';

type Ctx = Parameters<PagesFunction<Env>>[0];

/** Security review (14 Dec 2026): the connector's path gate on the pathname a request really lands on, after
 *  `new Request` / `new URL` normalised it (mcpCatalog.ts connectorLandingOk: a read never reaches a blocked prefix or a
 *  /reveal route, a write only a catalog entry's address, each in one spelling). Every caller of this dispatcher is the
 *  connector: its reads, its confirmed writes, and a high-risk action the person approves. Null: it may go ahead. */
export function landingRefusal(req: Request): Response | null {
  if (connectorLandingOk(req.method, new URL(req.url).pathname)) return null;
  return fail('FORBIDDEN', 'That part of the ERP is not available through the AI Connector.', 403);
}

export async function dispatchRequest(request: Request, env: Env, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const refused = landingRefusal(request);
  if (refused) return refused;
  const data: Record<string, unknown> = {};
  const base = { env, waitUntil, passThroughOnException: () => {}, data } as unknown as Omit<Ctx, 'request' | 'next' | 'params' | 'functionPath'>;
  let used = false;
  const next = async (input?: Request | string, init?: RequestInit): Promise<Response> => {
    if (used) return fail('INTERNAL', 'The request was answered twice.', 500);
    used = true;
    const req = input === undefined ? request : typeof input === 'string' ? new Request(new URL(input, request.url), init) : input;
    // The middleware may hand on a new request (the connector's own, with its cookie): gated again where it lands.
    const again = landingRefusal(req);
    if (again) return again;
    const path = new URL(req.url).pathname;
    const read = req.method === 'GET' || req.method === 'HEAD';
    const hit = read ? matchRoute(apiRoutes(), path) : matchRoute(apiWriteRoutes(), path, req.method.toUpperCase());
    if (!hit) return fail('NOT_FOUND', 'That address does not exist.', 404);
    const run = hit.route.handler as unknown as (c: Ctx) => Response | Promise<Response>;
    return run({ ...base, request: req, params: hit.params, functionPath: path, next: () => fail('NOT_FOUND', 'That address does not exist.', 404) } as unknown as Ctx);
  };
  try {
    return await handleApiRequest({ ...base, request, params: {}, functionPath: new URL(request.url).pathname, next } as unknown as Ctx);
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg.startsWith('Demo: ')) return fail('DEMO_MODE', msg, 409);
    if (transientDb(e)) return json({ error: { code: 'BUSY', message: 'The server is busy right now. Wait a moment and try again.' } }, 503, { 'retry-after': '1' });
    console.error('AI Connector read failed', new URL(request.url).pathname, e);
    return fail('INTERNAL', 'Something went wrong on our side and this could not load.', 500);
  }
}

/** The reads' name for it. */
export const dispatchGet = dispatchRequest;
