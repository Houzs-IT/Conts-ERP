/** A temporary password or first PIN works for TEMP_PASSWORD_DAYS (migration 0542). Whatever makes one calls
 *  startTempPassword; the sign-in doors ask tempPasswordOver once the password has proved right. */
import { type Env, one, run } from './db';
import { hasColumn } from './auth';

export const TEMP_PASSWORD_DAYS = 7;
export const TEMP_PASSWORD_OVER = 'Your temporary password has expired. Press Forgot password for a new link, or ask a manager for a new one.';
export const FIRST_PIN_OVER = 'This first PIN has expired. Ask the office for a new one.';

const ready = (env: Env) => hasColumn(env, 'users', 'temp_password_expires_at');
const until = () => new Date(Date.now() + TEMP_PASSWORD_DAYS * 86400_000).toISOString();

export async function startTempPassword(env: Env, userId: string): Promise<void> {
  if (await ready(env)) await run(env, 'UPDATE users SET temp_password_expires_at = ? WHERE id = ?', until(), userId);
}

/** True when this account is still on a temporary password whose days have run out. One with no date yet is given its
 *  days from now. */
export async function tempPasswordOver(env: Env, user: { id: string; must_change_password: number }): Promise<boolean> {
  if (!user.must_change_password || !(await ready(env))) return false;
  const row = await one<{ temp_password_expires_at: string | null }>(env, 'SELECT temp_password_expires_at FROM users WHERE id = ?', user.id);
  if (row?.temp_password_expires_at) return row.temp_password_expires_at <= new Date().toISOString();
  await startTempPassword(env, user.id);
  return false;
}
