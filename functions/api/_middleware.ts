import { type Env, fail, json, poolFull, transientDb, withRequestDb, runDemo, afterResponse, runAsActor, requestReads } from '../_lib/db';
import { readSession, readCookie, signSession, cookie, clearCookie, sessionLimits, sessionState, isFieldRole } from '../_lib/auth';
import { doorFor, doorRefusal } from '../_lib/door';
import { accessFor, refusalFor } from '../_lib/access';
import { flushWhenQuiet, FLUSH_DELAY_MS, FLUSH_BUDGET_MS } from '../_lib/channexQueue';
import { closePastStaysSometimes } from '../_lib/autoCheckout';
import { mayChangeOwnerBills, recordBillsWhenQuiet } from '../_lib/ownerLedger';
import { twoStepSetupDue } from '../_lib/signIn';
import { overLimit } from '../_lib/textLimits';
import { once } from '../_lib/idempotency';
import { demoAsked, demoAllowed } from '../_lib/demo';
import { isPolled, withPollEtag } from '../_lib/pollEtag';
import { MCP_ACTION_HEADER, MCP_INNER_HEADER, isMcpInner, recallVerified, takeActionPermit } from '../_lib/mcpInner';
import { UNREADABLE_BODY, connectorDecision } from '../_lib/mcpActions';
import { APPROVALS_PATH, SWITCHES_PATH } from '../_lib/aiConnector';
import { connectorLandingOk } from '../_lib/mcpCatalog';
import { MCP_TOKEN_PREFIX, resolveAccessToken, type McpIdentity } from '../_lib/mcpStore';
import { asReviewer, reviewUnavailable, sideOfRequest } from '../_lib/review';
import { siteDoor } from '../_lib/systemUpgrade';
import { exactAddress, matchRoute } from '../_lib/mcpRoutes';
import { apiRoutes, apiWriteRoutes } from '../_lib/apiRoutes.generated';

/**
 * Runs before every /api endpoint. Most endpoints only check that someone is signed
 * in, so the owner role is deny-by-default here: an owner may call only the routes
 * below, each of which scopes its data to that owner's own records.
 */
const OWNER_ALLOWED: [string, RegExp][] = [
  ['GET', /^\/api\/auth\/session$/],
  ['POST', /^\/api\/auth\/logout$/],
  ['POST', /^\/api\/auth\/change-password$/],
  // My account: their own password, two-step sign-in, recent sign-ins, signing out other devices.
  ['GET', /^\/api\/account$/],
  ['POST', /^\/api\/account\/[a-z0-9/-]+$/],
  ['GET', /^\/api\/owner\/(summary|trend|property-health|documents|reviews)$/],
  ['GET', /^\/api\/owner\/statements\/[^/]+(\/pdf)?$/],
  // The Owner Income Report: the handler resolves the owner from the session (ownerFor) and shows only their final statements.
  ['GET', /^\/api\/statements\/[^/]+\/report$/],
  ['POST', /^\/api\/maintenance\/issues\/[^/]+\/approve$/],
  // Their own notices (a repair quote waiting for their approval); the handlers only ever read the signed-in person's rows.
  ['GET', /^\/api\/notifications(\/count)?$/],
  ['PATCH', /^\/api\/notifications$/],
  // A fault seen on their own screen (src/lib/errorReporter.ts).
  ['POST', /^\/api\/client-errors$/],
  // The app's own page timings; the handler answers an owner and passes nothing on.
  ['POST', /^\/api\/page-speed$/],
  // A file staff marked visible to the owner (their contract); the handler checks it is theirs.
  ['GET', /^\/api\/documents\/[^/]+\/download$/],
];

/**
 * Housekeepers and technicians work from the field app (FieldTodayPage, FieldRepairsPage): today's cleans, repair
 * jobs (pick up, start, photos, claim files, done), report damage. They are deny-by-default like owners, so a desk endpoint that only checks for
 * a signed-in user (units, search, portfolio revenue, owner documents) is never theirs by accident. Each
 * handler below still checks the job is assigned to them.
 */
