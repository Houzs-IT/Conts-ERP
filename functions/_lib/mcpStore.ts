/**
 * AI Connector storage (migration 0378_mcp_connector.sql): who may connect, the AI apps registered with OAuth, the
 * pending "Allow?" screens, one-time codes, tokens and the log of every lookup. Tokens and codes are stored as SHA-256
 * hashes only; the values themselves leave the server once, in the OAuth reply.
 *
 * Owner, 25 Nov 2026: every company system gets the AI Connector Hookka and Houzs have. Staff connect Claude or
 * ChatGPT with their own login, read-only, seeing only what that login sees; management approves each person, sees
 * every lookup and can disconnect anyone.
 *
 * Migrations are applied by hand here (Apply migrations to production), so until 0378 is in, mcpReady() is false and
 * every connector endpoint says so instead of failing; nothing else in the app reads these tables.
 */
import { type Env, all, one, run, nowIso, transaction } from './db';
import { hasColumn } from './auth';
import { ACTIONS_SETTING_KEY, ACTION_KINDS, ACTION_TTL_MS, PENDING_SQL, type ActionKind } from './mcpActions';
import { APPROVAL_TTL_MS, DAILY_LIMITS, HIGH_SWITCH_KEY, SWITCH_KEYS, WRITE_MODULES, moduleSwitchKey, type WriteModule } from './mcpCatalog';
import { WRITE_ACTIONS, writeSettingKey, type WriteAction } from './mcpWrite';
import { RATE_COUNT_SQL, RATE_LIMITED_STATUS, RATE_SQL, limitVerdict } from './mcpMore';
import type { FeedbackStore } from './mcpWrongAnswer';

export const MCP_TOKEN_PREFIX = 'ctmcp_';
export const MCP_REFRESH_PREFIX = 'ctmcpr_';
export const ACCESS_TTL_MS = 24 * 3600_000;
export const REFRESH_TTL_MS = 90 * 24 * 3600_000;
export const CODE_TTL_MS = 10 * 60_000;
/** The leak check's own client: its tokens are short-lived, revoked when the check ends, and left off the lists. */
export const LEAK_CLIENT_ID = 'mcpc_leak_check';

/** Whether migration 0378 has been applied (remembered by hasColumn; a missing table is looked for again after a minute). */
export const mcpReady = (env: Env) => hasColumn(env, 'mcp_calls', 'id');

/** The AI Connector admins: management (the owner's own department kind, Full everywhere in access.ts). */
export const isMcpAdmin = (who: { role: string }) => who.role === 'management';
/** Desk accounts only: owners, cleaners, technicians and Renovation staff have their own apps and no desk API. */
export const isDeskRole = (role: string) => !['owner', 'housekeeper', 'technician', 'renovator'].includes(role);

export function randomToken(bytes = 32): string {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}

const later = (ms: number) => new Date(Date.now() + ms).toISOString();

/* ---------- who may connect ---------- */

/** Admins always may; anyone else needs an approval (mcp_access). */
export async function hasMcpAccess(env: Env, user: { id: string; role: string }): Promise<boolean> {
  if (isMcpAdmin(user)) return true;
  return !!(await one(env, 'SELECT user_id FROM mcp_access WHERE user_id = ?', user.id));
}

/* ---------- AI apps (OAuth dynamic client registration) ---------- */

export interface McpClient { clientId: string; clientName: string; redirectUris: string[] }

export async function getClient(env: Env, clientId: string): Promise<McpClient | null> {
  const r = await one<{ client_id: string; client_name: string | null; redirect_uris: string }>(env,
    'SELECT client_id, client_name, redirect_uris FROM mcp_oauth_clients WHERE client_id = ?', clientId);
  if (!r) return null;
  let uris: string[] = [];
  try { const parsed = JSON.parse(r.redirect_uris); if (Array.isArray(parsed)) uris = parsed.map(String); } catch { uris = []; }
  return { clientId: r.client_id, clientName: r.client_name || 'AI app', redirectUris: uris };
}

/** Registrations in the last hour: from one address (its hash, migration 0475) and in all. Null when they cannot be
 *  counted (the register endpoint then refuses: fail closed). Before 0475 only the overall count is kept. */
export async function registrationCounts(env: Env, ipHash: string): Promise<{ ip: number; all: number } | null> {
  try {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const withIp = await changeReady(env);
    const r = await one<{ ip: number; n: number }>(env,
      `SELECT ${withIp ? 'COUNT(*) FILTER (WHERE registered_ip_hash = ?)' : '0'} AS ip, COUNT(*) AS n FROM mcp_oauth_clients WHERE created_at > ?`,
      ...(withIp ? [ipHash] : []), since);
    return { ip: Number(r?.ip ?? 0), all: Number(r?.n ?? 0) };
  } catch (e) {
    console.error('AI Connector registration count failed', e);
    return null;
  }
}

