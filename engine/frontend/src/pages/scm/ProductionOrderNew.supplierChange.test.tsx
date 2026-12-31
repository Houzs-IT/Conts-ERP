import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const SUPPLIERS = [
  { id: "s1", code: "SUP-A", name: "Alpha", status: "ACTIVE", currency: "MYR" },
  { id: "s2", code: "SUP-B", name: "Beta", status: "ACTIVE", currency: "MYR" },
  { id: "s3", code: "SUP-C", name: "Gamma", status: "ACTIVE", currency: "MYR" },
];
const PRODUCT = { id: "p1", code: "HK-1", name: "Hacking wall", category: "WORKS", status: "ACTIVE" };
const bindingOf = (supplierId: string, supplierSku: string, unitPriceSen: number) => ({
  id: `b-${supplierId}`, supplier_id: supplierId, material_kind: "mfg_product", item_code: "HK-1",
  material_name: "Hacking wall", supplier_sku: supplierSku, unit_price_sen: unitPriceSen, currency: "MYR",
});
const BINDINGS: Record<string, ReturnType<typeof bindingOf>[]> = {
  s1: [bindingOf("s1", "A-HK", 1000)],
  s2: [bindingOf("s2", "B-HK", 2500)],
  s3: [],
};
const serviceConfirm = vi.fn<(options: { title: string; confirmLabel: string }) => Promise<boolean>>();

vi.mock("../../vendor/scm/lib/dialog-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/dialog-service")>()),
  serviceConfirm: (options: { title: string; confirmLabel: string }) => serviceConfirm(options),
}));
vi.mock("../../vendor/scm/lib/authed-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch: (path: string) => {
    if (path.startsWith("/suppliers/material/")) return Promise.resolve({ bindings: [] });
    const supplier = SUPPLIERS.find((candidate) => path.startsWith(`/suppliers/${candidate.id}`));
    if (supplier) return Promise.resolve({ supplier, bindings: BINDINGS[supplier.id] });
    if (path.startsWith("/suppliers")) return Promise.resolve({ suppliers: SUPPLIERS });
    if (path.startsWith("/inventory/warehouses")) return Promise.resolve({ warehouses: [] });
    if (path.startsWith("/maintenance-config/resolved")) return Promise.resolve({ data: null });
    if (path.startsWith("/fabric-tracking")) return Promise.resolve({ fabrics: [] });
    if (path.startsWith("/special-addons")) return Promise.resolve({ addons: [] });
    if (path.startsWith("/mfg-products")) return Promise.resolve({ products: [PRODUCT], more: false, total: 1 });
    return Promise.resolve({});
  },
}));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../components/Layout", () => ({ PageHeader: () => null }));

const { ProductionOrderNew } = await import("./ProductionOrderNew");

const supplierBox = () => screen.getByPlaceholderText<HTMLInputElement>("Type a supplier code or name");
const itemBox = () => screen.getByPlaceholderText<HTMLInputElement>(/Type or pick our internal SKU/);
const pickSupplier = async (name: string) => {
  fireEvent.focus(supplierBox());
  fireEvent.change(supplierBox(), { target: { value: name } });
  fireEvent.mouseDown(await screen.findByRole("option", { name: new RegExp(name) }));
};
const openWithAlphaAndItem = async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/scm/production-orders/new"]}><ProductionOrderNew /></MemoryRouter>
    </QueryClientProvider>,
  );
  await pickSupplier("Alpha");
  await screen.findByText(/1 item\(s\) bound to this supplier/);
  fireEvent.change(itemBox(), { target: { value: "HK-1" } });
  await screen.findByDisplayValue("A-HK");
};

describe("New production order: changing the supplier of an order with items", () => {
  beforeEach(() => { serviceConfirm.mockReset(); localStorage.clear(); sessionStorage.clear(); });

  it("does not ask when the first supplier is picked", async () => {
    await openWithAlphaAndItem();
    expect(serviceConfirm).not.toHaveBeenCalled();
  });

  it("moves an item the new supplier also sells to that supplier's SKU", async () => {
    serviceConfirm.mockResolvedValue(true);
    await openWithAlphaAndItem();
    await pickSupplier("Beta");
    await screen.findByDisplayValue("B-HK");
    expect(itemBox().value).toBe("HK-1");
    expect(serviceConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Change supplier?", confirmLabel: "Change supplier" }));
  });

  it("removes an item the new supplier does not sell, once confirmed", async () => {
    serviceConfirm.mockResolvedValue(true);
    await openWithAlphaAndItem();
    await pickSupplier("Gamma");
    await waitFor(() => expect(itemBox().value).toBe(""));
    expect(supplierBox().value).toContain("Gamma");
    expect(serviceConfirm).toHaveBeenCalledWith(expect.objectContaining({ confirmLabel: "Change and remove 1" }));
  });

  it("keeps the supplier and the item when the question is cancelled", async () => {
    serviceConfirm.mockResolvedValue(false);
    await openWithAlphaAndItem();
    await pickSupplier("Gamma");
    await waitFor(() => expect(serviceConfirm).toHaveBeenCalledTimes(1));
    expect(itemBox().value).toBe("HK-1");
    await waitFor(() => expect(supplierBox().value).toContain("Alpha"));
  });

  it("asks before emptying the supplier, then clears the items", async () => {
    serviceConfirm.mockResolvedValue(true);
    await openWithAlphaAndItem();
    fireEvent.focus(supplierBox());
    fireEvent.change(supplierBox(), { target: { value: "" } });
    fireEvent.blur(supplierBox());
    await waitFor(() => expect(itemBox().value).toBe(""));
    expect(supplierBox().value).toBe("");
    expect(serviceConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Remove supplier?" }));
  });
});
