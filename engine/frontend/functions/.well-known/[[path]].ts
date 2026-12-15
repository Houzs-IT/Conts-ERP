// Conts: the Dream Crafter AI Connector's OAuth discovery (/.well-known/oauth-protected-resource and
// /.well-known/oauth-authorization-server) lives on the engine Worker (backend src/conts/mcp/routes.ts). An AI app asks
// this site for it because the connector address is this site's /api/mcp, so forward it the same way
// functions/api/[[path]].ts forwards /api/*. Every other /.well-known path is not ours: 404.

interface PagesContext {
  request: Request;
  env: { API_ORIGIN?: string };
}

const DEFAULT_API_ORIGIN = "https://conts-scm-engine.invalid";

export const onRequest = async ({ request, env }: PagesContext): Promise<Response> => {
  const url = new URL(request.url);
  if (!/^\/\.well-known\/oauth-(protected-resource|authorization-server)(\/|$)/.test(url.pathname)) {
    return new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const origin = env.API_ORIGIN || DEFAULT_API_ORIGIN;
  return fetch(`${origin}${url.pathname}${url.search}`, { method: "GET", headers: { accept: "application/json" } });
};
