// Conts only (Dream Crafter AI Connector): one call back into the app as the SAME person who made this request, in the
// same company: their own headers are carried over. Used where a route must ask a document's own route whether this
// person may open it (the printed-PDF copies) or must run a change as them (the in-app approval).
import type { Context } from "hono";
import type { Env } from "../../types";
import { isCanonicalPath } from "./access";
import { MCP_INNER_HEADER } from "./inner";
import { mcpApp } from "./routes";

const FORWARD = ["authorization", "x-session-pass", "x-company-id", "cookie", MCP_INNER_HEADER];

export type AppCall = (method: string, path: string, body: string | null) => Promise<Response>;

export function sameCaller(c: Context<{ Bindings: Env }>): AppCall {
  const origin = new URL(c.req.url).origin;
  let ctx: ExecutionContext | undefined;
  try {
    ctx = c.executionCtx as ExecutionContext;
  } catch {
    ctx = undefined;
  }
  return async (method, path, body) => {
    // Review of #1712: only a path the Request will not rewrite ("/./", "//", escapes), so what was checked is what runs.
    if (!isCanonicalPath(path.split("?")[0])) return Response.json({ error: "Invalid path." }, { status: 400 });
    const a = mcpApp();
    if (!a) throw new Error("app not initialised");
    const headers = new Headers({ accept: "application/json", ...(body !== null ? { "content-type": "application/json" } : {}) });
    for (const k of FORWARD) {
      const v = c.req.header(k);
      if (v) headers.set(k, v);
    }
    return a.fetch(new Request(origin + path, { method, headers, body: body ?? undefined }), c.env, ctx);
  };
}
