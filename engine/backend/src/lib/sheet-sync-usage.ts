import type { MiddlewareHandler } from "hono";
import type { Env } from "../types";

const MOUNT = "/api/delivery-sheet";

const MAX_LABEL = 80;

export const SHEET_USAGE_UPSERT_SQL = `
  INSERT INTO scm.sheet_sync_usage (endpoint, day, calls, rows_out, errors, first_at, last_at)
  VALUES (?, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date, 1, ?, ?, now(), now())
  ON CONFLICT (endpoint, day) DO UPDATE SET
    calls    = sheet_sync_usage.calls + 1,
    rows_out = sheet_sync_usage.rows_out + EXCLUDED.rows_out,
    errors   = sheet_sync_usage.errors + EXCLUDED.errors,
    last_at  = now()`;

export function sheetUsageEndpoint(method: string, routePath: string): string {
  const path = routePath.startsWith(MOUNT) ? routePath : `${MOUNT}${routePath.startsWith("/") ? "" : "/"}${routePath}`;
  return `${method.toUpperCase()} ${path}`.slice(0, MAX_LABEL);
}

type UsageDb = {
  prepare(sql: string): { bind(...binds: unknown[]): { run(): Promise<unknown> } };
};

export async function recordSheetUsage(
  db: UsageDb | undefined,
  endpoint: string,
  rows: number,
  errored: boolean,
): Promise<void> {
  if (!db) return;
  try {
    await db
      .prepare(SHEET_USAGE_UPSERT_SQL)
      .bind(endpoint, Number.isFinite(rows) && rows > 0 ? Math.floor(rows) : 0, errored ? 1 : 0)
      .run();
  } catch (e) {
    console.error(`[sheet-usage] ${endpoint}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export type SheetUsageVars = { sheetAuthed?: boolean; usageRows?: number };

export const sheetUsageCounter: MiddlewareHandler<{ Bindings: Env; Variables: SheetUsageVars }> = async (c, next) => {
  await next();
  if (!c.get("sheetAuthed")) return;
  const endpoint = sheetUsageEndpoint(c.req.method, c.req.routePath || new URL(c.req.url).pathname);
  const write = recordSheetUsage(c.env.DB, endpoint, c.get("usageRows") ?? 0, c.res.status >= 400);
  try {
    c.executionCtx.waitUntil(write);
  } catch {
    await write;
  }
};
