import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/* Opening one request or claim reads that one, not the whole lists; what a list already read shows at once. */
const line = { id: "L1", department: "supply", unitId: null, maintenanceIssueId: null, projectId: null, accountCode: null, amountSen: 500, description: "Tiles" };
const request = { id: "Q1", requestNo: "PRQ-2612-001", type: "PAYMENT", requesterName: "Wei Wen", payeeName: "ACE", status: "SUBMITTED", reason: null, decidedBy: null, wantedOn: null,
  createdAt: "2026-12-01T00:00:00Z", amountSen: 500, note: null, lines: [line], files: [], vouchers: [] };
const claim = { id: "C1", receiptNo: "CLM-2612-001", submitterName: "Jiaxin", spendDate: "2026-12-01", vendorName: "SHOP", status: "HANDED_IN", amountSen: 500, note: null, lines: [line], files: [], bank: null };
const read = vi.fn(async (path: string): Promise<unknown> => (path.includes("formal-invoices") ? { requests: [], receipts: [] } : path.includes("/receipts") ? { receipts: [claim] } : { requests: [request] }));
vi.mock("../vendor/scm/lib/authed-fetch", () => ({ authedFetch: (path: string) => read(path) }));
vi.mock("./subDepartmentQueries", () => ({ useSubDepartments: () => ({ data: { subDepartments: [] } }) }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ can: () => true }) }));
vi.mock("../vendor/scm/components/PromptDialog", () => ({ usePrompt: () => vi.fn() }));
vi.mock("../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn() }));
vi.mock("../vendor/scm/components/ChoiceDialog", () => ({ useChoice: () => vi.fn() }));

import { PaymentRequestDetail } from "./PaymentRequests";

const open = (path: string, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => render(
  <QueryClientProvider client={qc}>
    <MemoryRouter initialEntries={[path]}><Routes><Route path="/:kind/:id" element={<PaymentRequestDetail />} /></Routes></MemoryRouter>
  </QueryClientProvider>,
);
beforeEach(() => { read.mockClear(); });

describe("a request or claim on its own page", () => {
  it("reads the one request and no list", async () => {
    open("/r/Q1");
    expect(await screen.findByRole("heading", { name: "PRQ-2612-001" })).toBeTruthy();
    expect(read.mock.calls.map(([p]) => p)).toEqual(["/accounting/payment-requests?id=Q1"]);
  });
  it("reads the one claim, and the formal invoices a petty cash receipt opens from", async () => {
    open("/c/C1");
    expect(await screen.findByRole("heading", { name: "CLM-2612-001" })).toBeTruthy();
    expect(read.mock.calls.map(([p]) => p).sort()).toEqual(["/accounting/formal-invoices", "/accounting/petty-cash/receipts?id=C1"]);
  });
  it("shows at once what the list read, then the fresh one", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["payment-requests", "SUBMITTED"], { requests: [{ ...request, payeeName: "From the list" }] });
    open("/r/Q1", qc);
    expect(screen.getByText("From the list")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("ACE")).toBeTruthy());
  });
  it("says so when there is no such request", async () => {
    read.mockResolvedValueOnce({ requests: [] });
    open("/r/nobody");
    expect(await screen.findByText("This request was not found.")).toBeTruthy();
  });
});
