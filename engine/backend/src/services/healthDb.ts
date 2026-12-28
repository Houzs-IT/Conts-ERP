import type { Handler } from "hono";
import type { Env } from "../types";
import { getSql, resolveDatabaseUrl } from "../db/pg";
import { getSupabaseService } from "../db/supabase";

export const HEALTH_DB_TIMEOUT_MS = 8000;

/**
 * Public `GET /health/db`, asked by the IT Hub: one real question on both ways the screens read, Postgres over
 * Hyperdrive and Supabase REST. The reply carries `ok` and `db_ms` only. `now()` because Hyperdrive answers a
 * repeated plain SELECT from its own store. The client is not ended: see middleware/db.ts.
 */
export const healthDb: Handler<{ Bindings: Env }> = async (c) => {
  const started = Date.now();
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ok = false;
  const askPostgres = async () => {
    await getSql(resolveDatabaseUrl(c.env))`select now()`;
  };
  const askRest = async () => {
    const { error } = await getSupabaseService(c.env).from("warehouses").select("id").limit(1).abortSignal(abort.signal);
    if (error) throw new Error(`rest: ${error.message}`);
  };
  try {
    await Promise.race([
      Promise.all([askPostgres(), askRest()]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(new Error(`no answer in ${HEALTH_DB_TIMEOUT_MS} ms`));
        }, HEALTH_DB_TIMEOUT_MS);
      }),
    ]);
    ok = true;
  } catch (e) {
    console.error("[health-db] failed:", e);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  c.header("Cache-Control", "no-store");
  return c.json({ ok, db_ms: Date.now() - started }, ok ? 200 : 503);
};