/** Demo mode (owner, 3 Nov 2026; migration 0203): a staff member with it on uses the whole system as normal, and every
 *  request below runs through runDemo(), which reads real plus demo rows and writes only into the demo store. Written
 *  here, never chosen by a screen:
 *  DEMO_LIVE     always real, read and written live even with Demo mode on: sign-in and their own account, the owner
 *                portal API, fault reports, the Demo switch and Clear demo, their own table layouts, and the exports that leave the
 *                system.
 *  DEMO_REFUSED  real-only actions, refused while Demo mode is on and read live: finalising and sending owner
 *                statements, payouts, accounting and the supply chain (the engine), channel and HostPlatform
 *                connections and imports, receipts and claims (the engine), IT support and meeting rooms (the IT Hub), system health,
 *                and user accounts and permissions. */
const DEMO_LIVE = /^\/api\/(auth|account|owner|table-layouts|ai-connector|client-errors)(\/|$)|^\/api\/demo$|^\/api\/(reservations|units|payouts|operations\/service-prices)\/export$/;
const DEMO_REFUSED = /^\/api\/(statements\/(finalise|send|unlock-final|owner-ledger)|payouts|integrations|import|claims|supply-chain|it-support|meetings|public\/meetings|system|users|accounting|units\/[^/]+\/channex-setup)(\/|$)/;

/** Renovation staff (migration 0316): their own sign-in, account and notices, and their own clock, leave, pay and receipts. */
const RENOVATION_ALLOWED: [string, RegExp][] = [
  ['GET', /^\/api\/auth\/session$/],
  ['POST', /^\/api\/auth\/logout$/],
  ['POST', /^\/api\/auth\/change-password$/],
  ['GET', /^\/api\/account$/],
  ['POST', /^\/api\/account\/[a-z0-9/-]+$/],
  // Whether their account removal request is open (functions/_lib/accountRemoval.ts).
  ['GET', /^\/api\/account\/removal-request$/],
  ['GET', /^\/api\/notifications(\/count)?$/],
  ['PATCH', /^\/api\/notifications$/],
  // A fault seen on their own screen (src/lib/errorReporter.ts).
  ['POST', /^\/api\/client-errors$/],
  // The app's own page timings, from their phone screens.
  ['POST', /^\/api\/page-speed$/],
  // Their own clock-in and clock-out (HR phase 2); the handler finds their employee record from the login.
  ['GET', /^\/api\/field\/clock$/],
  ['POST', /^\/api\/field\/clock$/],
  // Their own leave: balances, applying and taking back a request the office has not decided (HR phase 3).
  ['GET', /^\/api\/field\/leave$/],
  ['POST', /^\/api\/field\/leave$/],
  ['POST', /^\/api\/field\/leave\/[^/]+\/cancel$/],
  // Their own pay: approved and paid slips, and an estimate of the month so far (HR phase 4).
  ['GET', /^\/api\/field\/pay$/],
  // Their own receipts and, for a float's keeper, the float (finance, 29 Oct 2026): forwarded to the engine, which limits
  // every answer to the person. The handler (functions/api/claims/[[path]].ts) passes only its own short list of paths,
  // and refuses the office-only ones (requests, suppliers, purchase orders) for field accounts.
  ['GET', /^\/api\/claims\/[a-z0-9_/-]+$/i],
  ['POST', /^\/api\/claims\/[a-z0-9_/-]+$/i],
];

const FIELD_ALLOWED: [string, RegExp][] = [
  ...RENOVATION_ALLOWED,
  ['GET', /^\/api\/field\/(tasks|repairs|units|repair-options|reviews)$/],
  // Repair jobs on the phone: the technician's own and the unassigned ones they may pick up (the handlers check which).
  ['GET', /^\/api\/field\/repairs\/[^/]+$/],
  ['POST', /^\/api\/field\/repairs\/[^/]+\/(pick|drop|note)$/],
  // A cleaner on the job switches it between Basic clean (BC) and Deep clean (DC) (the handler checks it is theirs).
  ['PATCH', /^\/api\/field\/tasks\/[^/]+\/kind$/],
  ['POST', /^\/api\/field\/tasks\/[^/]+\/pick$/],
  ['GET', /^\/api\/housekeeping\/tasks\/[^/]+(\/checklist|\/photos)?$/],
  ['POST', /^\/api\/housekeeping\/tasks\/[^/]+\/(checklist|start)$/],
  ['POST', /^\/api\/housekeeping\/guest-left$/],
  ['POST', /^\/api\/tasks\/[^/]+\/(complete|photos)$/],
  ['DELETE', /^\/api\/tasks\/[^/]+\/photos\/[^/]+$/],
  ['POST', /^\/api\/maintenance\/issues$/],
  ['POST', /^\/api\/maintenance\/issues\/[^/]+\/(photos|documents|start|end|support|pass-key-done|need-outsource)$/],
  // Taking back a photo or file they added on a repair (the handler checks it is theirs and the job is open).
  ['DELETE', /^\/api\/maintenance\/issues\/[^/]+\/(photos|documents)\/[^/]+$/],
  ['GET', /^\/api\/documents\/[^/]+\/download$/],
  // The history of their own cleans and repairs (functions/api/audit/index.ts limits it to those).
  ['GET', /^\/api\/audit$/],
];

