import { type Env, all, fail, json } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { levelsFor } from '../../_lib/access';
import { feedNames } from '../../_lib/auditFeed';
import { ENTITY_AREA } from '../../_lib/entityArea';
import { MAX_SEND_ATTEMPTS } from '../../_lib/notify';
import { cleanMessage } from '../../../src/lib/errorText';

const DAYS = 7;
const ROWS_MAX = 200;

/** Enough of an address to recognise it: "a***@example.com", "***4567". */
export function partOfAddress(to: string): string {
  const at = to.lastIndexOf('@');
  if (at > 0) return `${to[0]}***${to.slice(at)}`;
  const digits = to.replace(/\D/g, '');
  return digits.length >= 7 ? `***${digits.slice(-4)}` : '***';
}

interface Failed { id: string; template: string; channel: string; recipient: string; error: string | null; queued_at: string; attempts: number; next_attempt_at: string | null; entity_table: string | null; entity_id: string | null }

/** GET /api/system/messages-not-sent: the emails and WhatsApp messages that failed in the last 7 days, the ones the bell
 *  counts (functions/api/nav/badges.ts mail_failed). For Finance, whom the bell tells, and for whoever has History. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const levels = await levelsFor(env, session);
  const sees = (area: string) => (levels[area] ?? 'none') !== 'none';
  if (!sees('finance') && !sees('health')) return fail('FORBIDDEN', 'Messages not sent is for Finance and for people who have History.', 403);

  const since = new Date(Date.now() - DAYS * 864e5).toISOString();
  const rows = await all<Failed>(env, `
    SELECT id, template, channel, recipient, error, queued_at, attempts, next_attempt_at, entity_table, entity_id
    FROM notification_log WHERE state = 'failed' AND queued_at >= ? ORDER BY queued_at DESC, id DESC LIMIT ${ROWS_MAX}`, since);
  const total = rows.length < ROWS_MAX ? rows.length
    : (await all<{ n: number }>(env, "SELECT count(*)::int AS n FROM notification_log WHERE state = 'failed' AND queued_at >= ?", since))[0].n;
  const named = rows.filter(r => r.entity_table && r.entity_id && sees(ENTITY_AREA[r.entity_table] ?? 'health'))
    .map(r => ({ entity_type: r.entity_table!, entity_id: r.entity_id! }));
  const names = await feedNames(env, named);
  return json({
    days: DAYS, total,
    data: rows.map(r => ({
      id: r.id, at: r.queued_at, what: r.template, channel: r.channel, to: partOfAddress(r.recipient),
      record: names[`${r.entity_table}:${r.entity_id}`] ?? null, reason: cleanMessage(r.error ?? '') || null,
      tries: Number(r.attempts), nextTry: Number(r.attempts) < MAX_SEND_ATTEMPTS ? r.next_attempt_at : null,
    })),
  });
};
