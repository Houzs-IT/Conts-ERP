import { type Env } from '../../../_lib/db';
import { feRead, withNames } from '../../../_lib/feRum';

/** GET /api/system/health/fe-stuck — who waited 15 seconds or more on which screen. */
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => feRead(request, env, 'fe_stuck',
  'SELECT blob2 AS route, blob5 AS user_id, sum(_sample_interval) AS n, max(double1) AS max_ms', 'GROUP BY route, user_id ORDER BY n DESC LIMIT 100',
  rows => withNames(env, rows.map(r => ({ route: String(r.route), userId: String(r.user_id ?? ''), hits: Number(r.n) || 0, maxMs: Math.round(Number(r.max_ms) || 0) }))));
