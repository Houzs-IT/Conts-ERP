// Conts only (25 Dec 2026): what the Venture Portal’s Commission Calculation reads of this ERP’s sales orders. It tracks the total
// of what its own Revenue team sells here; nobody else’s orders go over.
//
// Read only, server to server, behind the IR CRM's key (routes.ts):
//   POST /salespeople  { emails }              who sold orders here, by name. An email is answered only when it was asked for
//   POST /sales-orders { salespeople, after }  the orders of the people named, 100 at a time, in order of number
//
// The portal names the people, so nobody else's orders leave. Of an order go its number, date, status, company, salesperson,
// customer's name, project, total, what was paid and on which day, its approved variations, the payments its terms set, and the
// portal's own reference of the quotation it was made from (ir_crm_handoffs), so the portal knows which of its quotations sold.
// The customer's own phone number goes too (2 Jan 2027), for one use: the CRM points out the chat with the same number, and the
// salesperson decides whether to link it. Never another contact's phone, an address, a note, a slip, a cost or a margin: every row is built field by field below.
//
// Total, paid and balance are the Sales Orders list's own (mfg_sales_orders_with_payment_totals), so both systems show one figure.
// Whether the 1st payment is in is the order page's own answer (services/renovation/beta paymentsOf over billingViews): the
// money fills the payments in order, and one is received once finance has confirmed money that covers it.
import type { SupabaseClient } from "@supabase/supabase-js";
import { creditCountedTwice } from "../../scm/lib/credit-once";
import { chunkIn, paginateAll } from "../../scm/lib/paginate-all";
import { billingViews } from "../../scm/lib/renovation-billing";
import { normalizePhone } from "../../scm/shared/phone";
import { paymentsOf, stepMoneyOf } from "../../services/renovation/beta";
import { renoDbFromD1 } from "../../services/renovation/dbBridge";
import type { Db } from "../../services/renovation/load";
import { receiptsOf } from "../../services/renovation/projectPayments";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm schema has no generated types
type Scm = SupabaseClient<any, any, any>;
type Row = Record<string, unknown>;

/** Property OS's and the engine's one company. */
const COMPANY = 1;
export const ORDERS_PAGE = 100;
export const MAX_PEOPLE = 200;
export const MAX_EMAILS = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whose order it is: The Conts' or Dream Crafter's (project_brands.side, mig 0364). */
export type Side = "conts" | "dream_crafter";
/** Where the side was read. `default`: nothing names a company, and the Sales Orders list shows The Conts. */
export type SideFrom = "contract" | "order" | "project" | "default";

/** One payment of an order's terms: its share in hundredths of a percent, what it comes to, what came in on it (confirmed by
 *  finance, and recorded but not confirmed yet), and whether it counts as received. */
export interface IrBatch { seq: number; label: string; bp: number; sen: number; paidSen: number; waitingSen: number; received: boolean }

export interface IrOrder {
  docNo: string; date: string; status: string; onHold: boolean; side: Side; sideFrom: SideFrom; brand: string;
  salespersonId: string; customer: string; projectCode: string; projectName: string;
  totalSen: number; paidSen: number; balanceSen: number;
  /** Money in by day, order payments and receipts on its live invoices, what was paid past one and spent on the next counted once.
   *  Less than paidSen when some was paid before this ERP. */
  payments: Array<{ on: string; sen: number }>;
  /** Approved variation orders, already inside totalSen. */
  variations: Array<{ no: string; on: string; sen: number }>;
  /** The payments its terms set, in order. Empty while it has no terms. */
  plan: IrBatch[];
  /** The portal's quotation it was made from, by the portal's own reference; null when it was keyed in here. */
  quoteRef: string | null;
  /** The customer's number (+60…), to be matched with a chat's; null when the order has none. */
  phone: string | null;
  updatedAt: string | null;
}
export interface IrSalesperson { id: string; name: string; active: boolean; orders: number; email: string | null }

const text = (v: unknown) => (v == null ? "" : String(v).trim());
const sen = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) ? Math.round(n) : 0; };
const day = (v: unknown) => text(v).slice(0, 10);
const key = (v: unknown) => text(v).toLowerCase();

