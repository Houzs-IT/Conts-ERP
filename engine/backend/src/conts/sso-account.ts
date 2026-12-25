// Conts only (not part of Houzs's code): engine accounts that Property OS owns (security finding DC-02, 15 Dec 2026).
//
// An account made or used by the Property OS sign-on (conts/sso.ts) carries users.sso_source = 'conts' (migration
// 0488). Such an account has no life of its own here:
//   · it never signs in with a password, and Forgot password, a reset link or an invitation never gives it one
//     (routes/auth.ts), so leaving Property OS cannot leave a standalone engine login behind;
//   · Property OS tells the engine when the person's access ends (switched off, signed out everywhere, password reset,
//     removed): POST /api/conts-sso/end runs endContsAccess below, which ends every session, signed pass and AI
//     connector token at once and switches the account off until Property OS signs the person on again;
//   · a sign-on session lives about a day (SSO_SESSION_TTL_SECONDS), not the 7 days of a password session, so even a
//     missed "end" message stops working within a day.
import type { Env } from "../types";
import { writeAudit } from "../services/audit";
import { bustCachedUser, bustUserSessions } from "../services/sessionCache";
import { revokeSession, sidFromStoredToken } from "../services/session-revocation";
import { storedTokenKey } from "../services/token-hash";
import { revokeUserTokens } from "./mcp/store";

/** users.sso_source for an account Property OS owns. */
export const CONTS_SSO_SOURCE = "conts";

/** users.status_reason when Property OS ended the access; the next sign-on from Property OS switches it back on. */
export const CONTS_ACCESS_ENDED = "conts: access ended in Property OS";

/** What a person with a Property OS account is told when they try a password here. */
export const SIGN_IN_THROUGH_PROPERTY_OS =
  "This account signs in through Property OS. Open Supply chain from Property OS, or reset your password there.";

/** A sign-on session: a little over the day Property OS keeps one sign-in for (src/lib/engineSignIn.ts), so an open
 *  tab never meets its end, while an account Property OS switched off loses it within a day even if the "end" message
 *  never arrived. */
export const SSO_SESSION_TTL_SECONDS = 26 * 60 * 60;

/** A session made only for one server-side call by Property OS (functions/_lib/scmEngine.ts callAsPerson): five
 *  minutes, and Property OS signs it out straight after the call. */
export const SSO_ONE_READ_TTL_SECONDS = 5 * 60;

export const isContsSsoAccount = (row: { sso_source?: string | null } | null | undefined): boolean =>
  (row?.sso_source ?? null) === CONTS_SSO_SOURCE;

/** A log row for a change the Property OS sign-on makes. No engine user is acting: the actor is the sign-on itself. */
export async function ssoAudit(env: Env, action: string, entityType: string, entityId: number | null, summary: string, meta: unknown): Promise<void> {
  await writeAudit(env, { action, entityType, entityId, summary, meta, actorId: null, actorEmail: "Property OS sign-on" });
}

/**
 * The status_reason an admin's PATCH /api/users/:id writes, or undefined to leave it. Re-enabling clears it. Disabling
 * always writes it, blank when no reason is given: a reason left over from before (above all CONTS_ACCESS_ENDED, which
 * the next Property OS sign-on reads as "switch back on") must not outlive an admin's own switch-off. Otherwise an
 * explicit reason is stored when one is sent.
 */
export function statusReasonPatch(status: string | null | undefined, reason: string | null | undefined): string | null | undefined {
  if (status === "active") return null;
  if (status === "disabled") return reason?.trim() || null;
  if (reason !== undefined) return reason?.trim() || null;
  return undefined;
}

/**
 * Property OS ended this person's access: end every session and signed pass, revoke the AI connector's tokens, and
 * void any reset link still open, on whatever engine account has that email. An account Property OS owns
 * (sso_source 'conts': made by, or signed on through, Property OS) is also switched off until the next sign-on from
 * Property OS; an engine-only account keeps its status (switching it off is the engine admin's call) but its sessions
 * still end, so nobody rides one past the end of their access. Returns whether an account with that email exists.
 * Idempotent.
 */
