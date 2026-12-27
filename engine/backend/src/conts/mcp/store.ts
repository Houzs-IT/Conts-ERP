// Conts only (Dream Crafter AI Connector, ported from the Carres engine's carres/mcp/store.ts): the connector's sign-in
// and its record of lookups. Tables: migrations-pg/0474_dream_crafter_ai_connector.sql (schema public, owned by
// scm_engine). Tokens and codes are kept as SHA-256 hashes only.
//
// An access token lives one hour, not Houzs's 24: each refresh asks Property OS again whether the person may still
// connect and what their Permissions chart opens (./recheck.ts), so a person switched off, moved to another role or
// whose AI Connector approval is withdrawn there loses this connector within the hour.
import type { Env } from "../../types";
import type { FeedbackStore } from "./wrong-answer";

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

/**
 * The AI apps this connector is for, by the host their OAuth callback is on (security review 12, 13 Dec 2026). What the
 * real clients register: Claude https://claude.ai/api/mcp/auth_callback and https://claude.com/api/mcp/auth_callback;
 * ChatGPT https://chatgpt.com/connector_platform_oauth_redirect (older ChatGPT connectors
 * https://chatgpt.com/aip/<id>/oauth/callback). Exact host only, no subdomains.
 */
const REDIRECT_APPS: ReadonlyArray<{ host: string; app: string }> = [
  { host: "claude.ai", app: "Claude" },
  { host: "claude.com", app: "Claude" },
  { host: "chatgpt.com", app: "ChatGPT" },
];

/** The AI app a redirect URI belongs to, or null when it is not one of REDIRECT_APPS (https, default port, no
 *  credentials, no fragment). */
export function redirectApp(u: string): string | null {
  try {
    const url = new URL(u);
    if (url.protocol !== "https:" || url.port || url.hash || url.username || url.password) return null;
    const h = url.hostname.toLowerCase();
    // Exact host only (independent review of 8cbe2dde, item 6), as the other systems' connectors do.
    return REDIRECT_APPS.find((a) => h === a.host)?.app ?? null;
  } catch {
    return null;
  }
}

/** What the consent screen calls a native app returning to this computer (it may call itself anything). */
export const LOOPBACK_APP = "Local app on your computer (e.g. Claude Code), unverified";

/**
 * Owner decision (13 Dec 2026): loopback redirects per RFC 8252, so Claude Code on a computer can connect. Exactly
 * http, host exactly "localhost" or "127.0.0.1", any port or none, any path; no [::1], no other 127.x, no other
 * name, no user info, no fragment.
 */
