import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// New purchase order (27 Dec 2026): "Add items" stayed greyed out as "Loading items…" until the whole SKU list had
// arrived (18,000 SKUs, read 1,000 at a time). The screen now asks for what matches the typed text, for the chosen
// supplier's own SKUs and for the SKUs already on its lines. Pinned: the button opens at once, what is typed reaches
// the server, a picked SKU fills the line, and the whole list is never asked for.
const MASTER = [
  { id: "p1", code: "TL-1", name: "Floor tile 600", category: "WORKS", sub_category: null, uom: "PCS", status: "ACTIVE", supplierSkus: ["AHS-900"], mainCostSen: 4200 },
  { id: "p2", code: "HK-1", name: "Hacking wall", category: "WORKS", sub_category: null, uom: "LOT", status: "ACTIVE", supplierSkus: [], mainCostSen: null },
  { id: "p3", code: "SKU-A", name: "Material A", category: "ACCESSORY", sub_category: null, uom: "PCS", status: "ACTIVE" },
  // Bound to the supplier, but made inactive in the SKU master: no longer offered.
  { id: "p4", code: "SKU-GONE", name: "Material gone", category: "ACCESSORY", sub_category: null, uom: "PCS", status: "INACTIVE" },
];
const bindings = ["A", "GONE"].map((letter, i) => ({
  id: `b${i}`, supplier_id: "S1", material_kind: "mfg_product", item_code: `SKU-${letter}`, ac_item_code: null, material_name: `Material ${letter}`,
  supplier_sku: `SUP-${letter}`, unit_price_sen: 1000, currency: "MYR", price_matrix: null, is_main_supplier: true,
}));
const supplier = { id: "S1", code: "SUP1", name: "Supplier One", currency: "MYR", status: "ACTIVE" };
const answers: Array<[string, unknown]> = [
  ["/suppliers/material/", { bindings: [] }],
  ["/suppliers/S1", { supplier, bindings }],
  ["/suppliers", { suppliers: [supplier] }],
  ["/inventory/warehouses", { warehouses: [{ id: "w0", code: "WH-0", name: "Warehouse 0" }] }],
  ["/maintenance-config/resolved", { data: null }],
  ["/fabric-tracking", { fabrics: [] }],
  ["/special-addons", { addons: [] }],
  ["/mfg-purchase-orders/project-options", { projects: [] }],
  ["/mfg-purchase-orders/", {
    purchaseOrder: { id: "PO1", po_number: "PO-1", supplier_id: "S1", purchase_location_id: "w0", notes: null },
    items: [{ id: "i0", binding_id: "b0", material_kind: "mfg_product", item_code: "SKU-A", material_name: "Material A", notes: "", supplier_sku: "SUP-A", qty: 1, unit_price_sen: 1000, discount_sen: 0, warehouse_id: "w0", item_group: "accessory", variants: {} }],
  }],
];
const skuReads: URLSearchParams[] = [];
/** The SKU master as the server answers it: ACTIVE only, by text, by code or by supplier. */
const answerSkus = (params: URLSearchParams) => {
  const active = MASTER.filter((p) => p.status === "ACTIVE");
  if (params.has("supplierId")) return { products: active.filter((p) => bindings.some((b) => b.supplier_id === params.get("supplierId") && b.item_code === p.code)) };
  if (params.has("code")) return { products: active.filter((p) => params.getAll("code").includes(p.code)) };
  const text = (params.get("search") ?? "").toLowerCase();
  const found = active.filter((p) => `${p.code} ${p.name} ${(p.supplierSkus ?? []).join(" ")}`.toLowerCase().includes(text));
  return { products: found, more: false, total: found.length };
};
vi.mock("../../vendor/scm/lib/authed-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch: (path: string) => {
    if (path.startsWith("/mfg-products")) {
      const params = new URLSearchParams(path.split("?")[1] ?? "");
      skuReads.push(params);
      return Promise.resolve(answerSkus(params));
    }
    const hit = answers.find(([prefix]) => path.startsWith(prefix));
    return hit ? Promise.resolve(hit[1]) : Promise.resolve({});
  },
}));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../components/Layout", () => ({ PageHeader: () => null }));

const { PurchaseOrderNew } = await import("./PurchaseOrderNew");

const open = (address: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[address]}><PurchaseOrderNew /></MemoryRouter>
  </QueryClientProvider>,
);
const pause = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
/** A read of the whole list: no page, no codes, no supplier. */
const wholeListReads = () => skuReads.filter((params) => !params.has("limit") && !params.has("code") && !params.has("supplierId"));

describe("New purchase order: items are searched on the server", () => {
  beforeEach(() => { skuReads.length = 0; });

  it("Add items opens at once, sends what is typed, and a pick fills the line", async () => {
    open("/scm/purchase-orders/new");
    const addItems = screen.getByRole("button", { name: /Add items/ }) as HTMLButtonElement;
    expect(addItems.disabled).toBe(false);
    fireEvent.click(addItems);

    // Nothing typed: the first page.
    expect(await screen.findByText("HK-1")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/Search by item code/), { target: { value: "tile" } });
    await pause(300);
    await vi.waitFor(() => expect(skuReads.some((params) => params.get("search") === "tile" && params.get("limit") === "50")).toBe(true));
    await vi.waitFor(() => expect(screen.queryByText("HK-1")).toBeNull());
    // Every supplier's own code and the main cost still show, and the supplier code is searched.
    expect(screen.getByText("AHS-900")).toBeTruthy();
    expect(screen.getByText("RM 42.00")).toBeTruthy();
    expect(skuReads.filter((params) => params.has("search")).every((params) => params.get("bySupplierSku") === "1" && params.get("withMain") === "1")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Add$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Line 1 item code: TL-1. Change item" })).toBeTruthy();
    expect((screen.getByPlaceholderText(/auto-filled if bound/) as HTMLInputElement).value).toBe("Floor tile 600");
    expect(screen.getAllByText("WORKS").length).toBeGreaterThan(0);

    await pause(300);
    expect(wholeListReads()).toHaveLength(0);
  });

  it("a copied order asks for its supplier's SKUs and its own lines' SKUs; a bound SKU made inactive is not offered", async () => {
    open("/scm/purchase-orders/new?copyFrom=PO1");
    await vi.waitFor(() => expect(screen.getAllByText("Qty")).toHaveLength(1));
    await vi.waitFor(() => expect(skuReads.some((params) => params.get("supplierId") === "S1")).toBe(true));
    await vi.waitFor(() => expect(document.querySelectorAll("datalist option").length).toBeGreaterThan(0));
    // The copied line keeps its code, name and price.
    expect(screen.getByRole("button", { name: "Line 1 item code: SKU-A. Change item" })).toBeTruthy();
    expect((screen.getByPlaceholderText(/auto-filled if bound/) as HTMLInputElement).value).toBe("Material A");
    // The supplier's list offers SKU-A only: SKU-GONE is inactive.
    expect([...document.querySelectorAll("datalist option")].map((option) => (option as HTMLOptionElement).value)).toEqual(["SUP-A"]);

    await pause(300);
    await vi.waitFor(() => expect(skuReads.some((params) => params.getAll("code").includes("SKU-A"))).toBe(true));
    expect(wholeListReads()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Add items from supplier/ }));
    expect(await screen.findByText(/1 items offered/)).toBeTruthy();
  });
});
