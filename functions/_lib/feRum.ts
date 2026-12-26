import { type Env, all, json, fail } from './db';
import { requireSession } from './auth';
import { maskPath, scrubText } from '../../src/lib/feRumMask';

/**
 * Front-end telemetry in Cloudflare Analytics Engine: how an event is written (functions/api/fe-rum/event.ts) and read
 * back (functions/api/system/health/fe-*.ts). One data point per event:
 *   blob1 kind (fe_error | fe_perf | fe_api | fe_stuck), blob2 screen, blob5 user id, double1 milliseconds;
 *   error: blob3 message, blob4 stack. perf: blob3 metric. api: blob3 endpoint, blob4 method, blob6 status (0 = no answer).
 */
export const MAX_EVENTS = 50;
export const MAX_BODY = 64_000;

const str = (v: unknown, max: number) => String(v ?? '').slice(0, max);

/** The data point for one event sent by a browser, or null when it is not one. Addresses are masked again here. */
export function dataPoint(event: unknown, userId: string): AnalyticsEngineDataPoint | null {
  if (!event || typeof event !== 'object') return null;
  const e = event as Record<string, unknown>;
  const route = str(maskPath(str(e.route, 500)), 200);
  const user = userId.slice(0, 64);
  const point = (kind: string, b3: string, b4: string, extra: string[] = [], doubles: number[] = []) =>
    ({ indexes: [kind], blobs: [kind, route, b3, b4, user, ...extra], doubles });
  if (e.kind === 'error') return point('fe_error', scrubText(str(e.msg, 1000)).slice(0, 200), scrubText(str(e.stack, 2000)).slice(0, 400));
  const value = Number(e.value);
  if (typeof e.value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  if (e.kind === 'perf') return point('fe_perf', str(e.metric, 32), '', [], [value]);
  if (e.kind === 'api') return point('fe_api', str(maskPath(str(e.endpoint, 500)), 200), str(e.method, 8), [str(e.status, 8)], [value]);
  if (e.kind === 'stuck') return point('fe_stuck', '', '', [], [value]);
  return null;
}

const WINDOWS = { '24h': "INTERVAL '1' DAY", '7d': "INTERVAL '7' DAY", '30d': "INTERVAL '30' DAY" } as const;
export type Row = Record<string, unknown>;

async function runSql(env: Env, sql: string): Promise<Row[]> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/analytics_engine/sql`, {
    method: 'POST', headers: { authorization: `Bearer ${env.AE_QUERY_TOKEN}` }, body: sql,
  });
  if (!res.ok) throw new Error(`Analytics Engine ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()) as { data?: Row[] }).data ?? [];
}

/**
 * One reader endpoint: management only, the same rule as GET /api/system/health. `select` is the statement up to
 * FROM, `tail` what follows the WHERE. ?range=24h (default) | 7d | 30d. `connected` is false when the readers are not
 * set up, so an empty board is not read as a healthy one.
 */
export async function feRead(request: Request, env: Env, kind: string, select: string, tail: string, shape: (rows: Row[]) => unknown[] | Promise<unknown[]>) {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'System health is visible to management, finance and operations managers.', 403);
  const asked = new URL(request.url).searchParams.get('range') ?? '';
  const range = asked in WINDOWS ? asked as keyof typeof WINDOWS : '24h';
  const dataset = env.ERP_METRICS_DATASET ?? '';
  if (!env.CF_ACCOUNT_ID || !env.AE_QUERY_TOKEN || !/^\w+$/.test(dataset)) return json({ data: [], range, connected: false });
  let rows: Row[];
  try {
    rows = await runSql(env, `${select} FROM ${dataset} WHERE blob1 = '${kind}' AND timestamp > NOW() - ${WINDOWS[range]} ${tail}`);
  } catch (e) {
    console.error(e);
    return fail('UPSTREAM', 'The measurements could not be read just now. Try again in a moment.', 502);
  }
  return json({ data: await shape(rows), range, connected: true });
}

/** Rows grouped by `key`, each group with its count and timings: AE SQL has no percentile function. */
export function timings(rows: Row[], key: (r: Row) => string) {
  const groups = new Map<string, { first: Row; samples: [number, number][] }>();
  for (const r of rows) {
    const k = key(r);
    const g = groups.get(k) ?? { first: r, samples: [] };
    // _sample_interval: how many real events this row stands for.
    g.samples.push([Number(r.value) || 0, Number(r.weight) || 1]);
    groups.set(k, g);
  }
  return [...groups.values()].map(({ first, samples }) => {
    samples.sort((a, b) => a[0] - b[0]);
    const hits = samples.reduce((n, s) => n + s[1], 0);
    const pick = (p: number) => {
      let seen = 0;
      return Math.round((samples.find(s => (seen += s[1]) > hits * p) ?? samples[samples.length - 1])[0]);
    };
    return { first, hits, p50: pick(0.5), p95: pick(0.95), max: Math.round(samples[samples.length - 1][0]) };
  });
}

/** Adds each person's name; "Not signed in" for the sign-in screen and ended sessions. */
export async function withNames<T extends { userId: string }>(env: Env, rows: T[]) {
  const ids = [...new Set(rows.map(r => r.userId).filter(Boolean))];
  const users = ids.length
    ? await all<{ id: string; full_name: string }>(env, `SELECT id, full_name FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids)
    : [];
  const names = new Map(users.map(u => [u.id, u.full_name]));
  return rows.map(r => ({ ...r, userName: r.userId ? names.get(r.userId) ?? 'Removed account' : 'Not signed in' }));
}
