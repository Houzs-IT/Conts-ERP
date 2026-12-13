// Conts only: GET /api/record-search?q=&only=&limit=, the same record search as Property OS's top-bar box
// (services/renovation/renovationSearch.ts), for a signed-in engine session. Mounted behind the staff sign-in gate, so
// the Dream Crafter AI Connector's search and get_document (./routes.ts) read it AS THE PERSON: their company scope
// from companyContext, the project brands they may see, and the kinds their role's Permissions chart levels open.
// The levels are the ones Property OS sent at the person's last sign-on (conts/access.ts saves them per role);
// a role holding every key ("*") searches every kind. Matches only: no money, no record contents.
import { Hono } from "hono";
import type { Env } from "../../types";
import { activeCompanySql, allowedCompaniesSql } from "../../scm/lib/companyScope";
import type { Db } from "../../services/renovation/load";
import { brandVisibleSql, loadBrandSide } from "../../services/projectBrandScope";
import { RENO_SEARCH_KINDS, renovationSearch, type RenoSearchKind } from "../../services/renovation/renovationSearch";
import { contsSavedAccess, fullEverywhere, type ContsAccess } from "../access";

const app = new Hono<{ Bindings: Env }>();

/** The levels this engine account searches with. */
export async function searchLevelsOf(env: Env, user: { role_name: string; permissions: string[] }): Promise<ContsAccess> {
  if (user.permissions.includes("*")) return fullEverywhere();
  return (await contsSavedAccess(env, user.role_name)) ?? {};
}

app.get("/", async (c) => {
  const user = c.get("user");
  const q = (c.req.query("q") ?? "").slice(0, 80);
  const onlyRaw = c.req.query("only") ?? "";
  const only = (RENO_SEARCH_KINDS as readonly string[]).includes(onlyRaw) ? (onlyRaw as RenoSearchKind) : null;
  const n = Number(c.req.query("limit") ?? "");
  const limit = Number.isInteger(n) && n >= 1 && n <= 51 ? n : 10;
  const db = c.env.DB as unknown as Db;
  const result = await renovationSearch(db, q, await searchLevelsOf(c.env, user), {
    active: (col) => activeCompanySql(c, col),
    allowed: (col) => allowedCompaniesSql(c, col),
    projectBrand: brandVisibleSql(await loadBrandSide(db, user)),
  }, { only, limit });
  c.header("Cache-Control", "no-store");
  return c.json(result);
});

export default app;
