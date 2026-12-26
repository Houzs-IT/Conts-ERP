import { count } from './format';

/** System health's band at the top and its "What needs attention" list read one rule, so the band names what the list
 *  shows (walk W8-28: the band named only Background jobs while five items sat in the list). An integration that was never
 *  set up is not a fault (Channex stays off on purpose until the cutover, owner's reviewer 26 Dec 2026): it is named on its
 *  own neutral line, so the band stays green when nothing is actually wrong. */
export type CheckStatus = 'ok' | 'warning' | 'critical' | 'off';
export interface HealthCheck { key: string; label: string; status: CheckStatus; summary: string; detail?: string; notSetUp?: boolean }
export interface HealthLive {
  db: { ok: boolean; latency_ms: number; error?: string };
  r2: { bound: boolean; ok: boolean; latency_ms: number };
  counts: { users_active: number };
  checks: HealthCheck[];
}
export type BandTone = 'green' | 'amber' | 'red';

// A warm database ping is well under a second; a pooled connection that went cold takes several.
export const SLOW_MS = 2500, VERY_SLOW_MS = 6000;
export const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);

/** What needs attention: every check not working or asking for a look. */
export const needsAttention = <C extends HealthCheck>(checks: readonly C[]): C[] =>
  checks.filter(c => c.status === 'critical' || c.status === 'warning');

/** The integrations never set up (Email, Channex, WhatsApp, HostPlatform when their keys are missing). */
export const notSetUp = <C extends HealthCheck>(checks: readonly C[]): C[] => checks.filter(c => !!c.notSetUp);

/** "Not set up: Channex, WhatsApp", or null when everything is set up. */
export function notSetUpLine(checks: readonly HealthCheck[]): string | null {
  const names = notSetUp(checks).map(c => c.label);
  return names.length ? `Not set up: ${names.join(', ')}` : null;
}

/** The band: red for what is not working, amber for anything else that needs attention, green when nothing does. It
 *  names every check the What needs attention list holds, and none that is only not set up. */
export function healthBand(d: HealthLive): { tone: BandTone; label: string; detail: string } {
  const detail = `DB ${fmtMs(d.db.latency_ms)} · Storage ${d.r2.bound ? fmtMs(d.r2.latency_ms) : '—'} · ${count(d.counts.users_active)} active users`;
  if (!d.db.ok) return { tone: 'red', label: 'Database unreachable', detail: d.db.error || detail };
  if (d.db.latency_ms >= VERY_SLOW_MS) return { tone: 'red', label: `Database very slow (${fmtMs(d.db.latency_ms)})`, detail };
  const listed = needsAttention(d.checks);
  const critical = listed.filter(c => c.status === 'critical');
  const rest = listed.filter(c => c.status !== 'critical').map(c => c.label);
  const down = [d.r2.bound && !d.r2.ok ? 'File storage' : '', ...critical.map(c => c.label)].filter(Boolean);
  if (down.length) return { tone: 'red', label: `${down.join(' + ')} not working${rest.length ? ` · needs attention: ${rest.join(', ')}` : ''}`, detail: critical[0]?.detail ?? detail };
  if (d.db.latency_ms >= SLOW_MS) return { tone: 'amber', label: `Investigate: database connection warming up${rest.length ? ` · needs attention: ${rest.join(', ')}` : ''}`, detail };
  if (rest.length) return { tone: 'amber', label: `Needs attention: ${rest.join(', ')}`, detail };
  return { tone: 'green', label: 'All systems normal', detail };
}
