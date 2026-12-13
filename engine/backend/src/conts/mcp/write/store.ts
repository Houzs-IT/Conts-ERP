// The pending proposals (table mcp_pending_actions: Conts migrations-pg/0475, schema public; the Carres engine
// mirrors it under the same name). A proposal is stored, never the business write; confirm_action claims it ONCE with
// a conditional UPDATE, so two confirms of the same id cannot both run. Timestamps are ISO text written here, as in
// the connector's other tables (0474), so text order is time order.
import type { Tier, WriteDb, WriteMethod } from "./types";

/** A proposal lapses after 10 minutes. */
export const PROPOSAL_TTL_MS = 10 * 60_000;

export interface PendingRow {
  id: string;
  userId: number;
  actionId: string;
  tier: Tier;
  method: WriteMethod;
  path: string;
  body: string | null;
  before: string | null;
  beforeHash: string;
  summary: string;
  phrase: string | null;
  phraseShownAt: string | null;
  expiresAt: string;
  usedAt: string | null;
  outcome: string | null;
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
    actionId: String(r.action_id),
    tier: String(r.tier) as Tier,
    method: String(r.method) as WriteMethod,
    path: String(r.path),
    body: s(r, "body"),
    before: s(r, "before_json"),
    beforeHash: String(r.before_hash ?? ""),
    summary: String(r.summary ?? ""),
    phrase: s(r, "phrase"),
    phraseShownAt: s(r, "phrase_shown_at"),
    expiresAt: String(r.expires_at),
    usedAt: s(r, "used_at"),
    outcome: s(r, "outcome"),
  };
}

const COLS = "id, user_id, action_id, tier, method, path, body, before_json, before_hash, summary, phrase, phrase_shown_at, expires_at, used_at, outcome";

export async function insertPending(
  db: WriteDb,
  p: Omit<PendingRow, "phraseShownAt" | "usedAt" | "outcome" | "expiresAt"> & { tokenId: string; clientId: string },
  now: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO mcp_pending_actions (id, user_id, token_id, client_id, action_id, tier, method, path, body, before_json, before_hash, summary, phrase, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(p.id, p.userId, p.tokenId, p.clientId, p.actionId, p.tier, p.method, p.path, p.body, p.before, p.beforeHash, p.summary, p.phrase, new Date(now).toISOString(), new Date(now + PROPOSAL_TTL_MS).toISOString())
    .run();
}

/** This person's proposal (someone else's id reads as not found). */
export async function getPending(db: WriteDb, id: string, userId: number): Promise<PendingRow | null> {
  const r = await db.prepare(`SELECT ${COLS} FROM mcp_pending_actions WHERE id = ? AND user_id = ?`).bind(id, userId).first<Record<string, unknown>>();
  return r ? rowOf(r) : null;
}

/** High tier: the first confirm shows the phrase and records that it was shown. */
export async function markPhraseShown(db: WriteDb, id: string, now: number): Promise<void> {
  await db.prepare(`UPDATE mcp_pending_actions SET phrase_shown_at = ? WHERE id = ? AND phrase_shown_at IS NULL`).bind(new Date(now).toISOString(), id).run();
}

/** Claim the proposal once. Returns false when it was already claimed, cancelled or has lapsed. */
export async function claimPending(db: WriteDb, id: string, userId: number, now: number, outcome: string): Promise<boolean> {
  const iso = new Date(now).toISOString();
  const r = await db
    .prepare(`UPDATE mcp_pending_actions SET used_at = ?, outcome = ? WHERE id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ? RETURNING id`)
    .bind(iso, outcome, id, userId, iso)
    .first<Record<string, unknown>>();
  return !!r;
}

/** What happened after the claim: 'stale', or 'done' with the route's status. */
export async function recordOutcome(db: WriteDb, id: string, outcome: string, status: number | null, note: string | null): Promise<void> {
  await db.prepare(`UPDATE mcp_pending_actions SET outcome = ?, status = ?, note = ? WHERE id = ?`).bind(outcome, status, note ? note.slice(0, 300) : null, id).run();
}

/** Confirmed writes (those that reached the route) of this person in the last 24 hours, by tier. */
export async function confirmedLastDay(db: WriteDb, userId: number, now: number): Promise<{ normal: number; high: number }> {
  const r = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN tier = 'high' THEN 1 ELSE 0 END), 0) AS high, COALESCE(SUM(CASE WHEN tier = 'high' THEN 0 ELSE 1 END), 0) AS normal
         FROM mcp_pending_actions WHERE user_id = ? AND used_at > ? AND outcome = 'done'`,
    )
    .bind(userId, new Date(now - 24 * 3600_000).toISOString())
    .first<Record<string, unknown>>();
  return { normal: Number(r?.normal ?? 0) || 0, high: Number(r?.high ?? 0) || 0 };
}
