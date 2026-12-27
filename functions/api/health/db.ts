import { type Env, json, one } from '../../_lib/db';

export const HEALTH_DB_TIMEOUT_MS = 8000;

/** GET /api/health/db — public, asked by the IT Hub: one real question to the database, the way the screens ask it.
 *  The reply is ok and db_ms only; what went wrong stays in our own log. now(), because Hyperdrive answers a
 *  repeated plain SELECT from its own store without the database. */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ok = false;
  try {
    await Promise.race([
      one(env, 'select now() as now'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${HEALTH_DB_TIMEOUT_MS} ms`)), HEALTH_DB_TIMEOUT_MS);
      }),
    ]);
    ok = true;
  } catch (e) {
    console.error('health/db failed', e);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  return json({ ok, db_ms: Date.now() - started }, ok ? 200 : 503, { 'cache-control': 'no-store' });
};
