/**
 * How much one person's AI apps have read, and when management is told (security review, 26 Dec 2026). The daily limits
 * were removed by the owner and stay removed: nothing here refuses, slows or shortens an answer. It only makes a
 * reading far beyond a day's questions visible while it is happening, instead of nobody knowing.
 * The sizes are kept on mcp_calls (migration 0538); without that column nothing is counted and nothing is said.
 * Pure rules, unit-tested in src/lib/mcpReadAlarm.test.mjs; the reading and the notice are at the bottom.
 */
import { hasColumn } from './auth';
import { type Env, one } from './db';
import { BRIEF_CLIENT_ID } from './mcpMore';
import { notifyUsers } from './notify';

/** Text characters and files that make the notice go out: in an hour, or in a day. The longest single answer is 100,000
 *  characters, and a busy day of ordinary questions stays far below either. */
export const READ_ALARM = { hour: { chars: 3_000_000, files: 60 }, day: { chars: 10_000_000, files: 200 } } as const;
export type ReadSoFar = { chars: number; files: number };

/** What one answer handed over. Pictures and files count as files, whatever their size. */
export function sizeOf(content: readonly { type: string; text?: string }[]): ReadSoFar {
  let chars = 0, files = 0;
  for (const c of content) { if (c.type === 'text') chars += (c.text ?? '').length; else files += 1; }
  return { chars, files };
}

/** Which window is over its mark, the shorter first; null when neither is. */
export function alarmFor(hour: ReadSoFar, day: ReadSoFar): 'hour' | 'day' | null {
  const over = (r: ReadSoFar, m: ReadSoFar) => r.chars >= m.chars || r.files >= m.files;
  return over(hour, READ_ALARM.hour) ? 'hour' : over(day, READ_ALARM.day) ? 'day' : null;
}

export const readSizesReady = (env: Env) => hasColumn(env, 'mcp_calls', 'result_chars');

/** After an answer is logged: tells management, once per person a day (Malaysia time), when the reading is over the
 *  mark. Never throws: it must not fail the answer it follows. */
export async function checkReadAlarm(env: Env, who: { id: string; fullName: string }, now = Date.now()): Promise<void> {
  try {
    if (!(await readSizesReady(env))) return;
    const since = (ms: number) => new Date(now - ms).toISOString();
    const r = await one<{ hc: string | number; hf: string | number; dc: string | number; df: string | number }>(env, `
      SELECT COALESCE(SUM(result_chars) FILTER (WHERE created_at > ?), 0) AS hc, COALESCE(SUM(result_files) FILTER (WHERE created_at > ?), 0) AS hf,
             COALESCE(SUM(result_chars), 0) AS dc, COALESCE(SUM(result_files), 0) AS df
      FROM mcp_calls WHERE user_id = ? AND created_at > ? AND client_id IS DISTINCT FROM ?`,
      since(3600_000), since(3600_000), who.id, since(24 * 3600_000), BRIEF_CLIENT_ID);
    if (!r) return;
    const hour = { chars: Number(r.hc), files: Number(r.hf) }, day = { chars: Number(r.dc), files: Number(r.df) };
    const window = alarmFor(hour, day);
    if (!window) return;
    const seen = window === 'hour' ? hour : day;
    await notifyUsers(env, { roles: ['management'] }, {
      kind: 'ai.heavy_reading', title: `Unusually heavy AI reading: ${who.fullName}`,
      body: `An AI app signed in as ${who.fullName} read about ${(seen.chars / 1_000_000).toFixed(1)} million characters and ${seen.files} file${seen.files === 1 ? '' : 's'} in the last ${window === 'hour' ? 'hour' : '24 hours'}. Nothing was stopped. If this was not expected, open AI Connector to see what was read and to disconnect it.`,
      link: '/system/ai-connector', entityTable: 'users', entityId: who.id,
      dedupeKey: `ai-reading:${who.id}:${new Date(now + 8 * 3600_000).toISOString().slice(0, 10)}`,
    });
  } catch (e) {
    console.error('AI Connector reading check failed', e);
  }
}
