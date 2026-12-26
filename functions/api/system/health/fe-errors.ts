import { type Env } from '../../../_lib/db';
import { feRead } from '../../../_lib/feRum';

/** GET /api/system/health/fe-errors — the commonest page faults, per screen and message. */
export const onRequestGet: PagesFunction<Env> = ({ request, env }) => feRead(request, env, 'fe_error',
  'SELECT blob2 AS route, blob3 AS msg, blob4 AS stack, sum(_sample_interval) AS n', 'GROUP BY route, msg, stack ORDER BY n DESC LIMIT 100',
  rows => {
    // One line per screen and message: two builds give the same fault two stacks.
    const found = new Map<string, { route: string; msg: string; stack: string; hits: number }>();
    for (const r of rows) {
      const key = `${r.route}|${r.msg}`;
      const g = found.get(key) ?? { route: String(r.route), msg: String(r.msg), stack: String(r.stack), hits: 0 };
      g.hits += Number(r.n) || 0;
      found.set(key, g);
    }
    return [...found.values()].sort((a, b) => b.hits - a.hits).slice(0, 20);
  });
