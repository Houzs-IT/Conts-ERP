import { Hono } from "hono";
import type { Env } from "../types";
import { allowedCompanyIds } from "../scm/lib/companyScope";
import { getDb } from "../db/client";
import { activityText } from "../services/renovation/timeline";
import {
  project_activity,
  project_reads,
  projects,
  users,
} from "../db/schema";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";

const app = new Hono<{ Bindings: Env }>();

/**
 * GET /api/notifications
 * Aggregated activity feed for the current user's scoped projects +
 * an `unread_by_project` map the frontend uses to paint dots on the
 * Projects list.
 *
 * Scoping: re-uses the project ACL. Scoped users (sales reps) see
 * only activity on projects where they or their manager is the PIC,
 * AND whose brand is in the user's brand allow-list (mig 049).
 *
 * Query params:
 *   limit      — max feed items (default 20, max 100)
 *   offset     — pagination offset (default 0)
 *   since      — ISO timestamp; only items strictly newer than this.
 *                Independent of unread filter.
 *   unread     — "1" to filter to rows strictly newer than the
 *                caller's last_read_at for that project. Used by the
 *                bell; the /notifications page calls without it to
 *                see history.
 *
 * Access: ANY authenticated user. The notification bell/badge is
 * personal data (the caller's own company project activity + their own
 * Houzs Points snapshot) and must never 403 — a Sales user who lacks the
 * `projects.read` matrix permission still has a bell. The PIC/brand
 * row-level ACL was removed (owner decision 2026-08-19), so the feed now
 * covers every project in the caller's allowed companies; company scope
 * (below) is the only remaining boundary.
 */
app.get("/", async (c) => {
  const user = c.get("user");
  const limit = Math.min(parseInt(c.req.query("limit") || "20", 10), 100);
  const offset = Math.max(parseInt(c.req.query("offset") || "0", 10), 0);
  const since = c.req.query("since") || null;
  const unreadOnly = c.req.query("unread") === "1";

  const db = getDb(c.env);

  const scopeConds = [];
  // Multi-company: the activity feed is PROJECT-derived, so it follows the
  // caller's ALLOWED companies via projects.company_id (mig-pg 0093). No-op
  // when the company context is UNRESOLVED (pre-migration / D1 test mirror).
  // `[]` is NOT that case — it means the caller is granted no active company
  // and must see nothing (see the sentinel doc on allowedCompanyIds). That case
  // is spelled `sql\`1=0\`` rather than `inArray(col, [])`: drizzle's empty-array
  // handling has changed across versions, and this predicate is an isolation
  // boundary — it must not depend on which one we resolve to.
  const allowedCo = allowedCompanyIds(c);
  if (allowedCo !== undefined) {
    scopeConds.push(
      allowedCo.length > 0 ? inArray(projects.company_id, allowedCo) : sql`1=0`,
    );
  }

  const feedConds = [
    isNull(projects.archived_at),
    isNull(project_activity.archived_at),
    or(
      isNull(project_activity.user_id),
      ne(project_activity.user_id, user.id)
    )!,
    ...scopeConds,
  ];
  if (since) feedConds.push(gt(project_activity.created_at, since));
  if (unreadOnly) {
    feedConds.push(
      sql`${project_activity.created_at} > COALESCE(${project_reads.last_read_at}, '1970-01-01')`
    );
  }

  let feedQ = db
    .select({
      id: project_activity.id,
      project_id: project_activity.project_id,
      action: project_activity.action,
      from_value: project_activity.from_value,
      to_value: project_activity.to_value,
      note: project_activity.note,
      created_at: project_activity.created_at,
      user_id: project_activity.user_id,
      user_name: users.name,
      user_email: users.email,
      user_profile_pic_r2_key: users.profile_pic_r2_key,
      project_code: projects.code,
      project_name: projects.name,
      brand: projects.brand,
      project_start_date: projects.start_date,
      project_end_date: projects.end_date,
    })
    .from(project_activity)
    .innerJoin(projects, eq(projects.id, project_activity.project_id))
    .leftJoin(users, eq(users.id, project_activity.user_id))
    .$dynamic();

  if (unreadOnly) {
    feedQ = feedQ.leftJoin(
      project_reads,
      and(
        eq(project_reads.project_id, projects.id),
        eq(project_reads.user_id, user.id)
      )!
    );
  }

  const feedPromise = feedQ
    .where(and(...feedConds))
    .orderBy(desc(project_activity.created_at), desc(project_activity.id))
    .limit(limit + 1)
    .offset(offset);

  const unreadPromise = db
    .select({
      project_id: projects.id,
      unread_count: sql<number>`COUNT(*)`,
    })
    .from(projects)
    .innerJoin(project_activity, eq(project_activity.project_id, projects.id))
    .leftJoin(
      project_reads,
      and(
        eq(project_reads.project_id, projects.id),
        eq(project_reads.user_id, user.id)
      )!
    )
    .where(
      and(
        isNull(projects.archived_at),
        isNull(project_activity.archived_at),
        or(
          isNull(project_activity.user_id),
          ne(project_activity.user_id, user.id)
        )!,
        sql`${project_activity.created_at} > COALESCE(${project_reads.last_read_at}, '1970-01-01')`,
        ...scopeConds
      )
    )
    .groupBy(projects.id)
    .having(sql`COUNT(*) > 0`);

  const [rawRows, unreadRows] = await Promise.all([feedPromise, unreadPromise]);

  const hasMore = rawRows.length > limit;
  const trimmedRows = hasMore ? rawRows.slice(0, limit) : rawRows;

  const unread_by_project: Record<number, number> = {};
  let total_unread = 0;
  for (const r of unreadRows) {
    unread_by_project[r.project_id] = r.unread_count;
    total_unread += r.unread_count;
  }

  const me = await db
    .select({
      points_balance: users.points_balance,
      gifting_balance: users.gifting_balance,
      current_streak: users.current_streak,
    })
    .from(users)
    .where(eq(users.id, user.id))
    .then((r) => r[0]);

  return c.json({
    feed: trimmedRows.map((row) => ({ ...row, title: activityText(row).title })),
    unread_by_project,
    total_unread,
    has_more: hasMore,
    points_balance: me?.points_balance ?? 0,
    gifting_balance: me?.gifting_balance ?? 0,
    current_streak: me?.current_streak ?? 0,
  });
});

export default app;
