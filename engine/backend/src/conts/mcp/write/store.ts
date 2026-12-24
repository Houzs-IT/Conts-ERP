// The pending proposals (table mcp_pending_actions: Conts migrations-pg/0476, schema public; the Carres engine
// mirrors it under the same name) and the daily write counts (mcp_write_counts). A proposal is stored, never the
// business write. Every state change is ONE conditional UPDATE, so two confirms (or two clicks on Approve) of the same
// id cannot both run. Timestamps are ISO text written here, as in the connector's other tables (0474), so text order
// is time order.
//
// States (outcome while used_at IS NULL): null = proposed (10 minutes), 'awaiting' = a high-tier change the person
// confirmed in the chat, waiting for their click on Approve inside the app (24 hours). Once used_at is set: 'running',
// 'done', 'stale', 'cancelled', 'rejected'.
//
// Security review round 2 (MED): a proposal belongs to the person AND the token that made it. The connector's reads
// and claims match both; only the in-app approval (the person's own signed-in session, no token) matches the person.
import type { Tier, WriteDb, WriteMethod } from "./types";

/** A proposal lapses after 10 minutes. */
export const PROPOSAL_TTL_MS = 10 * 60_000;
/** A high-tier change waits this long for the in-app Approve, then lapses (shown as expired, never run). */
export const APPROVAL_TTL_MS = 24 * 3600_000;

export interface PendingRow {
  id: string;
  userId: number;
  tokenId: string | null;
  appName: string | null;
  actionId: string;
  tier: Tier;
  method: WriteMethod;
  path: string;
  body: string | null;
  before: string | null;
  beforeHash: string;
  summary: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  outcome: string | null;
  awaitingSince: string | null;
  decidedBy: number | null;
  decidedAt: string | null;
  /** The route's status and, for a refusal or a stale record, why. Set once it ran. */
  status: number | null;
  note: string | null;
}

export function newConfirmationId(): string {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);
  return "wa_" + btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export const validConfirmationId = (v: unknown): v is string => typeof v === "string" && /^wa_[A-Za-z0-9_-]{20,40}$/.test(v);

const s = (r: Record<string, unknown>, k: string): string | null => (r[k] === null || r[k] === undefined ? null : String(r[k]));

function rowOf(r: Record<string, unknown>): PendingRow {
  return {
    id: String(r.id),
    userId: Number(r.user_id),
    tokenId: s(r, "token_id"),
    appName: s(r, "app_name"),
    actionId: String(r.action_id),
    tier: String(r.tier) as Tier,
    method: String(r.method) as WriteMethod,
    path: String(r.path),
    body: s(r, "body"),
    before: s(r, "before_json"),
    beforeHash: String(r.before_hash ?? ""),
    summary: String(r.summary ?? ""),
    createdAt: String(r.created_at),
    expiresAt: String(r.expires_at),
    usedAt: s(r, "used_at"),
    outcome: s(r, "outcome"),
    awaitingSince: s(r, "awaiting_since"),
    decidedBy: r.decided_by === null || r.decided_by === undefined ? null : Number(r.decided_by),
    decidedAt: s(r, "decided_at"),
    status: r.status === null || r.status === undefined ? null : Number(r.status),
    note: s(r, "note"),
  };
}

const COLS =
  "id, user_id, token_id, app_name, action_id, tier, method, path, body, before_json, before_hash, summary, created_at, expires_at, used_at, outcome, awaiting_since, decided_by, decided_at, status, note";

