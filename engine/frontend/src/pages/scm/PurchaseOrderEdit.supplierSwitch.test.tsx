/* HC-0207 — HC-PO-2611-048 was raised on 400-D002 EADECO, which has no binding
 * for DUNLOPILLO OTHOREST GENERASI 3.0 20CM MATT (S), so the line saved at RM 0.
 * Switching the supplier to 400-D001 Dunlopillo in Edit left it at RM 0: the
 * lines priced off the SAVED supplier's bindings, and an existing line enters
 * Edit with its price locked. Mounts the real page with its data hooks faked;
 * the line PATCH is the seam asserted.
 *
 * Also here, for the same mounted page: a line's own project (chew, 16 Dec 2026: "per item line 可能多个project呢？"). */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { EADECO, DUNLOP, CODE } = vi.hoisted(() => ({
  EADECO: "sup-eadeco",
  DUNLOP: "sup-dunlop",
  CODE: "DUNLOPILLO OTHOREST GENERASI 3.0 20CM MATT (S)",
}));

const h = vi.hoisted(() => ({
  updateHeader: vi.fn(async (..._a: unknown[]) => ({})),
  updateItem: vi.fn(async (..._a: unknown[]) => ({})),
  addItem: vi.fn(async (..._a: unknown[]) => ({})),
  bindingsBySupplier: {} as Record<string, unknown[]>,
  supplierDetails: new Map<string, unknown>(),
  named: undefined as unknown,
  supplierDetail(id: string) {
    if (!this.supplierDetails.has(id)) {
      this.supplierDetails.set(id, { data: { supplier: { id }, bindings: this.bindingsBySupplier[id] ?? [] }, isLoading: false });
    }
    return this.supplierDetails.get(id);
  },
  /* One object for every render: a fresh items array re-fires the page's edit seed forever. */
  detail: {
    data: {
      purchaseOrder: {
        id: "po-48",
        po_number: "HC-PO-2611-048",
        revision: 1,
        supplier_id: EADECO,
        supplier: { id: EADECO, code: "400-D002", name: "EADECO REFORM INDUSTRIES SDN. BHD." },
        status: "SUBMITTED",
        has_children: false,
        po_date: "2026-11-03",
        expected_at: "2026-11-03",
        currency: "MYR",
        notes: "urgent",
        purchase_location_id: "wh-kl",
        tax_sen: 0,
        updated_at: "2026-11-03T02:00:00.123456+00:00",
      },
      items: [{
        id: "item-1",
        binding_id: null,
        material_kind: "mfg_product",
        item_code: CODE,
        material_name: "DUNLOPILLO OTHOREST GENERASI 3.0 20CM MATTRESS (90x190x20CM)",
        notes: null,
        supplier_sku: null,
        qty: 2,
        received_qty: 0,
        unit_price_sen: 0,
        discount_sen: 0,
        line_total_sen: 0,
        delivery_date: "2026-11-03",
        warehouse_id: "wh-kl",
        item_group: "mattress",
        variants: {},
        so_item_id: null,
      }],
    },
    isLoading: false,
    isPending: false,
    error: null,
  },
}));

const mutation = (fn: (...a: unknown[]) => Promise<unknown>) => ({ mutateAsync: fn, mutate: vi.fn(), isPending: false });

