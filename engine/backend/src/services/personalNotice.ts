import type { Env } from "../types";
import { bustBannerForUser } from "./configCache";

export type PersonalNoticeCategory = "GENERAL" | "WARNING" | "SOP" | "LEARNING";

export async function postPersonalNotice(
  env: Env,
  opts: {
    userIds: Array<number | null | undefined>;
    category: PersonalNoticeCategory;
    title: string;
    body: string;
    source: string;
    expiresDays?: number;
  },
): Promise<void> {
  try {
    const ids = Array.from(
      new Set(
        (opts.userIds ?? [])
          .map((v) => Number(v))
          .filter((n) => Number.isFinite(n) && n > 0),
      ),
    ).sort((a, b) => a - b);
    if (ids.length === 0) return;
    const targetJson = JSON.stringify(ids);

    try {
      const dup = await env.DB.prepare(
        `SELECT a.id FROM announcements a
          WHERE a.source = ? AND a.title = ? AND a.target_type = 'USER_IDS'
            AND a.target_user_ids = ? AND a.is_active = 1
            AND (a.expires_at IS NULL OR a.expires_at > ?)
            AND NOT EXISTS (
              SELECT 1 FROM announcement_acks k WHERE k.announcement_id = a.id
            )
          LIMIT 1`,
      )
        .bind(opts.source, opts.title, targetJson, new Date().toISOString())
        .first<{ id: string }>();
      if (dup) return;
    } catch (e) {
      console.error(
        `[personal-notice] dedupe probe failed (source=${opts.source}); inserting anyway:`,
        (e as Error).message,
      );
    }

    const id = `ann-${crypto.randomUUID().slice(0, 12).replace(/-/g, "")}`;
    const nowIso = new Date().toISOString();
    const days = opts.expiresDays && opts.expiresDays > 0 ? opts.expiresDays : 14;
    const expiresIso = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

    await env.DB.prepare(
      `INSERT INTO announcements
         (id, title, body, is_active, expires_at, created_by, created_at,
          translations, attachments, target_type,
          target_dept_ids, target_position_ids, target_user_ids, category, source)
       VALUES (?, ?, ?, 1, ?, NULL, ?, NULL, NULL, 'USER_IDS', NULL, NULL, ?, ?, ?)`,
    )
      .bind(
        id,
        opts.title,
        opts.body,
        expiresIso,
        nowIso,
        targetJson,
        opts.category,
        opts.source,
      )
      .run();
    for (const uid of ids) {
      await bustBannerForUser(env, uid);
    }
  } catch (e) {
    console.error(
      `[personal-notice] insert failed (source=${opts.source}):`,
      (e as Error).message,
    );
  }
}
