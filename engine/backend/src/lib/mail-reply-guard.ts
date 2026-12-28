import type { Context } from "hono";
import type { Env } from "../types";
import { activeCompanySql } from "../scm/lib/companyScope";

type C = Context<{ Bindings: Env }>;
type Db = Env["DB"];

export const REPLYING_FRESH_MS = 90_000;

export async function replyingOn(db: Db, threadId: string, me: number | null): Promise<Array<{ name: string }>> {
  try {
    const since = new Date(Date.now() - REPLYING_FRESH_MS).toISOString();
    // company-scope: thread_id was already read inside the active company by the caller.
    const res = await db
      .prepare(
        `SELECT u.name, u.email FROM mail_thread_replying r JOIN users u ON u.id = r.user_id
          WHERE r.thread_id = ? AND r.at > ? AND r.user_id <> ? ORDER BY r.at`,
      )
      .bind(threadId, since, me ?? -1)
      .all<{ name: string | null; email: string | null }>();
    return res.results.map((r) => ({ name: r.name?.trim() || r.email || "A colleague" }));
  } catch {
    return [];
  }
}

export type ReplyClash = { by: string; at: string; code?: "newer_message" | "after_message_required" | "after_message_unknown"; error?: string };

export async function replyConflict(
  db: Db,
  threadId: string,
  afterMessageId: string | null,
  me: number | null,
  strict = false,
): Promise<ReplyClash | null> {
  if (strict) return strictReplyConflict(db, threadId, afterMessageId);
  if (!afterMessageId) return null;
  // company-scope: thread_id was already read inside the active company by the caller.
  const row = await db
    .prepare(
      `SELECT m.created_at, m.sent_by_name, m.from_name FROM email_messages m
        WHERE m.thread_id = ? AND m.direction = 'outbound'
          AND m.created_at > (SELECT created_at FROM email_messages WHERE id = ? AND thread_id = ?)
          AND (m.sent_by_user_id IS NULL OR m.sent_by_user_id <> ?)
        ORDER BY m.created_at DESC LIMIT 1`,
    )
    .bind(threadId, afterMessageId, threadId, me ?? -1)
    .first<{ created_at: string; sent_by_name: string | null; from_name: string | null }>();
  if (!row) return null;
  return { by: row.sent_by_name?.trim() || row.from_name?.trim() || "A colleague", at: row.created_at };
}

async function strictReplyConflict(db: Db, threadId: string, afterMessageId: string | null): Promise<ReplyClash | null> {
  if (!afterMessageId) return { by: "", at: "", code: "after_message_required", error: "afterMessageId (the newest message seen) is required with strictAfter." };
  // company-scope: thread_id was already read inside the active company by the caller.
  const seen = await db
    .prepare(`SELECT created_at FROM email_messages WHERE id = ? AND thread_id = ?`)
    .bind(afterMessageId, threadId)
    .first<{ created_at: string }>();
  if (!seen) return { by: "", at: "", code: "after_message_unknown", error: "afterMessageId is not a message on this thread." };
  const row = await db
    .prepare(
      `SELECT m.created_at, m.direction, m.sent_by_name, m.from_name, m.from_address FROM email_messages m
        WHERE m.thread_id = ? AND m.id <> ? AND m.created_at >= ?
        ORDER BY m.created_at DESC LIMIT 1`,
    )
    .bind(threadId, afterMessageId, seen.created_at)
    .first<{ created_at: string; direction: string; sent_by_name: string | null; from_name: string | null; from_address: string | null }>();
  if (!row) return null;
  const by = row.sent_by_name?.trim() || row.from_name?.trim() || row.from_address?.trim() || "Someone";
  return { by, at: row.created_at, code: "newer_message", error: `A newer message on this thread (from ${by}) arrived after the one this reply answers.` };
}

export async function afterReplySent(c: C, threadId: string, assigned: number | null, me: number | null, name: string | null): Promise<void> {
  if (me == null) return;
  await c.env.DB.prepare(`DELETE FROM mail_thread_replying WHERE thread_id = ? AND user_id = ?`)
    .bind(threadId, me)
    .run()
    .catch((e: unknown) => console.warn("[mail] could not clear replying mark", e));
  if (assigned != null) return;
  await c.env.DB.prepare(
    `UPDATE email_threads SET assigned_to_user_id = ?, assigned_to_name = ? WHERE id = ? AND assigned_to_user_id IS NULL${activeCompanySql(c)}`,
  )
    .bind(me, name, threadId)
    .run();
}
