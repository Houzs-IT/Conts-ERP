import { type Env, fail, json, one } from '../../_lib/db';
import { sessionState, type Session } from '../../_lib/auth';
import { scmEngineConfigured, mayUseScmEngine, scmEngineAssertion, signEngineStatement, verifyEngineStatement } from '../../_lib/scmEngine';
import { hasMcpAccess, mcpReady } from '../../_lib/mcpStore';

/**
 * POST /api/supply-chain/mcp-recheck { statement }: the Dream Crafter AI Connector asking, server to server, whether a
 * person may still use it (engine/backend/src/conts/mcp/propertyOs.ts, at every token refresh, at most hourly). No
 * cookie: the engine's statement, signed with the single sign-on secret only the two servers hold, marked for this
 * and at most a minute old, is the credential, and it names one email. The answer is signed the same way: allowed,
 * with the person's current Permissions chart levels (the sign-on's statement), or refused with the reason. A person
 * switched off, moved, or no longer approved for the AI Connector loses the connector at the next refresh.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.SCM_ENGINE_SSO_SECRET;
  if (!scmEngineConfigured(env) || !secret) return fail('NOT_CONFIGURED', 'The supply chain engine is not set up on this environment.', 501);
  const body = await request.json<{ statement?: unknown }>().catch(() => null);
  const asked = typeof body?.statement === 'string' ? await verifyEngineStatement(secret, body.statement, 'mcp-recheck') : null;
  if (!asked) return fail('UNAUTHENTICATED', 'The request could not be verified.', 401);

  const found = await one<{ id: string }>(env, 'SELECT id FROM users WHERE lower(email) = ?', asked.email);
  const state = found ? (await sessionState(env, found.id)).user : null;
  let refusal: string | null = null;
  let session: Session | null = null;
  if (!found || !state) refusal = 'This person no longer has an account in Property OS.';
  else if (!state.active) refusal = 'This account is switched off in Property OS.';
  else {
    session = { userId: found.id, email: asked.email, role: state.role, side: state.side, departmentId: state.departmentId, positionId: state.positionId, kind: state.kind, fullName: state.fullName, iat: Date.now() };
    if (!mayUseScmEngine(session)) refusal = 'This account no longer opens supply chain records.';
    else if (!((await mcpReady(env)) && (await hasMcpAccess(env, { id: found.id, role: state.role })))) refusal = 'The AI Connector is no longer turned on for this account (System > AI Connector).';
  }
  const assertion = session && !refusal
    ? await scmEngineAssertion(env, session, { purpose: 'mcp-recheck', allowed: true })
    : await signEngineStatement(secret, { email: asked.email, name: '', role: '', exp: Date.now() + 45_000, purpose: 'mcp-recheck', allowed: false, refusal });
  return json({ assertion });
};
