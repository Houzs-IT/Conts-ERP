// The customer account a new sales order is saved with (owner, 19 Dec 2026): "Copy to new SO" carried the old customer's
// account onto the next customer's order, where nobody could see it, and payments were booked on somebody else. The rule
// itself first, then the New Sales Order page on its real route: an order is copied, the name typed over, and what the
// page sends is read.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { created, lists } = vi.hoisted(() => ({ created: vi.fn<(body: Record<string, unknown>) => void>(), lists: { ready: false } }));

vi.mock("../vendor/scm/lib/authed-fetch", async (orig) => ({
  ...(await orig<typeof import("../vendor/scm/lib/authed-fetch")>()),
  authedFetch: async (path: string, init?: RequestInit) => {
    if (path === "/mfg-sales-orders" && init?.method === "POST") {
      created(JSON.parse(String(init.body)) as Record<string, unknown>);
      return { docNo: "TC-SO-2612-901" };
    }
    if (path === "/mfg-sales-orders/validate") return { problems: [] };
    if (path === "/mfg-sales-orders/TC-SO-2611-900") return { salesOrder: SOURCE, items: [] };
    if (path === "/renovation-so-info/lists") return { ready: lists.ready, renovationMode: lists.ready, propertyTypes: [], layouts: [], buildings: [] };
    if (path === "/renovation-so-info/so/TC-SO-2611-900") return { info: {}, project: null, roomSections: [], itemRooms: {} };
    if (path === "/renovation/brands") return { brands: [] };
    return {};
  },
}));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, name: "Owner" }, can: () => true, pageAccess: () => "edit" }) }));
vi.mock("../vendor/scm/lib/auth", async (orig) => ({ ...(await orig<typeof import("../vendor/scm/lib/auth")>()), useAuth: () => ({ staff: null, user: null }) }));
vi.mock("../hooks/useBreadcrumbs", () => ({ useSetBreadcrumbs: () => undefined }));
vi.mock("../hooks/useBranding", () => ({ useBranding: () => ({ companyCode: "TC", companyName: "The Conts" }) }));
vi.mock("../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn() }));
vi.mock("../vendor/scm/components/PromptDialog", () => ({ usePrompt: () => vi.fn() }));
vi.mock("../vendor/scm/components/PaymentsTable", async (orig) => ({ ...(await orig<typeof import("../vendor/scm/components/PaymentsTable")>()), PaymentsTable: () => null }));
vi.mock("../vendor/scm/components/SoLineCard", async (orig) => ({ ...(await orig<typeof import("../vendor/scm/components/SoLineCard")>()), SoLineCard: () => null }));

import { SalesOrderNew } from "../pages/scm-v2/SalesOrderNew";
import { accountToSend, copiedAccount } from "./orderCustomerAccount";

const SOURCE = { doc_no: "TC-SO-2611-900", debtor_code: "302-L900", debtor_name: "MR LIM", phone: "+60123456789" };
const LIM = { code: "302-L900", name: "MR LIM" };

describe("whose account it is", () => {
  it("is sent only while the order still names the customer it came with", () => {
    expect(accountToSend(LIM, "MR LIM")).toBe("302-L900");
    expect(accountToSend(LIM, " mr  lim ")).toBe("302-L900");
    expect(accountToSend(LIM, "MS TANGO")).toBeUndefined();
    expect(accountToSend(LIM, "")).toBeUndefined();
    expect(accountToSend(null, "MR LIM")).toBeUndefined();
  });

  it("a copied renovation order brings none, unless it carries a cancelled order's money", () => {
    expect(copiedAccount(SOURCE, { renovation: true, movesMoney: false })).toBeNull();
    expect(copiedAccount(SOURCE, { renovation: true, movesMoney: true })).toEqual(LIM);
    expect(copiedAccount(SOURCE, { renovation: false, movesMoney: false })).toEqual(LIM);
    expect(copiedAccount({ debtor_code: null, debtor_name: "MR LIM" }, { renovation: false, movesMoney: false })).toBeNull();
  });
});

describe("an order copied to a new one", () => {
  beforeEach(() => { created.mockReset(); localStorage.clear(); });
  afterEach(cleanup);

  const copy = async (o: { renovation: boolean; convert?: string; name?: string }) => {
    lists.ready = o.renovation;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[`/scm/sales-orders/new?copyFrom=TC-SO-2611-900${o.convert ? `&convert=${o.convert}` : ""}`]}>
          <Routes>
            <Route path="/scm/sales-orders/new" element={<SalesOrderNew />} />
            <Route path="*" element={null} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    /* The customer's name; Houzs's form asks an emergency contact's the same way, further down. */
    const name = (await screen.findAllByPlaceholderText<HTMLInputElement>("e.g. Lim Mei Hua"))[0]!;
    await waitFor(() => { expect(name.value).toBe("MR LIM"); });
    if (o.name) fireEvent.change(name, { target: { value: o.name } });
    fireEvent.click(screen.getByRole("button", { name: "Create Sales Order" }));
    await waitFor(() => { expect(created).toHaveBeenCalledTimes(1); });
    const { debtorName, debtorCode } = created.mock.calls[0]![0];
    return { debtorName, debtorCode };
  };

  it("for another customer, the name typed over: the old customer's account is not sent", async () => {
    expect(await copy({ renovation: false, name: "MS TANGO" })).toEqual({ debtorName: "MS TANGO", debtorCode: undefined });
  });

  it("for the same customer: the account goes with it", async () => {
    expect(await copy({ renovation: false })).toEqual({ debtorName: "MR LIM", debtorCode: "302-L900" });
  });

  it("of a renovation project: no account, whoever it is for", async () => {
    expect(await copy({ renovation: true })).toEqual({ debtorName: "MR LIM", debtorCode: undefined });
  });

  it("carrying the cancelled order's money: the same customer's account stays", async () => {
    expect(await copy({ renovation: true, convert: "TC-SO-2611-900:50000" })).toEqual({ debtorName: "MR LIM", debtorCode: "302-L900" });
  });
});
