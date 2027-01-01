import { type Env, audit, fail, json } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { scmEngineConfigured, mayUseScmEngine, scmEngineAssertion } from '../../_lib/scmEngine';
import { hasMcpAccess, mcpReady } from '../../_lib/mcpStore';
import { actorOf } from '../../_lib/aiConnector';
import { engineFetch } from '../../_lib/systemUpgrade';

const UNREACHABLE = 'Dream Crafter ERP could not be reached. Try again in a moment.';

/**
 * POST /api/supply-chain/mcp-consent { request, decision: 'describe' | 'allow' | 'deny' }: the Dream Crafter AI
 * Connector's "Allow?" screen (/dream-crafter-ai-connect). Claude or ChatGPT sends the person to the engine
 * (engine/backend/src/conts/mcp/routes.ts), which sends them here with a request id; this answers for the signed-in
 * person, server to server, with a statement signed for that one request and carrying their Permissions chart levels,
 * so the connector reads exactly what their own login opens. Who may connect is Property OS's own rule for the AI
 * Connector (management, or a person management approved on System > AI Connector) and the supply chain rule
 * (no field or owner accounts). Cancel always works, so the AI app is told.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayUseScmEngine(session)) return fail('FORBIDDEN', 'Your account does not open supply chain records, so it cannot connect an AI app to Dream Crafter ERP.', 403);
  if (!scmEngineConfigured(env)) return fail('NOT_CONFIGURED', 'The supply chain engine is not set up on this environment.', 501);
  const body = await request.json<{ request?: unknown; decision?: unknown }>().catch(() => null);
  const id = typeof body?.request === 'string' ? body.request : '';
  const decision = body?.decision;
  if (!/^mcpa_[A-Za-z0-9_-]{10,60}$/.test(id) || (decision !== 'describe' && decision !== 'allow' && decision !== 'deny')) {
    return fail('VALIDATION', 'This link is not valid. Start again from the AI app.', 422);
  }
  if (decision !== 'deny' && !((await mcpReady(env)) && (await hasMcpAccess(env, { id: session.userId, role: session.role })))) {
    return fail('FORBIDDEN', 'The AI Connector is not turned on for your account yet. Ask for it on System > AI Connector; management approves it.', 403);
  }
  let res: Response;
  try {
    res = await engineFetch(`${env.SCM_ENGINE_API!.replace(/\/+$/, '')}/api/mcp/oauth/consent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ assertion: await scmEngineAssertion(env, session, { purpose: 'mcp-consent', request: id }), request: id, decision }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return fail('ENGINE_UNREACHABLE', UNREACHABLE, 502);
  }
  const out = await res.json<Record<string, unknown>>().catch(() => null);
  if (!out) return fail('ENGINE_REFUSED', UNREACHABLE, 502);
  if (!res.ok) {
    const message = typeof out.error === 'string' ? out.error : UNREACHABLE;
    if (res.status === 410) return fail('EXPIRED', message, 410);
    if (res.status === 401 || res.status === 403) return fail('FORBIDDEN', message, 403);
    return fail('ENGINE_REFUSED', message, 502);
  }
  const redirect = typeof out.redirect === 'string' ? out.redirect : '';
  if (decision === 'allow' && redirect && new URL(redirect).searchParams.has('code')) {
    await audit(env, { ...actorOf(session), action: 'ai_connector.dream_crafter.connect', entityTable: 'dream_crafter_ai_connector', entityId: session.userId, after: { app: new URL(redirect).host } });
  }
  return json(out);
};