/** Supply chain endpoints only check for a signed-in user, and carry prices and costs;
 *  field accounts have no supply chain screens, so they are refused here in one place. */
const SUPPLY_CHAIN = /^\/api\/(customers|delivery-zones|driver-leave|drivers|fabrics|fleet-health|coverage-fleet|payment-vouchers|product-models|purchase-invoices|purchase-orders|rate-cards|sales-invoices|sales-orders|suppliers|threepl-companies|unbilled-deliveries|vehicles|accounting)(\/|$)/;
/** Invoices and payments: what is owed and paid. Finance roles only, like Accounting. */
const MONEY_ONLY = /^\/api\/(payment-vouchers|purchase-invoices|sales-invoices|unbilled-deliveries|credit-notes|accounting)(\/|$)/;

const PUBLIC = new Set([
  'POST /api/auth/login', 'POST /api/auth/login-pin', 'POST /api/auth/login-2fa', 'POST /api/auth/forgot-password', 'POST /api/auth/forgot-pin',
  'GET /api/auth/reset-password', 'POST /api/auth/reset-password', 'GET /api/settings/public',
  // Houzs Connect checking a Conts account; the handler checks Connect's key itself.
  'POST /api/connect/verify-login', 'GET /api/connect/users',
  // The AI Connector (MCP) and its OAuth steps, called by Claude / ChatGPT with no cookie: each handler checks the
  // connector token or the OAuth client itself (functions/api/mcp). Its admin page is /api/ai-connector, signed in as usual.
  'GET /api/mcp', 'POST /api/mcp', 'POST /api/mcp/oauth/register', 'GET /api/mcp/oauth/authorize', 'POST /api/mcp/oauth/token',
  // AI Connector round 4d: the cron worker's 15-minute tick (Conts's IT Hub key is the credential, checked by the handler).
  'POST /api/mcp/proactive/tick',
  // The IT Hub asking whether the database answers (functions/api/health/db.ts): ok and a time, nothing else.
  'GET /api/health/db',
]);

/** What someone still on a temporary password (an invite, or management's Reset password) can reach: replacing it,
 *  and signing out. Not the staging account switcher: an invited management account could switch away with it. */
const TEMP_PASSWORD_ALLOWED = /^(GET \/api\/auth\/session|POST \/api\/auth\/(logout|change-password))$/;

/** What someone who must still set up two-step sign-in can reach. */
const SETUP_ALLOWED = /^(GET \/api\/auth\/session|POST \/api\/auth\/(logout|change-password)|GET \/api\/account|POST \/api\/account\/.+)$/;

/**
 * AI Connector (owner, 25 Nov 2026): a connector read arrives here as a GET carrying the person's `ctmcp_` token and
 * this isolate's secret header (functions/_lib/mcpInner.ts), dispatched in-process by functions/_lib/mcpDispatch.ts.
 * It is turned into a short-lived session cookie for that person, so everything below and every handler's own checks
 * run exactly as for their browser. A token without the secret (copied out of an AI app and sent here directly) is
 * refused, and so is any write, with ONE exception (owner, 26 Nov 2026, "confirm first, then do"; 13 Dec 2026, every
 * write in the catalog): the write confirm_action is performing right now, for an action the person confirmed in the
 * chat, with the single-use permit confirm_action granted in this same request for ONE write catalog entry, its exact
 * address and its body keys (functions/_lib/mcpActions.ts connectorDecision, mcpCatalog.ts, mcpInner.ts). Its handler
 * then checks the person's own permission and company as for their browser, and its audit rows say it came through
 * the AI Connector (runAsActor's via). Null: not a connector request.
 */
