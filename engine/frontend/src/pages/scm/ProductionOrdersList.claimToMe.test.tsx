/* "Claim to me" on the ticked production orders (finance, 30 Dec 2026: outside workers' Grab trips, one order each): one
 * claim for all of them, without those already on a claim. Mounts the real page with its data hooks faked. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, opened: [] as string[], embedded: true, access: "edit" }));

vi.mock("../../conts/embed", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../conts/embed")>()),
  get CONTS_EMBEDDED() { return h.embedded; },
  openInPropertyOs: (path: string) => { h.opened.push(path); return true; },
}));
vi.mock("../../vendor/scm/lib/production-order-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/production-order-queries")>()),
  useProductionOrdersPaged: () => ({
    data: {
      purchaseOrders: h.rows, total: h.rows.length, page: 0, pageSize: 100,
      statusCounts: { all: h.rows.length, draft: 0, outstanding: h.rows.length, open: h.rows.length, partial: 0, received: 0, cancelled: 0, on_hold: 0 },
    },
    isLoading: false, isFetching: false, isPlaceholderData: false, error: null,
  }),
  useEnrichedPoListRows: (rows: unknown[]) => rows,
  usePoListFacets: () => ({ data: undefined }),
  useProductionOrderDetail: () => ({ data: undefined, isLoading: false, error: null }),
}));
vi.mock("../../vendor/scm/lib/inventory-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/inventory-queries")>()),
  useWarehouses: () => ({ data: [], isLoading: false }),
}));
vi.mock("./use-hold-action", () => ({ useHoldAction: () => ({ hold: vi.fn(), release: vi.fn(), dialog: null }) }));
vi.mock("./use-production-cancel-action", () => ({ usePoCancelAction: () => ({ cancelPo: vi.fn() }) }));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ can: () => h.access === "edit", pageAccess: () => h.access }) }));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../vendor/scm/components/ChoiceDialog", () => ({ useChoice: () => vi.fn() }));
vi.mock("../../components/scm/PrintChainProvider", () => ({ usePrintDocument: () => vi.fn() }));
vi.mock("../../hooks/useBranding", () => ({ useBranding: () => ({ companyName: "THE CONTS", companyCode: "HOUZS" }) }));

import { ProductionOrdersList } from "./ProductionOrdersList";
import { ToastProvider } from "../../hooks/useToast";

const po = (n: number) => ({
  id: `po-${n}`, po_number: `TC-PRO-2612-${String(n).padStart(3, "0")}`, revision: 1, supplier_id: "sup-1", supplier: { id: "sup-1", code: "400-L010", name: "LALAMOVE" },
  status: "SUBMITTED", po_date: "2026-12-14", expected_at: "2026-12-20", currency: "MYR", subtotal_sen: 44330, tax_sen: 0, total_sen: 44330, notes: null,
  submitted_at: "2026-12-14T02:00:00Z", received_at: null, cancelled_at: null, purchase_location_id: null, purchase_location: null,
  created_at: "2026-12-14T02:00:00Z", created_by: "u-1", claimed_on: n === 3 ? ["CLM-2612-140"] : [], updated_at: "2026-12-14T02:00:00Z", items: [],
});
const open = () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/scm/production-orders"]}><ToastProvider><ProductionOrdersList /></ToastProvider></MemoryRouter>
    </QueryClientProvider>,
  );
};
const tickFirst = (n: number) => screen.getAllByLabelText("Select row").slice(0, n).forEach((box) => fireEvent.click(box));

beforeEach(() => { h.rows = [1, 2, 3].map(po); h.opened = []; h.embedded = true; h.access = "edit"; });
afterEach(() => { cleanup(); localStorage.clear(); });

describe("Production Order list: Claim to me", () => {
  it("opens My claims on the ticked orders that are not claimed yet, and shows the claim of the one that is", () => {
    open();
    expect(screen.getByText("CLM-2612-140")).toBeTruthy();
    tickFirst(3);
    expect(screen.getByText("1 already claimed or cancelled")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Claim to me (2)" }));
    expect(h.opened).toEqual(["/supply/my-claims?pro=po-1,po-2"]);
  });
  it("is off when every ticked order is claimed, and past fifty", () => {
    h.rows = [{ ...po(1), claimed_on: ["CLM-1"] }];
    open();
    tickFirst(1);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Claim to me (0)" }).disabled).toBe(true);
    cleanup();
    h.rows = Array.from({ length: 51 }, (_, i) => ({ ...po(i + 1), claimed_on: [] }));
    open();
    fireEvent.click(screen.getByLabelText("Select all rows"));
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Claim to me (51)" });
    expect([button.disabled, button.title]).toEqual([true, "Up to 50 production orders on one claim."]);
  });
  it.each([["the list is open on its own", false, "edit"], ["the person may only look, so reads no prices", true, "view"]])("is not there when %s", (_, embedded, access) => {
    h.embedded = embedded as boolean;
    h.access = access as string;
    open();
    tickFirst(1);
    expect(screen.queryByRole("button", { name: /Claim to me/ })).toBeNull();
  });
});
