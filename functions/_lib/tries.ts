/** Sign-in limits counted by the database (migration 0541): a try is added up before it is checked and given back when
 *  it turns out right, so what stays counted is the wrong ones, however many arrive at once. */
import { type Env, one, run, nowIso } from './db';
import { hasColumn } from './auth';

export const TRY_WINDOW_MS = 15 * 60_000;

export const countersReady = (env: Env) => hasColumn(env, 'sign_in_counters', 'key');

/** Adds one and answers the total inside the window, or null when it cannot be counted (the caller's other limits still
 *  apply, and nobody is refused over it). */
export async function takeCount(env: Env, key: string, windowMs = TRY_WINDOW_MS): Promise<number | null> {
  try {
    if (!(await countersReady(env))) return null;
    const now = nowIso(), over = new Date(Date.now() - windowMs).toISOString();
    const row = await one<{ n: number }>(env, `
      INSERT INTO sign_in_counters (key, since, n) VALUES (?, ?, 1)
      ON CONFLICT (key) DO UPDATE SET
        n = CASE WHEN sign_in_counters.since <= ? THEN 1 ELSE sign_in_counters.n + 1 END,
        since = CASE WHEN sign_in_counters.since <= ? THEN excluded.since ELSE sign_in_counters.since END
      RETURNING n`, key, now, over, over);
    return row ? Number(row.n) : null;
  } catch (e) {
    console.error('takeCount failed', e);
    return null;
  }
}

export async function giveBack(env: Env, keys: readonly string[]): Promise<void> {
  try {
    if (keys.length) await run(env, `UPDATE sign_in_counters SET n = GREATEST(n - 1, 0) WHERE key IN (${keys.map(() => '?').join(', ')})`, ...keys);
  } catch (e) {
    console.error('giveBack failed', e);
  }
}

/** A worker's PIN counts start again: they signed in, were unlocked, or were given or chose a new one. */
export async function clearTries(env: Env, userId: string): Promise<void> {
  try {
    if (await countersReady(env)) await run(env, 'UPDATE sign_in_counters SET n = 0 WHERE key LIKE ? OR key LIKE ?', `pin:${userId}:%`, `device:${userId}:%`);
  } catch (e) {
    console.error('clearTries failed', e);
  }
}