async function connectorRequest(request: Request, env: Env): Promise<Request | Response | null> {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  if (!token.startsWith(MCP_TOKEN_PREFIX)) return null;
  const path = new URL(request.url).pathname;
  if (path === '/api/mcp' || path.startsWith('/api/mcp/')) return null;
  // The approval page is the person's own browser only: a connector token never reaches it (independent review).
  if (APPROVALS_PATH.test(path)) return fail('FORBIDDEN', 'AI actions are approved only by the person, signed in to the ERP in their own browser.', 403);
  // The AI action switches and their history: management on the AI Connector page only, never an AI app (owner, 14 Dec 2026).
  if (SWITCHES_PATH.test(path)) return fail('FORBIDDEN', 'AI action switches can only be changed on the AI Connector page, never through the AI.', 403);
  // Security review (14 Dec 2026): the connector's path gate again, on the pathname this request is routed by (no "%",
  // no dot segments; a read never a blocked prefix or /reveal, a write only a catalog address), however it was dispatched.
  if (!connectorLandingOk(request.method, path)) return fail('FORBIDDEN', 'That part of the ERP is not available through the AI Connector.', 403);
  const refused = () => fail('FORBIDDEN', 'An AI Connector token works only through the AI Connector, and only to read (or to do an action the person confirmed).', 403);
  const innerOk = isMcpInner(request.headers.get(MCP_INNER_HEADER));
  const actionId = request.headers.get(MCP_ACTION_HEADER) ?? '';
  const write = request.method !== 'GET' && request.method !== 'HEAD';
  // Before any database read: no secret, or a write without an action id, is refused outright.
  if (!innerOk || (write && !actionId)) return refused();
  // Checked at the door of this same AI request moments ago (functions/api/mcp/index.ts rememberVerified); else check now.
  const who = recallVerified<McpIdentity>(token) ?? await resolveAccessToken(env, token);
  if (!who) return fail('UNAUTHENTICATED', 'This AI Connector sign-in has ended or was switched off. Connect the AI app again.', 401);
  // A write: the permit is taken (single use) whatever the outcome, then must match this person, method and path.
  const permit = write ? takeActionPermit(actionId) : null;
  // The write's body may carry only the keys of the catalog entry the permit names (a named action's narrower fence).
  const body = permit ? await bodyOf(request) : undefined;
  const url = new URL(request.url);
  if (connectorDecision({ method: request.method, path: path + url.search, innerOk, actionId, permit, userId: who.user.id, now: Date.now(), body }) === 'refuse') return refused();
  // Five minutes is plenty for one read; the cookie never leaves this isolate.
  const cookieValue = await signSession(env.SESSION_SECRET, { userId: who.user.id, email: who.user.email, role: who.user.role, fullName: who.user.fullName }, 5 / 60, 1);
  const headers = new Headers(request.headers);
  headers.delete('authorization');
  headers.delete(MCP_INNER_HEADER);
  headers.delete(MCP_ACTION_HEADER);
  headers.set('cookie', `tc_session=${cookieValue}`);
  return new Request(request, { headers });
}

/** A write's JSON body for the fence: undefined when none was sent, UNREADABLE_BODY when it is not JSON. */
async function bodyOf(request: Request): Promise<unknown> {
  const raw = await request.clone().text().catch(() => '');
  if (!raw.trim()) return undefined;
  try { return JSON.parse(raw); } catch { return UNREADABLE_BODY; }
}

/** The person really at the keyboard when it is not the account signed in: the staging account switcher keeps who
 *  really signed in in its own signed cookie (functions/api/auth/view-as.ts). "Name (user id)", or null. */
async function realPerson(env: Env, request: Request, userId: string): Promise<string | null> {
  const raw = (request.headers.get('cookie') ?? '').match(/tc_origin=([^;]+)/)?.[1];
  if (!raw) return null;
  const origin = await readSession(env.SESSION_SECRET, raw);
  return origin && origin.userId !== userId ? `${origin.fullName || origin.email} (${origin.userId})` : null;
}

