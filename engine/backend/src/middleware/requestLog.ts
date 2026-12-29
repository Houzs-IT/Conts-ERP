import type { MiddlewareHandler } from "hono";
import type { Env } from "../types";
import { withoutLinkKeys } from "../lib/link-tokens";
import { ReadMeter, readScope } from "../lib/readMeter";

// One structured access-log line per request + a request id echoed back in the
// `X-Request-Id` header. Turns `wrangler tail` into a greppable log and lets a
// user quote the id when reporting an issue. Complements the slow-query log
// (d1-compat) already shipped. Cheap; mount outermost so it times the whole
// chain and sees the final status + (for authed routes) the resolved user.
//
// Error AGGREGATION is deliberately not done here — it belongs in `onError`,
// which is the only place that sees the thrown error itself rather than just
// the status this middleware records. That SENTRY_DSN-gated hook now exists:
// index.ts calls services/errorTracking.ts from onError, and it is inert until
// the secret is set. This middleware stays what it always was — one access-log
// line and the request id that the error report quotes back.

declare module "hono" {
  interface ContextVariableMap {
    /** When the sign-in and company checks were done (gatePassed). */
    gatePassedAt?: number;
  }
}

const SAFE_REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,63}$/;

function requestId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function normalizeRequestId(candidate: string | undefined): string {
  const value = candidate?.trim();
  return value && SAFE_REQUEST_ID.test(value) ? value : requestId();
}

/** When this copy of the Worker answered its first request, and how many it has taken: a busy moment starts new copies. */
let copyStartedAt = 0;
let copyRequests = 0;

/** Mounted after the sign-in and company checks: how long a request waited before its own work began. */
export const gatePassed: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  c.set("gatePassedAt", Date.now());
  await next();
};

/** The parts of a request's wait the browser cannot tell apart on its own, for the page speed records. */
export function waitParts(t: { startedAt: number; gateAt?: number; endedAt: number; copyStartedAt: number; copyRequest: number }): string {
  const gate = t.gateAt === undefined ? [] : [`gate;dur=${t.gateAt - t.startedAt}`];
  return [`app;dur=${t.endedAt - t.startedAt}`, ...gate, `copy-age;dur=${t.startedAt - t.copyStartedAt}`, `copy-request;dur=${t.copyRequest}`].join(", ");
}

export const requestLog: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  // Never put an arbitrary caller-controlled value into logs or Analytics
  // Engine indexes. Besides cardinality abuse, whitespace/control characters
  // can forge log lines and make an incident trail ambiguous.
  const id = normalizeRequestId(c.req.header("X-Request-Id"));
  c.header("X-Request-Id", id);
  c.set("requestId", id);
  const reads = new ReadMeter();
  const t0 = Date.now();
  copyStartedAt ||= t0;
  const copyRequest = ++copyRequests;
  await readScope.run(reads, () => next());
  const ms = Date.now() - t0;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- unset on routes without sign-in, whatever the type says
  if (c.get("user")) {
    c.header("x-db-read", `${reads.bytes};q=${reads.statements}`);
    c.header("Server-Timing", waitParts({ startedAt: t0, gateAt: c.get("gatePassedAt"), endedAt: t0 + ms, copyStartedAt, copyRequest }), { append: true });
  }
  const path = withoutLinkKeys(new URL(c.req.url).pathname);
  if (path === "/health" || path === "/health/db") return; // skip keep-alive noise
  const uid = c.get("user")?.id ?? "-";
  console.log(`[req] ${c.req.method} ${path} ${c.res.status} ${ms}ms id=${id} user=${uid} read=${reads.bytes} q=${reads.statements}`);

  // Analytics Engine timing point for System Health (phase 2). Guarded so it's
  // a no-op when the binding is absent. Route uses the matched Hono pattern
  // (e.g. /api/users/:id) to keep AE index cardinality low; falls back to the
  // raw path. blob/double layout MUST match the read SQL in routes/systemHealth
  // (blob1=kind, blob2=route, blob3=status, blob4=reqId, blob5=method;
  // double1=dur_ms, double2=db_ms, double3=db_count).
  try {
    const route = c.req.routePath || path;
    const status = c.res.status;
    c.env.ERP_METRICS?.writeDataPoint?.({
      indexes: [`req|${route}|${status}`],
      blobs: ["req", route, String(status), id, c.req.method, ""],
      doubles: [ms, reads.ms, reads.statements],
    });
  } catch {
    /* never let observability break a request */
  }
};
