import type { Context, MiddlewareHandler } from "hono";
import type { Env } from "../types";
import { audit } from "../services/audit";

// One audit row for every successful write on a money router (security finding DC-04, 15 Dec 2026): the accounting
// router (126 write handlers, petty cash and payment requests included), the commission payouts and voids, and the
// staff claims routes wrote none, so a voided payout or an edited payment request left no trace of who did it.
//
// Mounted on those routers, it runs after the handler and writes a row only when the answer is 2xx and the method
// changes something (POST, PUT, PATCH, DELETE). The row carries the actor, address and request id (services/audit.ts),
// the route pattern and its parameters, and the JSON body as sent, with secret-looking fields masked and the whole
// capped in size. A route's own audit() row, where it writes one, stays as it is; this one is the floor. Never fails
// the request.

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MASKED_KEY = /pass(word)?|secret|token|otp|totp|pin$|^pin|cvv|card_?(no|number)/i;
const MAX_META_CHARS = 4000;

function masked(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[deep]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => masked(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = MASKED_KEY.test(k) ? "[masked]" : masked(v, depth + 1);
    }
    return out;
  }
  if (typeof value === "string" && value.length > 500) return `${value.slice(0, 500)}…`;
  return value;
}

async function bodyOf(c: Context<{ Bindings: Env }>): Promise<unknown> {
  const type = c.req.header("content-type") ?? "";
  if (!type.includes("application/json")) return type ? { content_type: type.split(";")[0] } : null;
  try {
    return masked(await c.req.json());
  } catch {
    return null;
  }
}

export function auditWrites(area: string): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    await next();
    if (!WRITE_METHODS.has(c.req.method)) return;
    const status = c.res.status;
    if (status < 200 || status >= 300) return;
    try {
      const params = c.req.param() as Record<string, string>;
      const route = c.req.routePath;
      let meta = JSON.stringify({ route, params, body: await bodyOf(c), status });
      if (meta.length > MAX_META_CHARS) meta = JSON.stringify({ route, params, status, body: "[too large]" });
      const paramValues = Object.values(params);
      const entityId = "id" in params ? params.id : paramValues.length > 0 ? paramValues[0] : null;
      await audit(c, {
        action: `${area}.${c.req.method.toLowerCase()}`,
        entityType: area,
        entityId,
        summary: `${c.req.method} ${route}`,
        meta: JSON.parse(meta),
      });
    } catch (e) {
      console.warn("[audit] write row skipped", e);
    }
  };
}