const handle: PagesFunction<Env> = async ({ request: asked, env, next, waitUntil }) => {
  const route = `${asked.method} ${new URL(asked.url).pathname.replace(/\/+$/, '')}`;
  // Before anything else: every list below, and the public one, reads the address letter for letter.
  if (!exactAddress(asked.method === 'GET' || asked.method === 'HEAD' ? apiRoutes() : apiWriteRoutes(), new URL(asked.url).pathname, asked.method === 'HEAD' ? 'GET' : asked.method)) {
    return fail('NOT_FOUND', 'That address does not exist.', 404);
  }
  if (asked.method === 'OPTIONS' || PUBLIC.has(route)) return next();

  const viaConnector = await connectorRequest(asked, env);
  if (viaConnector instanceof Response) return viaConnector;
  const request = viaConnector ?? asked;

  const signed = await readSession(env.SESSION_SECRET, readCookie(request));
  if (!signed) return next(); // the endpoint answers 401 itself

  // The cookie only says who signed in. Their role and whether the account is still on are read from
  // users on every request (one query, shared with the security settings below), so switching someone
  // off or changing their role on Users and roles takes effect on their very next click.
  const live = await sessionState(env, signed.userId, signed.sid);
  // A cookie signed before management's "Sign out everywhere" (or a password reset) is refused the same way, and so
  // is one whose browser signed out (its user_sessions row is gone), even if the cookie was copied elsewhere.
  if (!live.user?.active || signed.iat < live.user.revokedAt || !live.user.sessionLive) {
    return new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'This account has been switched off or changed. Sign in again, or ask management.' } }),
      { status: 401, headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': clearCookie(request) } });
  }
  // The side (migration 0143) and the department, position and kind (migration 0145) are read the same way, so moving
  // someone to another department applies at once.
  const { role, side, departmentId, positionId, kind, fullName, email } = live.user;
  const same = role === signed.role && email === signed.email && fullName === signed.fullName && side === signed.side && departmentId === (signed.departmentId ?? null)
    && positionId === (signed.positionId ?? null) && kind === (signed.kind ?? null);
  const session = same ? signed : { ...signed, role, side, departmentId, positionId, kind, fullName, email };
  const limits = sessionLimits(live.settings, session.role);
  // Endpoints read the session from the cookie themselves (requireSession), so they are handed a cookie
  // carrying the current role rather than the one signed at sign-in.
  let forward = request;
  if (session !== signed) {
    const token = await signSession(env.SESSION_SECRET, session, limits.ttlHours, limits.absoluteDays, session.iat);
    const headers = new Headers(request.headers);
    headers.set('cookie', (request.headers.get('cookie') ?? '').replace(/tc_session=[^;]+/, `tc_session=${token}`));
    forward = new Request(request, { headers }) as typeof request;
  }

  // A temporary password travels by email, so until it is replaced it opens nothing but the "Set a new password" step.
  // Read from users on every request (above), so an old cookie cannot skip it and the change takes effect at once.
  if (live.user.mustChangePassword && !TEMP_PASSWORD_ALLOWED.test(route)) {
    return fail('PASSWORD_CHANGE_REQUIRED', 'Set a new password first.', 403);
  }

  // Management requires two-step sign-in for this role and this person has not set it up: until they do,
  // only their own account screen answers.
  if (!SETUP_ALLOWED.test(route) && await twoStepSetupDue(env, live.settings, { ...session, extraDepartmentIds: live.user.extraDepartmentIds }, live.user.twoFactorOn)) {
    return fail('TWO_STEP_REQUIRED', 'Set up two-step sign-in on My account before using the rest of the system.', 403);
  }

  const refusal = doorRefusal(doorFor(request), session.role);
  if (refusal) return fail('WRONG_DOOR', refusal, 403);

  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  // The staging account switcher checks who really signed in itself, so it stays reachable from any account.
  if (path === '/api/auth/view-as') return next(forward);
  if (session.role === 'owner' &&!OWNER_ALLOWED.some(([m, re]) => m === request.method && re.test(path))) {
    return fail('FORBIDDEN', 'This is not available on the owner portal.', 403);
  }
  if (isFieldRole(session.role) && SUPPLY_CHAIN.test(path)) {
    return fail('FORBIDDEN', 'Your account does not have access to supply chain records.', 403);
  }
  const fieldAllowed = session.role === 'renovator' ? RENOVATION_ALLOWED : FIELD_ALLOWED;
  if (isFieldRole(session.role) && !fieldAllowed.some(([m, re]) => m === request.method && re.test(path))) {
    return fail('FORBIDDEN', 'This is not available in the field app.', 403);
  }
  // The level on Users and roles > Permissions (chosen by management, or the built-in one it shows).
  const access = await accessFor(env, session, path, request.method);
  const refused = refusalFor(access, request.method);
  if (refused) return fail('FORBIDDEN', refused, 403);
  if (MONEY_ONLY.test(path) && access.level === 'none') {
    return fail('FORBIDDEN', 'Only finance and management can see invoices and payments.', 403);
  }
  // Demo mode promises nothing reaches owners or channels: real-only actions are refused, everything else runs on the
  // demo store (below).
  const demo = demoAsked(request) && await demoAllowed(env, session);
  const write = request.method !== 'GET' && request.method !== 'HEAD';
  if (demo && write && (DEMO_REFUSED.test(path) || SUPPLY_CHAIN.test(path))) {
    return fail('DEMO_MODE', 'Demo: this is real-only (money paid out, statements sent, accounts, connections to other systems). Turn Demo mode off to do it.', 409);
  }
  const demoRun = demo && !DEMO_LIVE.test(path) && !DEMO_REFUSED.test(path) && !SUPPLY_CHAIN.test(path);

  if (request.method !== 'GET' && (request.headers.get('content-type') ?? '').includes('application/json')) {
    const body = await forward.clone().json().catch(() => undefined);
    const over = overLimit(body);
    if (over) return fail('VALIDATION', over.message, 422, { [over.field]: over.message });
  }

  // A money or document write sent again with the same Idempotency-Key gets the first answer back (functions/_lib/idempotency.ts).
  // Every write the handler makes is stamped with this person for the audit trail (db.ts runAsActor, migration 0473).
  // A confirmed AI Connector write (the only connector request that can write) is marked via 'ai_connector' on every
  // audit row it leaves, its handler's own and the row triggers' (migration 0475 reads app.via).
  const actor = { id: session.userId, label: session.fullName || session.email, onBehalfOf: await realPerson(env, request, session.userId), ...(viaConnector ? { via: 'ai_connector' as const } : {}) };
  const answered = await runAsActor(actor, () => (demoRun
    ? runDemo(() => once(env, forward, session.userId, () => next(forward)))
    : once(env, forward, session.userId, () => next(forward))));
  // A screen's timed re-read of an unchanged list gets 304 and no body (functions/_lib/pollEtag.ts).
  const response = isPolled(request.method, path)
    ? await withPollEtag(request, answered, `${session.userId}|${session.role}|${demoRun ? 'demo' : ''}`)
    : answered;
  // No background job acts on the store reviewer's side (functions/_lib/review.ts).
  if (!env.REVIEW) closePastStaysSometimes(env, waitUntil);
  // Any write may have queued Channex updates; send them once the burst of edits has gone quiet.
  // Page timings change nothing here, and every open tab sends them: no database work after those.
  if (!env.REVIEW && request.method !== 'GET' && response.status < 400 && path !== '/api/page-speed') {
    // Cloudflare cancels waitUntil work 30 s after the response (Hookka 87fc435a9), so the wait plus the flush stay
    // inside that: the flush stops starting Channex calls once its budget is spent and leaves the rest queued for the
    // cron worker's next minute. One client for the whole flush (db.ts afterResponse), not a connect for each statement
    // once this request's has closed.
    waitUntil(new Promise(r => setTimeout(r, FLUSH_DELAY_MS))
      .then(() => afterResponse(waitUntil, () => flushWhenQuiet(env, Date.now() + FLUSH_BUDGET_MS))));
    // A bill an owner paid for us is owed from the day it is entered, and may have come, changed or gone with this write.
    if (!demoRun && mayChangeOwnerBills(path)) void afterResponse(waitUntil, () => recordBillsWhenQuiet(env, session));
  }
  // Slide the idle deadline forward on every authenticated call, capped at the
  // absolute limit from first login (see signSession). Skipped when the endpoint
  // already set its own cookie (logout clearing it, login/reset-password issuing a
  // fresh one) so this never overwrites that with a stale live session.
  if (response.headers.has('set-cookie')) return response;
  const { ttlHours, absoluteDays } = limits;
  const refreshed = await signSession(env.SESSION_SECRET, session, ttlHours, absoluteDays, session.iat);
  const headers = new Headers(response.headers);
  headers.append('set-cookie', cookie(request, refreshed, ttlHours * 3600));
  const reads = requestReads();
  if (reads && session.role !== 'owner') headers.set('x-db-read', `${reads.bytes};q=${reads.statements}`);
  if (reads && reads.bytes >= 1024 * 1024) console.log('[db-read]', request.method, path, `${reads.bytes} bytes, ${reads.statements} statements,`, reads.largest(3).map(([t, n]) => `${t}=${n}`).join(' '));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
};

