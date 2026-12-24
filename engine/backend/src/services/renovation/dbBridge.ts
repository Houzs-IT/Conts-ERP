import type { RenoDb } from "../../scm/lib/renovation-db";
import { rewriteDialect, toPgPlaceholders } from "../../db/d1-compat";
import type { Db, DbStmt } from "./load";

export function renoDbFromD1(db: Db): RenoDb {
  return {
    async q<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
      const res = await db.prepare(text.replace(/\$(\d+)/g, "?$1")).bind(...params.map((p) => (p === undefined ? null : p))).all<T>();
      return (res.results ?? []) as T[];
    },
  };
}

export function d1FromRenoDb(db: RenoDb): Db {
  const stmt = (sql: string, args: unknown[] = []): DbStmt => {
    const text = toPgPlaceholders(rewriteDialect(sql));
    return {
      bind: (...next: unknown[]) => stmt(sql, next),
      all: async <T>() => ({ results: await db.q<T>(text, args) }),
      first: async <T>() => ((await db.q<T>(text, args))[0] ?? null),
      run: async () => db.q(text, args),
    };
  };
  return {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: DbStmt[]) => {
      const out: unknown[] = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}