export function isLoopbackRedirect(u: string): boolean {
  if (/#/.test(u) || /^http:\/\/[^/]*@/i.test(u)) return false;
  try {
    const url = new URL(u);
    if (url.protocol !== "http:" || url.username || url.password || url.hash) return false;
    return url.hostname === "localhost" || url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

/** A redirect URI a client may register: Claude's or ChatGPT's own https hosts (REDIRECT_APPS), or loopback. */
export const validRedirectUri = (u: string): boolean => redirectApp(u) !== null || isLoopbackRedirect(u);

/** Registrations allowed per address and overall in one clock hour (security review 12). */
export const REGISTER_PER_IP = 10;
export const REGISTER_GLOBAL = 200;
export const REGISTER_WINDOW_MS = 60 * 60 * 1000;
export const REGISTER_TOO_MANY_HERE = "Too many app registrations from this address. Try again later.";
export const REGISTER_TOO_MANY = "Too many app registrations just now. Try again later.";
export const REGISTER_UNAVAILABLE = "App registration is not available just now. Try again later.";

/** The clock hour a registration is counted in (UTC). */
export const registerHour = (now: number): string => new Date(now).toISOString().slice(0, 13);

/** One counter row's conditional upsert: start the hour at 1, or add one while under `cap` (checked on the locked row,
 *  so parallel registrations queue on it). An older hour from a slow clock counts into the stored one. */
const bump = (rowSql: string, cap: string) => `INSERT INTO mcp_register_counts (bucket, hour, n) ${rowSql}
    ON CONFLICT (bucket) DO UPDATE SET
      n    = CASE WHEN excluded.hour > mcp_register_counts.hour THEN 1 ELSE mcp_register_counts.n + 1 END,
      hour = CASE WHEN excluded.hour > mcp_register_counts.hour THEN excluded.hour ELSE mcp_register_counts.hour END
    WHERE excluded.hour > mcp_register_counts.hour OR mcp_register_counts.n < ${cap}
    RETURNING n`;

/**
 * Read hardening (14 Dec 2026): check and register in ONE statement. The address's counter takes a place (under
 * REGISTER_PER_IP), then, only if it did, the overall counter (under REGISTER_GLOBAL), then, only if both did, the
 * client row is inserted. Each counter is a row in mcp_register_counts (migrations-pg/0477), so parallel registrations
 * cannot pass either limit together; before, the count of mcp_oauth_clients was read and the insert came after it.
 * When the address takes a place and the overall limit then refuses, that place stays taken (stricter, never looser).
 * Idempotent on client_id (review of #1712): the database layer retries a statement after a timeout, so a second run
 * with the same client_id finds the client the first run stored, takes no place and answers it as registered.
 */
export const REGISTER_SQL = `WITH prior AS (
  SELECT client_id FROM mcp_oauth_clients WHERE client_id = ?
), here AS (
  ${bump("SELECT ?, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM prior)", "?")}
), overall AS (
  ${bump("SELECT 'all', ?, 1 WHERE EXISTS (SELECT 1 FROM here)", "?")}
), made AS (
  INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris, created_at, registered_ip)
  SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM overall)
  ON CONFLICT (client_id) DO NOTHING
  RETURNING client_id
)
SELECT (SELECT n FROM here) AS here_n, (SELECT n FROM overall) AS overall_n,
  COALESCE((SELECT client_id FROM made), (SELECT client_id FROM prior)) AS client_id`;

export type Registered = { ok: true; client: McpClient } | { ok: false; status: 429 | 503; message: string };

/** Registers an AI app unless this address or everyone together is over the hour's limit. FAILS CLOSED: a statement
 *  the database cannot run refuses the registration. */
export async function registerClient(db: Db, name: string, redirectUris: string[], ip: string, now: number): Promise<Registered> {
  const clientId = `mcpc_${randomToken(18)}`;
  const clientName = (name || "AI app").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80) || "AI app";
  const addr = ip.slice(0, 64);
  const hour = registerHour(now);
  let r: Record<string, unknown> | null;
  try {
    r = await db
      .prepare(REGISTER_SQL)
      .bind(clientId, `ip:${addr}`, hour, REGISTER_PER_IP, hour, REGISTER_GLOBAL, clientId, clientName, JSON.stringify(redirectUris), new Date(now).toISOString(), addr || null)
      .first<Record<string, unknown>>();
  } catch (e) {
    console.error("[mcp] register failed, refused:", e instanceof Error ? e.message : String(e));
    return { ok: false, status: 503, message: REGISTER_UNAVAILABLE };
  }
  if (r && r.client_id) return { ok: true, client: { clientId, clientName, redirectUris } };
  if (!r || r.here_n === null || r.here_n === undefined) return { ok: false, status: 429, message: REGISTER_TOO_MANY_HERE };
  return { ok: false, status: 429, message: REGISTER_TOO_MANY };
}

/** A friendly app name for the Allow screen, from the registered client name. */
/**
 * What the consent screen calls the app (security review 12): the app its return address belongs to, never the name
 * it registered with, which anyone can set. The registered name is shown only as "unverified app name", with a
 * warning when it claims to be a different app (or the address is not one we know).
 */
export function appIdentity(clientName: string, redirectUri: string): { app: string; verified: boolean; unverifiedAppName: string; warning: string | null } {
  if (isLoopbackRedirect(redirectUri)) {
    return { app: LOOPBACK_APP, verified: false, unverifiedAppName: clientName, warning: "This app returns to a program on your own computer, and its name cannot be checked. Allow it only if you started this connection yourself just now (for example from Claude Code)." };
  }
  const app = redirectApp(redirectUri);
  const n = clientName.toLowerCase();
  const claims = n.includes("claude") ? "Claude" : n.includes("chatgpt") || n.includes("openai") ? "ChatGPT" : null;
  if (!app) {
    return { app: "An unknown app", verified: false, unverifiedAppName: clientName, warning: "This app's return address is not Claude's or ChatGPT's. Do not allow it unless IT told you to." };
  }
  const warning = claims && claims !== app ? `The app calls itself "${clientName}" but returns to ${app}. Allow it only if you started this from ${app}.` : null;
  return { app, verified: true, unverifiedAppName: clientName, warning };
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

export async function issueTokens(db: Db, userId: number, clientId: string, redirectUri: string | null = null): Promise<IssuedTokens> {
  const accessToken = MCP_TOKEN_PREFIX + randomToken(32);
  const refreshToken = MCP_REFRESH_PREFIX + randomToken(32);
  const tokenId = `mcpt_${randomToken(12)}`;
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO mcp_tokens (id, user_id, client_id, access_hash, access_expires_at, refresh_hash, refresh_expires_at, created_at, redirect_uri)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      redirectUri,
    )
    .run();
  return { accessToken, refreshToken, expiresIn: Math.floor(ACCESS_TTL_MS / 1000), tokenId };
}

/** The return address the person actually authorised this connection through (null for one made before 0476). */
export async function tokenRedirect(db: Db, tokenId: string): Promise<string | null> {
  const r = await db.prepare("SELECT redirect_uri FROM mcp_tokens WHERE id = ?").bind(tokenId).first<Record<string, unknown>>();
  return r && typeof r.redirect_uri === "string" && r.redirect_uri ? r.redirect_uri : null;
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

export type Connection = { id: string; clientName: string; redirectUri: string; connectedAt: string };

/** One person's AI apps that are still connected, newest first. */
export async function userConnections(db: Db, userId: number): Promise<Connection[]> {
  const r = await db
    .prepare(
      `SELECT t.id, c.client_name, t.redirect_uri, t.created_at
         FROM mcp_tokens t LEFT JOIN mcp_oauth_clients c ON c.client_id = t.client_id
        WHERE t.user_id = ? AND t.revoked_at IS NULL AND t.refresh_expires_at > ?
        ORDER BY t.created_at DESC`,
    )
    .bind(userId, new Date().toISOString())
    .all<Record<string, unknown>>();
  return r.results.map((row) => ({
    id: str(row, "id"), clientName: str(row, "client_name"), redirectUri: str(row, "redirect_uri"), connectedAt: str(row, "created_at"),
  }));
}

/** Disconnects one AI app of this person; false when it is not theirs or already gone. */
export async function revokeConnection(db: Db, userId: number, tokenId: string): Promise<boolean> {
  const r = await db
    .prepare("UPDATE mcp_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL RETURNING id")
    .bind(new Date().toISOString(), tokenId, userId)
    .first();
  return !!r;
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

export type CallLog = {
  tokenId: string; userId: number; clientId: string; tool: string; target: string; status: number; ok: boolean; note: string; ms: number;
  /** Phase 2 (migration 0537): the tool's own question / search text, redacted (./wrong-answer.ts redactQuestion); never a value. */
  questionRedacted?: string | null; metricIds?: string[] | null; errorClass?: string | null; clientVersion?: string | null;
};

/** One row per tool call: who, which app, which tool, what it looked at, the result. A failed write is only logged. */
export async function logCall(db: Db, c: CallLog): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO mcp_calls (id, token_id, user_id, client_id, tool, target, status, ok, note, ms, created_at,
           question_redacted, metric_ids, error_class, client_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, string_to_array(?::text, ','), ?, ?)`,
      )
      .bind(
        `mcpl_${randomToken(12)}`, c.tokenId, c.userId, c.clientId, c.tool, c.target.slice(0, 500), c.status, c.ok ? 1 : 0, c.note.slice(0, 300), c.ms, new Date().toISOString(),
        c.questionRedacted ? c.questionRedacted.slice(0, 300) : null,
        c.metricIds?.length ? c.metricIds.slice(0, 20).map((m) => m.replace(/,/g, "").slice(0, 80)).join(",") : null,
        c.errorClass ? c.errorClass.slice(0, 40) : null,
        c.clientVersion ? c.clientVersion.slice(0, 80) : null,
      )
      .run();
  } catch (e) {
    console.warn("[mcp] call log failed:", e instanceof Error ? e.message : String(e));
  }
}

// ── report_wrong_answer (phase 2, migration 0537; ./wrong-answer.ts) ──────────────────────────────────────────────

/** mcp_feedback for ./wrong-answer.ts: count in the last 24 hours, an earlier filed report, insert. */
export function feedbackStore(db: Db, now: () => number = Date.now): FeedbackStore {
  return {
    async countRecent(staffId) {
      const r = await db
        .prepare("SELECT count(*)::int AS n FROM mcp_feedback WHERE staff_id = ? AND created_at > ?")
        .bind(Number(staffId), new Date(now() - 24 * 3600_000).toISOString())
        .first<{ n: number }>();
      return Number(r?.n ?? 0);
    },
    async findFiled(key) {
      const r = await db
        .prepare("SELECT hub_ticket_code FROM mcp_feedback WHERE idempotency_key = ? AND hub_ticket_code IS NOT NULL ORDER BY created_at DESC LIMIT 1")
        .bind(key)
        .first<{ hub_ticket_code: string }>();
      return r ? { hubTicketCode: String(r.hub_ticket_code) } : null;
    },
    async insert(f) {
      await db
        .prepare(
          `INSERT INTO mcp_feedback (id, call_id, kind, metric_id, mcp_value, staff_value, staff_id, idempotency_key, hub_ticket_code, status, question_redacted, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(f.id, f.callId, f.kind, f.metricId, f.mcpValue, f.staffValue, Number(f.staffId), f.idempotencyKey, f.hubTicketCode, f.status, f.questionRedacted || null, new Date(now()).toISOString())
        .run();
    },
  };
}

/** The engine has no scheduled jobs (wrangler.toml), so the 180-day clear of question_redacted runs with the call log:
 *  at most once an hour per isolate, bounded. Only the text is cleared; every call row stays. Never throws. */
let lastClear = 0;
export const CLEAR_EVERY_MS = 3600_000;
export async function clearOldQuestions(db: Db, days: number, now = Date.now(), limit = 2000): Promise<number> {
  if (now - lastClear < CLEAR_EVERY_MS) return 0;
  lastClear = now;
  try {
    const r = await db
      .prepare(
        `UPDATE mcp_calls SET question_redacted = NULL WHERE id IN (
           SELECT id FROM mcp_calls WHERE question_redacted IS NOT NULL AND created_at < ? LIMIT ?) RETURNING id`,
      )
      .bind(new Date(now - days * 86_400_000).toISOString(), limit)
      .all();
    return r.results.length;
  } catch (e) {
    console.warn("[mcp] question clear failed:", e instanceof Error ? e.message : String(e));
    return 0;
  }
}
