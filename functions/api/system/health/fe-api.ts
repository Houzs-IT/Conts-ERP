import { type Env } from '../../../_lib/db';
import { feRead, timings, withNames } from '../../../_lib/feRum';

/** GET /api/system/health/fe-api — slow (3 s or more) and failed calls as the person waited for them; failures first. */
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => feRead(request, env, 'fe_api',
  'SELECT blob2 AS route, blob3 AS endpoint, blob4 AS method, blob6 AS status, blob5 AS user_id, double1 AS value, _sample_interval AS weight', 'ORDER BY timestamp DESC LIMIT 50000',
  rows => {
    const failed = (status: string) => (status === '0' || status.startsWith('5') ? 1 : 0);
    // Newest rows come first, so the screen and person shown are the latest ones.
    return withNames(env, timings(rows, r => `${r.endpoint}|${r.method}|${r.status}`)
      .map(({ first, hits, p50, p95, max }) => ({ endpoint: String(first.endpoint), method: String(first.method), status: String(first.status), hits, p50, p95, max, route: String(first.route), userId: String(first.user_id ?? '') }))
      .sort((a, b) => failed(b.status) - failed(a.status) || b.p95 - a.p95)
      .slice(0, 50));
  });
