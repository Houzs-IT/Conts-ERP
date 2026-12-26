import { type Env } from '../../../_lib/db';
import { feRead, timings } from '../../../_lib/feRum';

/** GET /api/system/health/fe-perf — p50 / p95 per screen and measure (nav, sign_in, login_ready, longtask, lcp...). */
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => feRead(request, env, 'fe_perf',
  'SELECT blob2 AS route, blob3 AS metric, double1 AS value, _sample_interval AS weight', 'ORDER BY timestamp DESC LIMIT 50000',
  rows => timings(rows, r => `${r.route}|${r.metric}`)
    .map(({ first, hits, p50, p95 }) => ({ route: String(first.route), metric: String(first.metric), hits, p50, p95 }))
    .sort((a, b) => a.metric.localeCompare(b.metric) || b.p95 - a.p95)
    .slice(0, 200));
