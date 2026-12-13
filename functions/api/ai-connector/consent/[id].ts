import { type Env, audit, fail, json } from '../../../_lib/db';
import { actorOf, connectorGate } from '../../../_lib/aiConnector';
import { LOCAL_APP_LABEL, appForRedirect, isLoopbackRedirect } from '../../../_lib/mcpAccess';
import { actionsEnabled, createCode, getAuthRequest, getClient, hasMcpAccess, mcpActionsReady, takeAuthRequest } from '../../../_lib/mcpStore';

const EXPIRED = 'This connect request has expired. Start again from the AI app.';
const hostOf = (u: string) => { try { return new URL(u).host; } catch { return ''; } };

/** GET /api/ai-connector/consent/:id: what the "Allow?" screen (/ai-connect) shows: which AI app asks, for whom, and
 *  whether the AI Connector is on for the signed-in person (session.userId). */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const gate = await connectorGate(request, env, false);
  if (gate.response) return gate.response;
  const { session } = gate;
  const req = await getAuthRequest(env, String(params.id));
  if (!req) return fail('NOT_FOUND', EXPIRED, 404);
  const cl = await getClient(env, req.clientId);
  // Security review (14 Dec 2026): the app is named by where it returns to (claude.ai / claude.com / chatgpt.com), never
  // by the name it registered with; that name is shown only as unverified, with a warning for an app we do not know.
  // An app returning to this computer (RFC 8252 loopback, e.g. Claude Code) is named as such, unverified, with the
  // unknown-app warning (owner decision, 14 Dec 2026).
  const known = appForRedirect(req.redirectUri);
  const local = !known && isLoopbackRedirect(req.redirectUri);
  return json({
    app: known ?? (local ? LOCAL_APP_LABEL : 'An unknown app'),
    verified: !!known,
    local,
    clientName: cl?.clientName ?? 'AI app',
    clientNameUnverified: true,
    redirectHost: hostOf(req.redirectUri),
    user: { name: session.fullName, email: session.email },
    allowed: await hasMcpAccess(env, { id: session.userId, role: session.role }),
    // Whether management has switched AI actions on: the screen says what the app may do either way (proposed changes
    // that run only after the person confirms each one in the chat; high-risk ones only after the person approves them
    // here in the ERP). A switch that cannot be read counts as on, so the screen never says less than the app may do.
    actions: await mcpActionsReady(env).then(r => (r ? actionsEnabled(env) : false)).catch(() => true),
  });
};

/** POST /api/ai-connector/consent/:id { decision: 'allow' | 'deny' }: the person's answer. Allow makes a one-time code
 *  for the signed-in person (session.userId) only, and only when the AI Connector is on for them. Either way the
 *  pending request is used up and the browser is sent back to the AI app. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const gate = await connectorGate(request, env, false);
  if (gate.response) return gate.response;
  const { session } = gate;
  const body = await request.json<{ decision?: unknown }>().catch(() => null);
  const allow = body?.decision === 'allow';
  if (!allow && body?.decision !== 'deny') return fail('VALIDATION', 'Choose Allow or Cancel.', 422);
  if (allow && !(await hasMcpAccess(env, { id: session.userId, role: session.role }))) {
    return fail('FORBIDDEN', 'The AI Connector is not turned on for your account yet.', 403);
  }
  const req = await takeAuthRequest(env, String(params.id));
  if (!req) return fail('NOT_FOUND', EXPIRED, 404);
  const back = new URL(req.redirectUri);
  if (req.state) back.searchParams.set('state', req.state);
  if (!allow) {
    back.searchParams.set('error', 'access_denied');
    return json({ redirect: back.toString() });
  }
  // Only Claude, ChatGPT (their return addresses) and an app on the person's own computer (loopback) get a code; any
  // other app is refused here as well as at /register and /authorize.
  if (!appForRedirect(req.redirectUri) && !isLoopbackRedirect(req.redirectUri)) return fail('FORBIDDEN', 'This app is not one the AI Connector accepts (only Claude, ChatGPT, or an app on your own computer).', 403);
  const code = await createCode(env, { clientId: req.clientId, userId: session.userId, redirectUri: req.redirectUri, codeChallenge: req.codeChallenge });
  back.searchParams.set('code', code);
  const cl = await getClient(env, req.clientId);
  await audit(env, { ...actorOf(session), action: 'ai_connector.connect', entityTable: 'mcp_oauth_clients', entityId: req.clientId, after: { app: appForRedirect(req.redirectUri) ?? (isLoopbackRedirect(req.redirectUri) ? 'local app (loopback)' : 'unknown'), nameGiven: (cl?.clientName ?? '').slice(0, 80) } });
  return json({ redirect: back.toString() });
};
