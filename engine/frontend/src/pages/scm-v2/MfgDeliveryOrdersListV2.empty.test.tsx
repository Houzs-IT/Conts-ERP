/* Experience walk W1-28: a salesperson's empty Delivery orders list said "No delivery orders yet." on the desktop and,
 * on the phone, "No orders match the current filters. Try Reset layout..." with no filter set and no Reset button.
 * Pinned: nothing is said about an empty list before the first answer; someone who sees only their own sales orders
 * is told so; a filter is named, with Clear filters, only when one is on. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ isLoading: false, ownOnly: false as boolean | undefined }));

vi.mock("../../vendor/scm/lib/authed-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch: async () => ({}),
}));
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ user: { id: 1, permissions: [] }, can: () => true, pageAccess: () => "edit" }),
}));
vi.mock("../../auth/salesAccess", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../auth/salesAccess")>()),
  canViewScmCosting: () => false,
  canOperateDeliveryOrders: () => true,
}));
vi.mock("../../hooks/useStaffLookup", () => ({ useStaffLookup: () => ({ nameOf: (_a: unknown, _b: unknown, fallback = "") => fallback }) }));
vi.mock("../../hooks/useBranding", () => ({ useBranding: () => ({ companyName: "THE CONTS", companyCode: "HOUZS" }) }));
vi.mock("../../vendor/scm/lib/delivery-order-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/delivery-order-queries")>()),
  useMfgDeliveryOrdersPaged: () => ({
    data: h.isLoading ? undefined : {
      deliveryOrders: [], total: 0, page: 0, pageSize: 25, ownOnly: h.ownOnly,
      statusCounts: { all: 0, draft: 0, loaded: 0, dispatched: 0, in_transit: 0, delivered: 0, invoiced: 0, on_hold: 0, cancelled: 0 },
    },
    isLoading: h.isLoading,
    isFetching: h.isLoading,
    isPlaceholderData: false,
    error: null,
    refetch: vi.fn(),
  }),
  useMfgDeliveryOrderDetail: () => ({ data: undefined, isLoading: false, error: null }),
  useUpdateMfgDeliveryOrderStatus: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("./use-do-cancel-action", () => ({ useDoCancelAction: () => ({ cancelDo: vi.fn() }) }));
vi.mock("./use-hold-action", () => ({ useHoldAction: () => vi.fn() }));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../vendor/scm/components/ChoiceDialog", () => ({ useChoice: () => vi.fn() }));
vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn() }));
vi.mock("../../components/scm-v2/PrintChainProvider", () => ({ usePrintDocument: () => vi.fn() }));

import { MfgDeliveryOrdersListV2, doEmptyText } from "./MfgDeliveryOrdersListV2";
import { ToastProvider } from "../../hooks/useToast";

function Address() {
  const loc = useLocation();
  return <p data-testid="address">{loc.search}</p>;
}

const mount = (url: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <ToastProvider>
          <MfgDeliveryOrdersListV2 />
          <Address />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  h.isLoading = false;
  h.ownOnly = false;
});

describe("the Delivery orders list says why it is empty, and only once it knows (walk W1-28)", () => {
  it("while the first answer is on its way, no empty sentence shows", () => {
    h.isLoading = true;
    mount("/scm/delivery-orders");
    expect(screen.queryByText(/No delivery orders/)).toBeNull();
    expect(screen.getByLabelText("Loading delivery orders")).toBeTruthy();
  });

  it("someone who sees only their own sales orders is told so, with no filter offered", () => {
    h.ownOnly = true;
    mount("/scm/delivery-orders");
    expect(screen.getAllByText("No delivery orders for your sales orders yet.").length).toBeGreaterThan(0);
    expect(screen.queryByText(/No delivery orders match/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  it("a filter that is on is named on the cards, and Clear filters takes it off", () => {
    mount("/scm/delivery-orders?status=open&q=tan");
    expect(screen.getByText("No delivery orders match these filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByTestId("address").textContent).toBe("");
  });

  it("doEmptyText", () => {
    expect(doEmptyText({ filtered: false, ownOnly: false })).toBe("No delivery orders yet.");
    expect(doEmptyText({ filtered: false, ownOnly: true })).toBe("No delivery orders for your sales orders yet.");
    expect(doEmptyText({ filtered: true, ownOnly: true })).toBe("No delivery orders match these filters.");
  });
});
