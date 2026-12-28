import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// New purchase order, typing in a line of a long PO was slow (24 Dec 2026): every line drew its own copy of the
// supplier's SKU list and sorted it again on every keystroke. Measured in jsdom with 1,500 supplier SKUs and 20 lines:
// 30,000 <option> elements and about 11 seconds a keystroke. The list is the same for every line, so it is drawn once.
const LINES = 3;
const bindings = ["D", "B", "A", "C"].map((letter, i) => ({
  id: `b${i}`, supplier_id: "S1", material_kind: "mfg_product", item_code: `SKU-${letter}`, ac_item_code: null, material_name: `Material ${letter}`,
  supplier_sku: `SUP-${letter}`, unit_price_sen: 1000, currency: "MYR", price_matrix: null, is_main_supplier: true,
}));
const answers: Array<[string, unknown]> = [
  ["/suppliers/material/", { bindings: [] }],
  ["/suppliers/S1", { supplier: { id: "S1", code: "SUP1", name: "Supplier One", currency: "MYR", status: "ACTIVE" }, bindings }],
  ["/suppliers", { suppliers: [{ id: "S1", code: "SUP1", name: "Supplier One", currency: "MYR", status: "ACTIVE" }] }],
  ["/inventory/warehouses", { warehouses: [{ id: "w0", code: "WH-0", name: "Warehouse 0" }] }],
  ["/mfg-products", { products: bindings.map((b) => ({ id: b.id, code: b.item_code, name: b.material_name, category: "ACCESSORY" })) }],
  ["/maintenance-config/resolved", { data: null }],
  ["/fabric-tracking", { fabrics: [] }],
  ["/special-addons", { addons: [] }],
  ["/mfg-purchase-orders/project-options", { projects: [] }],
  ["/mfg-purchase-orders/", {
    purchaseOrder: { id: "PO1", po_number: "PO-1", supplier_id: "S1", purchase_location_id: "w0", notes: null },
    items: Array.from({ length: LINES }, (_, i) => ({ id: `i${i}`, binding_id: bindings[i]!.id, material_kind: "mfg_product", item_code: bindings[i]!.item_code, material_name: bindings[i]!.material_name, notes: "", supplier_sku: bindings[i]!.supplier_sku, qty: 1, unit_price_sen: 1000, discount_sen: 0, warehouse_id: "w0", item_group: "accessory", variants: {} })),
  }],
];
vi.mock("../../vendor/scm/lib/authed-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch: (path: string) => {
    const hit = answers.find(([prefix]) => path.startsWith(prefix));
    return hit ? Promise.resolve(hit[1]) : Promise.reject(new Error(`no answer for ${path}`));
  },
}));
let skuListSorts = 0;
vi.mock("../../vendor/scm/lib/sort-options", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../vendor/scm/lib/sort-options")>();
  return { ...real, sortByText: <T,>(list: readonly T[]): T[] => { if (list.some((row) => (row as { supplier_sku?: string }).supplier_sku)) skuListSorts += 1; return real.sortByText(list); } };
});
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../components/Layout", () => ({ PageHeader: () => null }));

const { PurchaseOrderNew } = await import("./PurchaseOrderNew");

describe("New purchase order: the supplier SKU list", () => {
  it("is drawn once for all the lines, and typing a quantity does not sort it again", async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={["/scm/purchase-orders/new?copyFrom=PO1"]}><PurchaseOrderNew /></MemoryRouter></QueryClientProvider>);
    await vi.waitFor(() => expect(screen.getAllByText("Qty")).toHaveLength(LINES));
    await vi.waitFor(() => expect(document.querySelectorAll("datalist option").length).toBeGreaterThan(0));

    // Every line's Supplier SKU box still offers the supplier's SKUs, in A to Z order of the material.
    const skuBoxes = screen.getAllByText("Supplier SKU").map((label) => label.closest("label")!.querySelector("input")!);
    expect(skuBoxes).toHaveLength(LINES);
    for (const box of skuBoxes) {
      const offered = [...document.getElementById(box.getAttribute("list")!)!.querySelectorAll("option")].map((option) => option.value);
      expect(offered).toEqual(["SUP-A", "SUP-B", "SUP-C", "SUP-D"]);
    }
    expect(document.querySelectorAll("datalist option")).toHaveLength(bindings.length);

    const qty = screen.getAllByText("Qty")[LINES - 1]!.closest("label")!.querySelector("input")!;
    skuListSorts = 0;
    await act(async () => { fireEvent.change(qty, { target: { value: "7" } }); });
    expect(qty.value).toBe("7");
    expect(skuListSorts).toBe(0);
  });
});
