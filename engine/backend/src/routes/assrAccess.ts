import type { Context } from "hono";
import type { Env } from "../types";
import { notifyServiceCaseResponsible } from "../services/assrNotify";

type Ctx = Context<{ Bindings: Env }>;
type CaseInScope = (c: Ctx, id: number) => Promise<boolean>;

export async function grantCaseAccess(c: Ctx, caseInCallerScope: CaseInScope) {
  const id = parseInt(c.req.param("id") ?? "", 10);
  if (isNaN(id)) return c.json({ error: "Invalid ID" }, 400);
  const userId = (c as any).get?.("userId") ?? null;
  const body = await c.req
    .json<{ user_id?: number }>()
    .catch(() => ({}) as { user_id?: number });
  const grantee = Number(body.user_id);
  if (!Number.isInteger(grantee) || grantee <= 0) {
    return c.json({ error: "user_id required" }, 400);
  }
  // Must be a case the caller can already see (company + row scope). Out-of-scope
  // -> 404, so a grant can never target a case across the visibility boundary.
  if (!(await caseInCallerScope(c, id))) return c.json({ error: "Not found" }, 404);
  const granteeRow = await c.env.DB.prepare(
    `SELECT name FROM users WHERE id = ? LIMIT 1`,
  )
    .bind(grantee)
    .first<{ name: string | null }>();
  if (!granteeRow) return c.json({ error: "User not found" }, 404);
  const already = await c.env.DB.prepare(
    `SELECT 1 FROM assr_case_access WHERE assr_id = ? AND user_id = ? LIMIT 1`,
  )
    .bind(id, grantee)
    .first();
  if (already) return c.json({ ok: true, already: true });
  await c.env.DB.prepare(
    `INSERT INTO assr_case_access (assr_id, user_id, added_by, created_at)
     VALUES (?, ?, ?, datetime('now'))`,
  )
    .bind(id, grantee, userId)
    .run();
  // company-scope: caseInCallerScope(c, id) above already proved company + row scope (404 out of scope); this read only builds the notify payload.
  const caseRow = await c.env.DB.prepare(
    `SELECT assr_no, customer_name FROM assr_cases WHERE id = ?`,
  )
    .bind(id)
    .first<{ assr_no: string | null; customer_name: string | null }>();
  await c.env.DB.prepare(
    `INSERT INTO assr_activity (assr_id, action, from_value, to_value, note, user_id)
     VALUES (?, 'access_grant', NULL, ?, ?, ?)`,
  )
    .bind(id, String(grantee), (granteeRow.name ?? "").trim() || null, userId)
    .run();
  await notifyServiceCaseResponsible(c.env, {
    reason: "reassigned",
    assrNo: caseRow?.assr_no ?? null,
    customerName: caseRow?.customer_name ?? null,
    userIds: [grantee],
  });
  return c.json({ ok: true });
}

export async function revokeCaseAccess(c: Ctx, caseInCallerScope: CaseInScope) {
  const id = parseInt(c.req.param("id") ?? "", 10);
  const uid = parseInt(c.req.param("userId") ?? "", 10);
  if (isNaN(id) || isNaN(uid)) return c.json({ error: "Invalid ID" }, 400);
  const actorId = (c as any).get?.("userId") ?? null;
  if (!(await caseInCallerScope(c, id))) return c.json({ error: "Not found" }, 404);
  const res = await c.env.DB.prepare(
    `DELETE FROM assr_case_access WHERE assr_id = ? AND user_id = ?`,
  )
    .bind(id, uid)
    .run();
  if (Number(res.meta?.changes ?? res.meta?.rows_written ?? 0) > 0) {
    await c.env.DB.prepare(
      `INSERT INTO assr_activity (assr_id, action, from_value, to_value, note, user_id)
       VALUES (?, 'access_revoke', ?, NULL, NULL, ?)`,
    )
      .bind(id, String(uid), actorId)
      .run();
  }
  return c.json({ ok: true });
}
