// Conts only (Dream Crafter AI Connector, ported from the Carres engine's carres/mcp/inner.ts): the in-process door a
// connector read goes through.
//
// A tool call re-enters the engine as a GET carrying the person's connector token. middleware/auth.ts accepts a
// connector token ONLY with this per-isolate secret header (nobody outside the Worker can know it) and ONLY for GET
// or HEAD, so the token is not an API credential and the connector cannot write. There is no write door here.

export const MCP_INNER_HEADER = "x-conts-mcp-inner";

let secret: string | null = null;
export function mcpInnerSecret(): string {
  if (!secret) {
    const a = new Uint8Array(32);
    crypto.getRandomValues(a);
    secret = Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return secret;
}

export function isMcpInner(value: string | undefined): boolean {
  if (!value || !secret || value.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < value.length; i++) diff |= value.charCodeAt(i) ^ secret.charCodeAt(i);
  return diff === 0;
}

/** The front door checks the token once; the inner GETs of that one tool call reuse the answer for 15 s. */
export const VERIFIED_TTL_MS = 15_000;
const verified = new Map<string, { id: unknown; exp: number }>();

export function rememberVerified(token: string, id: unknown, now: number): void {
  if (verified.size > 500) {
    for (const [k, v] of verified) if (v.exp <= now) verified.delete(k);
  }
  verified.set(token, { id, exp: now + VERIFIED_TTL_MS });
}

export function recallVerified<T>(token: string, now: number): T | null {
  const e = verified.get(token);
  if (!e) return null;
  if (e.exp <= now) {
    verified.delete(token);
    return null;
  }
  return e.id as T;
}