/** Each day's money, oldest first; a day that nets to nothing is left out. */
export function byDay(rows: ReadonlyArray<{ paid_at?: unknown; amount_sen?: unknown }>): Array<{ on: string; sen: number }> {
  const m = new Map<string, number>();
  for (const r of rows) if (day(r.paid_at)) m.set(day(r.paid_at), (m.get(day(r.paid_at)) ?? 0) + sen(r.amount_sen));
  return [...m].filter(([, s]) => s !== 0).sort(([a], [b]) => a.localeCompare(b)).map(([on, s]) => ({ on, sen: s }));
}

/** The company an order belongs to: its contract's brand, else the order's, else its project's. A furniture brand (AKEMI) names no company. */
export function sideOf(brands: { byId: ReadonlyMap<string, { name: string; side: string | null }>; byName: ReadonlyMap<string, { name: string; side: string | null }> },
  of: { contractBrandId: unknown; branding: unknown; projectBrand: unknown }): { side: Side; from: SideFrom; brand: string } {
  const tries: Array<[SideFrom, { name: string; side: string | null } | undefined]> = [
    ["contract", brands.byId.get(text(of.contractBrandId))], ["order", brands.byName.get(key(of.branding))], ["project", brands.byName.get(key(of.projectBrand))],
  ];
  for (const [from, b] of tries) if (b?.side === "conts" || b?.side === "dream_crafter") return { side: b.side, from, brand: b.name };
  return { side: "conts", from: "default", brand: text(of.branding) };
}

const list = (v: unknown, max: number, ok: (s: string) => boolean): string[] | null => {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean))];
  return out.length <= max && out.every(ok) ? out : null;
};
export const parsePeople = (body: unknown) => { const p = list((body as Row | null)?.salespeople, MAX_PEOPLE, (s) => UUID.test(s)); return p?.length ? p : null; };
export const parseEmails = (body: unknown) => list((body as Row | null)?.emails ?? [], MAX_EMAILS, (s) => s.length <= 254)?.map((e) => e.toLowerCase()) ?? null;

async function rowsIn(values: string[], q: Parameters<typeof chunkIn>[1], what: string): Promise<Row[]> {
  const r = await chunkIn(values, q);
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as Row[];
}
const grouped = (rows: Row[], by: string) => {
  const m = new Map<string, Row[]>();
  for (const r of rows) { const k = text(r[by]); m.set(k, [...(m.get(k) ?? []), r]); }
  return m;
};

/** Everybody named on a sales order that is neither a draft nor cancelled, with how many. `unnamed`: such orders with no salesperson. */
export async function salespeople(scm: Scm, asked: string[]): Promise<{ people: IrSalesperson[]; unnamed: number }> {
  const sold = await paginateAll<Row>((from, to) => scm.from("mfg_sales_orders").select("doc_no, salesperson_id").eq("company_id", COMPANY)
    .not("status", "in", "(DRAFT,CANCELLED)").order("doc_no", { ascending: true }).range(from, to));
  if (sold.error) throw new Error(`orders: ${sold.error.message}`);
  const orders = new Map<string, number>();
  let unnamed = 0;
  for (const o of sold.data ?? []) { const id = text(o.salesperson_id); if (id) orders.set(id, (orders.get(id) ?? 0) + 1); else unnamed++; }
  // The people asked for by email are answered too, before their first order: the portal then knows them already.
  const staff = await paginateAll<Row>((from, to) => scm.from("staff").select("id, name, active, email, user_id").order("id", { ascending: true }).range(from, to));
  if (staff.error) throw new Error(`staff: ${staff.error.message}`);
  const wanted = new Set(asked);
  const userIds = (staff.data ?? []).map((s) => text(s.user_id)).filter(Boolean);
  const users = wanted.size ? await rowsIn(userIds, (b, from, to) => scm.schema("public").from("users").select("id, email").in("id", b).order("id").range(from, to), "users") : [];
  const signIn = new Map(users.map((u) => [text(u.id), key(u.email)]));
  const people = (staff.data ?? []).flatMap((s): IrSalesperson[] => {
    const id = text(s.id), email = [key(s.email), signIn.get(text(s.user_id)) ?? ""].find((e) => e !== "" && wanted.has(e)) ?? null;
    return orders.has(id) || email ? [{ id, name: text(s.name), active: s.active !== false, orders: orders.get(id) ?? 0, email }] : [];
  });
  return { people: people.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), unnamed };
}

