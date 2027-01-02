// Conts only: the IR CRM (the sales team's quotation app) and this ERP (user, 23 Dec 2026).
//
//   server to server, IR_CRM_KEY as a Bearer token (at least 32 characters; unset, every call is refused):
//     GET  /api/conts-ir-crm/skus?after=<code>&limit=<n>   the SKU master a page at a time: selling price and main supplier's name, never a cost
//     POST /api/conts-ir-crm/skus/lookup { codes }         the same for the codes named (at most 100): what push.ts said changed
//     POST /api/conts-ir-crm/handoffs[?again=1]            keeps one quotation, answers the address that opens it
//     POST /api/conts-ir-crm/salespeople { emails }        who sold orders here, by name (orders.ts); read only
//     POST /api/conts-ir-crm/sales-orders { salespeople, after }  the orders of the people named, a page at a time; read only
//   the signed-in salesperson, behind the Sales Orders guard (scm/routes/ir-quote-orders.ts):
//     GET  /api/scm/mfg-sales-orders/ir-quote/:id          the quotation, to fill New Sales Order
//     POST /api/scm/mfg-sales-orders/ir-quote/:id/order    { docNo } the order it became
//
// Keeping a quotation raises nothing: the order is made by the person pressing Create, through the usual route.
import { Hono, type MiddlewareHandler } from "hono";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "../../db/complete-client";
import type { Env } from "../../types";
import { timingSafeEqualStr } from "../../services/auth";
import { resolveDefaultParty, type BindingForParty } from "../../scm/lib/default-supply-party";
import { readMfgProductBindings } from "../../scm/lib/supplier-bindings";
import { mfgPhotoUrl } from "../../scm/routes/mfg-product-photos";
import { PUSH_CODES } from "./push";
import { parseHandoff, skuToWire, type SkuRow } from "./model";
import type { Db } from "../../services/renovation/load";
import { batchesOf, MAX_EMAILS, MAX_PEOPLE, ordersOf, parseEmails, parsePeople, salespeople } from "./orders";

/** Property OS's and the engine's one company (as conts/pnl-rental-split.ts reads the books). */
const COMPANY = 1;
const PAGE = 500;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm schema has no generated types
type Scm = SupabaseClient<any, any, any>;
type KeyEnv = { Bindings: Env; Variables: { scm: Scm } };

export function keyAccepted(configured: string | undefined, header: string | undefined): boolean {
  const key = (configured ?? "").trim();
  const given = (header ?? "").replace(/^Bearer\s+/i, "").trim();
  return key.length >= 32 && given !== "" && timingSafeEqualStr(given, key);
}

const withKey: MiddlewareHandler<KeyEnv> = async (c, next) => {
  c.header("Cache-Control", "no-store");
  if (!keyAccepted(c.env.IR_CRM_KEY, c.req.header("authorization"))) return c.json({ error: "not_allowed", message: "Not allowed." }, 401);
  c.set("scm", createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }).schema("scm") as unknown as Scm);
  await next();
};

/** The address a salesperson opens: Property OS signs them in, then shows New Sales Order filled from the quotation. */
export const orderAddress = (site: string, id: string) =>
  `${site.replace(/\/+$/, "")}/engine?path=${encodeURIComponent(`/scm/sales-orders/new?irQuote=${id}`)}`;

const SKU_FIELDS = "id, code, name, description, category_group, sub_category, uom, status, sell_price_sen, updated_at, model:product_models(model_code, name), photos:mfg_product_photos(r2_key, thumb_key, is_primary, sort_order)";

/** Each SKU's main supplier by name, by the Products page's own rule; null when they could not be read. No price is read. */
export async function mainSuppliers(scm: Scm, codes: string[]): Promise<Map<string, string> | null> {
  const { data, error } = await readMfgProductBindings<Omit<BindingForParty, "unit_price_sen"> & { item_code: string }>(scm, { codes, companyId: COMPANY, select: "id, item_code, supplier_id, is_main_supplier" });
  if (error) { console.error("[ir-crm] suppliers", error.message); return null; }
  const byCode = new Map<string, BindingForParty[]>();
  for (const b of data) byCode.set(b.item_code, [...(byCode.get(b.item_code) ?? []), { ...b, unit_price_sen: null }]);
  const mains = [...byCode].flatMap(([code, list]) => { const id = resolveDefaultParty(list)?.supplierId; return id ? [{ code, id }] : []; });
  if (!mains.length) return new Map();
  const { data: found, error: nameError } = await scm.from("suppliers").select("id, name").eq("company_id", COMPANY).in("id", [...new Set(mains.map((m) => m.id))]);
  if (nameError) { console.error("[ir-crm] supplier names", nameError.message); return null; }
  const names = new Map((found as Array<{ id: string; name: string }>).map((s) => [s.id, s.name]));
  return new Map(mains.map((m) => [m.code, names.get(m.id) ?? ""]));
}

