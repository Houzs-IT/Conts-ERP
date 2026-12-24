import { type Env, one } from './db';

export async function unreadNotifications(env: Env, userId: string): Promise<{ unread: number; latest: string | null }> {
  try {
    const row = await one<{ n: number; latest: string | null }>(env,
      'SELECT count(*)::int AS n, max(created_at) AS latest FROM user_notifications WHERE user_id = ? AND read_at IS NULL', userId);
    return { unread: row?.n ?? 0, latest: row?.latest ?? null };
  } catch {
    return { unread: 0, latest: null };
  }
}
