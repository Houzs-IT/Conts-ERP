import { type Env, json } from '../../../_lib/db';
import { mcpReady, registerClient, registrationCounts, sha256Hex } from '../../../_lib/mcpStore';
import { registerVerdict, validRedirectUri } from '../../../_lib/mcpAccess';

/**
 * POST /api/mcp/oauth/register: OAuth dynamic client registration (RFC 7591) for the AI Connector. An AI app (Claude,
 * ChatGPT) registers itself as a public client with its return addresses: https on claude.ai, claude.com or chatgpt.com
 * only (security review, 14 Dec 2026). Throttled per address and overall (registerVerdict); the name it gives is kept as
 * an unverified label, never shown as a trusted app name. Registering gives no access to anything: a person still signs
 * in and presses Allow (api/ai-connector/consent).
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!(await mcpReady(env))) return json({ error: 'temporarily_unavailable', error_description: 'The AI Connector is not set up on this system yet.' }, 503);
  const ip = request.headers.get('cf-connecting-ip') ?? '';
  const ipHash = await sha256Hex(`mcp-register:${ip}`);
  const refused = registerVerdict(await registrationCounts(env, ipHash));
  if (refused) return json({ error: 'temporarily_unavailable', error_description: refused }, 429, { 'retry-after': '3600', 'cache-control': 'no-store' });
  const body = await request.json<{ client_name?: unknown; redirect_uris?: unknown }>().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'invalid_client_metadata', error_description: 'JSON body required' }, 400);
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (uris.length === 0 || uris.length > 5 || uris.some(u => u.length > 500 || !validRedirectUri(u))) {
    return json({ error: 'invalid_redirect_uri', error_description: '1 to 5 redirect URIs are required, each https on claude.ai, claude.com or chatgpt.com' }, 400);
  }
  const cl = await registerClient(env, typeof body.client_name === 'string' ? body.client_name : 'AI app', uris, ipHash);
  return json({
    client_id: cl.clientId,
    client_name: cl.clientName,
    redirect_uris: cl.redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    client_id_issued_at: Math.floor(Date.now() / 1000),
  }, 201, { 'cache-control': 'no-store' });
};
