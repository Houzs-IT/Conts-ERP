// Conts only (Dream Crafter AI Connector): the connector's path list enforced where a call LANDS (review of #1712,
// 14 Dec 2026). The tools check a path before they build the in-process Request (./access.ts classifyPath), but a
// Request rewrites its path ("/api/./mail-center/x" asks for /api/mail-center/x), and some routes are mounted before
// the auth middleware. So this runs first, on every request: a call carrying a connector token is refused unless the
// path the router will match passes classifyPath (the in-process reads and the one confirmed write), or it is the
// connector's own front door (/api/mcp, /.well-known) for a call from outside.
import type { MiddlewareHandler } from "hono";
import { classifyPath } from "./access";
import { MCP_INNER_HEADER } from "./inner";
import { MCP_TOKEN_PREFIX } from "./store";

const FRONT_DOOR = (p: string): boolean => p === "/api/mcp" || p.startsWith("/api/mcp/") || p.startsWith("/.well-known/");

/** Why a request on `pathname` must be refused, or null. `bearer` is the Authorization header's token. */
export function fenceRefusal(pathname: string, bearer: string, innerHeader: string | undefined): string | null {
  if (!bearer.startsWith(MCP_TOKEN_PREFIX)) return null;
  if (innerHeader === undefined) return FRONT_DOOR(pathname) ? null : "AI Connector tokens only work through the connector.";
  const d = classifyPath(pathname);
  return d.ok ? null : d.reason;
}

export const mcpPathFence: MiddlewareHandler = async (c, next) => {
  const bearer = /^Bearer\s+(.+)$/i.exec(c.req.header("authorization") ?? "")?.[1]?.trim() ?? "";
  const why = fenceRefusal(new URL(c.req.url).pathname, bearer, c.req.header(MCP_INNER_HEADER));
  // 400 for an escaped path, as the sign-in gate answers it; 403 for a path the connector may not use.
  if (why) return c.json({ error: why }, why.startsWith("Invalid path") ? 400 : 403);
  await next();
};
