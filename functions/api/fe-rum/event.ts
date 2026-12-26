import { type Env, json, fail } from '../../_lib/db';
import { readCookie, readSession } from '../../_lib/auth';
import { dataPoint, MAX_EVENTS, MAX_BODY } from '../../_lib/feRum';

/**
 * POST /api/fe-rum/event — front-end telemetry from the browser (src/lib/fe-rum.ts), written to Analytics Engine.
 * Public: the sign-in screen and an ended session must still be able to report. A signed-in person's id is attached
 * when their cookie is good. It reads and changes no record; without the ERP_METRICS binding it keeps nothing.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const text = await request.text();
  if (text.length > MAX_BODY) return fail('VALIDATION', 'Too much was sent at once.', 413);
  let events: unknown;
  try { events = (JSON.parse(text) as { events?: unknown }).events; } catch { return fail('VALIDATION', 'That could not be read.', 400); }
  const batch = Array.isArray(events) ? events.slice(0, MAX_EVENTS) : [];
  const session = await readSession(env.SESSION_SECRET, readCookie(request));
  for (const event of batch) {
    const point = dataPoint(event, session?.userId ?? '');
    if (!point) continue;
    try { env.ERP_METRICS?.writeDataPoint(point); } catch { /* telemetry never breaks the page */ }
  }
  return json({ data: { received: batch.length } });
};
