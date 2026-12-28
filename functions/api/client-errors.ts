import { type Env, json, fail, run } from '../_lib/db';
import { requireSession } from '../_lib/auth';
import { ERROR_KINDS, cleanAddress, cleanMessage, type ErrorKind } from '../../src/lib/errorText';

/** Matches the browser's batch (src/lib/errorReporter.ts). */
const EVENTS_MAX = 20;
const BODY_MAX = 32_000;
const COUNT_MAX = 100;
const DAY = 864e5;

/** One event as it is stored, or null when it is not one. Nothing about who sent it is read from the body. */
export function toRow(e: unknown, now: number) {
  const x = (e ?? {}) as Record<string, unknown>;
  if (!ERROR_KINDS.includes(x.kind as ErrorKind)) return null;
  const message = typeof x.message === 'string' ? cleanMessage(x.message) : '';
  if (!message) return null;
  const at = typeof x.happenedAt === 'string' ? Date.parse(x.happenedAt) : NaN;
  const whole = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null);
  return {
    id: crypto.randomUUID(),
    // The browser's clock only when it is believable.
    happened_at: new Date(at <= now && at > now - DAY ? at : now).toISOString(),
    kind: x.kind as ErrorKind,
    page: typeof x.page === 'string' ? cleanAddress(x.page) : '',
    api: typeof x.api === 'string' && x.api ? cleanAddress(x.api) : null,
    status: whole(x.status, 100, 599),
    message,
    count: whole(x.count, 1, COUNT_MAX) ?? 1,
  };
}

/** POST /api/client-errors { events } — faults seen on the signed-in person's own screen (migration 0544). */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const raw = await request.text();
  if (raw.length > BODY_MAX) return fail('VALIDATION', 'That report is too large.', 413);
  let events: unknown;
  try { events = (JSON.parse(raw) as { events?: unknown })?.events; } catch { events = null; }
  if (!Array.isArray(events)) return fail('VALIDATION', 'That report could not be read.', 422);
  const now = Date.now();
  const rows = events.slice(0, EVENTS_MAX).map(e => toRow(e, now)).filter(r => r !== null);
  if (rows.length) {
    await run(env, `INSERT INTO client_errors (id, happened_at, kind, page, api, status, message, user_label, count)
      SELECT x.id, x.happened_at, x.kind, x.page, x.api, x.status, x.message, ?, x.count
      FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, happened_at text, kind text, page text, api text, status int, message text, count int)`,
      session.fullName || session.userId, JSON.stringify(rows));
  }
  return json({ stored: rows.length });
};
