import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// New purchase order (24 Dec 2026): typing in one line drew every line again, about 15 ms a line in jsdom, so a 16-line
// PO took about 0.3 s a keystroke. A line is drawn again only when something it shows changes. The other tests here
// hold what must still reach every line: a changed creditor and its currency, a removed line's numbers, collapse.
const LINES = 3;
const bindingsOf = (supplierId: string, prefix: string) => ["D", "B", "A", "C"].map((letter) => ({
  id: `${supplierId}-${letter}`, supplier_id: supplierId, material_kind: "mfg_product", item_code: `SKU-${letter}`, ac_item_code: null,
  material_name: `Material ${letter}`, supplier_sku: `${prefix}-${letter}`, unit_price_sen: 1000, currency: "MYR", price_matrix: null, is_main_supplier: true,
}));
const one = { id: "S1", code: "SUP1", name: "Supplier One", currency: "MYR", status: "ACTIVE" };
const two = { id: "S2", code: "SUP2", name: "Supplier Two", currency: "USD", status: "ACTIVE" };
const first = bindingsOf("S1", "ONE");
const answers: Array<[string, unknown]> = [
  ["/suppliers/material/", { bindings: [] }],
  ["/suppliers/S1", { supplier: one, bindings: first }],
  ["/suppliers/S2", { supplier: two, bindings: bindingsOf("S2", "TWO") }],
  ["/suppliers", { suppliers: [one, two] }],
  ["/inventory/warehouses", { warehouses: [{ id: "w0", code: "WH-0", name: "Warehouse 0" }] }],
  ["/mfg-products", { products: first.map((b) => ({ id: b.id, code: b.item_code, name: b.material_name, category: "ACCESSORY" })) }],
  ["/maintenance-config/resolved", { data: null }],
  ["/fabric-tracking", { fabrics: [] }],
  ["/special-addons", { addons: [] }],
  ["/mfg-purchase-orders/project-options", { projects: [] }],
  ["/mfg-purchase-orders/", {
    purchaseOrder: { id: "PO1", po_number: "PO-1", supplier_id: "S1", purchase_location_id: "w0", notes: null },
    items: first.slice(0, LINES).map((b, i) => ({ id: `i${i}`, binding_id: b.id, material_kind: "mfg_product", item_code: b.item_code, material_name: b.material_name, notes: "", supplier_sku: b.supplier_sku, qty: 1, unit_price_sen: 1000, discount_sen: 0, warehouse_id: "w0", item_group: "accessory", variants: {} })),
  }],
];
vi.mock("../../vendor/scm/lib/authed-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch: (path: string) => {
    const hit = answers.find(([prefix]) => path.startsWith(prefix));
    return hit ? Promise.resolve(hit[1]) : Promise.reject(new Error(`no answer for ${path}`));
  },
}));
vi.mock("../../vendor/scm/lib/dialog-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/dialog-service")>()),
  serviceConfirm: () => Promise.resolve(true),
}));
// Each line draws one Total box, so its draws are the line's draws.
const draws = new Map<number, number>();
vi.mock("../../conts/PoLineTotalField", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../conts/PoLineTotalField")>();
  return { PoLineTotalField: (props: Parameters<typeof real.PoLineTotalField>[0]) => { draws.set(props.lineNumber, (draws.get(props.lineNumber) ?? 0) + 1); return real.PoLineTotalField(props); } };
});
vi.mock("./PurchaseOrderHeaderCard", () => ({
  PurchaseOrderHeaderCard: ({ onCreditorChange }: { onCreditorChange: (id: string) => void }) => <button type="button" onClick={() => onCreditorChange("S2")}>Creditor to Supplier Two</button>,
}));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../components/Layout", () => ({ PageHeader: () => null }));

const { PurchaseOrderNew } = await import("./PurchaseOrderNew");

const boxOf = (label: string, line: number) => screen.getAllByText(label)[line - 1]!.closest("label")!.querySelector("input")!;
const itemButtons = () => screen.getAllByRole("button", { name: /item code/ }).map((button) => button.getAttribute("aria-label"));
const open = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={["/scm/purchase-orders/new?copyFrom=PO1"]}><PurchaseOrderNew /></MemoryRouter></QueryClientProvider>);
  await vi.waitFor(() => expect(screen.getAllByText("Qty")).toHaveLength(LINES));
  await vi.waitFor(() => expect(document.querySelectorAll("datalist option").length).toBeGreaterThan(0));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};

describe("New purchase order: a line is drawn again only when it changes", () => {
  beforeEach(() => draws.clear());

  it("typing a quantity in one line does not draw the other lines again", async () => {
    await open();
    draws.clear();
    await act(async () => { fireEvent.change(boxOf("Qty", 3), { target: { value: "7" } }); });
    expect(boxOf("Qty", 3).value).toBe("7");
    expect(draws.get(3) ?? 0).toBeGreaterThan(0);
    expect([draws.get(1) ?? 0, draws.get(2) ?? 0]).toEqual([0, 0]);
  });

  it("a changed creditor reaches every line: its currency, its supplier SKUs, and what a typed SKU picks", async () => {
    await open();
    expect(screen.getAllByText("Unit Price (MYR)")).toHaveLength(LINES);
    fireEvent.click(screen.getByRole("button", { name: "Creditor to Supplier Two" }));
    await vi.waitFor(() => expect(screen.getAllByText("Unit Price (USD)")).toHaveLength(LINES));
    expect(screen.queryByText("Unit Price (MYR)")).toBeNull();
    expect([1, 2, 3].map((line) => boxOf("Supplier SKU", line).value)).toEqual(["TWO-D", "TWO-B", "TWO-A"]);
    // Line 1 was not touched by hand since the change: its box must match against the new creditor's SKUs.
    await act(async () => { fireEvent.change(boxOf("Supplier SKU", 1), { target: { value: "TWO-C" } }); });
    expect(itemButtons()[0]).toBe("Line 1 item code: SKU-C. Change item");
  });

  it("removing a line renumbers the lines after it, and collapse all still folds every line", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Remove line 1" }));
    expect(itemButtons()).toEqual(["Line 1 item code: SKU-B. Change item", "Line 2 item code: SKU-A. Change item"]);
    expect(screen.getAllByRole("button", { name: /^Remove line/ }).map((button) => button.getAttribute("aria-label"))).toEqual(["Remove line 1", "Remove line 2"]);
    expect(screen.getAllByLabelText(/^Project of line/).map((box) => box.getAttribute("aria-label"))).toEqual(["Project of line 1", "Project of line 2"]);
    fireEvent.click(screen.getByRole("button", { name: /Collapse all/ }));
    expect(screen.queryAllByText("Qty")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Expand all/ }));
    expect(screen.getAllByText("Qty")).toHaveLength(2);
  });
});
