import { describe, expect, it } from "vitest";
import { batchesOf, byDay, ordersOf as read, ORDERS_PAGE, type IrBatch, parseEmails, parsePeople, salespeople, sideOf } from "./orders";
import { irCrmKeyRoutes } from "./routes";

const KEY = "k".repeat(32);
const ADA = "11111111-1111-4111-8111-111111111111", BEN = "22222222-2222-4222-8222-222222222222";
type Row = Record<string, unknown>;

/** A stand-in for PostgREST: filters, order, range and limit over plain rows, and what was asked of it. */
function fake(tables: Record<string, Row[]>, failing = "") {
  const asked: Array<{ table: string; columns: string; tests: string[] }> = [];
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])], most = Infinity;
    const log = { table, columns: "", tests: [] as string[] };
    asked.push(log);
    const q: Record<string, unknown> = {
      select: (columns: string) => { log.columns = columns; return q; },
      eq: (c: string, v: unknown) => { log.tests.push(`${c}=${v}`); rows = rows.filter((r) => !(c in r) || r[c] === v); return q; },
      neq: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] !== v); return q; },
      gt: (c: string, v: string) => { rows = rows.filter((r) => String(r[c]) > v); return q; },
      in: (c: string, v: unknown[]) => { log.tests.push(`${c} in`); rows = rows.filter((r) => v.map(String).includes(String(r[c]))); return q; },
      not: (c: string, _op: string, v: string) => { const out = v.replace(/[()]/g, "").split(","); rows = rows.filter((r) => !out.includes(String(r[c]))); return q; },
      order: (c: string) => { rows.sort((a, b) => String(a[c]).localeCompare(String(b[c]))); return q; },
      range: (a: number, b: number) => { rows = rows.slice(a, b + 1); return q; },
      limit: (n: number) => { most = n; return q; },
      then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) =>
        Promise.resolve(table === failing ? { data: null, error: { message: "boom" } } : { data: rows.slice(0, most), error: null }).then(ok, no),
    };
    return q;
  };
  const client = { from, schema: () => ({ from }) };
  return { asked, scm: client as unknown as Parameters<typeof read>[0] };
}
const ordersOf = (scm: Parameters<typeof read>[0], people: string[], after: string, batches = new Map<string, IrBatch[]>()) => read(scm, people, after, async () => batches);

const so = (doc_no: string, over: Row = {}): Row => ({ doc_no, so_date: "2026-12-03", status: "RENO_CONFIRMED", on_hold: false, branding: "The Conts", salesperson_id: ADA, company_id: 1,
  debtor_name: "Lim", local_total_sen: 10_000_000, paid_total_sen: 3_000_000, balance_sen_live: 7_000_000, updated_at: "2026-12-04T02:00:00Z",
  phone: "012-345 6789", emergency_contact_phone: "0198887777", address1: "12 Jalan", note: "secret note", total_cost_sen: 777, project_id: null, ...over });
const BRANDS = [{ id: 1, name: "The Conts", side: "conts", company_id: 1 }, { id: 2, name: "Dream Crafter", side: "dream_crafter", company_id: 1 }, { id: 3, name: "AKEMI", side: null, company_id: 1 }];
const book = (orders: Row[], more: Record<string, Row[]> = {}) => fake({ mfg_sales_orders_with_payment_totals: orders, mfg_sales_orders: orders, project_brands: BRANDS, ...more });

