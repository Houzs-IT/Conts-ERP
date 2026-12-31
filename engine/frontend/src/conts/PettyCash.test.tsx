import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { FloatRow, PaymentRequest, Receipt } from "./claimsQueries";

// Finance's petty cash and payment requests (Conts; SOP 3.2, 6). Pinned: the overview's totals and a low float; the
// a new float sends the account chosen, only free ones offered; a float without its account is flagged; a rejection is not sent without a reason; who sees which action.
const act = vi.fn(async (p: unknown) => (p as { path: string }).path.endsWith("/voucher") ? { pvId: "PV1" } : { ok: true });
let full = true;
const floats: FloatRow[] = [
  { id: "F1", departmentId: "d1", departmentName: "Maintenance", keeperUserId: "u1", keeperName: "Ah Keong", accountCode: "315-0101", accountName: "PETTY CASH - AMIN", openingSen: 0, openingOn: null, floatSen: 100000, warnPct: 20, active: true,
    balanceSen: 15000, low: true, lastTopUpOn: "2026-10-01", topUpRequested: true, waitingCheckSen: 4500, waitingCheckCount: 2 },
  { id: "F2", departmentId: "d2", departmentName: "Cleaning", keeperUserId: "u2", keeperName: "Siti", accountCode: null, accountName: null, openingSen: 0, openingOn: null, floatSen: 50000, warnPct: 20, active: true,
    balanceSen: -2000, low: true, lastTopUpOn: null, topUpRequested: false, waitingCheckSen: 0, waitingCheckCount: 0 },
];
const request: PaymentRequest = {
  id: "Q1", requestNo: "PRQ-2610-001", type: "DEPOSIT", requesterUserId: "u3", requesterName: "Wei Wen", supplierId: "S1", payeeName: "ACE", payeeToCheck: false,
  purchaseOrderId: null, wantedOn: null, owesFormalInvoice: true, note: null, amountSen: 500000, status: "SUBMITTED", reason: null, decidedBy: null,
  createdAt: "2026-10-20T00:00:00Z", lines: [{ id: "L1", department: "supply", unitId: null, maintenanceIssueId: null, projectId: 7, accountCode: "601-0001", amountSen: 500000, description: "Cabinet deposit" }],
  files: [], vouchers: [],
};
/* Staff claims paid back by finance, listed on Payment requests beside the requests (chew, 16 Nov 2026). */
let claims: Receipt[] = [];
/* The formal invoices owed or sent (chew, 18 Dec 2026). */
let formal: { requests: PaymentRequest[]; receipts: Receipt[] } = { requests: [], receipts: [] };
/** What reading them again gives; null when that fails. */
let claimsNow: Receipt[] | null = null;
let requests: PaymentRequest[] | null = null;
const claim = (status: Receipt["status"]): Receipt => ({
  id: "R1", receiptNo: "CLM-2611-001", submitterUserId: "u5", submitterName: "Jiaxin", floatId: null, spendDate: "2026-11-08", amountSen: 10090,
  vendorName: "OpenAI OpCo, LLC", note: null, status, rejectReason: null, checkedAt: null, checkedBy: null, topUpPvId: null, paybackPvId: null, replacesId: null,
  source: "web", lines: [{ id: "RL1", department: "shared", unitId: null, maintenanceIssueId: null, projectId: null, accountCode: status === "CHECKED" ? "906-0000" : null, amountSen: 10090, description: "ChatGPT" }],
  files: [], bank: { bankName: "Maybank", accountNo: "1234567890", accountName: null, fromClaim: true, differsFromSaved: false },
});
/* The sub-departments a line names (SOP 1.1). */
vi.mock("./subDepartmentQueries", () => ({ useSubDepartments: () => ({ data: { subDepartments: [] } }) }));
vi.mock("./RevisedDocuments", () => ({ useRevisions: () => ({ data: { revisions: [] } }), RevisedDocuments: () => null }));
vi.mock("./claimsQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./claimsQueries")>()),
  useFloats: () => ({ data: { floats, totals: { floatSen: 150000, balanceSen: 13000, waitingCheckSen: 4500 } }, isLoading: false, isError: false, refetch: vi.fn() }),
  useFinanceReceipts: () => ({ data: { receipts: claims }, isLoading: false, isError: false, refetch: async () => ({ data: { receipts: claimsNow ?? claims }, isError: !claimsNow }) }),
  useOverrides: () => ({ data: { overrides: [] } }),
  usePaymentRequests: () => ({ data: { requests: requests ?? [request] }, isLoading: false, isError: false }),
  usePaymentRequest: () => ({ data: { requests: requests ?? [request] }, isLoading: false, isError: false }),
  useFinanceReceipt: () => ({ data: { receipts: claims }, isLoading: false, isError: false }),
  useFormalInvoices: () => ({ data: formal, isLoading: false, isError: false }),
  useFinanceAction: () => ({ mutateAsync: act, isPending: false }),
}));
vi.mock("./ClaimsParts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ClaimsParts")>()),
  usePettyOptions: () => ({ data: {
    departments: [{ id: "d3", name: "Renovation", kind: "team", side: "supply" }], staff: [{ id: "u9", name: "Alex", departmentId: "d3" }],
    banks: [{ code: "310-0010", name: "MAYBANK" }], expenseAccounts: [], writeOffAccounts: [],
    floatAccounts: [{ code: "315-0100", name: "PETTY CASH - ALEX (RENO)", floatId: null }, { code: "315-0101", name: "PETTY CASH - AMIN", floatId: "F1" }],
  } }),
}));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ can: (k: string) => (k === "scm.payment_voucher.approve" ? full : true) }) }));
const promptFn = vi.fn(async () => null as string | null);
vi.mock("../vendor/scm/components/PromptDialog", () => ({ usePrompt: () => promptFn }));
const chooseFn = vi.fn(async (_o: { options: { value: string }[] }) => "310-0010" as string | null);
vi.mock("../vendor/scm/components/ChoiceDialog", () => ({ useChoice: () => chooseFn }));
vi.mock("../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => async () => true }));

const saved = vi.hoisted(() => vi.fn((_name: string, _csv: string) => undefined));
vi.mock("../lib/csv", async (importOriginal) => ({ ...(await importOriginal<typeof import("../lib/csv")>()), downloadCSV: saved }));

import { PettyCash } from "./PettyCash";
import { PaymentRequestDetail, PaymentRequests } from "./PaymentRequests";

describe("Petty cash overview", () => {
  it("shows the totals, the floats running low, and a balance below zero in the danger colour", () => {
    render(<MemoryRouter><PettyCash /></MemoryRouter>);
    expect(screen.getByText("Maintenance")).toBeTruthy();
    expect(screen.getAllByText("low")).toHaveLength(2);
    expect(screen.getByText("2 running low")).toBeTruthy();
    expect(screen.getByText("−RM 20.00").className).toContain("text-err");
    expect(screen.getByText("Top-up asked for")).toBeTruthy();
  });
  it("shows each float's account, and flags a float without one", () => {
    render(<MemoryRouter><PettyCash /></MemoryRouter>);
    expect(screen.getByText("315-0101 PETTY CASH - AMIN")).toBeTruthy();
    expect(screen.getByRole("note").textContent).toContain("Cleaning has no petty cash account");
  });
  it("a new float sends the account chosen (only accounts no float uses) and the cash the keeper already holds", async () => {
    act.mockClear();
    chooseFn.mockClear();
    chooseFn.mockResolvedValueOnce("d3").mockResolvedValueOnce("u9").mockResolvedValueOnce("315-0100");
    promptFn.mockResolvedValueOnce("500").mockResolvedValueOnce("350");
    render(<MemoryRouter><PettyCash /></MemoryRouter>);
    fireEvent.click(screen.getByText("New float"));
    await waitFor(() => expect(act).toHaveBeenCalledWith({ path: "/accounting/petty-cash/floats", body: { departmentId: "d3", keeperUserId: "u9", accountCode: "315-0100", floatSen: 50000, openingSen: 35000 }, method: "POST" }));
    expect(chooseFn.mock.calls[2][0].options.map((o) => o.value)).toEqual(["315-0100"]);
  });
  it("only Ledger full sees New float", () => {
    full = false;
    render(<MemoryRouter><PettyCash /></MemoryRouter>);
    expect(screen.queryByText("New float")).toBeNull();
    full = true;
  });
});

describe("Payment requests", () => {
  it("a rejection is not sent without a reason", async () => {
    act.mockClear();
    promptFn.mockResolvedValueOnce(null);
    render(<MemoryRouter><PaymentRequests /></MemoryRouter>);
    fireEvent.click(screen.getByText("Reject"));
    await waitFor(() => expect(promptFn).toHaveBeenCalled());
    expect(act).not.toHaveBeenCalled();
  });
  /* finance, 24 Dec 2026: PRQ-2612-553, asked at RM 1,139.45 before the float went up to RM 2,000. */
  const topUp: PaymentRequest = { ...request, id: "Q9", requestNo: "PRQ-2612-553", type: "PAYMENT", supplierId: null, payeeName: "FONG", amountSen: 113945,
    topUp: { floatId: "F1", departmentName: "Property Management", accountCode: "315-0070", floatSen: 200000, balanceSen: -13945, toPaySen: 213945 } };
  it("a petty cash top-up shows what the float needs now; Make voucher asks the bank and makes the float's own top-up", async () => {
    act.mockClear(); chooseFn.mockClear();
    requests = [topUp];
    const At = () => <div>{`at ${useLocation().pathname}`}</div>;
    render(<MemoryRouter initialEntries={["/r"]}><Routes><Route path="/r" element={<PaymentRequests />} /><Route path="/scm/payment-vouchers/:id" element={<At />} /></Routes></MemoryRouter>);
    expect(screen.getByText("RM 2,139.45")).toBeTruthy();
    expect(screen.getByText("RM 1,139.45").parentElement?.textContent).toBe("Asked for RM 1,139.45");
    expect(screen.queryByText("Make AP invoice")).toBeNull();
    fireEvent.click(screen.getByText("Make voucher"));
    expect(await screen.findByText("at /scm/payment-vouchers/PV1")).toBeTruthy();
    expect((chooseFn.mock.calls[0]![0] as unknown as { body: string }).body).toContain("Balance now: −RM 139.45\nTo pay FONG: RM 2,139.45");
    expect(act).toHaveBeenCalledWith({ path: "/accounting/payment-requests/Q9/voucher", body: { bankAccountCode: "310-0010" }, method: "POST" });
    requests = null;
  });
  it("a top-up: no bank chosen makes nothing; a full float says so; ticked with another it is not put on one voucher", async () => {
    act.mockClear(); chooseFn.mockClear();
    chooseFn.mockResolvedValueOnce(null);
    requests = [topUp];
    const a = render(<MemoryRouter><PaymentRequests /></MemoryRouter>);
    fireEvent.click(screen.getByText("Make voucher"));
    await waitFor(() => expect(chooseFn).toHaveBeenCalledTimes(1));
    a.unmount();
    requests = [{ ...topUp, topUp: { ...topUp.topUp!, balanceSen: 200000, toPaySen: 0 } }];
    const b = render(<MemoryRouter><PaymentRequests /></MemoryRouter>);
    fireEvent.click(screen.getByText("Make voucher"));
    expect((await screen.findByRole("alert")).textContent).toContain("nothing to top up");
    b.unmount();
    requests = [topUp, request];
    render(<MemoryRouter><PaymentRequests /></MemoryRouter>);
    for (const box of screen.getAllByRole("checkbox").slice(-2)) fireEvent.click(box);
    expect((screen.getByText("Make one voucher").closest("button") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Pay the petty cash top-up on its own.")).toBeTruthy();
    expect(chooseFn).toHaveBeenCalledTimes(1);
    expect(act).not.toHaveBeenCalled();
    requests = null;
  });
  it("Make voucher opens the New voucher form filled in from the request, the account left to choose (chew, 16 Nov 2026)", async () => {
    act.mockClear();
    const Probe = () => { const st = useLocation().state as { claimsPrefill?: { payeeName: string; lines: Array<{ paymentRequestId: string; amountSen: number }> } } | null; return <div>{`opened ${st?.claimsPrefill?.payeeName} ${st?.claimsPrefill?.lines.map((l) => `${l.paymentRequestId}:${l.amountSen}`).join(",")}`}</div>; };
    render(<MemoryRouter initialEntries={["/r"]}><Routes><Route path="/r" element={<PaymentRequests />} /><Route path="/scm/payment-vouchers/new" element={<Probe />} /></Routes></MemoryRouter>);
    fireEvent.click(screen.getByText("Make voucher"));
    expect(await screen.findByText("opened ACE Q1:500000")).toBeTruthy();
    expect(act).not.toHaveBeenCalled();
  });
  it("a staff claim is on the Claims tab, apart from the requests, paid by voucher; no Check first (chew, 16 and 30 Nov 2026; 3 Dec 2026)", async () => {
    claims = [claim("HANDED_IN")];
    const { unmount } = render(<MemoryRouter><PaymentRequests /></MemoryRouter>);
    expect(screen.queryByText("CLM-2611-001")).toBeNull();
    expect(screen.getByText("PRQ-2610-001")).toBeTruthy();
    fireEvent.click(screen.getByText(/^Claims/));
    expect(screen.getByText("CLM-2611-001")).toBeTruthy();
    expect(screen.queryByText("PRQ-2610-001")).toBeNull();
    expect(screen.queryByText("Check")).toBeNull();
    expect(screen.getByText("Waiting for a check")).toBeTruthy();
    expect(screen.getAllByText("Make voucher")).toHaveLength(1);
    expect(screen.queryByText("Make AP invoice")).toBeNull();
    unmount();
    claims = [claim("CHECKED")];
    const Probe = () => { const st = useLocation().state as { claimsPrefill?: { lines: Array<{ staffReceiptId?: string; accountCode?: string | null }> } } | null; return <div>{`opened ${st?.claimsPrefill?.lines.map((l) => `${l.staffReceiptId}:${l.accountCode}`).join(",")}`}</div>; };
    /* ?tab=claims (Finance's To do: staff claims) opens on the Claims tab. */
    render(<MemoryRouter initialEntries={["/r?tab=claims"]}><Routes><Route path="/r" element={<PaymentRequests />} /><Route path="/scm/payment-vouchers/new" element={<Probe />} /></Routes></MemoryRouter>);
    fireEvent.click(screen.getByText("Make voucher"));
    expect(await screen.findByText("opened R1:906-0000")).toBeTruthy();
    claims = [];
  });
  it("a claim on a PO is read again before its voucher, for the project the PO was given since (chew, 16 Dec 2026)", async () => {
    const handedIn: Receipt = { ...claim("HANDED_IN"), poNumber: "TC-PO-2612-093" };
    claims = [handedIn];
    const Probe = () => { const st = useLocation().state as { claimsPrefill?: { lines: Array<{ projectId?: number | null }> } } | null; return <div>{`opened for ${st?.claimsPrefill?.lines.map((l) => l.projectId).join(",")}`}</div>; };
    render(<MemoryRouter initialEntries={["/r?tab=claims"]}><Routes><Route path="/r" element={<PaymentRequests />} /><Route path="/scm/payment-vouchers/new" element={<Probe />} /></Routes></MemoryRouter>);
    fireEvent.click(screen.getByText("Make voucher"));
    expect((await screen.findByRole("alert")).textContent).toBe("The claims could not be read again. Please try again.");
    claimsNow = [{ ...handedIn, lines: [{ ...handedIn.lines[0]!, projectId: 7 }] }];
    fireEvent.click(screen.getByText("Make voucher"));
    expect(await screen.findByText("opened for 7")).toBeTruthy();
    claims = [];
  });
  it("a utility request is paid by voucher against its accrual, never an AP invoice (chew, 16 Nov 2026)", async () => {
    requests = [{ ...request, id: "QU", requestNo: "PRQ-2611-009", type: "PAYMENT", payeeName: "TNB", fromBills: true, owesFormalInvoice: false,
      lines: [{ id: "LU", department: "rental", unitId: "U1", maintenanceIssueId: null, projectId: null, accountCode: null, amountSen: 31425, description: "Electricity 2026-11 2102353477XX" }] }];
    const Probe = () => { const st = useLocation().state as { claimsPrefill?: { lines: Array<{ accountCode?: string | null }> } } | null; return <div>{`opened ${st?.claimsPrefill?.lines.map((l) => l.accountCode).join(",")}`}</div>; };
    render(<MemoryRouter initialEntries={["/r"]}><Routes><Route path="/r" element={<PaymentRequests />} /><Route path="/scm/payment-vouchers/new" element={<Probe />} /></Routes></MemoryRouter>);
    /* Utility bills are on their own tab (chew, 18 Nov 2026). */
    expect(screen.queryByText("PRQ-2611-009")).toBeNull();
    fireEvent.click(screen.getByText(/^Utility bills/));
    expect(screen.queryByText("Make AP invoice")).toBeNull();
    fireEvent.click(screen.getByText("Make voucher"));
    expect(await screen.findByText("opened 420-0010")).toBeTruthy();
    requests = null;
  });
  it("double-clicking a request opens it on its own page (chew, 19 Nov 2026)", async () => {
    render(<MemoryRouter initialEntries={["/r"]}><Routes><Route path="/r" element={<PaymentRequests />} /><Route path="/scm/payment-requests/:kind/:id" element={<PaymentRequestDetail />} /></Routes></MemoryRouter>);
    fireEvent.doubleClick(screen.getByText("PRQ-2610-001"));
    expect(await screen.findByRole("heading", { name: "PRQ-2610-001" })).toBeTruthy();
    expect(screen.getByText("Lines (1)")).toBeTruthy();
  });
  it("without Ledger full there is no Make voucher", () => {
    full = false;
    render(<MemoryRouter><PaymentRequests /></MemoryRouter>);
    expect(screen.queryByText("Make voucher")).toBeNull();
    full = true;
  });
});

describe("Formal invoices (chew, 18 Dec 2026)", () => {
  const paid: PaymentRequest = { ...request, id: "Q2", requestNo: "PRQ-2612-002", type: "PAYMENT", status: "PAID", owesFormalInvoice: false,
    apInvoice: { id: "B2", invoiceNumber: "HCAPI-2612-002", status: "PAID", provisional: true, totalSen: 500000, paidSen: 500000 },
    formalInvoice: { state: "OWED", note: null, at: null, by: null, auto: true } };
  const sent: Receipt = { ...claim("CHECKED"), id: "R9", receiptNo: "PC-2612-009", floatId: "F2", floatName: "Cleaning", bank: null,
    files: [{ id: "f1", fileName: "receipt.jpg", mime: "image/jpeg" }, { id: "f2", fileName: "invoice.pdf", mime: "application/pdf", officialDoc: true }],
    formalInvoice: { state: "RECEIVED", note: "The tax invoice", at: "2026-12-17T03:00:00Z", by: "Jiaxin", auto: false } };
  const routes = (path: string) => render(
    <MemoryRouter initialEntries={[path]}><Routes><Route path="/r" element={<PaymentRequests />} /><Route path="/scm/payment-requests/:kind/:id" element={<PaymentRequestDetail />} /></Routes></MemoryRouter>,
  );

  it("the tab lists every one still open, sent ones first, petty cash too; double-click opens it", async () => {
    formal = { requests: [paid], receipts: [sent] };
    routes("/r");
    fireEvent.click(screen.getByText(/^Formal invoices/));
    expect(screen.queryByText("Show")).toBeNull();
    const rows = screen.getAllByRole("row").slice(1).map((r) => r.textContent);
    expect(rows[0]).toContain("PC-2612-009");
    expect(rows[0]).toContain("Petty cash · Cleaning");
    expect(rows[0]).toContain("Sent 17 Dec 2026: check it");
    expect(rows[0]).toContain("Asked for: The tax invoice");
    expect(rows[1]).toContain("PRQ-2612-002");
    expect(rows[1]).toContain("Owed (paid on a quotation)");
    expect(screen.getByTitle("invoice.pdf (formal invoice)")).toBeTruthy();
    fireEvent.doubleClick(screen.getByText("PC-2612-009"));
    expect(await screen.findByRole("heading", { name: "PC-2612-009" })).toBeTruthy();
    expect(screen.getByText("Sent by Jiaxin on 17 Dec 2026: in Documents.")).toBeTruthy();
    act.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Formal invoice OK" }));
    await waitFor(() => expect(act).toHaveBeenCalledWith({ path: "/accounting/petty-cash/receipts/R9/formal-invoice", body: { action: "checked" } }));
    formal = { requests: [], receipts: [] };
  });

  it("finance marks a request with no formal invoice, saying what is wanted; one sent is asked for again only with a reason", async () => {
    requests = [request];
    routes("/scm/payment-requests/r/Q1");
    act.mockClear();
    promptFn.mockResolvedValueOnce("The tax invoice from ACE");
    fireEvent.click(await screen.findByRole("button", { name: "No formal invoice" }));
    await waitFor(() => expect(act).toHaveBeenCalledWith({ path: "/accounting/payment-requests/Q1/formal-invoice", body: { action: "owed", note: "The tax invoice from ACE" } }));
    requests = null;
  });

  it("one owed on a quotation is replaced on its AP invoice, or accepted; it cannot be taken back", async () => {
    requests = [paid];
    routes("/scm/payment-requests/r/Q2");
    expect(await screen.findByText("Owed: HCAPI-2612-002 is still a quotation, paid in full.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Replace the quotation HCAPI-2612-002 with it" }).getAttribute("href")).toBe("/scm/ap-invoices?open=B2");
    expect(screen.queryByRole("button", { name: "Take back" })).toBeNull();
    expect(screen.getByRole("button", { name: "Formal invoice OK" })).toBeTruthy();
    requests = null;
  });
});

/* Finance, 29 Dec 2026: the exported file read 105300 for RM 1,053.00. */
describe("Payment requests export", () => {
  const exported = (tab: string) => {
    saved.mockClear();
    const view = render(<MemoryRouter initialEntries={[`/scm/payment-requests?tab=${tab}`]}><PaymentRequests /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /^Export$/ }));
    view.unmount();
    const [head, row] = String(saved.mock.calls[0]![1]).trim().split(/\r?\n/).map((l) => l.replace(/"/g, "").split(","));
    return row![head!.indexOf("Amount")];
  };
  it("writes the amount in ringgit, as the list shows it, on every tab", () => {
    claims = [{ ...claim("HANDED_IN"), vendorName: "OpenAI" }];
    formal = { requests: [request], receipts: [] };
    try {
      expect(exported("claims")).toBe("100.9");
      expect(exported("requests")).toBe("5000");
      expect(exported("formal")).toBe("5000");
    } finally { claims = []; formal = { requests: [], receipts: [] }; }
  });
});
