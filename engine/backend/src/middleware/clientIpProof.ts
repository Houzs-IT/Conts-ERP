import type { MiddlewareHandler } from "hono";
import type { Env } from "../types";

// The address a request came from, when it came through the app's own Pages proxy (DC-03, 15 Dec 2026).
//
// The proxy (engine/frontend/functions/api/[[path]].ts) fetches this Worker from inside Cloudflare, so the
// CF-Connecting-IP this Worker sees can be the proxy's, the same for every person. With CLIENT_IP_PROOF_SECRET set on
// both, the proxy adds the person's address and an HMAC over it and a time; this middleware takes the address only when
// that proof checks out and is under a minute old. Without the secret, or with a bad proof, nothing changes: clientIp()
// reads CF-Connecting-IP, which Cloudflare sets and a caller cannot. X-Forwarded-For is never read: a caller writes it.

export const CLIENT_IP_HEADER = "X-Client-Ip";
export const CLIENT_IP_PROOF_HEADER = "X-Client-Ip-Proof";
const MAX_SKEW_SECONDS = 60;
const IP_SHAPE = /^[0-9A-Fa-f:.]{2,45}$/;

declare module "hono" {
  interface ContextVariableMap {
    /** The person's address from a verified proxy proof; unset otherwise. */
    clientIp?: string;
  }
}

function b64url(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

/** `<unix seconds>.<base64url HMAC-SHA256(secret, "<unix seconds>.<ip>")>`, as the proxy writes it. */
export async function clientIpProof(secret: string, ip: string, nowSeconds: number): Promise<string> {
  return `${nowSeconds}.${await hmac(secret, `${nowSeconds}.${ip}`)}`;
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifiedClientIp(
  secret: string | undefined,
  ip: string | undefined,
  proof: string | undefined,
  nowSeconds: number,
): Promise<string | null> {
  if (!secret || secret.length < 32 || !ip || !proof || !IP_SHAPE.test(ip)) return null;
  const dot = proof.indexOf(".");
  if (dot <= 0) return null;
  const ts = Number(proof.slice(0, dot));
  if (!Number.isInteger(ts) || Math.abs(nowSeconds - ts) > MAX_SKEW_SECONDS) return null;
  return sameString(proof, await clientIpProof(secret, ip, ts)) ? ip : null;
}

export const clientIpFromProxy: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const ip = await verifiedClientIp(
    c.env.CLIENT_IP_PROOF_SECRET,
    c.req.header(CLIENT_IP_HEADER),
    c.req.header(CLIENT_IP_PROOF_HEADER),
    Math.floor(Date.now() / 1000),
  );
  if (ip) c.set("clientIp", ip);
  await next();
};