/** The middleware without its outer error handling and per-request database client, for the AI Connector's in-process
 *  reads (functions/_lib/mcpDispatch.ts): they run inside the connector request's own client and catch errors themselves. */
export const handleApiRequest = handle;

/** An endpoint that throws (a database error, a bug) would otherwise reach the browser as the platform's own error
 *  page or a raw message. It is logged here and answered in the standard envelope with a plain sentence instead. */
/** Which database this request belongs to is decided first, by the server (functions/_lib/review.ts). A real person's
 *  request goes on exactly as before. The store reviewer's runs the same code on an env of its own: Pages cannot hand
 *  the next handler another env, so the route table runs it in-process. */
export const onRequest: PagesFunction<Env> = (ctx) => siteDoor(ctx, async () => {
  const side = await sideOfRequest(ctx.request, ctx.env);
  if (side === 'real') return answer(ctx);
  if (side === 'refused') return reviewUnavailable();
  return asReviewer(ctx.request, ctx.env, (env, gate) => answer(reviewContext(ctx, env), gate));
});

/** The request's context on the reviewer's env, its `next` running the matching handler with that same env. */
function reviewContext(ctx: Parameters<PagesFunction<Env>>[0], env: Env): Parameters<PagesFunction<Env>>[0] {
  const own = { ...ctx, env, request: ctx.request, waitUntil: (p: Promise<unknown>) => ctx.waitUntil(p), passThroughOnException: () => {} };
  const next = async (input?: Request | string, init?: RequestInit): Promise<Response> => {
    const request = input === undefined ? ctx.request : typeof input === 'string' ? new Request(new URL(input, ctx.request.url), init) : input;
    const method = request.method === 'HEAD' ? 'GET' : request.method.toUpperCase();
    const path = new URL(request.url).pathname;
    const hit = matchRoute(method === 'GET' ? apiRoutes() : apiWriteRoutes(), path, method);
    if (!hit) return fail('NOT_FOUND', 'That address does not exist.', 404);
    const run = hit.route.handler as unknown as (c: unknown) => Response | Promise<Response>;
    return run({ ...own, request, params: hit.params, functionPath: path, next: () => fail('NOT_FOUND', 'That address does not exist.', 404) });
  };
  return { ...own, next } as unknown as Parameters<PagesFunction<Env>>[0];
}