export async function endContsAccess(env: Env, email: string): Promise<boolean> {
  const user = await env.DB.prepare(`SELECT id, sso_source FROM users WHERE email = ?`)
    .bind(email.toLowerCase().trim())
    .first<{ id: number; sso_source: string | null }>();
  if (!user) return false;
  if (isContsSsoAccount(user)) {
    const off = await env.DB.prepare(
      `UPDATE users SET status = 'disabled', status_reason = ? WHERE id = ? AND status = 'active'`,
    )
      .bind(CONTS_ACCESS_ENDED, user.id)
      .run();
    if (off.meta.changes) await ssoAudit(env, "user.disable", "user", user.id, "Property OS ended this person's access", null);
  }
  // Cached users and signed passes first (it reads the live tokens), then the rows themselves.
  await bustUserSessions(env, user.id);
  await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(user.id).run();
  await revokeUserTokens(env.DB, user.id);
  await env.DB.prepare(
    `UPDATE password_resets SET consumed_at = datetime('now') WHERE user_id = ? AND consumed_at IS NULL`,
  )
    .bind(user.id)
    .run();
  return true;
}

/** The Property OS browser a session was opened from: a hash of its session id there, never the id itself. */
export const isSessionRef = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

/** Keeps which Property OS browser opened this session, so signing out there ends it here (endContsSessions). */
export async function markSession(env: Env, token: string, ref: string): Promise<void> {
  await env.DB.prepare(`UPDATE sessions SET sso_ref = ? WHERE token = ?`).bind(ref, await storedTokenKey(token)).run();
}

/** Signed out of Property OS in one browser: every session that browser opened here ends, with its signed pass and
 *  cached copy. The person's other devices and their AI connector stay. Returns how many ended. */
export async function endContsSessions(env: Env, email: string, ref: string): Promise<number> {
  const rows = await env.DB.prepare(
    `SELECT s.token FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = ? AND s.sso_ref = ?`,
  ).bind(email.toLowerCase().trim(), ref).all<{ token: string }>();
  for (const { token } of rows.results ?? []) {
    await env.DB.prepare(`DELETE FROM sessions WHERE token = ?`).bind(token).run();
    const sid = sidFromStoredToken(token);
    if (sid) await revokeSession(env, sid, Date.now());
    await bustCachedUser(env, token);
  }
  return rows.results?.length ?? 0;
}

/** Property OS changed this person's sign-in email: the engine account is renamed, so it is not left behind with their
 *  records while the next sign-on makes an empty one. Open invitations and reset links for the old address are voided.
 *  Sessions stay; only the cached copy of the user is dropped. Never merges two accounts. */
export async function renameContsAccount(env: Env, email: string, newEmail: string): Promise<"renamed" | "none" | "taken"> {
  const from = email.toLowerCase().trim();
  const to = newEmail.toLowerCase().trim();
  const find = (e: string) => env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(e).first<{ id: number }>();
  const user = await find(from);
  if (!user || from === to) return "none";
  if (await find(to)) return "taken";
  await env.DB.prepare(`UPDATE users SET email = ? WHERE id = ?`).bind(to, user.id).run();
  await env.DB.prepare(`DELETE FROM invitations WHERE email = ? AND accepted_at IS NULL`).bind(from).run();
  await env.DB.prepare(
    `UPDATE password_resets SET consumed_at = datetime('now') WHERE user_id = ? AND consumed_at IS NULL`,
  ).bind(user.id).run();
  await bustUserSessions(env, user.id);
  await ssoAudit(env, "user.rename", "user", user.id, `Property OS changed the sign-in email ${from} to ${to}`, { before: from, after: to });
  return "renamed";
}