export async function insertPending(
  db: WriteDb,
  p: Pick<PendingRow, "id" | "userId" | "actionId" | "tier" | "method" | "path" | "body" | "before" | "beforeHash" | "summary"> & { tokenId: string; clientId: string; appName: string | null },
  now: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO mcp_pending_actions (id, user_id, token_id, client_id, app_name, action_id, tier, method, path, body, before_json, before_hash, summary, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(p.id, p.userId, p.tokenId, p.clientId, p.appName, p.actionId, p.tier, p.method, p.path, p.body, p.before, p.beforeHash, p.summary, new Date(now).toISOString(), new Date(now + PROPOSAL_TTL_MS).toISOString())
    .run();
}

/** The connector's view: this person's proposal made through THIS token (any other reads as not found). */
export async function getPending(db: WriteDb, id: string, userId: number, tokenId: string): Promise<PendingRow | null> {
  const r = await db.prepare(`SELECT ${COLS} FROM mcp_pending_actions WHERE id = ? AND user_id = ? AND token_id = ?`).bind(id, userId, tokenId).first<Record<string, unknown>>();
  return r ? rowOf(r) : null;
}

/** The in-app view: one of this person's own proposals (the approver must be the proposer). */
export async function getOwnPending(db: WriteDb, id: string, userId: number): Promise<PendingRow | null> {
  const r = await db.prepare(`SELECT ${COLS} FROM mcp_pending_actions WHERE id = ? AND user_id = ?`).bind(id, userId).first<Record<string, unknown>>();
  return r ? rowOf(r) : null;
}

/** High-tier changes this person confirmed in the chat and has not yet approved or rejected (expired ones included,
 *  so the screen can show them as expired), newest first. */
export async function listAwaiting(db: WriteDb, userId: number, sinceIso: string): Promise<PendingRow[]> {
  const r = await db
    .prepare(`SELECT ${COLS} FROM mcp_pending_actions WHERE user_id = ? AND outcome = 'awaiting' AND used_at IS NULL AND awaiting_since > ? ORDER BY awaiting_since DESC LIMIT 100`)
    .bind(userId, sinceIso)
    .all<Record<string, unknown>>();
  return (r.results ?? []).map(rowOf);
}

/** Connector, high tier: proposed -> awaiting in-app approval (24 h). Person and token must match. */
export async function markAwaiting(db: WriteDb, id: string, userId: number, tokenId: string, now: number): Promise<boolean> {
  const iso = new Date(now).toISOString();
  const r = await db
    .prepare(
      `UPDATE mcp_pending_actions SET outcome = 'awaiting', awaiting_since = ?, expires_at = ?
        WHERE id = ? AND user_id = ? AND token_id = ? AND tier = 'high' AND outcome IS NULL AND used_at IS NULL AND expires_at > ? RETURNING id`,
    )
    .bind(iso, new Date(now + APPROVAL_TTL_MS).toISOString(), id, userId, tokenId, iso)
    .first<Record<string, unknown>>();
  return !!r;
}

/** Connector, normal tier: claim a proposed row once. Person and token must match; an awaiting row is never claimed here. */
export async function claimPending(db: WriteDb, id: string, userId: number, tokenId: string, now: number, outcome: string): Promise<boolean> {
  const iso = new Date(now).toISOString();
  const r = await db
    .prepare(`UPDATE mcp_pending_actions SET used_at = ?, outcome = ? WHERE id = ? AND user_id = ? AND token_id = ? AND outcome IS NULL AND used_at IS NULL AND expires_at > ? RETURNING id`)
    .bind(iso, outcome, id, userId, tokenId, iso)
    .first<Record<string, unknown>>();
  return !!r;
}

/** Connector: cancel an open proposal (proposed or awaiting). Person and token must match. */
export async function cancelPending(db: WriteDb, id: string, userId: number, tokenId: string, now: number): Promise<boolean> {
  const iso = new Date(now).toISOString();
  const r = await db
    .prepare(`UPDATE mcp_pending_actions SET used_at = ?, outcome = 'cancelled' WHERE id = ? AND user_id = ? AND token_id = ? AND used_at IS NULL AND expires_at > ? RETURNING id`)
    .bind(iso, id, userId, tokenId, iso)
    .first<Record<string, unknown>>();
  return !!r;
}

/** In app: the proposer's click on Approve ('running') or Reject ('rejected'), once, while it has not lapsed. */
export async function decideAwaiting(db: WriteDb, id: string, userId: number, now: number, outcome: "running" | "rejected"): Promise<boolean> {
  const iso = new Date(now).toISOString();
  const r = await db
    .prepare(
      `UPDATE mcp_pending_actions SET used_at = ?, outcome = ?, decided_by = ?, decided_at = ?
        WHERE id = ? AND user_id = ? AND outcome = 'awaiting' AND used_at IS NULL AND expires_at > ? RETURNING id`,
    )
    .bind(iso, outcome, userId, iso, id, userId, iso)
    .first<Record<string, unknown>>();
  return !!r;
}

/** Give a claimed row back (its daily place was refused before anything ran). */
export async function unclaim(db: WriteDb, id: string, outcome: string | null): Promise<void> {
  await db.prepare(`UPDATE mcp_pending_actions SET used_at = NULL, outcome = ?, decided_by = NULL, decided_at = NULL WHERE id = ?`).bind(outcome, id).run();
}

/** What happened after the claim: 'stale', or 'done' with the route's status. */
export async function recordOutcome(db: WriteDb, id: string, outcome: string, status: number | null, note: string | null): Promise<void> {
  await db.prepare(`UPDATE mcp_pending_actions SET outcome = ?, status = ?, note = ? WHERE id = ?`).bind(outcome, status, note ? note.slice(0, 2000) : null, id).run();
}

/** The Malaysia calendar day (UTC+8) the daily limit counts in. */
export const limitDay = (now: number): string => new Date(now + 8 * 3600_000).toISOString().slice(0, 10);

/**
 * Takes one of today's places for this person and tier, or answers false when the limit is reached. ONE statement:
 * insert the day's row, or add one only while it is under the limit (security review round 2, item C). The row lock
 * makes parallel confirms queue, so they can never together pass the limit.
 */
export async function reserveDailyPlace(db: WriteDb, userId: number, tier: "normal" | "high", cap: number, now: number): Promise<boolean> {
  if (cap <= 0) return false;
  const r = await db
    .prepare(
      `INSERT INTO mcp_write_counts (user_id, day, tier, n) VALUES (?, ?, ?, 1)
       ON CONFLICT (user_id, day, tier) DO UPDATE SET n = mcp_write_counts.n + 1 WHERE mcp_write_counts.n < ?
       RETURNING n`,
    )
    .bind(userId, limitDay(now), tier, cap)
    .first<Record<string, unknown>>();
  return !!r;
}

/** Gives back a place a write did not use (it was stale: nothing ran). */
export async function releaseDailyPlace(db: WriteDb, userId: number, tier: "normal" | "high", now: number): Promise<void> {
  await db.prepare(`UPDATE mcp_write_counts SET n = n - 1 WHERE user_id = ? AND day = ? AND tier = ? AND n > 0`).bind(userId, limitDay(now), tier).run();
}

/** Today's writes of this person, by tier (for the early answer in propose_change; the reservation decides). */
export async function usedToday(db: WriteDb, userId: number, now: number): Promise<{ normal: number; high: number }> {
  const r = await db
    .prepare(`SELECT tier, n FROM mcp_write_counts WHERE user_id = ? AND day = ?`)
    .bind(userId, limitDay(now))
    .all<Record<string, unknown>>();
  const out = { normal: 0, high: 0 };
  for (const x of r.results ?? []) if (x.tier === "normal" || x.tier === "high") out[x.tier] = Number(x.n) || 0;
  return out;
}
