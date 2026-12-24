// Conts only: the signed-in salesperson opens a quotation the IR CRM sent (conts/ir-crm), behind the Sales Orders guard.
import { Hono } from "hono";
import { isExpired, withKnownCodes, type Handoff } from "../../conts/ir-crm/model";
import type { Env, Variables } from "../env";
import { supabaseAuth } from "../middleware/auth";

/** Property OS's and the engine's one company. */
const COMPANY = 1;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const irQuoteOrders = new Hono<{ Bindings: Env; Variables: Variables }>();
irQuoteOrders.use('*', supabaseAuth);

irQuoteOrders.get("/:id", async (c) => {
  const id = c.req.param("id"), scm = c.get("supabase");
  if (!ID.test(id)) return c.json({ error: "not_found", message: "This quotation link is not right. Convert it again from the CRM." }, 404);
  const { data, error } = await scm.from("ir_crm_handoffs").select("payload, so_doc_no, updated_at").eq("id", id).maybeSingle();
  if (error) return c.json({ error: "load_failed", message: "The quotation could not be read." }, 500);
  const row = data as { payload: Handoff; so_doc_no: string | null; updated_at: string } | null;
  if (!row) return c.json({ error: "not_found", message: "This quotation was not found. Convert it again from the CRM." }, 404);
  if (isExpired(row.updated_at)) return c.json({ error: "expired", message: "This quotation was sent over 30 days ago. Convert it again from the CRM." }, 410);
  const codes = [...new Set(row.payload.rooms.flatMap((r) => r.lines.map((l) => l.code)).filter(Boolean))];
  const known = new Map<string, { code: string; uom: string | null; category: string | null }>();
  for (let i = 0; i < codes.length; i += 100) {
    const { data: found, error: skuError } = await scm.from("mfg_products").select("code, uom, category").eq("company_id", COMPANY).eq("status", "ACTIVE").in("code", codes.slice(i, i + 100));
    if (skuError) return c.json({ error: "load_failed", message: "The quotation's SKUs could not be checked." }, 500);
    for (const s of found as Array<{ code: string; uom: string | null; category: string | null }>) known.set(s.code.toUpperCase(), s);
  }
  c.header("Cache-Control", "no-store");
  return c.json({ quote: withKnownCodes(row.payload, known), soDocNo: row.so_doc_no });
});

irQuoteOrders.post("/:id/order", async (c) => {
  const id = c.req.param("id"), scm = c.get("supabase");
  const body = (await c.req.json().catch(() => null)) as { docNo?: unknown } | null;
  const docNo = typeof body?.docNo === "string" ? body.docNo.trim() : "";
  if (!ID.test(id) || !docNo) return c.json({ error: "invalid", message: "Which sales order?" }, 422);
  const { data: so } = await scm.from("mfg_sales_orders").select("doc_no").eq("doc_no", docNo).maybeSingle();
  if (!so) return c.json({ error: "not_found", message: "That sales order was not found." }, 404);
  const { error } = await scm.from("ir_crm_handoffs").update({ so_doc_no: docNo, so_created_at: new Date().toISOString() }).eq("id", id);
  return error ? c.json({ error: "save_failed", message: "The quotation could not be marked." }, 500) : c.json({ ok: true });
});
