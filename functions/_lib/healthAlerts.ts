import { type Env, all, run, nowIso } from './db';
import { notifyUsers } from './notify';
import type { Check } from './systemHealth';

const PREFIX = 'health.alert.';
const REPORTS_BEFORE_ALERT = 2;

export interface Seen { bad: boolean; reports: number; since: string; alerted: boolean }

export const isAlarm = (c: Check) => c.status === 'critical' || (c.key === 'channels' && c.status === 'warning');

export function step(prev: Seen | null, c: Check, now: string): { next: Seen; send: 'alert' | 'recovered' | null } {
  if (isAlarm(c)) {
    const reports = prev?.bad ? prev.reports + 1 : 1;
    const since = prev?.bad ? prev.since : now;
    const alerted = prev?.bad ? prev.alerted : false;
    const due = !alerted && reports >= (c.key === 'channels' ? 1 : REPORTS_BEFORE_ALERT);
    return { next: { bad: true, reports, since, alerted: alerted || due }, send: due ? 'alert' : null };
  }
  const next = { bad: false, reports: 0, since: prev?.bad ? now : prev?.since ?? now, alerted: false };
  return { next, send: prev?.bad && prev.alerted ? 'recovered' : null };
}

const myt = (iso: string) => {
  const t = new Date(Date.parse(iso) + 8 * 3600e3).toISOString();
  return `${t.slice(8, 10)}/${t.slice(5, 7)} ${t.slice(11, 16)}`;
};

export async function alertOnChanges(env: Env, checks: Check[], origin: string): Promise<string[]> {
  try {
    const rows = await all<{ key: string; value: string }>(env, `SELECT key, value FROM settings WHERE key LIKE '${PREFIX}%'`);
    const seen = new Map(rows.map(r => {
      try { return [r.key.slice(PREFIX.length), JSON.parse(r.value) as Seen] as const; } catch { return [r.key.slice(PREFIX.length), null] as const; }
    }));
    const now = nowIso();
    const page = `${origin}/system/health`;
    const changed: { key: string; value: string; updated_at: string }[] = [];
    const sent: string[] = [];
    for (const c of checks) {
      const prev = seen.get(c.key) ?? null;
      const { next, send } = step(prev, c, now);
      if (JSON.stringify(next) !== JSON.stringify(prev)) changed.push({ key: `${PREFIX}${c.key}`, value: JSON.stringify(next), updated_at: now });
      if (!send) continue;
      const channel = c.key === 'channels';
      const title = send === 'alert'
        ? (channel ? `Channel problem: ${c.summary}` : `System health: ${c.label} needs attention`)
        : (channel ? 'Channels are working again' : `System health: ${c.label} is working again`);
      const body = send === 'alert'
        ? [`${c.summary}.`, c.detail, `Since ${myt(next.since)} (Malaysia time). See ${page}`].filter(Boolean).join('\n\n')
        : `Back to normal at ${myt(now)} (Malaysia time), after it started at ${myt(prev!.since)}. See ${page}`;
      await notifyUsers(env, { roles: ['management'] }, {
        kind: send === 'alert' ? 'health.alert' : 'health.recovered', title, body, link: '/system/health',
        entityTable: 'system_health', entityId: c.key, dedupeKey: `health:${c.key}:${send === 'alert' ? next.since : `${prev!.since}:ok`}`, email: true,
      });
      sent.push(`${send}: ${c.label}`);
    }
    if (changed.length) {
      await run(env, `
        INSERT INTO settings (key, value, updated_at)
        SELECT x.key, x.value, x.updated_at FROM jsonb_to_recordset(?::text::jsonb) AS x(key text, value text, updated_at text)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, JSON.stringify(changed));
    }
    return sent;
  } catch (e) {
    console.error('Health alerts not checked', e instanceof Error ? e.message : e);
    return [];
  }
}
