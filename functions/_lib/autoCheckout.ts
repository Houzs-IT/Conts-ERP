import { type Env, all, run, nowIso, mytToday, afterResponse } from './db';

export async function closePastStays(env: Env) {
  const today = mytToday();
  const moved = await all<{ id: string; check_out: string }>(env, `
    UPDATE reservations SET state = 'checked_out', updated_at = ?
    WHERE state = 'checked_in' AND check_out < ?
    RETURNING id, check_out`, nowIso(), today);
  if (moved.length) {
    const rows = moved.map(r => ({ id: r.id, after: JSON.stringify({ state: 'checked_out', reason: `Checkout date ${r.check_out} has passed` }) }));
    await run(env, `
      INSERT INTO audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at)
      SELECT NULL, 'System', 'reservation.status', 'reservations', x.id, ?, x.after, 'system', ?
      FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, after text)`,
      JSON.stringify({ state: 'checked_in' }), nowIso(), JSON.stringify(rows));
  }
  return moved.length;
}

let lastRun = 0;
export function closePastStaysSometimes(env: Env, waitUntil: (p: Promise<unknown>) => void) {
  const now = Date.now();
  if (now - lastRun < 15 * 60_000) return;
  lastRun = now;
  afterResponse(waitUntil, () => closePastStays(env).catch(() => { lastRun = 0; }));
}