describe("the payments an order's terms set, as its own page fills them", () => {
  const TERMS = [3000, 3000, 3500, 500];
  /** The order page's reads (billingViews, receiptsOf) answered from one order's facts. */
  function money(of: { contract?: number; terms?: number[]; receipts?: Array<{ sen: number; confirmed?: boolean }>; bills?: Array<{ seq: number; sen: number; paid: number }>; carried?: number }) {
    const receipts = (of.receipts ?? []).map((r, i) => ({ so_doc_no: "TC-1", paid_on: `2026-12-0${i + 1}`, amount_sen: r.sen, method: "transfer", confirmed: r.confirmed !== false }));
    const sum = (confirmed: boolean) => receipts.filter((r) => r.confirmed === confirmed).reduce((n, r) => n + r.amount_sen, 0);
    const answer = (sql: string): Row[] => {
      if (/to_char\(p\.paid_at/.test(sql)) return receipts;
      if (/with mine as/.test(sql) || /reno_contract_credits/.test(sql) || /from scm\.reno_variation_orders/.test(sql)) return [];
      if (/group by p\.so_doc_no/.test(sql)) return [{ so_doc_no: "TC-1", paid_sen: sum(true), waiting_sen: sum(false), before_golive_sen: 0 }];
      if (/from scm\.reno_instalment_bills b/.test(sql)) return (of.bills ?? []).map((b) => ({ so_doc_no: "TC-1", instalment_id: `i${b.seq}`, seq: b.seq, kind: "INVOICE", amount_sen: b.sen, invoice_date: "2026-12-01", invoice_number: `INV-${b.seq}`, sales_invoice_id: `s${b.seq}`, note_number: null, credit_note_id: null, paid_sen: b.paid, waiting_sen: 0, si_status: "SENT", cn_status: null }));
      if (/from scm\.reno_doc_instalments/.test(sql)) return (of.terms ?? TERMS).map((pct_bp, i) => ({ id: `i${i + 1}`, so_doc_no: "TC-1", seq: i + 1, label: `PAYMENT ${i + 1}`, pct_bp, description: "", stage_code: null, trigger: "manual" }));
      if (/left join scm\.reno_so_contracts c/.test(sql)) return [{ doc_no: "TC-1", status: "RENO_CONFIRMED", original_contract_sen: 10_000_000, revised_sen: of.contract ?? 10_000_000, billed_before_golive_sen: 0 }];
      throw new Error(`unexpected read: ${sql.slice(0, 80)}`);
    };
    const db = { prepare: (sql: string) => { const stmt = { bind: () => stmt, all: async () => ({ results: answer(sql) }), first: async () => answer(sql)[0] ?? null, run: async () => null }; return stmt; } };
    const { scm } = fake({ so_autocount_received: of.carried ? [{ so_doc_no: "TC-1", received_sen: of.carried }] : [] });
    return batchesOf(db as unknown as Parameters<typeof batchesOf>[0], scm, ["TC-1"]).then((m) => m.get("TC-1"));
  }
  const first = async (of: Parameters<typeof money>[0]) => { const b = (await money(of))![0]; return [b.sen, b.paidSen, b.waitingSen, b.received]; };

  it("is received once confirmed money covers it, and the rest fills the next", async () => {
    expect(await money({ receipts: [{ sen: 2_000_000 }, { sen: 1_500_000 }] })).toEqual([
      { seq: 1, label: "PAYMENT 1", bp: 3000, sen: 3_000_000, paidSen: 3_000_000, waitingSen: 0, received: true }, { seq: 2, label: "PAYMENT 2", bp: 3000, sen: 3_000_000, paidSen: 500_000, waitingSen: 0, received: false },
      { seq: 3, label: "PAYMENT 3", bp: 3500, sen: 3_500_000, paidSen: 0, waitingSen: 0, received: false }, { seq: 4, label: "PAYMENT 4", bp: 500, sen: 500_000, paidSen: 0, waitingSen: 0, received: false },
    ]);
  });
  it("is not received on part of it, nor before finance confirms the money", async () => {
    expect([await first({ receipts: [{ sen: 2_900_000 }] }), await first({ receipts: [{ sen: 3_000_000, confirmed: false }] })]).toEqual([[3_000_000, 2_900_000, 0, false], [3_000_000, 0, 3_000_000, false]]);
  });
  it("is received when the customer rounded the sen away, and when AutoCount took the money", async () => {
    expect([await first({ contract: 10_000_117, receipts: [{ sen: 3_000_000 }] }), await first({ carried: 3_000_000 })]).toEqual([[3_000_035, 3_000_000, 0, true], [3_000_000, 3_000_000, 0, true]]);
  });
  it("stays received when a variation comes after it was billed and paid", async () => {
    expect(await first({ contract: 12_000_000, bills: [{ seq: 1, sen: 3_000_000, paid: 3_000_000 }] })).toEqual([3_000_000, 3_000_000, 0, true]);
  });
  it("has none while the order has no terms", async () => {
    expect(await money({ terms: [], receipts: [{ sen: 5_000_000 }] })).toBeUndefined();
  });
});

describe("the orders of the people named", () => {
  it("answers nobody else's order, no draft, and says a cancelled one is cancelled", async () => {
    const { scm } = book([so("TC-1"), so("TC-2", { salesperson_id: BEN }), so("TC-3", { status: "DRAFT" }), so("TC-4", { status: "CANCELLED" })]);
    const { orders } = await ordersOf(scm, [ADA], "");
    expect(orders.map((o) => [o.docNo, o.status])).toEqual([["TC-1", "RENO_CONFIRMED"], ["TC-4", "CANCELLED"]]);
  });

  it("carries the list's own total, paid and balance, the customer's own phone, and no other contact's, address, note or cost", async () => {
    const { scm, asked } = book([so("TC-1")]);
    const { orders } = await ordersOf(scm, [ADA], "");
    expect(orders[0]).toMatchObject({ totalSen: 10_000_000, paidSen: 3_000_000, balanceSen: 7_000_000, customer: "Lim", phone: "+60123456789", date: "2026-12-03", salespersonId: ADA });
    expect(JSON.stringify(orders)).not.toMatch(/0198887777|Jalan|secret|777/);
    expect(asked.map((a) => a.columns).join()).not.toMatch(/emergency|address|note|cost|margin|slip/);
    expect(asked[0].tests).toContain("company_id=1");
  });

  it("dates the money: order payments and receipts on live invoices, a day's together", async () => {
    const { scm } = book([so("TC-1")], {
      mfg_sales_order_payments: [{ id: "a", so_doc_no: "TC-1", paid_at: "2026-12-05", amount_sen: 1_000_000 }, { id: "b", so_doc_no: "TC-1", paid_at: "2026-12-03", amount_sen: 500_000 }],
      sales_invoices: [{ id: "i1", so_doc_no: "TC-1", status: "SENT" }, { id: "i2", so_doc_no: "TC-1", status: "CANCELLED" }],
      sales_invoice_payments: [{ id: "r1", sales_invoice_id: "i1", paid_at: "2026-12-05", amount_sen: 1_500_000 }, { id: "r2", sales_invoice_id: "i2", paid_at: "2026-12-06", amount_sen: 9 }],
    });
    expect((await ordersOf(scm, [ADA], "")).orders[0].payments).toEqual([{ on: "2026-12-03", sen: 500_000 }, { on: "2026-12-05", sen: 2_500_000 }]);
  });

  it("dates what was paid past an invoice once, on the day it was paid, not again on the next invoice's", async () => {
    const { scm, asked } = book([so("TC-1")], {
      sales_invoices: [{ id: "i1", so_doc_no: "TC-1", status: "PAID", total_sen: 1_000_000, debtor_code: "301-T001" }, { id: "i2", so_doc_no: "TC-1", status: "SENT", total_sen: 1_000_000, debtor_code: "301-T001" }],
      sales_invoice_payments: [{ id: "r1", sales_invoice_id: "i1", paid_at: "2026-12-05", amount_sen: 1_050_000, method: "transfer" }, { id: "r2", sales_invoice_id: "i2", paid_at: "2026-12-10", amount_sen: 50_000, method: "credit" }],
      customer_credits: [{ id: "k1", debtor_code: "301-T001", source_type: "OVERPAY", amount_sen: 50_000, entry_date: "2026-12-05" }, { id: "k2", debtor_code: "301-T001", source_type: "APPLIED_TO_SI", amount_sen: -50_000, entry_date: "2026-12-10" }],
    });
    expect((await ordersOf(scm, [ADA], "")).orders[0].payments).toEqual([{ on: "2026-12-05", sen: 1_050_000 }]);
    expect(asked.map((a) => a.columns).join()).not.toMatch(/emergency|address|note|cost|margin|slip/);
  });

  it("names the approved variations and the payments its terms set", async () => {
    const { scm } = book([so("TC-1")], {
      reno_variation_orders: [{ so_doc_no: "TC-1", vo_no: "VO-1", doc_date: "2026-12-10", approved_at: "2026-12-11T00:00:00Z", net_sen: 250_000, status: "APPROVED" }, { so_doc_no: "TC-1", vo_no: "VO-2", doc_date: "2026-12-12", net_sen: 9, status: "DRAFT" }],
    });
    const first: IrBatch = { seq: 1, label: "1ST PAYMENT", bp: 3000, sen: 3_000_000, paidSen: 3_000_000, waitingSen: 0, received: true };
    expect((await ordersOf(scm, [ADA], "", new Map([["TC-1", [first]]]))).orders[0]).toMatchObject({ variations: [{ no: "VO-1", on: "2026-12-10", sen: 250_000 }], plan: [first] });
    expect((await ordersOf(scm, [ADA], "")).orders[0].plan).toEqual([]);
  });

  it("says which of the portal's quotations an order was made from, by its reference alone", async () => {
    const { scm, asked } = book([so("TC-1"), so("TC-2")], { ir_crm_handoffs: [{ so_doc_no: "TC-1", quote_ref: "u1:d9", payload: { customer: { phone: "0123456789" } }, sent_by: "Ada" }, { so_doc_no: null, quote_ref: "u1:d8" }] });
    expect((await ordersOf(scm, [ADA], "")).orders.map((o) => [o.docNo, o.quoteRef])).toEqual([["TC-1", "u1:d9"], ["TC-2", null]]);
    expect(asked.find((a) => a.table === "ir_crm_handoffs")?.columns).toBe("so_doc_no, quote_ref");
  });

  it("writes a phone one way however it was keyed, and none when there is none", async () => {
    const { scm } = book([so("TC-1", { phone: "+60 18-222 3344" }), so("TC-2", { phone: "0182223344" }), so("TC-3", { phone: null }), so("TC-4", { phone: " " })]);
    expect((await ordersOf(scm, [ADA], "")).orders.map((o) => o.phone)).toEqual(["+60182223344", "+60182223344", null, null]);
  });

  it("reads the company from the contract, else the order, else the project, else The Conts", async () => {
    const orders = [so("TC-1", { branding: "The Conts" }), so("TC-2", { branding: "dream crafter" }), so("TC-3", { branding: "AKEMI", project_id: 9 }), so("TC-4", { branding: null })];
    const { scm } = book(orders, { reno_so_contracts: [{ so_doc_no: "TC-1", brand_id: 2 }], projects: [{ id: 9, code: "P9", name: "KL 48", brand: "Dream Crafter" }] });
    expect((await ordersOf(scm, [ADA], "")).orders.map((o) => [o.docNo, o.side, o.sideFrom, o.projectName])).toEqual([
      ["TC-1", "dream_crafter", "contract", ""], ["TC-2", "dream_crafter", "order", ""], ["TC-3", "dream_crafter", "project", "KL 48"], ["TC-4", "conts", "default", ""],
    ]);
  });

  it("goes a page at a time without missing or repeating one", async () => {
    const all = Array.from({ length: ORDERS_PAGE + 7 }, (_, i) => so(`TC-${String(i).padStart(4, "0")}`));
    const { scm } = book(all);
    const first = await ordersOf(scm, [ADA], ""), second = await ordersOf(scm, [ADA], first.next ?? "");
    expect([first.orders.length, second.orders.length, second.next]).toEqual([ORDERS_PAGE, 7, null]);
    expect(new Set([...first.orders, ...second.orders].map((o) => o.docNo)).size).toBe(all.length);
  });

  it("answers nothing rather than half when a part could not be read", async () => {
    const { scm } = fake({ mfg_sales_orders_with_payment_totals: [so("TC-1")], mfg_sales_orders: [so("TC-1")], project_brands: BRANDS }, "mfg_sales_order_payments");
    await expect(ordersOf(scm, [ADA], "")).rejects.toThrow("order payments: boom");
  });
});

describe("who sold orders here", () => {
  const people = () => fake({
    mfg_sales_orders: [so("TC-1"), so("TC-2"), so("TC-3", { salesperson_id: BEN }), so("TC-4", { salesperson_id: null }), so("TC-5", { salesperson_id: BEN, status: "CANCELLED" })],
    staff: [{ id: ADA, name: "Ada", active: true, email: "Ada@Example.com", user_id: 5 }, { id: BEN, name: "Ben", active: false, email: null, user_id: 6 }, { id: "33333333-3333-4333-8333-333333333333", name: "Cy", active: true, email: null, user_id: 7 },
      { id: "44444444-4444-4444-8444-444444444444", name: "Dee", active: true, email: "dee@example.com", user_id: 8 }],
    users: [{ id: 5, email: "other@example.com" }, { id: 6, email: "ben@example.com" }, { id: 7, email: "cy@example.com" }, { id: 8, email: "dee@example.com" }],
  });
  it("names them with their orders; an email only when it was asked for", async () => {
    expect(await salespeople(people().scm, ["ada@example.com"])).toEqual({ unnamed: 1, people: [
      { id: ADA, name: "Ada", active: true, orders: 2, email: "ada@example.com" }, { id: BEN, name: "Ben", active: false, orders: 1, email: null }] });
  });
  it("finds somebody by the email they sign in with, before their first order", async () => {
    const { people: found } = await salespeople(people().scm, ["ben@example.com", "cy@example.com"]);
    expect(found.map((p) => [p.name, p.orders, p.email])).toEqual([["Ada", 2, null], ["Ben", 1, "ben@example.com"], ["Cy", 0, "cy@example.com"]]);
  });
});

describe("what may be asked", () => {
  it("wants real ids, and not too many", () => {
    expect(parsePeople({ salespeople: [ADA, ADA] })).toEqual([ADA]);
    for (const bad of [null, {}, { salespeople: [] }, { salespeople: ["x"] }, { salespeople: [`${ADA},${BEN}`] }]) expect(parsePeople(bad)).toBeNull();
    expect(parseEmails({ emails: [" Ada@Example.com "] })).toEqual(["ada@example.com"]);
    expect(parseEmails({ emails: "all" })).toBeNull();
  });
  it("is behind the key", async () => {
    for (const path of ["/salespeople", "/sales-orders"]) expect((await irCrmKeyRoutes.request(path, { method: "POST", body: "{}" }, { IR_CRM_KEY: KEY })).status).toBe(401);
  });
});

describe("the small rules", () => {
  it("nets a day and drops one that nets to nothing", () =>
    expect(byDay([{ paid_at: "2026-12-02", amount_sen: 5 }, { paid_at: "2026-12-01", amount_sen: 9 }, { paid_at: "2026-12-02", amount_sen: -5 }])).toEqual([{ on: "2026-12-01", sen: 9 }]));
  it("takes no company from a furniture brand", () => {
    const b = { name: "AKEMI", side: null };
    expect(sideOf({ byId: new Map(), byName: new Map([["akemi", b]]) }, { contractBrandId: null, branding: "AKEMI", projectBrand: "" })).toEqual({ side: "conts", from: "default", brand: "AKEMI" });
  });
});
