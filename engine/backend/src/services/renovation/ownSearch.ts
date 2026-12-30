/* Owner, 29 Dec 2026: a person sees only their own records. The two searches list a sales document only to whoever
   may open it (scm/lib/sales-doc-scope.ts). */
import type { Context } from "hono";
import { isFullEverywhere, type ContsAccess } from "../../conts/access";
import type { Env, Variables } from "../../scm/env";
import { getSupabaseService } from "../../db/supabase";
import { activeCompanyId } from "../../scm/lib/companyScope";
import { visibleSalesOrders, visibleSalesRecords, type SalesRecordType } from "../../scm/lib/sales-doc-scope";
import { resolveSalesScopeIds } from "../../scm/lib/salesScope";
import { renovationSearch, type CompanyFragments, type RenoSearchHit, type RenoSearchKind } from "./renovationSearch";
import type { Db } from "./load";

const SALES_KINDS: ReadonlyArray<Extract<SalesRecordType, RenoSearchKind>> = ["sales_order", "delivery_order", "sales_invoice", "delivery_return", "quotation"];
/* Rows read per kind before the caller's own are picked out. */
const SCOPED_READ = 200;

export type OwnSearchContext = Context<{ Bindings: Env; Variables: Variables }>;

export async function ownRecordSearch(
  c: OwnSearchContext, userId: number, levels: ContsAccess, q: string, co: CompanyFragments, opts: { only?: RenoSearchKind | null; limit: number },
) {
  const db = c.env.DB as unknown as Db;
  const seesAll = isFullEverywhere(levels) || ![undefined, "none"].includes(levels.soSeeAllOrders);
  if (seesAll) return renovationSearch(db, q, levels, co, opts);
  const found = await renovationSearch(db, q, levels, co, { ...opts, limit: SCOPED_READ });
  /* The Property OS box arrives with no database client of its own. */
  if (!(c.get("supabase") as unknown)) c.set("supabase", getSupabaseService(c.env));
  c.set("houzsUser", { id: userId } as Variables["houzsUser"]);
  const ids = (kind: RenoSearchKind) => found.hits.filter((h) => h.kind === kind).map((h) => h.id);
  const seen = new Map<RenoSearchKind, Set<string>>();
  for (const kind of SALES_KINDS) {
    if (ids(kind).length) seen.set(kind, await visibleSalesRecords(c, kind, ids(kind), activeCompanyId(c) ?? 0));
  }
  /* A variation order here is a sales order amendment: it is its order's. */
  if (ids("vo").length) {
    const { data } = await c.get("supabase").from("so_amendments").select("id, so_doc_no").in("id", ids("vo"));
    const rows = (data ?? []) as Array<{ id: string; so_doc_no: string }>;
    const orders = await visibleSalesOrders(c, rows.map((r) => r.so_doc_no));
    seen.set("vo", new Set(rows.filter((r) => orders.has(r.so_doc_no)).map((r) => String(r.id))));
  }
  /* Consignment orders follow their salesperson, as their own screen does (scm/routes/consignment-orders.ts). */
  if (ids("consignment_order").length) {
    const scope = (await resolveSalesScopeIds(c.get("supabase"), c.env, userId, false)) ?? [];
    const { data } = await c.get("supabase").from("consignment_sales_orders").select("doc_no, salesperson_id")
      .eq("company_id", activeCompanyId(c) ?? 0).in("doc_no", ids("consignment_order"));
    const rows = (data ?? []) as Array<{ doc_no: string; salesperson_id: string | null }>;
    seen.set("consignment_order", new Set(rows.filter((r) => r.salesperson_id && scope.includes(r.salesperson_id)).map((r) => r.doc_no)));
  }
  const taken = new Map<RenoSearchKind, number>();
  const hits = found.hits.filter((h: RenoSearchHit) => {
    const mine = seen.get(h.kind);
    if (mine && !mine.has(h.id)) return false;
    const n = (taken.get(h.kind) ?? 0) + 1;
    taken.set(h.kind, n);
    return n <= opts.limit;
  });
  return { ...found, hits };
}
