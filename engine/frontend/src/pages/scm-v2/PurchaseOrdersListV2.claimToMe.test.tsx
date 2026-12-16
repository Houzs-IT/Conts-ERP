/* "Claim to me" on the ticked purchase orders (chew, 16 Dec 2026: 「我要可以勾选多张po proceed claim to me」): one claim
 * for what the person paid on all of them, on Property OS's My claims. Mounts the real page with its data hooks faked. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, opened: [] as string[], embedded: true }));

vi.mock("../../conts/embed", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../conts/embed")>()),
  get CONTS_EMBEDDED() { return h.embedded; },
  openInPropertyOs: (path: string) => { h.opened.push(path); return true; },
}));
vi.mock("../../vendor/scm/lib/suppliers-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/suppliers-queries")>()),
  usePurchaseOrdersPaged: () => ({
    data: {
      purchaseOrders: h.rows, total: h.rows.length, page: 0, pageSize: 100,
      statusCounts: { all: h.rows.length, draft: 0, outstanding: h.rows.length, open: h.rows.length, partial: 0, received: 0, cancelled: 0, on_hold: 0 },
    },
    isLoading: false, isFetching: false, isPlaceholderData: false, error: null,
  }),
  useEnrichedPoListRows: (rows: unknown[]) => rows,
  usePurchaseOrderDetail: () => ({ data: undefined, isLoading: false, error: null }),
}));
vi.mock("../../vendor/scm/lib/inventory-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/inventory-queries")>()),
  useWarehouses: () => ({ data: [], isLoading: false }),
}));
vi.mock("../../vendor/scm/lib/flow-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/flow-queries")>()),
  usePoSoCoverage: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("./use-hold-action", () => ({ useHoldAction: () => ({ hold: vi.fn(), release: vi.fn(), dialog: null }) }));
vi.mock("./use-po-cancel-action", () => ({ usePoCancelAction: () => ({ cancelPo: vi.fn() }) }));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ can: () => true, pageAccess: () => "edit" }) }));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../vendor/scm/components/ChoiceDialog", () => ({ useChoice: () => vi.fn() }));
vi.mock("../../components/scm-v2/PrintChainProvider", () => ({ usePrintDocument: () => vi.fn() }));
vi.mock("../../hooks/useBranding", () => ({ useBranding: () => ({ companyName: "THE CONTS", companyCode: "HOUZS" }) }));

import { PurchaseOrdersListV2 } from "./PurchaseOrdersListV2";
import { ToastProvider } from "../../hooks/useToast";

const po = (n: number) => ({
  id: `po-${n}`, po_number: `TC-PO-2612-${String(n).padStart(3, "0")}`, revision: 1, supplier_id: "sup-1", supplier: { id: "sup-1", code: "400-L010", name: "LALAMOVE" },
  status: "SUBMITTED", po_date: "2026-12-14", expected_at: "2026-12-20", currency: "MYR", subtotal_sen: 44330, tax_sen: 0, total_sen: 44330, notes: null,
  submitted_at: "2026-12-14T02:00:00Z", received_at: null, cancelled_at: null, purchase_location_id: null, purchase_location: null,
  created_at: "2026-12-14T02:00:00Z", created_by: "u-1", updated_at: "2026-12-14T02:00:00Z", items: [],
});
const open = () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/scm/purchase-orders"]}><ToastProvider><PurchaseOrdersListV2 /></ToastProvider></MemoryRouter>
    </QueryClientProvider>,
  );
};
const tickFirst = (n: number) => screen.getAllByLabelText("Select row").slice(0, n).forEach((box) => fireEvent.click(box));

beforeEach(() => { h.rows = [1, 2, 3].map(po); h.opened = []; h.embedded = true; });
afterEach(() => { cleanup(); localStorage.clear(); });

describe("Purchase Order list: Claim to me", () => {
  it("opens My claims on the ticked POs", () => {
    open();
    tickFirst(2);
    fireEvent.click(screen.getByRole("button", { name: "Claim to me (2)" }));
    expect(h.opened).toEqual(["/supply/my-claims?po=po-1,po-2"]);
  });
  it("takes fifty at most, and says so", () => {
    h.rows = Array.from({ length: 51 }, (_, i) => po(i + 1));
    open();
    fireEvent.click(screen.getByLabelText("Select all rows"));
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Claim to me (51)" });
    expect([button.disabled, button.title]).toEqual([true, "Up to 50 purchase orders on one claim."]);
  });
  it("is not there when the list is open on its own, without Property OS around it", () => {
    h.embedded = false;
    open();
    tickFirst(1);
    expect(screen.queryByRole("button", { name: /Claim to me/ })).toBeNull();
  });
});
