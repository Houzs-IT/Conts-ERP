// Conts only (Dream Crafter AI Connector, ported from the Carres engine's carres/mcp/store.ts): the connector's sign-in
// and its record of lookups. Tables: migrations-pg/0474_dream_crafter_ai_connector.sql (schema public, owned by
// scm_engine). Tokens and codes are kept as SHA-256 hashes only.
//
// An access token lives one hour, not Houzs's 24: each refresh asks Property OS again whether the person may still
// connect and what their Permissions chart opens (./recheck.ts), so a person switched off, moved to another role or
// whose AI Connector approval is withdrawn there loses this connector within the hour.
import type { Env } from "../../types";

type Db = Env["DB"];

export const MCP_TOKEN_PREFIX = "dcmcp_";
export const MCP_REFRESH_PREFIX = "dcmcpr_";
export const ACCESS_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const CODE_TTL_MS = 10 * 60 * 1000;

export function randomToken(bytes = 32): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** PKCE S256: BASE64URL(SHA256(verifier)) === challenge. */
export async function pkceS256(verifier: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** RFC 7636: 43-128 characters of [A-Z a-z 0-9 - . _ ~]. */
export const validVerifier = (v: string): boolean => /^[A-Za-z0-9._~-]{43,128}$/.test(v);

const str = (r: Record<string, unknown>, ...keys: string[]): string => {
  for (const k of keys) {
    const v = r[k];
    if (v !== undefined && v !== null) return String(v);
  }
  return "";
};

export type McpClient = { clientId: string; clientName: string; redirectUris: string[] };

export async function getClient(db: Db, clientId: string): Promise<McpClient | null> {
  const r = await db.prepare("SELECT client_id, client_name, redirect_uris FROM mcp_oauth_clients WHERE client_id = ?").bind(clientId).first<Record<string, unknown>>();
  if (!r) return null;
  let uris: string[] = [];
  try {
    uris = JSON.parse(str(r, "redirect_uris")) as string[];
  } catch {
    uris = [];
  }
  return { clientId: str(r, "client_id"), clientName: str(r, "client_name") || "AI app", redirectUris: uris };
}

/** A redirect URI a client may register: https anywhere, http only for loopback; no fragment, no credentials. */
export function validRedirectUri(u: string): boolean {
  try {
    const url = new URL(u);
    if (url.hash || url.username || url.password) return false;
    if (url.protocol === "https:") return true;
    if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return true;
    return false;
  } catch {
    return false;
  }
}

export async function registerClient(db: Db, name: string, redirectUris: string[]): Promise<McpClient> {
  const clientId = `mcpc_${randomToken(18)}`;
  const clientName = (name || "AI app").slice(0, 80);
  await db
    .prepare("INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, ?, ?, ?)")
    .bind(clientId, clientName, JSON.stringify(redirectUris), new Date().toISOString())
    .run();
  return { clientId, clientName, redirectUris };
}

/** A friendly app name for the Allow screen, from the registered client name. */
export function appLabel(clientName: string): string {
  const n = clientName.toLowerCase();
  if (n.includes("claude")) return "Claude";
  if (n.includes("chatgpt") || n.includes("openai")) return "ChatGPT";
  if (n.includes("gemini") || n.includes("google")) return "Gemini";
  return clientName || "AI app";
}

export type AuthRequest = { id: string; clientId: string; redirectUri: string; state: string; codeChallenge: string };

export async function createAuthRequest(db: Db, a: Omit<AuthRequest, "id">): Promise<string> {
  const id = `mcpa_${randomToken(18)}`;
  await db
    .prepare("INSERT INTO mcp_auth_requests (id, client_id, redirect_uri, state, code_challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, a.clientId, a.redirectUri, a.state, a.codeChallenge, new Date(Date.now() + CODE_TTL_MS).toISOString())
    .run();
  return id;
}

const authRequestOf = (r: Record<string, unknown>): AuthRequest => ({
  id: str(r, "id"),
  clientId: str(r, "client_id"),
  redirectUri: str(r, "redirect_uri"),
  state: str(r, "state"),
  codeChallenge: str(r, "code_challenge"),
});

export async function getAuthRequest(db: Db, id: string): Promise<AuthRequest | null> {
  const r = await db
    .prepare("SELECT id, client_id, redirect_uri, state, code_challenge FROM mcp_auth_requests WHERE id = ? AND expires_at > ?")
    .bind(id, new Date().toISOString())
    .first<Record<string, unknown>>();
  return r ? authRequestOf(r) : null;
}

/** Single use: whoever deletes the row owns the decision. */
export async function takeAuthRequest(db: Db, id: string): Promise<AuthRequest | null> {
  const r = await db
    .prepare("DELETE FROM mcp_auth_requests WHERE id = ? AND expires_at > ? RETURNING id, client_id, redirect_uri, state, code_challenge")
    .bind(id, new Date().toISOString())
    .first<Record<string, unknown>>();
  return r ? authRequestOf(r) : null;
}

export async function createCode(db: Db, a: { clientId: string; userId: number; redirectUri: string; codeChallenge: string }): Promise<string> {
  const code = randomToken(32);
  await db
    .prepare(
      `INSERT INTO mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, expires_at, used)
       VALUES (?, ?, ?, ?, ?, ?, 0)`,
    )
    .bind(await sha256Hex(code), a.clientId, a.userId, a.redirectUri, a.codeChallenge, new Date(Date.now() + CODE_TTL_MS).toISOString())
    .run();
  return code;
}

/** Single use: the UPDATE claims the code; a replay finds used = 1 and fails. */
export async function consumeCode(db: Db, code: string): Promise<{ clientId: string; userId: number; redirectUri: string; codeChallenge: string } | null> {
  const r = await db
    .prepare(
      `UPDATE mcp_oauth_codes SET used = 1
        WHERE code_hash = ? AND used = 0 AND expires_at > ?
        RETURNING client_id, user_id, redirect_uri, code_challenge`,
    )
    .bind(await sha256Hex(code), new Date().toISOString())
    .first<Record<string, unknown>>();
  if (!r) return null;
  return { clientId: str(r, "client_id"), userId: Number(str(r, "user_id")), redirectUri: str(r, "redirect_uri"), codeChallenge: str(r, "code_challenge") };
}

export type IssuedTokens = { accessToken: string; refreshToken: string; expiresIn: number; tokenId: string };

export async function issueTokens(db: Db, userId: number, clientId: string): Promise<IssuedTokens> {
  const accessToken = MCP_TOKEN_PREFIX + randomToken(32);
  const refreshToken = MCP_REFRESH_PREFIX + randomToken(32);
  const tokenId = `mcpt_${randomToken(12)}`;
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO mcp_tokens (id, user_id, client_id, access_hash, access_expires_at, refresh_hash, refresh_expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      tokenId,
      userId,
      clientId,
      await sha256Hex(accessToken),
      new Date(now + ACCESS_TTL_MS).toISOString(),
      await sha256Hex(refreshToken),
      new Date(now + REFRESH_TTL_MS).toISOString(),
      new Date(now).toISOString(),
    )
    .run();
  return { accessToken, refreshToken, expiresIn: Math.floor(ACCESS_TTL_MS / 1000), tokenId };
}

/** Who a live refresh token belongs to, without using it up: read before the Property OS re-check, so a refusal or an
 *  unreachable Property OS leaves the token as it was. */
export async function refreshOwner(db: Db, refreshToken: string, clientId: string): Promise<{ tokenId: string; userId: number } | null> {
  if (!refreshToken.startsWith(MCP_REFRESH_PREFIX)) return null;
  const r = await db
    .prepare("SELECT id, user_id, client_id FROM mcp_tokens WHERE refresh_hash = ? AND revoked_at IS NULL AND refresh_expires_at > ?")
    .bind(await sha256Hex(refreshToken), new Date().toISOString())
    .first<Record<string, unknown>>();
  if (!r || str(r, "client_id") !== clientId) return null;
  return { tokenId: str(r, "id"), userId: Number(str(r, "user_id")) };
}

/** Ends every connection of one person: Property OS no longer lets them connect. */
export async function revokeUserTokens(db: Db, userId: number): Promise<void> {
  await db.prepare("UPDATE mcp_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").bind(new Date().toISOString(), userId).run();
}

/** Rotate: the old refresh token stops working the moment a new pair is issued. */
export async function refreshTokens(db: Db, refreshToken: string, clientId: string): Promise<(IssuedTokens & { userId: number }) | null> {
  if (!refreshToken.startsWith(MCP_REFRESH_PREFIX)) return null;
  const h = await sha256Hex(refreshToken);
  const r = await db
    .prepare("SELECT id, user_id, client_id FROM mcp_tokens WHERE refresh_hash = ? AND revoked_at IS NULL AND refresh_expires_at > ?")
    .bind(h, new Date().toISOString())
    .first<Record<string, unknown>>();
  if (!r || str(r, "client_id") !== clientId) return null;
  const accessToken = MCP_TOKEN_PREFIX + randomToken(32);
  const newRefresh = MCP_REFRESH_PREFIX + randomToken(32);
  const now = Date.now();
  const upd = await db
    .prepare(
      `UPDATE mcp_tokens SET access_hash = ?, access_expires_at = ?, refresh_hash = ?, refresh_expires_at = ?
        WHERE id = ? AND refresh_hash = ? AND revoked_at IS NULL
        RETURNING id`,
    )
    .bind(await sha256Hex(accessToken), new Date(now + ACCESS_TTL_MS).toISOString(), await sha256Hex(newRefresh), new Date(now + REFRESH_TTL_MS).toISOString(), str(r, "id"), h)
    .first();
  if (!upd) return null;
  return { accessToken, refreshToken: newRefresh, expiresIn: Math.floor(ACCESS_TTL_MS / 1000), tokenId: str(r, "id"), userId: Number(str(r, "user_id")) };
}

export type McpTokenRow = { tokenId: string; userId: number; clientId: string };

/** The token row behind an access token (unknown / expired / revoked -> null). The person is re-checked by the caller. */
export async function resolveAccessToken(db: Db, token: string): Promise<McpTokenRow | null> {
  if (!token.startsWith(MCP_TOKEN_PREFIX)) return null;
  const r = await db
    .prepare(
      `SELECT id, user_id, client_id, last_used_at FROM mcp_tokens
        WHERE access_hash = ? AND revoked_at IS NULL AND access_expires_at > ?
        LIMIT 1`,
    )
    .bind(await sha256Hex(token), new Date().toISOString())
    .first<Record<string, unknown>>();
  if (!r) return null;
  const row: McpTokenRow = { tokenId: str(r, "id"), userId: Number(str(r, "user_id")), clientId: str(r, "client_id") };
  const last = str(r, "last_used_at");
  if (!last || Date.now() - Date.parse(last) > 60_000) {
    try {
      await db.prepare("UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?").bind(new Date().toISOString(), row.tokenId).run();
    } catch (e) {
      console.warn("[mcp] last_used_at not written:", e instanceof Error ? e.message : String(e));
    }
  }
  return row;
}

export type CallLog = { tokenId: string; userId: number; clientId: string; tool: string; target: string; status: number; ok: boolean; note: string; ms: number };

/** One row per tool call: who, which app, which tool, what it looked at, the result. A failed write is only logged. */
export async function logCall(db: Db, c: CallLog): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO mcp_calls (id, token_id, user_id, client_id, tool, target, status, ok, note, ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(`mcpl_${randomToken(12)}`, c.tokenId, c.userId, c.clientId, c.tool, c.target.slice(0, 500), c.status, c.ok ? 1 : 0, c.note.slice(0, 300), c.ms, new Date().toISOString())
      .run();
  } catch (e) {
    console.warn("[mcp] call log failed:", e instanceof Error ? e.message : String(e));
  }
}
