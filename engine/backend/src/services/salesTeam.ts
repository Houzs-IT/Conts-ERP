import type { Env } from "../types";

export async function nextSalesRepCode(env: Env): Promise<string> {
  const row = await env.DB.prepare(
    `SELECT code FROM sales_reps
       WHERE code LIKE 'SR-%'
       ORDER BY code DESC LIMIT 1`,
  ).first<{ code: string }>();
  let next = 1;
  if (row?.code) {
    const tail = row.code.slice(3);
    const n = parseInt(tail, 10);
    if (Number.isFinite(n)) next = n + 1;
  }
  return `SR-${String(next).padStart(3, "0")}`;
}

export async function wouldCreateUplineCycle(
  env: Env,
  repId: number,
  proposedUplineId: number,
): Promise<boolean> {
  if (repId === proposedUplineId) return true;
  let cursor: number | null = proposedUplineId;
  const visited = new Set<number>();
  while (cursor != null) {
    if (cursor === repId) return true;
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    const row: { upline_id: number | null } | null = await env.DB.prepare(
      `SELECT upline_id FROM sales_reps WHERE id = ?`,
    )
      .bind(cursor)
      .first<{ upline_id: number | null }>();
    cursor = row?.upline_id ?? null;
  }
  return false;
}

export async function subtreeRepIds(env: Env, rootRepId: number): Promise<Set<number>> {
  const result = new Set<number>([rootRepId]);
  let frontier: number[] = [rootRepId];
  while (frontier.length) {
    const placeholders = frontier.map(() => "?").join(",");
    const rows = await env.DB.prepare(
      `SELECT id FROM sales_reps WHERE upline_id IN (${placeholders}) AND archived_at IS NULL`,
    )
      .bind(...frontier)
      .all<{ id: number }>();
    const next: number[] = [];
    for (const r of rows.results ?? []) {
      if (!result.has(r.id)) {
        result.add(r.id);
        next.push(r.id);
      }
    }
    frontier = next;
  }
  return result;
}

export async function logSalesTeamActivity(
  env: Env,
  repId: number,
  action: string,
  fromValue: string | null,
  toValue: string | null,
  note: string | null,
  userId?: number | null,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO sales_team_activity (rep_id, action, from_value, to_value, note, user_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(repId, action, fromValue, toValue, note, userId ?? null)
    .run();
}

export async function syncSalesRepFromUser(
  env: Env,
  userId: number,
  actorId?: number | null,
): Promise<{ action: "created" | "unarchived" | "archived" | "noop"; repId: number | null }> {
  const user = await env.DB.prepare(
    `SELECT u.id, u.name, u.email, d.name AS dept_name
       FROM users u
  LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.id = ?`,
  )
    .bind(userId)
    .first<{ id: number; name: string | null; email: string; dept_name: string | null }>();
  if (!user) return { action: "noop", repId: null };

  const isSales = (user.dept_name || "").trim().toLowerCase().includes("sales");

  const existing = await env.DB.prepare(
    `SELECT id, archived_at FROM sales_reps WHERE user_id = ? LIMIT 1`,
  )
    .bind(userId)
    .first<{ id: number; archived_at: string | null }>();

  if (isSales) {
    if (!existing) {
      const code = await nextSalesRepCode(env);
      const r = await env.DB.prepare(
        `INSERT INTO sales_reps (code, name, email, user_id, status)
         VALUES (?, ?, ?, ?, 'active')`,
      )
        .bind(code, user.name || user.email, user.email || null, userId)
        .run();
      const repId = r.meta.last_row_id as number;
      await logSalesTeamActivity(
        env,
        repId,
        "created",
        null,
        code,
        "Auto-created from Team (department set to Sales)",
        actorId ?? null,
      );
      return { action: "created", repId };
    }
    if (existing.archived_at) {
      await env.DB.prepare(
        `UPDATE sales_reps
            SET archived_at = NULL, archived_by = NULL, status = 'active',
                updated_at = datetime('now')
          WHERE id = ?`,
      )
        .bind(existing.id)
        .run();
      await logSalesTeamActivity(
        env,
        existing.id,
        "status_change",
        "archived",
        "active",
        "Auto-restored from Team (department set to Sales)",
        actorId ?? null,
      );
      return { action: "unarchived", repId: existing.id };
    }
    return { action: "noop", repId: existing.id };
  }

  if (existing && !existing.archived_at) {
    await env.DB.prepare(
      `UPDATE sales_reps
          SET archived_at = datetime('now'), archived_by = ?,
              updated_at = datetime('now')
        WHERE id = ?`,
    )
      .bind(actorId ?? null, existing.id)
      .run();
    await logSalesTeamActivity(
      env,
      existing.id,
      "status_change",
      "active",
      "archived",
      "Auto-archived from Team (department removed from Sales)",
      actorId ?? null,
    );
    return { action: "archived", repId: existing.id };
  }
  return { action: "noop", repId: existing?.id ?? null };
}

export async function autoBackfillSalesReps(env: Env): Promise<number> {
  const rows = await env.DB.prepare(
    `SELECT u.id
       FROM users u
       JOIN departments d ON d.id = u.department_id
  LEFT JOIN sales_reps r ON r.user_id = u.id
      WHERE LOWER(d.name) LIKE '%sales%'
        AND r.id IS NULL`,
  ).all<{ id: number }>();
  const missing = rows.results ?? [];
  for (const row of missing) {
    await syncSalesRepFromUser(env, row.id, null);
  }
  return missing.length;
}
