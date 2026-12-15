// Conts only (Dream Crafter AI Connector): what Property OS says about the person, signed with the single sign-on
// secret both servers hold (conts/sso.ts).
//
// Owner rule (13 Dec 2026, every Houzs-group connector): the connector follows the signed-in employee's own
// permissions; what they cannot see in the system, it cannot give. The engine learns a person's Permissions chart
// levels only when Property OS signs them on, so the connector asks Property OS twice:
//   - at the Allow screen: Property OS signs a statement for that one request (purpose "mcp-consent"), carrying the
//     person's current levels (functions/api/supply-chain/mcp-consent.ts);
//   - at every token refresh (at most hourly, ./store.ts ACCESS_TTL_MS): the engine asks
//     functions/api/supply-chain/mcp-recheck.ts, which answers with a signed statement (purpose "mcp-recheck"): still
//     allowed, with the current levels, or not, with the reason. A person switched off, moved, or whose AI Connector
//     approval was withdrawn in Property OS stops here within the hour.
// A statement with a purpose never signs anyone in (conts/sso.ts).
import { parseContsAccess, type ContsAccess } from "../access";
import { verifyAssertion, type Assertion } from "../sso";

export const CONSENT_PURPOSE = "mcp-consent";
export const RECHECK_PURPOSE = "mcp-recheck";
export const RECHECK_AUDIENCE = "mcp-recheck";

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** `base64url(JSON).base64url(HMAC-SHA256)`, the same shape as Property OS's statements. */
export async function signStatement(secret: string, claims: Record<string, unknown>): Promise<string> {
  const enc = new TextEncoder();
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `${body}.${b64url(await crypto.subtle.sign("HMAC", key, enc.encode(body)))}`;
}

/** The Allow screen's statement: made for this one request, so it cannot answer another or sign anyone in. */
export async function verifyConsent(secret: string, token: string, requestId: string): Promise<Assertion | null> {
  const a = await verifyAssertion(secret, token);
  if (!a || a.purpose !== CONSENT_PURPOSE || a.request !== requestId) return null;
  return a;
}

export type Recheck =
  | { ok: true; statement: Assertion; access: ContsAccess }
  | { ok: false; refused: true; reason: string }
  | { ok: false; refused: false; reason: string };

/** Property OS's answer, checked: its signature, its purpose, that it is about this email, and what it allows. */
export async function readRecheckAnswer(secret: string, email: string, answer: unknown): Promise<Recheck> {
  const token = answer && typeof answer === "object" ? (answer as { assertion?: unknown }).assertion : undefined;
  const a = typeof token === "string" ? await verifyAssertion(secret, token) : null;
  if (!a || a.purpose !== RECHECK_PURPOSE || a.email.toLowerCase().trim() !== email.toLowerCase().trim()) {
    return { ok: false, refused: false, reason: "Property OS's answer could not be verified." };
  }
  if (a.allowed !== true) return { ok: false, refused: true, reason: typeof a.refusal === "string" && a.refusal ? a.refusal : "Property OS no longer lets this account connect." };
  const access = parseContsAccess(a.access);
  if (!access) return { ok: false, refused: true, reason: "Property OS did not say what this account may open." };
  return { ok: true, statement: a, access };
}

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** Asks Property OS, server to server, whether `email` may still use the connector and with which levels. An
 *  unreachable Property OS is `refused: false`: the caller keeps the connection as it is and the AI app retries. */
export async function recheckWithPropertyOs(env: { CONTS_SSO_SECRET?: string; PUBLIC_APP_URL?: string }, email: string, fetcher: Fetcher = fetch): Promise<Recheck> {
  const secret = env.CONTS_SSO_SECRET;
  const site = (env.PUBLIC_APP_URL ?? "").replace(/\/+$/, "");
  if (!secret || secret.length < 32 || !site) return { ok: false, refused: false, reason: "The AI connector is not set up on this environment." };
  const statement = await signStatement(secret, { aud: RECHECK_AUDIENCE, email, exp: Date.now() + 45_000 });
  let res: Response;
  try {
    res = await fetcher(`${site}/api/supply-chain/mcp-recheck`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ statement }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { ok: false, refused: false, reason: "Property OS could not be reached." };
  }
  if (!res.ok) return { ok: false, refused: false, reason: `Property OS answered HTTP ${res.status}.` };
  return readRecheckAnswer(secret, email, await res.json().catch(() => null));
}
