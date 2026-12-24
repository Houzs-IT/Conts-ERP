import { drizzle } from "drizzle-orm/postgres-js";
import type { SQLWrapper } from "drizzle-orm";
import type { Env } from "../types";
import { getSql, resolveDatabaseUrl } from "./pg";
import * as schema from "./schema.pg";

export function getDb(env: Env) {
  const db = drizzle(getSql(resolveDatabaseUrl(env)), { schema });
  return Object.assign(db, {
    async get<T extends Record<string, unknown> = Record<string, unknown>>(
      query: SQLWrapper | string,
    ): Promise<T> {
      const rows = await db.execute<T>(query);
      return rows[0] as T;
    },
  });
}

export type DB = ReturnType<typeof getDb>;
export { schema };