export async function registerClient(env: Env, name: string, redirectUris: string[], ipHash = ''): Promise<McpClient> {
  const clientId = `mcpc_${randomToken(18)}`;
  const clientName = (name || 'AI app').slice(0, 80);
  if (ipHash && await changeReady(env)) {
    await run(env, 'INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris, created_at, registered_ip_hash) VALUES (?, ?, ?, ?, ?)',
      clientId, clientName, JSON.stringify(redirectUris), nowIso(), ipHash);
  } else {
    await run(env, 'INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, ?, ?, ?)',
      clientId, clientName, JSON.stringify(redirectUris), nowIso());
  }
  return { clientId, clientName, redirectUris };
}

/* ---------- pending "Allow?" screens ---------- */

export interface AuthRequest { id: string; clientId: string; redirectUri: string; state: string; codeChallenge: string }
type AuthRow = { id: string; client_id: string; redirect_uri: string; state: string | null; code_challenge: string };
const authOf = (r: AuthRow): AuthRequest => ({ id: r.id, clientId: r.client_id, redirectUri: r.redirect_uri, state: r.state ?? '', codeChallenge: r.code_challenge });

export async function createAuthRequest(env: Env, a: Omit<AuthRequest, 'id'>): Promise<string> {
  const id = `mcpa_${randomToken(18)}`;
  // Old screens nobody answered go when a new one is made, so the table stays small.
  await run(env, 'DELETE FROM mcp_auth_requests WHERE expires_at < ?', nowIso());
  await run(env, 'INSERT INTO mcp_auth_requests (id, client_id, redirect_uri, state, code_challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    id, a.clientId, a.redirectUri, a.state.slice(0, 500), a.codeChallenge, later(CODE_TTL_MS));
  return id;
}

export async function getAuthRequest(env: Env, id: string): Promise<AuthRequest | null> {
  const r = await one<AuthRow>(env, 'SELECT id, client_id, redirect_uri, state, code_challenge FROM mcp_auth_requests WHERE id = ? AND expires_at > ?', id, nowIso());
  return r ? authOf(r) : null;
}

/** Single use: whoever deletes the row owns the decision. */
export async function takeAuthRequest(env: Env, id: string): Promise<AuthRequest | null> {
  const r = await one<AuthRow>(env, 'DELETE FROM mcp_auth_requests WHERE id = ? AND expires_at > ? RETURNING id, client_id, redirect_uri, state, code_challenge', id, nowIso());
  return r ? authOf(r) : null;
}

/* ---------- one-time authorization codes ---------- */

export async function createCode(env: Env, a: { clientId: string; userId: string; redirectUri: string; codeChallenge: string }): Promise<string> {
  const code = randomToken(32);
  await run(env, 'DELETE FROM mcp_oauth_codes WHERE expires_at < ?', nowIso());
  await run(env, `INSERT INTO mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, expires_at, used)
    VALUES (?, ?, ?, ?, ?, ?, 0)`, await sha256Hex(code), a.clientId, a.userId, a.redirectUri, a.codeChallenge, later(CODE_TTL_MS));
  return code;
}

/** Single use: the UPDATE claims the code; a replay finds used = 1 and fails. */
export async function consumeCode(env: Env, code: string): Promise<{ clientId: string; userId: string; redirectUri: string; codeChallenge: string } | null> {
  const r = await one<{ client_id: string; user_id: string; redirect_uri: string; code_challenge: string }>(env,
    `UPDATE mcp_oauth_codes SET used = 1 WHERE code_hash = ? AND used = 0 AND expires_at > ?
     RETURNING client_id, user_id, redirect_uri, code_challenge`, await sha256Hex(code), nowIso());
  return r ? { clientId: r.client_id, userId: r.user_id, redirectUri: r.redirect_uri, codeChallenge: r.code_challenge } : null;
}

/* ---------- tokens ---------- */

export interface IssuedTokens { accessToken: string; refreshToken: string; expiresIn: number; tokenId: string }

/** Whether migration 0475 added mcp_tokens.redirect_uri (the return address a sign-in used). */
export const tokenRedirectReady = (env: Env) => hasColumn(env, 'mcp_tokens', 'redirect_uri');
/** The SQL for a token's used return address: the column once 0475 is applied, else NULL. `t` is the token alias. */
export const tokenRedirectSql = async (env: Env, t = 't') => ((await tokenRedirectReady(env)) ? `${t}.redirect_uri` : 'NULL');

export async function issueTokens(env: Env, userId: string, clientId: string, accessTtlMs = ACCESS_TTL_MS, redirectUri: string | null = null): Promise<IssuedTokens> {
  const accessToken = MCP_TOKEN_PREFIX + randomToken(32);
  const refreshToken = MCP_REFRESH_PREFIX + randomToken(32);
  const tokenId = `mcpt_${randomToken(12)}`;
  const withRedirect = redirectUri !== null && await tokenRedirectReady(env);
  await run(env, `INSERT INTO mcp_tokens (id, user_id, client_id, access_hash, access_expires_at, refresh_hash, refresh_expires_at, created_at${withRedirect ? ', redirect_uri' : ''})
    VALUES (?, ?, ?, ?, ?, ?, ?, ?${withRedirect ? ', ?' : ''})`,
  tokenId, userId, clientId, await sha256Hex(accessToken), later(accessTtlMs), await sha256Hex(refreshToken), later(REFRESH_TTL_MS), nowIso(), ...(withRedirect ? [redirectUri] : []));
  return { accessToken, refreshToken, expiresIn: Math.floor(accessTtlMs / 1000), tokenId };
}

/** Rotates: the old refresh token stops working the moment the new pair is issued. */
export async function refreshTokens(env: Env, refreshToken: string, clientId: string): Promise<(IssuedTokens & { userId: string }) | null> {
  if (!refreshToken.startsWith(MCP_REFRESH_PREFIX)) return null;
  const h = await sha256Hex(refreshToken);
  const accessToken = MCP_TOKEN_PREFIX + randomToken(32);
  const newRefresh = MCP_REFRESH_PREFIX + randomToken(32);
  const r = await one<{ id: string; user_id: string }>(env,
    `UPDATE mcp_tokens SET access_hash = ?, access_expires_at = ?, refresh_hash = ?, refresh_expires_at = ?
      WHERE refresh_hash = ? AND client_id = ? AND revoked_at IS NULL AND refresh_expires_at > ?
      RETURNING id, user_id`,
    await sha256Hex(accessToken), later(ACCESS_TTL_MS), await sha256Hex(newRefresh), later(REFRESH_TTL_MS), h, clientId, nowIso());
  if (!r) return null;
  return { accessToken, refreshToken: newRefresh, expiresIn: Math.floor(ACCESS_TTL_MS / 1000), tokenId: r.id, userId: r.user_id };
}

/** The person behind an access token, when the token is live and the person may still use the connector: active,
 *  a desk account, and an admin or approved. One query. Null for anything else, including a database without 0378. */
export interface McpIdentity {
  tokenId: string; clientId: string; user: { id: string; email: string; fullName: string; role: string };
  /** With `withCounts`: the person's tool calls in the last minute / 24 hours, read in the same query (rate limit). */
  recent?: { minute: number; day: number };
}
export async function resolveAccessToken(env: Env, token: string, withCounts = false): Promise<McpIdentity | null> {
  if (!token.startsWith(MCP_TOKEN_PREFIX) || token.length > 200) return null;
  try {
    if (!(await mcpReady(env))) return null;
    const now = Date.now();
    // The rate limit's counts ride along in the door's one query (round 3, speed): no second round trip per call.
    const counts = withCounts ? `, (${RATE_COUNT_SQL('u.id')}) AS minute, (${RATE_COUNT_SQL('u.id')}) AS day` : '';
    const r = await one<{ id: string; client_id: string; last_used_at: string | null; user_id: string; email: string; full_name: string; role: string; is_active: number; approved: boolean; minute?: number; day?: number }>(env,
      `SELECT t.id, t.client_id, t.last_used_at, u.id AS user_id, u.email, u.full_name, u.role, u.is_active,
              EXISTS (SELECT 1 FROM mcp_access a WHERE a.user_id = u.id) AS approved${counts}
         FROM mcp_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.access_hash = ? AND t.revoked_at IS NULL AND t.access_expires_at > ?`,
    ...(withCounts ? [new Date(now - 60_000).toISOString(), new Date(now - 24 * 3600_000).toISOString()] : []), await sha256Hex(token), nowIso());
    if (!r || Number(r.is_active) !== 1 || !isDeskRole(r.role)) return null;
    if (!isMcpAdmin(r) && !r.approved) return null;
    // When it was last used, for the admin page: written at most once a minute per token.
    if (!r.last_used_at || Date.now() - Date.parse(r.last_used_at) > 60_000) {
      await run(env, 'UPDATE mcp_tokens SET last_used_at = ? WHERE id = ?', nowIso(), r.id).catch(() => { /* cosmetic */ });
    }
    return {
      tokenId: r.id, clientId: r.client_id, user: { id: r.user_id, email: r.email, fullName: r.full_name, role: r.role },
      ...(withCounts ? { recent: { minute: Number(r.minute ?? 0), day: Number(r.day ?? 0) } } : {}),
    };
  } catch (e) {
    console.error('AI Connector token check failed', e);
    return null;
  }
}

/** Revokes one token; `userId` limits it to that person's own (null: an admin, any token). Returns how many. */
export async function revokeToken(env: Env, tokenId: string, userId: string | null): Promise<number> {
  const rows = await all(env, `UPDATE mcp_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL ${userId === null ? '' : 'AND user_id = ?'} RETURNING id`,
    nowIso(), tokenId, ...(userId === null ? [] : [userId]));
  return rows.length;
}

export async function revokeUserTokens(env: Env, userId: string): Promise<number> {
  return (await all(env, 'UPDATE mcp_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL RETURNING id', nowIso(), userId)).length;
}

/* ---------- the lookup log ---------- */

export interface CallLog {
  tokenId: string; userId: string; clientId: string; tool: string; target: string; status: number; ok: boolean; note: string; ms: number;
  /** Phase 2 (migration 0536): the tool's own question / search text, redacted (mcpWrongAnswer.ts redactQuestion); never a value. */
  questionRedacted?: string | null; metricIds?: string[] | null; errorClass?: string | null; clientVersion?: string | null;
}

/** Whether migration 0536 added the call log's phase 2 fields (until it is applied the log is written as before). */
export const callFieldsReady = (env: Env) => hasColumn(env, 'mcp_calls', 'question_redacted');

/** The phase 2 fields as SQL parameters: question (<= 300), metric ids joined for string_to_array, error class, client. */
const extraFields = (c: CallLog): (string | null)[] => [
  c.questionRedacted ? c.questionRedacted.slice(0, 300) : null,
  c.metricIds?.length ? c.metricIds.slice(0, 20).map(m => m.replace(/,/g, '').slice(0, 80)).join(',') : null,
  c.errorClass ? c.errorClass.slice(0, 40) : null,
  c.clientVersion ? c.clientVersion.slice(0, 80) : null,
];

/** The rate limit counted and the call logged in ONE locked step (independent review of 4ec5f9a7, nit): under a
 *  transaction lock on the person, count their calls in the last minute and day, and write this call's row at once
 *  (status 0 = running, or the rate-limited status when over), so parallel calls cannot all pass on the same count.
 *  `over` is the refusal text or null; `logId` is the row logCall finishes. Throws when the count cannot be made. */
export async function reserveCall(env: Env, c: Pick<CallLog, 'tokenId' | 'userId' | 'clientId' | 'tool'>, now = Date.now()): Promise<{ over: string | null; logId: string }> {
  return transaction(env, async tx => {
    await one(tx, 'SELECT 1 AS x FROM (SELECT pg_advisory_xact_lock(hashtext(?::text))) l', `mcp-rate:${c.userId}`);
    const r = await one<{ minute: number; day: number }>(tx, RATE_SQL, new Date(now - 60_000).toISOString(), c.userId, new Date(now - 24 * 3600_000).toISOString());
    const over = limitVerdict({ minute: Number(r?.minute ?? 0), day: Number(r?.day ?? 0) });
    const logId = `mcpl_${randomToken(12)}`;
    await run(tx, `INSERT INTO mcp_calls (id, token_id, user_id, client_id, tool, target, status, ok, note, ms, created_at) VALUES (?, ?, ?, ?, ?, '', ?, 0, '', 0, ?)`,
      logId, c.tokenId, c.userId, c.clientId, c.tool.slice(0, 60), over ? RATE_LIMITED_STATUS : 0, new Date(now).toISOString());
    return { over, logId };
  });
}

/** One row per tool call (`logId`: finishes the row reserveCall wrote). Never throws: a failed log line must not fail the answer. */
export async function logCall(env: Env, c: CallLog & { logId?: string | null }): Promise<void> {
  try {
    const extra = await callFieldsReady(env).catch(() => false);
    if (c.logId) {
      if (extra) {
        await run(env, `UPDATE mcp_calls SET target = ?, status = ?, ok = ?, note = ?, ms = ?,
            question_redacted = ?, metric_ids = string_to_array(?::text, ','), error_class = ?, client_version = ? WHERE id = ?`,
        c.target.slice(0, 500), c.status, c.ok ? 1 : 0, c.note.slice(0, 300), c.ms, ...extraFields(c), c.logId);
        return;
      }
      await run(env, 'UPDATE mcp_calls SET target = ?, status = ?, ok = ?, note = ?, ms = ? WHERE id = ?',
        c.target.slice(0, 500), c.status, c.ok ? 1 : 0, c.note.slice(0, 300), c.ms, c.logId);
      return;
    }
    if (extra) {
      await run(env, `INSERT INTO mcp_calls (id, token_id, user_id, client_id, tool, target, status, ok, note, ms, created_at,
          question_redacted, metric_ids, error_class, client_version)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, string_to_array(?::text, ','), ?, ?)`,
      `mcpl_${randomToken(12)}`, c.tokenId, c.userId, c.clientId, c.tool.slice(0, 60), c.target.slice(0, 500), c.status, c.ok ? 1 : 0, c.note.slice(0, 300), c.ms, nowIso(), ...extraFields(c));
      return;
    }
    await run(env, `INSERT INTO mcp_calls (id, token_id, user_id, client_id, tool, target, status, ok, note, ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    `mcpl_${randomToken(12)}`, c.tokenId, c.userId, c.clientId, c.tool.slice(0, 60), c.target.slice(0, 500), c.status, c.ok ? 1 : 0, c.note.slice(0, 300), c.ms, nowIso());
  } catch (e) {
    console.error('AI Connector call log failed', e);
  }
}

/* ---------- report_wrong_answer (phase 2, migration 0536; functions/_lib/mcpWrongAnswer.ts) ---------- */

/** Whether migration 0536 (mcp_feedback) has been applied. */
export const feedbackReady = (env: Env) => hasColumn(env, 'mcp_feedback', 'id');

/** mcp_feedback for mcpWrongAnswer.ts: count, an earlier filed report, insert. */
export function feedbackStore(env: Env, now = () => Date.now()): FeedbackStore {
  return {
    async countRecent(staffId) {
      const r = await one<{ n: number }>(env, 'SELECT count(*)::int AS n FROM mcp_feedback WHERE staff_id = ? AND created_at > ?', staffId, new Date(now() - 24 * 3600_000).toISOString());
      return Number(r?.n ?? 0);
    },
    async findFiled(key) {
      const r = await one<{ hub_ticket_code: string }>(env,
        'SELECT hub_ticket_code FROM mcp_feedback WHERE idempotency_key = ? AND hub_ticket_code IS NOT NULL ORDER BY created_at DESC LIMIT 1', key);
      return r ? { hubTicketCode: String(r.hub_ticket_code) } : null;
    },
    async insert(f) {
      await run(env, `INSERT INTO mcp_feedback (id, call_id, kind, metric_id, mcp_value, staff_value, staff_id, idempotency_key, hub_ticket_code, status, question_redacted, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      f.id, f.callId, f.kind, f.metricId, f.mcpValue, f.staffValue, f.staffId, f.idempotencyKey, f.hubTicketCode, f.status, f.questionRedacted || null, nowIso());
    },
  };
}

/** Clears question_redacted on calls older than `days` (owner default 180, QUESTION_RETENTION_DAYS). Only the text goes;
 *  every call row stays. Bounded per run. Returns how many were cleared. */
export async function clearOldQuestions(env: Env, days: number, limit = 5000): Promise<number> {
  if (!(await callFieldsReady(env))) return 0;
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = await all(env, `UPDATE mcp_calls SET question_redacted = NULL WHERE id IN (
      SELECT id FROM mcp_calls WHERE question_redacted IS NOT NULL AND created_at < ? LIMIT ?) RETURNING id`, cutoff, limit);
  return rows.length;
}

/* ---------- actions, confirm first (migration 0380; functions/_lib/mcpActions.ts) ---------- */

/** Whether migration 0380 (mcp_pending_actions) has been applied. */
export const mcpActionsReady = (env: Env) => hasColumn(env, 'mcp_pending_actions', 'id');

/** The owner's switch "Allow AI actions (meetings, email)": off unless management turned it on. */
export async function actionsEnabled(env: Env): Promise<boolean> {
  return (await one<{ value: string }>(env, 'SELECT value FROM settings WHERE key = ?', ACTIONS_SETTING_KEY))?.value === '1';
}

export async function setActionsEnabled(env: Env, on: boolean): Promise<void> {
  await run(env, 'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
    ACTIONS_SETTING_KEY, on ? '1' : '0', nowIso());
}

/* ---------- round 4b write actions (migration 0396; functions/_lib/mcpWrite.ts) ---------- */

/** Whether migration 0396 widened mcp_pending_actions.kind for the write actions. Found: remembered for the life of the
 *  worker; not found: looked for again after a minute (as hasColumn), so applying it takes effect soon. */
let writeKindsSeen: true | number | undefined;
export async function writeKindsReady(env: Env): Promise<boolean> {
  if (writeKindsSeen === true) return true;
  if (typeof writeKindsSeen === 'number' && Date.now() - writeKindsSeen < 60_000) return false;
  if (!(await mcpActionsReady(env))) { writeKindsSeen = Date.now(); return false; }
  const r = await one<{ n: number }>(env, `
    SELECT count(*) AS n FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace s ON s.oid = t.relnamespace
     WHERE s.nspname = 'pos' AND t.relname = 'mcp_pending_actions' AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%reservation_note%'`);
  const found = Number(r?.n ?? 0) > 0;
  writeKindsSeen = found ? true : Date.now();
  return found;
}

/** One write action's own switch (settings mcp.action.<name>, '1' = on). Off unless management turned it on. It does
 *  NOT include the main "Allow AI actions" switch: callers check both. */
export async function writeSwitches(env: Env): Promise<Record<WriteAction, boolean>> {
  const rows = await all<{ key: string; value: string }>(env, `SELECT key, value FROM settings WHERE key IN (${WRITE_ACTIONS.map(() => '?').join(', ')})`, ...WRITE_ACTIONS.map(writeSettingKey));
  const on = new Set(rows.filter(r => r.value === '1').map(r => r.key));
  return Object.fromEntries(WRITE_ACTIONS.map(a => [a, on.has(writeSettingKey(a))])) as Record<WriteAction, boolean>;
}

export async function setWriteSwitch(env: Env, a: WriteAction, on: boolean): Promise<void> {
  await run(env, 'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
    writeSettingKey(a), on ? '1' : '0', nowIso());
}

/** The kind of a proposal this connection may still confirm, or null. Reads only: nothing is claimed, so an action that
 *  is switched off is refused without using up its confirmation. */
export async function peekPendingKind(env: Env, id: string, tokenId: string, userId: string): Promise<ActionKind | null> {
  const r = await one<{ kind: string }>(env, PENDING_SQL.peek, id, tokenId, userId, nowIso());
  const k = r?.kind as ActionKind | undefined;
  return k && (ACTION_KINDS as readonly string[]).includes(k) ? k : null;
}

export interface PendingAction { id: string; kind: ActionKind; payload: unknown; summary: string; expiresAt: string }

export async function createPendingAction(env: Env, a: { tokenId: string; userId: string; kind: ActionKind; payload: unknown; summary: string; tier?: 'high' }): Promise<PendingAction> {
  const id = `mcpx_${randomToken(18)}`;
  const expiresAt = later(ACTION_TTL_MS);
  // Lapsed proposals nobody confirmed go when a new one is made (kept 30 days for the record), so the table stays small.
  await run(env, PENDING_SQL.sweep, new Date(Date.now() - 30 * 24 * 3600_000).toISOString());
  // Outside the company (mcpActions.ts outsideRecipients): high tier, only ever approved in the ERP. Needs 0475.
  await run(env, a.tier === 'high' ? PENDING_SQL.insertNamedHigh : PENDING_SQL.insert, id, a.tokenId, a.userId, a.kind, JSON.stringify(a.payload), a.summary.slice(0, 25_000), nowIso(), expiresAt);
  return { id, kind: a.kind, payload: a.payload, summary: a.summary, expiresAt };
}

type PendingRow = { id: string; kind: ActionKind; payload_json: string; summary: string; expires_at: string };
const pendingOf = (r: PendingRow): PendingAction => {
  let payload: unknown = null;
  try { payload = JSON.parse(r.payload_json); } catch { payload = null; }
  return { id: r.id, kind: r.kind, payload, summary: r.summary, expiresAt: r.expires_at };
};

/** Single use: the UPDATE claims the proposal for this token and person, while it has not lapsed and was never used.
 *  A second confirm, another person's or another connection's id, or a lapsed one finds nothing. */
export async function consumePendingAction(env: Env, id: string, tokenId: string, userId: string): Promise<PendingAction | 'limit' | null> {
  // The day's limit in the claim itself, one person at a time (security review round 2, item C).
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const sql = (await changeReady(env)) ? PENDING_SQL.consumeLimitedTiers : PENDING_SQL.consumeLimited;
  const r = await claimLocked(env, userId, sql, [nowIso(), id, tokenId, userId, nowIso(), userId, since, DAILY_LIMITS.normal]);
  if (r) return pendingOf(r);
  return (await confirmedInLastDay(env, userId)).normal >= DAILY_LIMITS.normal ? 'limit' : null;
}

/** Marks a proposal cancelled (unused only). Returns whether one was. */
export async function cancelPendingAction(env: Env, id: string, tokenId: string, userId: string): Promise<boolean> {
  return (await all(env, PENDING_SQL.cancel, nowIso(), id, tokenId, userId)).length > 0;
}

/** What came of a confirmed action. Never throws: the action already happened (or failed) either way. */
export async function finishPendingAction(env: Env, id: string, outcome: 'done' | 'failed', result: string): Promise<void> {
  try { await run(env, PENDING_SQL.finish, outcome, result.slice(0, 500), id); }
  catch (e) { console.error('AI Connector action result not saved', id, e); }
}

/** Confirmed actions (done or failed) of one person in the last 24 hours, normal and high apart, for the one daily
 *  rule (mcpCatalog.ts DAILY_LIMITS). Before migration 0475 every action is normal. */
export async function confirmedInLastDay(env: Env, userId: string): Promise<{ normal: number; high: number }> {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  if (await changeReady(env)) {
    const r = await one<{ normal: number; high: number }>(env, PENDING_SQL.countDayTiers, userId, since);
    return { normal: Number(r?.normal ?? 0), high: Number(r?.high ?? 0) };
  }
  const r = await one<{ n: number }>(env, PENDING_SQL.countDay, userId, since);
  return { normal: Number(r?.n ?? 0), high: 0 };
}

/* ---------- the write catalog (migration 0475; functions/_lib/mcpCatalog.ts, mcpChange.ts) ---------- */

/** Whether migration 0475 added the tier, approval and catalog columns (and the 'change' kind with them). */
export const changeReady = (env: Env) => hasColumn(env, 'mcp_pending_actions', 'armed_at');

/** The catalog switches: one per module and the high-risk one (settings mcp.write.*, '1' = on). Off unless management
 *  turned them on; the main "Allow AI actions" switch is checked as well by the callers. */
export async function catalogSwitches(env: Env): Promise<{ modules: Record<WriteModule, boolean>; high: boolean }> {
  const rows = await all<{ key: string; value: string }>(env, `SELECT key, value FROM settings WHERE key IN (${SWITCH_KEYS.map(() => '?').join(', ')})`, ...SWITCH_KEYS);
  const on = new Set(rows.filter(r => r.value === '1').map(r => r.key));
  return { modules: Object.fromEntries(WRITE_MODULES.map(m => [m, on.has(moduleSwitchKey(m))])) as Record<WriteModule, boolean>, high: on.has(HIGH_SWITCH_KEY) };
}

export async function setSetting01(env: Env, key: string, on: boolean): Promise<void> {
  await run(env, 'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
    key, on ? '1' : '0', nowIso());
}

export interface PendingPeek { kind: ActionKind; tier: 'normal' | 'high' | null; armed: boolean; actionId: string | null; payload: unknown }

/** A proposal this connection may still confirm, with its tier and whether it was sent for approval. Reads only. */
export async function peekPending(env: Env, id: string, tokenId: string, userId: string): Promise<PendingPeek | null> {
  if (!(await changeReady(env))) {
    const k = await peekPendingKind(env, id, tokenId, userId);
    return k ? { kind: k, tier: null, armed: false, actionId: null, payload: null } : null;
  }
  const r = await one<{ kind: string; tier: string | null; armed_at: string | null; action_id: string | null; payload_json: string }>(env, PENDING_SQL.peekFull, id, tokenId, userId, nowIso());
  if (!r || !(ACTION_KINDS as readonly string[]).includes(r.kind)) return null;
  let payload: unknown = null;
  try { payload = JSON.parse(r.payload_json); } catch { payload = null; }
  return { kind: r.kind as ActionKind, tier: r.tier === 'high' ? 'high' : r.tier === 'normal' ? 'normal' : null, armed: !!r.armed_at, actionId: r.action_id, payload };
}

export async function createPendingChange(env: Env, a: { tokenId: string; userId: string; tier: 'normal' | 'high'; actionId: string; payload: unknown; summary: string }): Promise<PendingAction> {
  const id = `mcpx_${randomToken(18)}`;
  const expiresAt = later(ACTION_TTL_MS);
  await run(env, PENDING_SQL.sweep, new Date(Date.now() - 30 * 24 * 3600_000).toISOString());
  await run(env, PENDING_SQL.insertChange, id, a.tokenId, a.userId, JSON.stringify(a.payload), a.summary.slice(0, 25_000), nowIso(), expiresAt, a.tier, a.actionId);
  return { id, kind: 'change', payload: a.payload, summary: a.summary, expiresAt };
}

/** confirm_action on a high-risk proposal: sent for approval in the ERP for APPROVAL_TTL_MS. Its new expiry, or null. */
export async function armPending(env: Env, id: string, tokenId: string, userId: string): Promise<string | null> {
  const expiresAt = new Date(Date.now() + APPROVAL_TTL_MS).toISOString();
  const r = await one<{ expires_at: string }>(env, PENDING_SQL.arm, nowIso(), expiresAt, id, tokenId, userId, nowIso());
  return r ? String(r.expires_at) : null;
}

/** One person's claims, one at a time (a transaction-scoped lock on their id), so the daily limit counted inside the
 *  claim statement cannot be passed by parallel confirms (security review round 2, item C). */
async function claimLocked(env: Env, userId: string, sql: string, args: unknown[]): Promise<PendingRow | null> {
  return transaction(env, async tx => {
    await one(tx, 'SELECT 1 AS x FROM (SELECT pg_advisory_xact_lock(hashtext(?::text))) l', `mcp-claim:${userId}`);
    return one<PendingRow>(tx, sql, ...args);
  });
}

/** Claims a normal catalog proposal once, the day's normal count in the same statement: the row, 'limit', or null. */
export async function consumePendingChange(env: Env, id: string, tokenId: string, userId: string): Promise<PendingAction | 'limit' | null> {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const r = await claimLocked(env, userId, PENDING_SQL.consumeChange, [nowIso(), id, tokenId, userId, nowIso(), userId, since, DAILY_LIMITS.normal]);
  if (r) return pendingOf(r);
  return (await confirmedInLastDay(env, userId)).normal >= DAILY_LIMITS.normal ? 'limit' : null;
}

/** The person's own high-risk proposal, approved in the ERP: claimed once with the day's high count: row, 'limit', null. */
export async function approvePendingHigh(env: Env, id: string, userId: string): Promise<(PendingAction & { actionId: string | null }) | 'limit' | null> {
  // Any kind sent for approval: a catalog change, or an email / meeting / Mail Center reply going outside.
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const r = await claimLocked(env, userId, PENDING_SQL.approveHigh, [nowIso(), id, userId, nowIso(), userId, since, DAILY_LIMITS.high]);
  if (r) return { ...pendingOf(r), actionId: (r as { action_id?: string | null }).action_id ?? null };
  return (await confirmedInLastDay(env, userId)).high >= DAILY_LIMITS.high ? 'limit' : null;
}

export async function rejectPendingHigh(env: Env, id: string, userId: string): Promise<boolean> {
  return !!(await one(env, PENDING_SQL.rejectHigh, nowIso(), id, userId));
}

export interface ApprovalRow {
  id: string; kind: string; actionId: string | null; summary: string; payload: unknown; proposedAt: string; sentAt: string; expiresAt: string;
  usedAt: string | null; outcome: string | null; result: string | null; redirectUris: string[]; redirectUsed: string | null; clientId: string | null;
}
/** The person's high-risk actions sent for approval, newest first (System > AI Connector). */
export async function listApprovals(env: Env, userId: string): Promise<ApprovalRow[]> {
  const rows = await all<{ id: string; kind: string; action_id: string | null; summary: string; payload_json: string; created_at: string; armed_at: string; expires_at: string; used_at: string | null; outcome: string | null; result: string | null; redirect_uris: string | null; redirect_uri: string | null; client_id: string | null }>(env, PENDING_SQL.listApprovals, userId);
  const parse = (t: string | null) => { try { return JSON.parse(t ?? '') as unknown; } catch { return null; } };
  return rows.map(r => ({
    id: r.id, kind: r.kind, actionId: r.action_id, summary: r.summary, payload: parse(r.payload_json), proposedAt: r.created_at, sentAt: r.armed_at, expiresAt: r.expires_at,
    usedAt: r.used_at, outcome: r.outcome, result: r.result, redirectUris: (parse(r.redirect_uris) as string[] | null) ?? [], redirectUsed: r.redirect_uri, clientId: r.client_id,
  }));
}

/* ---------- rate limit (round 3; functions/_lib/mcpMore.ts limitVerdict) ---------- */

/** One person's tool calls in the last minute and the last 24 hours (refused-for-limit rows not counted). One range
 *  scan on the mcp_calls (user_id, created_at) index from migration 0378. */
export async function recentCallCounts(env: Env, userId: string, now = Date.now()): Promise<{ minute: number; day: number }> {
  const r = await one<{ minute: number; day: number }>(env, RATE_SQL,
    new Date(now - 60_000).toISOString(), userId, new Date(now - 24 * 3600_000).toISOString());
  return { minute: Number(r?.minute ?? 0), day: Number(r?.day ?? 0) };
}