/** Each order's payments as its own page fills them. An order with no terms is absent. */
export async function batchesOf(db: Db, scm: Scm, docs: string[]): Promise<Map<string, IrBatch[]>> {
  if (!docs.length) return new Map();
  const [views, receipts, early] = await Promise.all([
    billingViews(renoDbFromD1(db), docs, COMPANY), receiptsOf(db, docs),
    rowsIn(docs, (b, f, t) => scm.from("so_autocount_received").select("so_doc_no, received_sen").in("so_doc_no", b).order("so_doc_no").range(f, t), "collected in AutoCount"),
  ]);
  // What AutoCount collected on an order it never made a contract of came before anything recorded here.
  const before = new Map(early.map((r) => [text(r.so_doc_no), sen(r.received_sen)]));
  const out = new Map<string, IrBatch[]>();
  for (const [docNo, view] of views) {
    const carried = before.get(docNo) ?? 0, share = new Map(view.instalments.map((i) => [i.seq, i.pctBp]));
    const paid = paymentsOf(view, { docNo, totalSen: view.revisedContractSen, receipts: [...(carried > 0 ? [{ paidOn: "", amountSen: carried, method: "autocount" }] : []), ...(receipts.get(docNo) ?? [])] });
    if (paid.state === "ok" && paid.instalments.length) out.set(docNo, paid.instalments.map((i) => ({
      seq: i.seq, label: i.label, bp: share.get(i.seq) ?? 0, sen: i.amountSen, paidSen: i.paidSen, waitingSen: i.waitingSen ?? 0, received: stepMoneyOf(i) === "received",
    })));
  }
  return out;
}

const ORDER = "doc_no, so_date, status, on_hold, branding, salesperson_id, debtor_name, phone, local_total_sen, paid_total_sen, balance_sen_live, updated_at";