/** The rows as the CRM takes them, or null when they or the category names could not be read. */
async function wire(scm: Scm, origin: string, read: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const [rows, groups, subs] = await Promise.all([read, scm.from("product_category_groups").select("code, label, sort_order"), scm.from("product_sub_categories").select("group_code, code, label, sort_order")]);
  const error = rows.error ?? groups.error ?? subs.error;
  if (error) { console.error("[ir-crm] skus", error.message); return null; }
  const names = {
    groups: new Map((groups.data as Array<{ code: string; label: string; sort_order: number }>).map((g) => [g.code, { label: g.label, sort: g.sort_order }])),
    subs: new Map((subs.data as Array<{ group_code: string; code: string; label: string; sort_order: number }>).map((s) => [`${s.group_code}/${s.code}`, { label: s.label, sort: s.sort_order }])),
  };
  const skus = (rows.data ?? []) as SkuRow[];
  const suppliers = await mainSuppliers(scm, skus.map((r) => r.code));
  return suppliers && skus.map((r) => skuToWire(r, (id, key) => origin + mfgPhotoUrl(id, key), names, suppliers.get(r.code)));
}

export const irCrmKeyRoutes = new Hono<KeyEnv>();
irCrmKeyRoutes.use("*", withKey);

irCrmKeyRoutes.get("/skus", async (c) => {
  const after = c.req.query("after") ?? "";
  const asked = Math.floor(Number(c.req.query("limit")));
  const limit = asked > 0 ? Math.min(asked, PAGE) : PAGE;
  let q = c.get("scm").from("mfg_products").select(SKU_FIELDS)
    .eq("company_id", COMPANY).order("code", { ascending: true }).limit(limit);
  if (after) q = q.gt("code", after);
  const skus = await wire(c.get("scm"), new URL(c.req.url).origin, q);
  if (!skus) return c.json({ error: "load_failed", message: "The SKU list could not be read." }, 500);
  return c.json({ skus, next: skus.length === limit ? skus[skus.length - 1].code : null });
});

irCrmKeyRoutes.post("/skus/lookup", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { codes?: unknown } | null;
  const codes = Array.isArray(body?.codes) ? body.codes.filter((x): x is string => typeof x === "string" && x !== "") : [];
  if (!codes.length || codes.length > PUSH_CODES) return c.json({ error: "invalid", message: `Name 1 to ${PUSH_CODES} codes.` }, 422);
  const skus = await wire(c.get("scm"), new URL(c.req.url).origin, c.get("scm").from("mfg_products").select(SKU_FIELDS).eq("company_id", COMPANY).in("code", codes));
  return skus ? c.json({ skus }) : c.json({ error: "load_failed", message: "The SKUs could not be read." }, 500);
});

irCrmKeyRoutes.post("/handoffs", async (c) => {
  const parsed = parseHandoff(await c.req.json().catch(() => null));
  if (!parsed.ok) return c.json({ error: "invalid", message: parsed.error }, 422);
  const site = c.env.PUBLIC_APP_URL;
  if (!site) return c.json({ error: "not_configured", message: "The ERP's address is not set up on this server." }, 503);
  const { handoff } = parsed, scm = c.get("scm");
  const { data: kept, error: readError } = await scm.from("ir_crm_handoffs").select("so_doc_no").eq("quote_ref", handoff.quoteRef).maybeSingle();
  if (readError) { console.error("[ir-crm] handoff read", readError.message); return c.json({ error: "save_failed", message: "The quotation could not be kept." }, 500); }
  const was = kept as { so_doc_no: string | null } | null;
  if (was?.so_doc_no && c.req.query("again") !== "1") {
    const { data: so } = await scm.from("mfg_sales_orders").select("status").eq("doc_no", was.so_doc_no).maybeSingle();
    // A cancelled order does not stand in the way of a new one.
    if ((so as { status: string } | null)?.status !== "CANCELLED") return c.json({ error: "already_converted", message: `This quotation is already sales order ${was.so_doc_no}.`, docNo: was.so_doc_no }, 409);
  }
  const { data, error } = await scm.from("ir_crm_handoffs")
    .upsert({ quote_ref: handoff.quoteRef, payload: handoff, sent_by: handoff.salesperson, updated_at: new Date().toISOString() }, { onConflict: "quote_ref" })
    .select("id").single();
  if (error) { console.error("[ir-crm] handoff save", error.message); return c.json({ error: "save_failed", message: "The quotation could not be kept." }, 500); }
  const id = (data as { id: string }).id;
  return c.json({ id, url: orderAddress(site, id) });
});

/** The Venture Portal's Commission Calculation reads its Revenue team's own orders (25 Dec 2026). Neither route writes. */
irCrmKeyRoutes.post("/salespeople", async (c) => {
  const emails = parseEmails(await c.req.json().catch(() => null));
  if (!emails) return c.json({ error: "invalid", message: `Name up to ${MAX_EMAILS} emails.` }, 422);
  try { return c.json(await salespeople(c.get("scm"), emails)); }
  catch (e) { console.error("[ir-crm] salespeople", e instanceof Error ? e.message : "failed"); return c.json({ error: "load_failed", message: "The salespeople could not be read." }, 500); }
});

irCrmKeyRoutes.post("/sales-orders", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { after?: unknown } | null;
  const people = parsePeople(body);
  if (!people) return c.json({ error: "invalid", message: `Name 1 to ${MAX_PEOPLE} salespeople.` }, 422);
  const scm = c.get("scm");
  try { return c.json(await ordersOf(scm, people, typeof body?.after === "string" ? body.after.slice(0, 60) : "", (docs) => batchesOf(c.env.DB as unknown as Db, scm, docs))); }
  catch (e) { console.error("[ir-crm] sales orders", e instanceof Error ? e.message : "failed"); return c.json({ error: "load_failed", message: "The sales orders could not be read." }, 500); }
});
