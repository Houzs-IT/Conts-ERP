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
import { ownRecordSearch, type OwnSearchContext } from "../../services/renovation/ownSearch";
import { brandVisibleSql, loadBrandSide } from "../../services/projectBrandScope";
import { AREA_OF, RENO_SEARCH_KINDS, kindsFor, type RenoSearchKind } from "../../services/renovation/renovationSearch";
import { contsSavedAccess, fullEverywhere, type ContsAccess } from "../access";

const app = new Hono<{ Bindings: Env }>();

/** The levels this engine account searches with. */
export async function searchLevelsOf(env: Env, user: { role_name: string; permissions: string[] }): Promise<ContsAccess> {
  if (user.permissions.includes("*")) return fullEverywhere();
  return (await contsSavedAccess(env, user.role_name)) ?? {};
}

/** Property OS's names for the areas whose level opens each kind (its Permissions chart). */
const AREA_LABEL: Record<string, string> = {
  projects: "Projects", scSales: "Sales", scInvoices: "Invoices", scProcurement: "Purchasing", serviceCases: "Service cases",
  scConsignment: "Consignment", scWarehouse: "Warehouse",
};

/**
 * The kinds this person's levels leave out of the search, each with the reason, so the connector can refuse with the
 * reason instead of answering "nothing numbered" (live test, 13 Dec 2026). `saved` is false when the role has no
 * levels saved at all: an engine role that is neither "*" nor one Property OS signs on with, or a Property OS role
 * whose last sign-on carried an area set this engine does not read (it is saved again at the next sign-on).
 */
export function notSearchedKinds(levels: ContsAccess, saved: boolean): { kind: RenoSearchKind; reason: string }[] {
  const open = new Set(kindsFor(levels));
  return RENO_SEARCH_KINDS.filter((k) => !open.has(k)).map((kind) => ({
    kind,
    reason: saved
      ? `your role has no access level for ${AREA_OF[kind].map((a) => AREA_LABEL[a] ?? a).join(" or ")} in Property OS's Permissions chart`
      : "your role has no saved access levels from Property OS yet (open Dream Crafter ERP once from Property OS to save them)",
  }));
}

app.get("/", async (c) => {
  const user = c.get("user");
  const q = (c.req.query("q") ?? "").slice(0, 80);
  const onlyRaw = c.req.query("only") ?? "";
  const only = (RENO_SEARCH_KINDS as readonly string[]).includes(onlyRaw) ? (onlyRaw as RenoSearchKind) : null;
  const n = Number(c.req.query("limit") ?? "");
  const limit = Number.isInteger(n) && n >= 1 && n <= 51 ? n : 10;
  const db = c.env.DB as unknown as Db;
  const levels = await searchLevelsOf(c.env, user);
  const result = await ownRecordSearch(c as unknown as OwnSearchContext, user.id, levels, q, {
    active: (col) => activeCompanySql(c, col),
    allowed: (col) => allowedCompaniesSql(c, col),
    projectBrand: brandVisibleSql(await loadBrandSide(db, user)),
  }, { only, limit });
  c.header("Cache-Control", "no-store");
  const notSearched = notSearchedKinds(levels, Object.keys(levels).length > 0).filter((x) => !only || x.kind === only);
  return c.json(notSearched.length ? { ...result, notSearched } : result);
});

export default app;
