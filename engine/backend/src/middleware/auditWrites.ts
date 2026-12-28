import type { Context, MiddlewareHandler } from "hono";
import type { Env } from "../types";
import { writeAudit } from "../services/audit";
import { clientIp } from "./rateLimit";

// One log row for every successful write on the money routes: accounting (payment requests and petty cash included),
// commission payouts and voids, and staff claims. It runs after the handler and writes only when the answer is 2xx.
// The row carries who, the route, its ids and the JSON body, with secret and account-number fields masked. Never fails
// the request.

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MASKED_KEY = /pass(word)?|secret|token|otp|totp|pin$|^pin|cvv|card_?(no|number)|acc(oun)?t_?(no|number)/i;
const MAX_META_CHARS = 4000;
/* These already write their own row (the voucher they make, or the ledger settings' history), or only read. */
const NO_ROW = [
  "/petty-cash/floats/:id/top-up", "/petty-cash/receipts/:id/voucher", "/payment-requests/:id/voucher",
  "/vouchers/from-claims", "/settings/ledger", "/extract", "/already-booked", "/preview",
];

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
  if (typeof value === "string" && value.length > 500) return `${value.slice(0, 500)}...`;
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

/* On the supply chain routes `user` is the shared system account and `houzsUser` is the person; on the staff claim
   routes a call forwarded by Property OS has only `staff`. */
function actorOf(c: Context<{ Bindings: Env }>): { actorId: number | null; actorEmail: string | null } {
  const get = c.get as (k: string) => { id?: unknown; email?: unknown } | undefined;
  const person = get("houzsUser") ?? get("user");
  const id = Number(person?.id);
  const email = person?.email || get("staff")?.email;
  return { actorId: Number.isInteger(id) && id > 0 ? id : null, actorEmail: email ? String(email) : null };
}

export function auditWrites(area: string): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    await next();
    if (!WRITE_METHODS.has(c.req.method)) return;
    const status = c.res.status;
    if (status < 200 || status >= 300) return;
    try {
      const route = c.req.routePath;
      if (NO_ROW.some((end) => route.endsWith(end))) return;
      const params = c.req.param() as Record<string, string>;
      const body = await bodyOf(c);
      let meta: Record<string, unknown> = { route, params, body, status };
      if (JSON.stringify(meta).length > MAX_META_CHARS) meta = { route, params, status, body: "[too large]" };
      const ids = Object.values(params);
      const entityId = "id" in params ? params.id : ids.length > 0 ? ids[0] : null;
      // writeAudit, not audit(): audit() takes a missing actor from `user`, which is not the person on these routes.
      await writeAudit(c.env, {
        ...actorOf(c),
        action: `${area}.${c.req.method.toLowerCase()}`,
        entityType: area,
        entityId,
        summary: `${c.req.method} ${route}`,
        meta,
        ip: clientIp(c),
        requestId: c.get("requestId"),
      });
    } catch (e) {
      console.warn("[audit] write row skipped", e);
    }
  };
}
