// Same-origin API proxy — forwards /api/* to the backend Worker.
//
// Why this exists (2026-07-09):
//   The frontend used to call the Worker directly at its *.workers.dev
//   origin. Some Malaysian mobile carriers intermittently block or fail to
//   resolve *.workers.dev, which surfaced as field staff (drivers) getting
//   "Network error — the server took too long to respond" on the login
//   screen while the Worker was perfectly healthy. Routing API calls
//   through the app's own origin (erp.houzscentury.com) sidesteps that
//   entirely — the phone only ever talks to one domain, and the Pages→
//   Worker hop happens inside Cloudflare's network.
//
//   A Worker custom domain (api.houzscentury.com) would also solve this,
//   but houzscentury.com's DNS zone is not hosted in this Cloudflare
//   account, so custom domains can't attach (wrangler error 10082 — and
//   note: putting `routes` in wrangler.toml implicitly DISABLES the
//   workers.dev endpoint, which briefly took prod down on 2026-07-09;
//   don't retry that without onboarding the zone first).
//
// Routing precedence: this /api/[[path]].ts is more specific than the root
// [[path]].ts SPA catch-all, so API requests land here first. The service
// worker deliberately does not intercept /api/* (see public/sw.js).
//
// The workers.dev URL keeps serving as before — older cached bundles that
// still call it directly continue to work.

interface PagesContext {
  request: Request;
  env: { API_ORIGIN?: string; CLIENT_IP_PROOF_SECRET?: string };
}

// The person's address (DC-03). The Worker sees this proxy's address, the same for everyone, so with
// CLIENT_IP_PROOF_SECRET set (the same value on the Worker) the proxy passes the person's CF-Connecting-IP with an HMAC
// over it and the time; the Worker takes it only when that checks out (backend/src/middleware/clientIpProof.ts). Both
// headers are always removed from the person's own request first, so a caller can never supply them.
const CLIENT_IP_HEADER = "X-Client-Ip";
const CLIENT_IP_PROOF_HEADER = "X-Client-Ip-Proof";

function b64url(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function clientIpProof(secret: string, ip: string, nowSeconds: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${nowSeconds}.${ip}`));
  return `${nowSeconds}.${b64url(sig)}`;
}

export async function upstreamHeaders(request: Request, secret: string | undefined, nowSeconds: number): Promise<Headers> {
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  headers.delete(CLIENT_IP_PROOF_HEADER);
  const ip = request.headers.get("CF-Connecting-IP");
  if (secret && ip) {
    headers.set(CLIENT_IP_HEADER, ip);
    headers.set(CLIENT_IP_PROOF_HEADER, await clientIpProof(secret, ip, nowSeconds));
  }
  return headers;
}

const DEFAULT_API_ORIGIN = "https://conts-scm-engine.invalid";

export const onRequest = async ({ request, env }: PagesContext): Promise<Response> => {
  const url = new URL(request.url);
  // API_ORIGIN Pages env var overrides the target (e.g. point a preview
  // project at the staging Worker) — unset means production.
  const origin = env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const upstream = `${origin}${url.pathname}${url.search}`;
  // Forward the request (method, headers, streamed body), with the address headers above. fetch() sets the Host header
  // from the upstream URL. Responses stream back.
  const headers = await upstreamHeaders(request, env.CLIENT_IP_PROOF_SECRET, Math.floor(Date.now() / 1000));
  return fetch(upstream, new Request(request, { headers }));
};
