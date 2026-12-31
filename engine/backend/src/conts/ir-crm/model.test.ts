import { describe, expect, it } from "vitest";
import { isExpired, parseHandoff, skuToWire, withKnownCodes, type SkuRow } from "./model";
import { irCrmKeyRoutes, keyAccepted, mainSuppliers, orderAddress } from "./routes";

const KEY = "k".repeat(32);
const body = (over: object = {}) => ({
  quoteRef: "Q1", salesperson: "Ada", customer: { name: "Lim" }, discountSen: 500, totalSen: 19_500,
  rooms: [{ name: "Living", lines: [{ code: "sofa-1", name: "Sofa", qty: 2, unitPriceSen: 10_000 }] }], ...over,
});

describe("SKUs out", () => {
  const row = { id: "p1", code: "SOFA-1", name: "Sofa", description: null, category_group: "FURN", sub_category: "Sofa", uom: "UNIT", status: "ACTIVE",
    sell_price_sen: 0, updated_at: null, model: { model_code: "M1", name: "Model" }, cost_price_sen: 777, supplier: "Secret Sdn Bhd",
    photos: [{ r2_key: "b", thumb_key: null, is_primary: false, sort_order: 0 }, { r2_key: "a", thumb_key: "a-t", is_primary: true, sort_order: 9 }] };
  it("never carries a cost, names the main supplier alone, reads 0 as no price, and shows the primary photo", () => {
    const w = skuToWire(row as unknown as SkuRow, (id, k) => `${id}/${k}`, { groups: new Map([["FURN", { label: "Furniture", sort: 30 }]]), subs: new Map() }, "Hin Lim");
    expect(JSON.stringify(w)).not.toMatch(/777|Secret|cost/i);
    expect(w.mainSupplier).toBe("Hin Lim");
    expect(w).toMatchObject({ sellPriceSen: null, photoUrl: "p1/a-t", model: "M1", active: true, group: "Furniture", groupSort: 30, subCategory: "Sofa" });
  });
  it("names the marked main supplier, else the only one, else none, and asks for no price", async () => {
    const asked: string[] = [];
    const bind = (id: string, item_code: string, supplier_id: string, is_main_supplier = false) => ({ id, item_code, supplier_id, is_main_supplier });
    const rows: Record<string, unknown[]> = {
      supplier_material_bindings: [bind("1", "A", "s1", true), bind("2", "A", "s2"), bind("3", "B", "s2"), bind("4", "C", "s1"), bind("5", "C", "s2")],
      suppliers: [{ id: "s1", name: "Hin Lim" }, { id: "s2", name: "Hookka" }],
    };
    const scm = { from: (table: string) => {
      const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows[table], error: null }).then(ok) };
      for (const step of ["eq", "in", "filter", "order", "range"]) q[step] = () => q;
      q.select = (columns: string) => { asked.push(columns); return q; };
      return q;
    } };
    expect([...((await mainSuppliers(scm as unknown as Parameters<typeof mainSuppliers>[0], ["A", "B", "C"])) ?? [])]).toEqual([["A", "Hin Lim"], ["B", "Hookka"]]);
    expect(asked.join()).not.toMatch(/price/);
  });
});

describe("quotations in", () => {
  it("accepts one that adds up and refuses one that does not", () => {
    expect(parseHandoff(body()).ok).toBe(true);
    expect(parseHandoff(body({ totalSen: 19_501 }))).toMatchObject({ ok: false, error: expect.stringContaining("add up") });
  });
  it("keeps the project and the layout the quotation names, blank when it names none", () => {
    expect(parseHandoff(body({ customer: { name: "Lim", project: "Astrum", layout: "2 bed 2 bath" } }))).toMatchObject({ handoff: { customer: { project: "Astrum", layout: "2 bed 2 bath" } } });
    expect(parseHandoff(body())).toMatchObject({ handoff: { customer: { project: "", layout: "" } } });
  });
  it("refuses a missing customer, no items, a bad price and a bad quantity", () => {
    for (const over of [{ customer: {} }, { rooms: [] }, { quoteRef: "" },
      { rooms: [{ name: "A", lines: [{ name: "X", qty: 1, unitPriceSen: -1 }] }] }, { rooms: [{ name: "A", lines: [{ name: "X", qty: 0, unitPriceSen: 1 }] }] }])
      expect(parseHandoff(body(over)).ok).toBe(false);
    expect(parseHandoff(null).ok).toBe(false);
  });
  it("blanks a code this ERP does not sell and keeps the one it does", () => {
    const p = parseHandoff(body());
    if (!p.ok) throw new Error(p.error);
    expect(withKnownCodes(p.handoff, new Map()).rooms[0].lines[0]).toMatchObject({ code: "", quotedCode: "sofa-1", matched: false });
    expect(withKnownCodes(p.handoff, new Map([["SOFA-1", { code: "SOFA-1", uom: "SET", category: "SOFA" }]])).rooms[0].lines[0]).toMatchObject({ code: "SOFA-1", uom: "SET", itemGroup: "sofa", matched: true });
  });
  it("expires after 30 days", () => {
    const now = Date.now();
    expect(isExpired(new Date(now - 29 * 864e5).toISOString(), now)).toBe(false);
    expect(isExpired(new Date(now - 31 * 864e5).toISOString(), now)).toBe(true);
  });
});

describe("the key", () => {
  it("is refused when unset, short or wrong", () => {
    expect(keyAccepted(undefined, "Bearer ")).toBe(false);
    expect(keyAccepted("short", "Bearer short")).toBe(false);
    expect(keyAccepted(KEY, `Bearer ${"x".repeat(32)}`)).toBe(false);
    expect(keyAccepted(KEY, `Bearer ${KEY}`)).toBe(true);
  });
  it("guards every route", async () => {
    expect((await irCrmKeyRoutes.request("/skus", {}, {})).status).toBe(401);
    expect((await irCrmKeyRoutes.request("/handoffs", { method: "POST", body: "{}" }, { IR_CRM_KEY: KEY })).status).toBe(401);
  });
  it("opens New Sales Order", () => expect(orderAddress("https://erp.example/", "abc")).toBe("https://erp.example/engine?path=%2Fscm%2Fsales-orders%2Fnew%3FirQuote%3Dabc"));
});