/** `gate` (the store reviewer's checks) runs first on the same database connection; its response is the answer. */
const answer = async (ctx: Parameters<PagesFunction<Env>>[0], gate?: () => Promise<Response | null>): Promise<Response> => {
  try {
    return await withRequestDb(async () => (gate && await gate()) || handle(ctx), p => ctx.waitUntil(p));
  } catch (e) {
    // The demo store's own refusal (migration 0203, demo.refuse_write): a real-only table changed in Demo mode.
    const msg = e instanceof Error ? e.message : '';
    if (msg.startsWith('Demo: ')) return fail('DEMO_MODE', msg, 409);
    // Every database connection was taken, through all of retryPoolFull's tries (db.ts): Supabase's session pooler admits
    // 15 clients. Production logs, 12 Nov 2026: EMAXCONNSESSION is behind the occasional 500 on GET /api/properties and
    // other reads. The same for a connection refused, reset or dropped before the answer (transientDb). Logged on its own
    // line so it can be counted, and answered as busy (503, which the screen tries again) rather than as a fault. A read
    // only: a write keeps the answer below, as it may have saved part of its work, and the browser never resends a write.
    // The reviewer's login has few connections and its rows are invented: busy for a change too.
    if (transientDb(e) && (ctx.request.method === 'GET' || ctx.env.REVIEW)) {
      console.error(poolFull(e) ? 'Database pool full' : 'Database connection failed', ctx.request.method, new URL(ctx.request.url).pathname, poolFull(e) ? '' : e);
      return json({ error: { code: 'BUSY', message: 'The server is busy right now. Wait a moment and try again.' } }, 503, { 'retry-after': '1' });
    }
    console.error('Unhandled error', ctx.request.method, new URL(ctx.request.url).pathname, e);
    // A write may have saved part of its work before it failed, so it does not claim "nothing was saved" (a person who
    // believes that and presses again can make a second copy). A read saved nothing.
    if (ctx.request.method === 'GET') return fail('INTERNAL', 'Something went wrong on our side and this could not load. Try again; if it keeps happening, tell IT.', 500);
    return fail('INTERNAL', 'Something went wrong on our side. Refresh the page to see whether the change was saved before trying again; if it keeps happening, tell IT.', 500);
  }
};
