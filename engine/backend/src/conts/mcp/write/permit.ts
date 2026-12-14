// The write fence. A connector token is read-only everywhere in the app. One write gets through only when
// confirm_action has just claimed a proposal and granted a PERMIT for exactly that write: this person, this method,
// this path, this body, single use, 60 seconds, in this isolate. The system's sign-in middleware asks
// `writePermitDecision` and refuses (403) anything that is not 'write'.

export const MCP_PERMIT_HEADER = "x-mcp-write-permit";
export const PERMIT_TTL_MS = 60_000;

export interface WritePermit {
  userId: number;
  method: string;
  path: string;
  bodyHash: string;
  exp: number;
}

const permits = new Map<string, WritePermit>();

function randomId(): string {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** confirm_action grants one permit just before it makes the write. */
export async function grantWritePermit(p: { userId: number; method: string; path: string; body: string | null }, now: number): Promise<string> {
  for (const [k, v] of permits) if (v.exp <= now) permits.delete(k);
  const id = randomId();
  permits.set(id, { userId: p.userId, method: p.method.toUpperCase(), path: p.path, bodyHash: await sha256Hex(p.body ?? ""), exp: now + PERMIT_TTL_MS });
  return id;
}

/** Single use: whoever takes it, owns it. */
export function takeWritePermit(id: string | undefined | null): WritePermit | null {
  if (!id) return null;
  const p = permits.get(id) ?? null;
  permits.delete(id);
  return p;
}

const norm = (p: string) => (p.split("?")[0].replace(/\/+$/, "") || "/");

/**
 * The sign-in middleware's decision for a request carrying a connector token.
 *   'refuse'  no inner secret, or a write without a matching permit;
 *   'read'    a GET / HEAD from the connector's own tool runner;
 *   'write'   the one write confirm_action is making right now.
 */
export function writePermitDecision(x: {
  method: string;
  path: string;
  innerOk: boolean;
  permit: WritePermit | null;
  userId: number | null;
  bodyHash: string;
  now: number;
}): "refuse" | "read" | "write" {
  if (!x.innerOk) return "refuse";
  const method = x.method.toUpperCase();
  if (method === "GET" || method === "HEAD") return "read";
  const p = x.permit;
  // Security review 1: a write path with any '%' is refused before it is compared (Hono decodes it before routing).
  if (!p || x.userId === null || x.path.includes("%") || p.path.includes("%")) return "refuse";
  if (p.exp <= x.now || p.userId !== x.userId || p.method !== method || norm(p.path) !== norm(x.path) || p.bodyHash !== x.bodyHash) return "refuse";
  return "write";
}
