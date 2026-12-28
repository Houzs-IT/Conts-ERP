// Password sign-in: ten wrong passwords in a row lock the account for 15 minutes, whatever address they come from
// (users.failed_login_count / login_locked_until, root migrations-pg 0539).
//
// A try is counted BEFORE the password is checked and added up by the database, so tries sent together are each
// counted. A counter that cannot be written (the columns not there yet, a slow database) lets the try go ahead: the
// password is still needed, and the per-address limit still applies.
import type { Env } from "../types";

export const LOGIN_LOCK_AFTER = 10;
export const LOGIN_LOCK_SECONDS = 15 * 60;

export interface LoginTry {
  /** The account is locked: do not look at the password. */
  refused: boolean;
  /** A wrong password on this try locks the account. */
  last: boolean;
}

const lockUntil = () => new Date(Date.now() + LOGIN_LOCK_SECONDS * 1000).toISOString();

export async function takeLoginTry(env: Env, userId: number): Promise<LoginTry> {
  const now = new Date().toISOString();
  try {
    const row = await env.DB.prepare(
      `UPDATE users SET
         failed_login_count = CASE WHEN login_locked_until <= ? THEN 1 ELSE failed_login_count + 1 END,
         login_locked_until = CASE WHEN login_locked_until <= ? THEN NULL
           WHEN login_locked_until IS NULL AND failed_login_count >= ? THEN ? ELSE login_locked_until END
       WHERE id = ? RETURNING failed_login_count, login_locked_until`,
    )
      .bind(now, now, LOGIN_LOCK_AFTER, lockUntil(), userId)
      .first<{ failed_login_count: number | string; login_locked_until: string | null }>();
    const count = Number(row?.failed_login_count ?? 0);
    return { refused: !!row?.login_locked_until, last: count >= LOGIN_LOCK_AFTER };
  } catch (e) {
    console.warn("[login-lock] count unavailable", e);
    return { refused: false, last: false };
  }
}

export async function lockAccount(env: Env, userId: number): Promise<void> {
  try {
    await env.DB.prepare(`UPDATE users SET login_locked_until = ? WHERE id = ?`).bind(lockUntil(), userId).run();
  } catch (e) {
    console.warn("[login-lock] lock not written", e);
  }
}

/** A right password, a new one, or a reset link an admin sent: the count starts again. */
export async function clearLoginLock(env: Env, userId: number): Promise<void> {
  try {
    await env.DB.prepare(
      `UPDATE users SET failed_login_count = 0, login_locked_until = NULL
        WHERE id = ? AND (failed_login_count > 0 OR login_locked_until IS NOT NULL)`,
    )
      .bind(userId)
      .run();
  } catch (e) {
    console.warn("[login-lock] lock not cleared", e);
  }
}