/** One page of the named people's orders after the number `after`; `next` starts the following one. A draft is not a sale yet. */
export async function ordersOf(scm: Scm, people: string[], after: string, batches: (docs: string[]) => Promise<Map<string, IrBatch[]>>): Promise<{ orders: IrOrder[]; next: string | null }> {
  let q = scm.from("mfg_sales_orders_with_payment_totals").select(ORDER).eq("company_id", COMPANY).in("salesperson_id", people)
    .neq("status", "DRAFT").order("doc_no", { ascending: true }).limit(ORDERS_PAGE);
  if (after) q = q.gt("doc_no", after);
  const { data, error } = await q;
  if (error) throw new Error(`orders: ${error.message}`);
  const heads = data as unknown as Row[], docs = heads.map((h) => text(h.doc_no));
  if (!docs.length) return { orders: [], next: null };

  const [bases, contracts, paid, invoices, variations, quotes, planOf, brandRows] = await Promise.all([
    rowsIn(docs, (b, f, t) => scm.from("mfg_sales_orders").select("doc_no, project_id").in("doc_no", b).order("doc_no").range(f, t), "projects of orders"),
    rowsIn(docs, (b, f, t) => scm.from("reno_so_contracts").select("so_doc_no, brand_id").in("so_doc_no", b).order("so_doc_no").range(f, t), "contracts"),
    rowsIn(docs, (b, f, t) => scm.from("mfg_sales_order_payments").select("id, so_doc_no, paid_at, amount_sen").in("so_doc_no", b).order("id").range(f, t), "order payments"),
    rowsIn(docs, (b, f, t) => scm.from("sales_invoices").select("id, so_doc_no, status, total_sen, debtor_code").in("so_doc_no", b).order("id").range(f, t), "invoices"),
    rowsIn(docs, (b, f, t) => scm.from("reno_variation_orders").select("so_doc_no, vo_no, doc_date, approved_at, net_sen").eq("status", "APPROVED").in("so_doc_no", b).order("vo_no").range(f, t), "variations"),
    rowsIn(docs, (b, f, t) => scm.from("ir_crm_handoffs").select("so_doc_no, quote_ref").in("so_doc_no", b).order("quote_ref").range(f, t), "quotations"),
    batches(docs),
    scm.schema("public").from("project_brands").select("id, name, side").eq("company_id", COMPANY)
      .then((r: { data: unknown; error: { message: string } | null }) => { if (r.error) throw new Error(`brands: ${r.error.message}`); return (r.data ?? []) as Row[]; }),
  ]);
  const docOfInvoice = new Map(invoices.filter((i) => !["CANCELLED", "DRAFT"].includes(text(i.status).toUpperCase())).map((i) => [text(i.id), text(i.so_doc_no)]));
  const projectOf = new Map(bases.map((b) => [text(b.doc_no), text(b.project_id)]));
  const [receipts, projects] = await Promise.all([
    rowsIn([...docOfInvoice.keys()], (b, f, t) => scm.from("sales_invoice_payments").select("id, sales_invoice_id, paid_at, amount_sen, method").in("sales_invoice_id", b).order("id").range(f, t), "receipts"),
    rowsIn([...new Set([...projectOf.values()].filter(Boolean))], (b, f, t) => scm.schema("public").from("projects").select("id, code, name, brand").in("id", b).order("id").range(f, t), "projects"),
  ]);
  const twice = await creditCountedTwice(scm, COMPANY, { invoices, pays: receipts, keyOf: (i) => text(i.so_doc_no) });
  if (twice.error) throw new Error(`customer credit: ${twice.error.message}`);

  const money = grouped([...paid, ...receipts.map((r) => ({ ...r, so_doc_no: docOfInvoice.get(text(r.sales_invoice_id)) })), ...twice.data.map((r) => ({ ...r, so_doc_no: r.key }))], "so_doc_no");
  const vosOf = grouped(variations, "so_doc_no");
  const quoteOf = new Map(quotes.map((x) => [text(x.so_doc_no), text(x.quote_ref)]));
  const projectById = new Map(projects.map((p) => [text(p.id), p])), contractOf = new Map(contracts.map((c) => [text(c.so_doc_no), c]));
  const named = brandRows.map((b) => ({ id: text(b.id), name: text(b.name), side: (b.side as string | null) ?? null }));
  const brands = { byId: new Map(named.map((b) => [b.id, b])), byName: new Map(named.map((b) => [key(b.name), b])) };

  const orders = heads.map((h): IrOrder => {
    const docNo = text(h.doc_no), project = projectById.get(projectOf.get(docNo) ?? "");
    const { side, from, brand } = sideOf(brands, { contractBrandId: contractOf.get(docNo)?.brand_id, branding: h.branding, projectBrand: project?.brand });
    return {
      docNo, date: day(h.so_date), status: text(h.status), onHold: h.on_hold === true, side, sideFrom: from, brand,
      salespersonId: text(h.salesperson_id), customer: text(h.debtor_name), projectCode: text(project?.code), projectName: text(project?.name),
      totalSen: sen(h.local_total_sen), paidSen: sen(h.paid_total_sen), balanceSen: sen(h.balance_sen_live),
      payments: byDay(money.get(docNo) ?? []),
      variations: (vosOf.get(docNo) ?? []).map((v) => ({ no: text(v.vo_no), on: day(v.doc_date) || day(v.approved_at), sen: sen(v.net_sen) })),
      plan: planOf.get(docNo) ?? [],
      quoteRef: quoteOf.get(docNo) || null,
      phone: normalizePhone(text(h.phone)),
      updatedAt: text(h.updated_at) || null,
    };
  });
  return { orders, next: docs.length === ORDERS_PAGE ? docs[docs.length - 1] : null };
}