vi.mock("../../vendor/scm/lib/suppliers-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/suppliers-queries")>()),
  usePurchaseOrderDetail: () => h.detail,
  useSuppliers: () => ({
    data: [
      { id: EADECO, code: "400-D002", name: "EADECO REFORM INDUSTRIES SDN. BHD." },
      { id: DUNLOP, code: "400-D001", name: "Dunlopillo (M) SDN BHD" },
    ],
    isLoading: false,
  }),
  useSupplierDetail: (id: string | null) => (id ? h.supplierDetail(id) : { data: undefined, isLoading: false }),
  useOutstandingSoItems: () => ({ data: [], isLoading: false }),
  useUpdatePurchaseOrderHeader: () => mutation(h.updateHeader),
  useAddPurchaseOrderItem: () => mutation(h.addItem),
  useUpdatePurchaseOrderItem: () => mutation(h.updateItem),
  useDeletePurchaseOrderItem: () => mutation(vi.fn(async () => ({}))),
  useConfirmPurchaseOrder: () => mutation(vi.fn(async () => ({}))),
  useReopenPurchaseOrder: () => mutation(vi.fn(async () => ({}))),
}));
vi.mock("../../vendor/scm/lib/mfg-products-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/mfg-products-queries")>()),
  useMfgProducts: () => ({ data: [{ code: CODE, category: "MATTRESS" }], isLoading: false }),
  useMaintenanceConfig: () => ({ data: undefined, isLoading: false }),
  useSpecialAddons: () => ({ data: [], isLoading: false }),
}));
vi.mock("../../vendor/scm/lib/fabric-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/fabric-queries")>()),
  useFabricTrackings: () => ({ data: [], isLoading: false }),
}));
vi.mock("../../vendor/scm/lib/inventory-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/inventory-queries")>()),
  useWarehouses: () => ({ data: [{ id: "wh-kl", code: "KL", name: "KL WAREHOUSE" }], isLoading: false }),
}));
vi.mock("../../vendor/scm/lib/so-amendment-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/so-amendment-queries")>()),
  useApprovePo: () => mutation(vi.fn(async () => ({}))),
  useSendAmendment: () => mutation(vi.fn(async () => ({}))),
  usePoRevisions: () => ({ data: [], isLoading: false }),
}));
vi.mock("../../conts/poProject", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../conts/poProject")>()),
  usePoProject: () => ({ data: h.named }),
}));
vi.mock("../../conts/projectLimitQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../conts/projectLimitQueries")>()),
  useProjectOptions: () => ({ data: { projects: [{ id: 8, code: "RN-2612-008", name: "CEDAR COURT B-8-2", customer_name: null, contract_status: null, planned_handover_date: null, handed_over_at: null, created_at: "2026-12-01", done: false, funding: "customer" }] } }),
}));
vi.mock("./use-po-cancel-action", () => ({ usePoCancelAction: () => ({ cancelPo: vi.fn() }) }));
vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn(async () => true) }));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn(async () => {}) }));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ can: () => true, pageAccess: () => "edit", user: { id: "u1" } }) }));
vi.mock("../../vendor/scm/components/SearchableSelect", () => ({
  SearchableSelect: ({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) => (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="" />
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  ),
}));

import { PurchaseOrderEdit } from "./PurchaseOrderEdit";

const binding = (id: string, supplierId: string, sku: string, sen: number) => ({
  id, supplier_id: supplierId, material_kind: "mfg_product", item_code: CODE, ac_item_code: null,
  material_name: "DUNLOPILLO OTHOREST GENERASI 3.0 20CM MATTRESS (90X190X20CM)", supplier_sku: sku,
  unit_price_sen: sen, currency: "MYR", lead_time_days: 0, payment_terms_override: null, moq: 0,
  price_valid_from: null, price_valid_to: null, is_main_supplier: true, notes: null, price_matrix: null,
});

const mount = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={["/scm/purchase-orders/po-48?edit=1"]}>
      <Routes><Route path="/scm/purchase-orders/:id" element={<PurchaseOrderEdit />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);

const supplierSelect = () =>
  screen.getAllByRole("combobox").find((s) => within(s).queryByText("400-D001 · Dunlopillo (M) SDN BHD")) as HTMLSelectElement;

afterEach(cleanup);
beforeEach(() => {
  h.updateHeader.mockReset();
  h.updateHeader.mockImplementation(async () => ({}));
  h.updateItem.mockClear();
  h.supplierDetails.clear();
  h.named = undefined;
  h.bindingsBySupplier = { [EADECO]: [], [DUNLOP]: [binding("b-dl", DUNLOP, "DL-GENERASI 3.0 20CM (S)", 55_000)] };
});

describe("PO Edit — switching supplier re-prices the lines (HC-0207)", () => {
  it("prices an RM 0 line off the new supplier's binding and saves it", async () => {
    mount();
    await waitFor(() => expect(supplierSelect()).toBeTruthy());
    fireEvent.change(supplierSelect(), { target: { value: DUNLOP } });
    fireEvent.click(await screen.findByRole("button", { name: /^Save$/ }));

    await waitFor(() => expect(h.updateItem).toHaveBeenCalledTimes(1));
    expect(h.updateHeader.mock.calls[0]?.[0]).toMatchObject({ supplierId: DUNLOP });
    expect(h.updateItem.mock.calls[0]?.[0]).toMatchObject({
      itemId: "item-1",
      unitPriceSen: 55_000,
      supplierSku: "DL-GENERASI 3.0 20CM (S)",
    });
  });

  it("leaves a line alone when the supplier is not changed", async () => {
    mount();
    await waitFor(() => expect(supplierSelect()).toBeTruthy());
    fireEvent.click(await screen.findByRole("button", { name: /^Save$/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Save$/ })).toBeNull());
    expect(h.updateItem).not.toHaveBeenCalled();
  });
});

