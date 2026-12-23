/* Conts: confirming a renovation draft makes it its project's contract, for good (owner, 21 Dec 2026): it is asked about
   first, on the order and on the list, and a draft without a project offers the card that opens one. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DOC = "TC-SO-2612-900";
const h = vi.hoisted(() => ({
  isRenovation: true,
  project: null as null | { id: number; name: string; brand: string | null },
  sent: [] as Array<{ path: string; body: Record<string, unknown> }>,
  confirm: vi.fn(async (_opts: { title: string; body?: string }) => true),
  missing: [] as string[],
  notify: vi.fn(),
  prompt: vi.fn(async (_opts: PromptOpts): Promise<string | null> => null),
}));

vi.mock("../../vendor/scm/lib/authed-fetch", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch: vi.fn((path: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") !== "GET") h.sent.push({ path, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    if (path === "/renovation-so-info/lists") return Promise.resolve({ ready: h.isRenovation, renovationMode: h.isRenovation, propertyTypes: [], layouts: [] });
    if (path === `/renovation-so-info/so/${DOC}`) return Promise.resolve({ roomSections: [], itemRooms: {}, project: h.project, brand: { id: null, name: null }, info: EMPTY_CUSTOMER_PROPERTY });
    if (path === `/mfg-sales-orders/${DOC}`) return Promise.resolve({ ...(init?.method === "PATCH" ? { ok: true, version: 2 } : { salesOrder: draft, items: [] }) });
    if (path === `/mfg-sales-orders/${DOC}/confirm-problems`) return Promise.resolve({ problems: h.missing.map((field) => ({ code: "required_field", message: `${field} is required.`, field })) });
    if (path === `/mfg-sales-orders/${DOC}/status`) return Promise.resolve({ salesOrder: { doc_no: DOC, status: "RENO_CONFIRMED" }, version: 2 });
    return new Promise(() => undefined);
  }),
}));
vi.mock("../../hooks/useBreadcrumbs", () => ({ useSetBreadcrumbs: () => undefined }));
vi.mock("../../hooks/useStaffLookup", () => ({ useStaffLookup: () => ({ nameOf: (_a: unknown, _b: unknown, fallback: string) => fallback }) }));
vi.mock("../../vendor/scm/lib/sales-order-queries", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/lib/sales-order-queries")>()),
  useMfgSalesOrdersPaged: () => ({
    data: { salesOrders: [draft], total: 1, page: 1, pageSize: 50, statusCounts: { all: 1, draft: 1, confirmed: 0, cancelled: 0 } },
    isLoading: false, isFetching: false, isPlaceholderData: false, error: null,
  }),
  useEnrichedSoListRows: (rows: unknown[]) => rows,
}));
vi.mock("../../vendor/scm/components/ChoiceDialog", () => ({ useChoice: () => vi.fn() }));
vi.mock("../../components/scm-v2/PrintChainProvider", () => ({ usePrintDocument: () => vi.fn() }));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => h.notify }));
vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => h.confirm, usePrompt: () => vi.fn() }));
vi.mock("../../vendor/scm/components/PromptDialog", () => ({ usePrompt: () => h.prompt }));
vi.mock("../../vendor/scm/components/PaymentsTable", () => ({ PaymentsTable: () => null }));
vi.mock("../../vendor/scm/components/CancelRequestPanel", () => ({ CancelRequestPanel: () => null }));
vi.mock("../renovation/ContractProjectCard", () => ({ ContractProjectCard: (p: { docNo: string; projectId: number | null }) => <div>Project card of {p.docNo}</div> }));
vi.mock("./use-so-cancel-action", () => ({ useSoCancelAction: () => ({ cancelSo: vi.fn(), isPending: false }) }));
vi.mock("./so-relationship-map", () => ({ useSoRelationshipMap: () => ({ nodes: [], edges: [] }) }));
vi.mock("../../components/scm-v2/PrintPreviewModal", () => ({
  PrintPreviewModal: () => null,
  useOpenPrintPreviewFromUrl: () => undefined,
  usePrintPreview: () => ({ openPreview: vi.fn(), close: vi.fn(), state: null, handlers: {} }),
}));
vi.mock("../../components/scm-v2/DocumentRelationshipMapModal", () => ({ DocumentRelationshipMapModal: () => null, DocumentChoiceDialog: () => null }));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, name: "Owner", permissions: ["*"] }, can: () => true, pageAccess: () => "edit" }) }));
vi.mock("../../vendor/scm/lib/auth", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/lib/auth")>()),
  useAuth: () => ({ staff: null, user: null }),
}));

import { EMPTY_CUSTOMER_PROPERTY } from "../projects/renovation/customerPropertyModel";
import { SalesOrderDetail } from "./SalesOrderDetail";
import { MfgSalesOrdersListV2 } from "./MfgSalesOrdersListV2";
import { ToastProvider } from "../../hooks/useToast";
import type { PromptOpts } from "../../vendor/scm/components/PromptDialog";

const draft = {
  doc_no: DOC, status: "DRAFT", so_date: "2026-12-21", debtor_code: null, debtor_name: "Ada", currency: "MYR", branding: null,
  local_total_sen: 100_000, balance_sen: 100_000, discount_sen: 0, line_count: 0, version: 1, has_children: false, downstream_fully_frozen: false,
};
const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
const mount = (path = `/scm/sales-orders/${DOC}`, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => render(
  <QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <Routes>
          <Route path="/scm/sales-orders" element={<MfgSalesOrdersListV2 />} />
          <Route path="/scm/sales-orders/:docNo" element={<SalesOrderDetail />} />
          <Route path="*" element={null} />
        </Routes>
        <Where />
      </ToastProvider>
    </MemoryRouter>
  </QueryClientProvider>,
);
const statusSent = () => h.sent.find((s) => s.path.endsWith("/status"))?.body.status;

beforeEach(() => {
  h.isRenovation = true;
  h.project = null;
  h.sent = [];
  h.missing = [];
  h.notify.mockReset();
  h.prompt.mockReset();
  h.confirm.mockReset();
  h.confirm.mockResolvedValue(true);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("a renovation draft on its own page", () => {
  it("says what it becomes, offers its project, and asks before it is confirmed", async () => {
    mount();
    expect(await screen.findByText(/Confirm it and it becomes its project's contract/)).toBeTruthy();
    expect(await screen.findByText(`Project card of ${DOC}`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Confirm/ }));
    await waitFor(() => expect(statusSent()).toBe("CONFIRMED"));
    expect(h.confirm.mock.calls[0]?.[0].body).toContain("It cannot go back to a draft.");
  });
  it("asks for the name and phone in one box when it has no phone, saves both, then confirms", async () => {
    h.missing = ["Phone number"];
    h.prompt.mockImplementationOnce(async ({ title, renderField, validate }) => {
      const box = within(render(<>{renderField?.({ value: "", onChange: () => undefined })}</>).container);
      const nameField = box.getByLabelText<HTMLInputElement>("Customer name");
      expect([title, nameField.value]).toEqual(["Customer name and phone", "Ada"]);
      fireEvent.change(nameField, { target: { value: " Lim Mei Hua " } });
      expect(validate?.("")).toBe("Enter a valid phone number.");
      fireEvent.change(box.getByLabelText("Phone"), { target: { value: "0123456789" } });
      expect(validate?.("")).toBeNull();
      return "";
    });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /^Confirm/ }));
    await waitFor(() => expect(statusSent()).toBe("CONFIRMED"));
    expect(h.sent[0]).toEqual({ path: `/mfg-sales-orders/${DOC}`, body: { version: 1, debtorName: "Lim Mei Hua", phone: "+60123456789", recustomer: true } });
    expect(h.sent[1]?.body.version).toBe(2);
  });
  it("lists everything missing, the phone too, and asks nothing when more than the customer is missing", async () => {
    h.missing = ["Phone number", "Layout"];
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /^Confirm/ }));
    await waitFor(() => expect(h.notify).toHaveBeenCalledTimes(1));
    render(h.notify.mock.calls[0]?.[0].body);
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual(expect.arrayContaining(["Phone number is required.", "Layout is required."]));
    expect([h.confirm.mock.calls.length, h.prompt.mock.calls.length, h.sent.length]).toEqual([0, 0, 0]);
  });
  it("stays a draft, with nothing saved, when the phone is not given", async () => {
    h.missing = ["Phone number"];
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /^Confirm/ }));
    await waitFor(() => expect(h.prompt).toHaveBeenCalledTimes(1));
    expect(h.sent).toEqual([]);
  });
  it("offers no project card once it has one", async () => {
    h.project = { id: 7, name: "Project one", brand: "Brand one" };
    mount();
    await screen.findByText(/Confirm it and it becomes its project's contract/);
    expect(screen.queryByText(`Project card of ${DOC}`)).toBeNull();
  });
  it("reads as before elsewhere", async () => {
    h.isRenovation = false;
    mount();
    expect(await screen.findByText(/Review and Confirm to make it a live order/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Confirm/ }));
    await waitFor(() => expect(statusSent()).toBe("CONFIRMED"));
    expect(h.confirm.mock.calls[0]?.[0].body).toContain("This turns the draft into a live, confirmed sales order");
    expect(screen.queryByText(`Project card of ${DOC}`)).toBeNull();
  });
});

describe("the orders list", () => {
  const list = async () => {
    const client = new QueryClient();
    client.setQueryData(["reno", "so-info", "lists"], { ready: h.isRenovation, propertyTypes: [], layouts: [] });
    mount("/scm/sales-orders", client);
    await waitFor(() => expect(screen.getAllByText("Ada").length).toBeGreaterThan(0));
  };
  const fromQuotation = async () => {
    await list();
    const arrow = screen.getAllByRole("button").find((b) => b.getAttribute("aria-haspopup") === "menu" && b.textContent === "");
    fireEvent.click(arrow!);
    fireEvent.click(screen.getByText("New from quotation"));
    return screen.getByTestId("where").textContent;
  };
  it("starts a renovation order from the Quotations page", async () => {
    expect(await fromQuotation()).toBe("/scm/renovation/quotations");
  });
  it("keeps the guided form elsewhere", async () => {
    h.isRenovation = false;
    expect(await fromQuotation()).toBe("/scm/sales-orders/new/guided");
  });
  it("asks before a renovation draft is confirmed from its menu, and a no leaves it a draft", async () => {
    h.confirm.mockResolvedValue(false);
    await list();
    fireEvent.contextMenu(screen.getAllByText("Ada").find((e) => e.closest("tr"))!);
    fireEvent.click(await screen.findByText("Confirm"));
    await waitFor(() => expect(h.confirm.mock.calls[0]?.[0].title).toBe(`Confirm ${DOC}?`));
    expect(statusSent()).toBeUndefined();
  });
});
