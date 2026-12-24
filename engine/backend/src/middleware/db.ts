import { createMiddleware } from "hono/factory";
import type { Env } from "../types";
import { getSql, resolveDatabaseUrl } from "../db/pg";
import { d1Compat } from "../db/d1-compat";

export const dbInject = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  const url = resolveDatabaseUrl(c.env);
  if (!url) return next();
  c.env = { ...c.env, DB: d1Compat(() => getSql(url)) as unknown as D1Database };
  await next();
});

export function withPgDb(env: Env): Env {
  const url = resolveDatabaseUrl(env);
  if (!url) return env;
  return { ...env, DB: d1Compat(() => getSql(url)) as unknown as D1Database };
}