describe("PO Edit — two buyers on one PO", () => {
  const LOADED = "2026-11-03T02:00:00.123456+00:00";
  const save = async () => fireEvent.click(await screen.findByRole("button", { name: /^Save$/ }));

  it("a header change carries the version this screen loaded", async () => {
    mount();
    await waitFor(() => expect(supplierSelect()).toBeTruthy());
    fireEvent.change(supplierSelect(), { target: { value: DUNLOP } });
    await save();
    await waitFor(() => expect(h.updateHeader).toHaveBeenCalledTimes(1));
    expect(h.updateHeader.mock.calls[0]?.[0]).toMatchObject({ supplierId: DUNLOP, expectedUpdatedAt: LOADED });
  });

  it("a change to a line only sends the version alone, and a refusal stops the line", async () => {
    h.named = { project: null, from: null, lines: [] };
    h.updateHeader.mockRejectedValueOnce(new Error("Someone else changed this purchase order"));
    mount();
    fireEvent.click(await screen.findByRole("combobox", { name: "Project of line 1" }));
    fireEvent.click(await screen.findByText("CEDAR COURT B-8-2"));
    await save();
    await waitFor(() => expect(h.updateHeader).toHaveBeenCalledTimes(1));
    expect(h.updateHeader.mock.calls[0]?.[0]).toEqual({ id: "po-48", expectedUpdatedAt: LOADED });
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Save$/ })).not.toBeNull());
    expect(h.updateItem).not.toHaveBeenCalled();
  });
});

describe("PO Edit — a line's own project", () => {
  const blossom = { id: 7, code: "RN-2612-007", name: "BLOSSOM A-12-3" };
  const box = () => screen.findByRole("combobox", { name: "Project of line 1" });

  it("is chosen on the line and saved with it; left empty it says which project it follows", async () => {
    h.named = { project: blossom, from: null, lines: [{ itemId: "item-1", project: blossom, from: "po", sen: 0 }] };
    mount();
    expect((await box()).getAttribute("placeholder")).toBe("Same as the PO: BLOSSOM A-12-3 · RN-2612-007");
    fireEvent.click(await box());
    fireEvent.click(await screen.findByText("CEDAR COURT B-8-2"));
    fireEvent.click(await screen.findByRole("button", { name: /^Save$/ }));
    await waitFor(() => expect(h.updateItem).toHaveBeenCalledTimes(1));
    expect(h.updateItem.mock.calls[0]?.[0]).toMatchObject({ itemId: "item-1", projectId: 8 });
  });

  it("is the order's, and not to be chosen, on a line raised from an order", async () => {
    h.named = { project: blossom, from: "sales order", lines: [{ itemId: "item-1", project: blossom, from: "sales order", sen: 0 }] };
    mount();
    const shown = await screen.findByRole("textbox", { name: "Project of line 1" }) as HTMLInputElement;
    expect([shown.value, shown.readOnly]).toEqual(["BLOSSOM A-12-3 · RN-2612-007", true]);
  });
});
