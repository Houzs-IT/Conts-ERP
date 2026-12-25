import { describe, expect, it } from "vitest";
import { byDay, ordersOf, ORDERS_PAGE, parseEmails, parsePeople, salespeople, sideOf } from "./orders";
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
  return { asked, scm: client as unknown as Parameters<typeof ordersOf>[0] };
}

const so = (doc_no: string, over: Row = {}): Row => ({ doc_no, so_date: "2026-12-03", status: "RENO_CONFIRMED", on_hold: false, branding: "The Conts", salesperson_id: ADA, company_id: 1,
  debtor_name: "Lim", local_total_sen: 10_000_000, paid_total_sen: 3_000_000, balance_sen_live: 7_000_000, updated_at: "2026-12-04T02:00:00Z",
  phone: "0123456789", address1: "12 Jalan", note: "secret note", total_cost_sen: 777, project_id: null, ...over });
const BRANDS = [{ id: 1, name: "The Conts", side: "conts", company_id: 1 }, { id: 2, name: "Dream Crafter", side: "dream_crafter", company_id: 1 }, { id: 3, name: "AKEMI", side: null, company_id: 1 }];
const book = (orders: Row[], more: Record<string, Row[]> = {}) => fake({ mfg_sales_orders_with_payment_totals: orders, mfg_sales_orders: orders, project_brands: BRANDS, ...more });

describe("the orders of the people named", () => {
  it("answers nobody else's order, no draft, and says a cancelled one is cancelled", async () => {
    const { scm } = book([so("TC-1"), so("TC-2", { salesperson_id: BEN }), so("TC-3", { status: "DRAFT" }), so("TC-4", { status: "CANCELLED" })]);
    const { orders } = await ordersOf(scm, [ADA], "");
    expect(orders.map((o) => [o.docNo, o.status])).toEqual([["TC-1", "RENO_CONFIRMED"], ["TC-4", "CANCELLED"]]);
  });

  it("carries the list's own total, paid and balance, and no phone, address, note or cost", async () => {
    const { scm, asked } = book([so("TC-1")]);
    const { orders } = await ordersOf(scm, [ADA], "");
    expect(orders[0]).toMatchObject({ totalSen: 10_000_000, paidSen: 3_000_000, balanceSen: 7_000_000, customer: "Lim", date: "2026-12-03", salespersonId: ADA });
    expect(JSON.stringify(orders)).not.toMatch(/0123456789|Jalan|secret|777/);
    expect(asked.map((a) => a.columns).join()).not.toMatch(/phone|address|note|cost|margin|slip/);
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

  it("names the approved variations and the payment plan", async () => {
    const { scm } = book([so("TC-1")], {
      reno_variation_orders: [{ so_doc_no: "TC-1", vo_no: "VO-1", doc_date: "2026-12-10", approved_at: "2026-12-11T00:00:00Z", net_sen: 250_000, status: "APPROVED" }, { so_doc_no: "TC-1", vo_no: "VO-2", doc_date: "2026-12-12", net_sen: 9, status: "DRAFT" }],
      reno_doc_instalments: [{ so_doc_no: "TC-1", seq: 1, label: "1ST PAYMENT", pct_bp: 3000 }],
    });
    expect((await ordersOf(scm, [ADA], "")).orders[0]).toMatchObject({ variations: [{ no: "VO-1", on: "2026-12-10", sen: 250_000 }], plan: [{ seq: 1, label: "1ST PAYMENT", bp: 3000 }] });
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
