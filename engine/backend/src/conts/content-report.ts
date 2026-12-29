// ----------------------------------------------------------------------------
// Report a project chat message, or the person who wrote it.
//
//   POST /api/projects/:id/activity/:activityId/report { about, reason, note? }
//
// Checked here: the reporter can see the message, it is a person's message and it is not their own. "Can see" is the
// Inbox rule (routes/notifications.ts): every signed-in person sees the chat notes of the companies they are allowed in,
// with or without the Projects page and whichever company is chosen at the top. Then Property OS stores it and tells the people who manage users
// (functions/api/supply-chain/content-report.ts), signed with the single sign-on secret both servers hold.
// ----------------------------------------------------------------------------
import { allowedCompaniesSql } from "../scm/lib/companyScope";
import { signStatement } from "./mcp/propertyOs";

export const REPORT_AUDIENCE = "content-report";
const REASONS = new Set(["rude", "sexual", "spam", "other"]);
const NOT_SENT = "The report could not be sent. Please tell your manager.";

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context */
export async function reportChatMessage(c: any, fetcher: typeof fetch = fetch): Promise<Response> {
  const projectId = Number(c.req.param("id")), activityId = Number(c.req.param("activityId"));
  if (!Number.isInteger(projectId) || !Number.isInteger(activityId)) return c.json({ error: NOT_SENT }, 400);
  const user = c.get("user");
  const input = (await c.req.json().catch(() => null)) as { about?: unknown; reason?: unknown; note?: unknown } | null;
  const reason = typeof input?.reason === "string" ? input.reason : "";
  if (!REASONS.has(reason)) return c.json({ error: "Choose a reason." }, 400);

  const coSql = allowedCompaniesSql(c, "p.company_id");
  const row = (await c.env.DB.prepare(
    `SELECT act.note, act.user_id, u.name AS user_name, u.email AS user_email, p.company_id
       FROM project_activity act
       JOIN projects p ON p.id = act.project_id
       LEFT JOIN users u ON u.id = act.user_id
      WHERE act.id = ? AND act.project_id = ? AND act.action = 'note' AND act.archived_at IS NULL${coSql}`,
  ).bind(activityId, projectId).first()) as
    | { note: string | null; user_id: number | null; user_name: string | null; user_email: string | null; company_id: number | null }
    | null;
  if (!row) return c.json({ error: "That message is no longer there. Refresh the page." }, 404);
  if (row.user_id === user?.id) return c.json({ error: "This is your own message." }, 400);

  const secret = c.env.CONTS_SSO_SECRET as string | undefined;
  const site = String(c.env.PUBLIC_APP_URL ?? "").replace(/\/+$/, "");
  const email = String(user?.email ?? "").trim().toLowerCase();
  if (!secret || secret.length < 32 || !site || !email) return c.json({ error: NOT_SENT }, 501);

  let res: Response;
  try {
    res = await fetcher(`${site}/api/supply-chain/content-report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        statement: await signStatement(secret, { aud: REPORT_AUDIENCE, email, exp: Date.now() + 45_000 }),
        ref: String(activityId),
        about: input?.about === "person" ? "person" : "message",
        reason,
        note: typeof input?.note === "string" ? input.note.slice(0, 500) : "",
        excerpt: (row.note ?? "").slice(0, 300),
        authorEmail: row.user_email ?? "",
        authorName: row.user_name ?? "",
        company: String(row.company_id ?? ""),
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return c.json({ error: NOT_SENT }, 502);
  }
  if (res.ok) return c.json({ ok: true });
  const said = ((await res.json().catch(() => null)) as { error?: { message?: unknown } } | null)?.error?.message;
  return c.json({ error: typeof said === "string" ? said : NOT_SENT }, res.status === 429 ? 429 : 502);
}
