import { api, requestIdFromError, onRequestTelemetry } from "../api/client";
import { readAuthToken } from "./authToken";
import { companyHeader } from "./activeCompany";
import { correlatedFetch } from "./requestCorrelation";
import { BUILD_ID } from "./buildId";


const FLUSH_MS = 10_000;
const FLUSH_AT = 10;
const MAX_STACK = 4000;
const MAX_MESSAGE = 500;
const PER_SIGNATURE_CAP = 10;
const SESSION_CAP = 100;

interface ErrorEventPayload {
  message: string;
  stack?: string;
  route: string;
  buildId: string;
  userAgent: string;
  occurredAt: string;
}

const queue: ErrorEventPayload[] = [];
const signatureCounts = new Map<string, number>();
let sessionCount = 0;
let flushTimer: number | null = null;
let installed = false;
let inReporter = false;

const IGNORED = [
  /^ResizeObserver loop/i,
  /^Script error\.?$/i,
];

function toMessage(err: unknown): string {
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err).slice(0, MAX_MESSAGE);
  } catch {
    return String(err);
  }
}

export function formatReportedStack(err: unknown): string | undefined {
  const requestId = requestIdFromError(err);
  const stack = err instanceof Error && err.stack ? err.stack : "";
  if (!requestId) return stack ? stack.slice(0, MAX_STACK) : undefined;
  const suffix = `\nRequest-Id: ${requestId}`;
  return `${stack.slice(0, Math.max(0, MAX_STACK - suffix.length))}${suffix}`.trim();
}

function enqueue(message: string, stack: string | undefined): void {
  const msg = (message || "").trim().slice(0, MAX_MESSAGE);
  if (!msg) return;
  if (IGNORED.some((re) => re.test(msg))) return;
  if (sessionCount >= SESSION_CAP) return;

  const route = window.location.pathname.split("?")[0].split("#")[0];

  const sig = `${msg}|${route}`;
  const n = signatureCounts.get(sig) ?? 0;
  if (n >= PER_SIGNATURE_CAP) return;
  signatureCounts.set(sig, n + 1);
  sessionCount++;

  queue.push({
    message: msg,
    stack,
    route,
    buildId: BUILD_ID,
    userAgent: navigator.userAgent.slice(0, 400),
    occurredAt: new Date().toISOString(),
  });

  if (queue.length >= FLUSH_AT) {
    flush();
  } else if (flushTimer === null) {
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      flush();
    }, FLUSH_MS);
  }
}

function flush(): void {
  if (queue.length === 0) return;
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  const token = readAuthToken();
  if (!token) {
    queue.length = 0;
    return;
  }
  const events = queue.splice(0, queue.length);
  try {
    void correlatedFetch(`${api.baseUrl}/api/client-errors`, {
      method: "POST",
      keepalive: true,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...companyHeader(),
      },
      body: JSON.stringify({ events }),
    }).catch(() => {
      // Server unreachable / 4xx / 5xx: drop. Telemetry loss is acceptable;
      // retry loops against a down backend are not.
    });
  } catch {
    // Even building the request must never throw into app code.
  }
}

export function reportClientError(err: unknown, context?: string): void {
  if (!installed || inReporter) return;
  inReporter = true;
  try {
    const base = toMessage(err);
    enqueue(context ? `[${context}] ${base}` : base, formatReportedStack(err));
  } catch {
    // A reporter bug is dropped, never surfaced.
  } finally {
    inReporter = false;
  }
}

export function normalizeApiPath(path: string): string {
  return path
    .split("?")[0]
    .split("#")[0]
    .split("/")
    .map((seg) =>
      /^\d+$/.test(seg) ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)
        ? ":id"
        : seg,
    )
    .join("/");
}

function slowBucket(ms: number): string {
  if (ms >= 5000) return "5s+";
  if (ms >= 2000) return "2s+";
  return "800ms+";
}

function reportRequest(label: string, method: string, path: string): void {
  if (!installed || inReporter) return;
  inReporter = true;
  try {
    enqueue(`[${label}] ${method} ${normalizeApiPath(path)}`, undefined);
  } catch {
    // A reporter bug is dropped, never surfaced.
  } finally {
    inReporter = false;
  }
}

export function reportSlowRequest(method: string, path: string, ms: number): void {
  reportRequest(`slow ${slowBucket(ms)}`, method, path);
}

export function reportServerFailure(method: string, path: string, status: number): void {
  reportRequest(`api ${status}`, method, path);
}

export function reportAccessDenied(method: string, path: string): void {
  reportRequest("rbac 403", method, path);
}

export function installGlobalErrorReporting(): void {
  if (installed || !import.meta.env.PROD) return;
  installed = true;

  onRequestTelemetry((event) => {
    if (event.kind === "slow") reportSlowRequest(event.method, event.path, event.ms);
    else if (event.kind === "server-error")
      reportServerFailure(event.method, event.path, event.status);
    else reportAccessDenied(event.method, event.path);
  });

  window.addEventListener("error", (event: Event) => {
    if (inReporter) return;
    inReporter = true;
    try {
      const ev = event as globalThis.ErrorEvent;
      const err = ev.error ?? ev.message;
      enqueue(toMessage(err), formatReportedStack(ev.error));
    } catch {
      // dropped
    } finally {
      inReporter = false;
    }
  });

  window.addEventListener("unhandledrejection", (event: Event) => {
    if (inReporter) return;
    inReporter = true;
    try {
      const reason = (event as PromiseRejectionEvent).reason;
      enqueue(toMessage(reason), formatReportedStack(reason));
    } catch {
      // dropped
    } finally {
      inReporter = false;
    }
  });

  window.addEventListener("pagehide", () => {
    try {
      flush();
    } catch {
      // dropped
    }
  });
  document.addEventListener("visibilitychange", () => {
    try {
      if (document.visibilityState === "hidden") flush();
    } catch {
      // dropped
    }
  });
}
