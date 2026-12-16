/**
 * The AI Connector page's API (functions/api/ai-connector, src/pages/AiConnectorPage.tsx) and its "Allow?" screen
 * (src/pages/AiConnectPage.tsx). Every desk account may open it: staff see their own connections and Request access;
 * management (isMcpAdmin) approves people, sees every lookup, disconnects anyone and runs the leak check.
 * Owners, cleaners, technicians and Renovation staff never reach it: the session middleware keeps them to their apps.
 */
import { type Env, fail } from './db';
import { requireSession, type Session } from './auth';
import { mcpReady, isMcpAdmin } from './mcpStore';
import { originOf } from './mcpDiscovery';
import { MCP_ACTION_HEADER, MCP_INNER_HEADER } from './mcpInner';

/** The address people paste into Claude or ChatGPT. */
export const connectorUrl = (request: Request) => `${originOf(request)}/api/mcp`;

/** Signed in, a database with migration 0378, and for `admin` management. The refusal is ready to return. */
export async function connectorGate(request: Request, env: Env, admin: boolean): Promise<{ session: Session; response?: undefined } | { session?: undefined; response: Response }> {
  const { session, response } = await requireSession(request, env);
  if (!session) return { response: response! };
  if (!(await mcpReady(env))) return { response: fail('NOT_CONFIGURED', 'The AI Connector is not set up on this system yet: its database update (migration 0378) has not been applied.', 503) };
  if (admin && !isMcpAdmin({ role: session.role })) return { response: fail('FORBIDDEN', 'Only management can manage the AI Connector.', 403) };
  return { session };
}

/** The approval page's routes (api/ai-connector/approvals*) answer only a person's own browser session: a request
 *  carrying any bearer token or the AI Connector's own headers is refused outright (independent review of 4ec5f9a7).
 *  The session middleware refuses a connector token there too (functions/api/_middleware.ts). */
export function refuseConnectorSession(request: Request): Response | null {
  const h = request.headers;
  if (/^\s*bearer\s/i.test(h.get('authorization') ?? '') || h.has(MCP_INNER_HEADER) || h.has(MCP_ACTION_HEADER)) {
    return fail('FORBIDDEN', 'AI actions are approved only by the person, signed in to the ERP in their own browser, never through an AI app or a token.', 403);
  }
  return null;
}
export const APPROVALS_PATH = /^\/api\/ai-connector\/approvals(\/|$)/;
/** The AI action switches (one, every one) and their Change history: a connector token never reaches them. */
export const SWITCHES_PATH = /^\/api\/ai-connector\/admin\/(settings|switch-history)(\/|$)/;

/** "Name" for the audit log. */
export const actorOf = (s: Session) => ({ actorId: s.userId, actorLabel: s.fullName || s.email });
