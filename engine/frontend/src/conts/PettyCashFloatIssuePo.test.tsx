import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { FloatSummary, Receipt } from "./claimsQueries";

// Issue PO from a petty cash receipt (finance, 11 Dec 2026): only on a float with the setting on, only for finance,
// not on a rejected receipt or one already naming a PO; the receipt rides to the New purchase order page.
const handoff = vi.fn((_key: string, _payload: unknown) => true);
const choose = vi.fn((_ask: { title: string; body?: string }): Promise<string | null> => Promise.resolve(null));
const sent = vi.fn((_call: { path: string; body: unknown }) => Promise.resolve({ ok: true }));
let canIssuePo = true;
let edit = true;
const receipt = (over: Partial<Receipt>): Receipt => ({
  id: "R1", receiptNo: "CLM-2612-010", submitterUserId: "u9", submitterName: "Alex", floatId: "F1", spendDate: "2026-12-05", amountSen: 4800,
  vendorName: "HARDWARE SHOP", note: null, status: "CHECKED", rejectReason: null, checkedAt: null, checkedBy: null, topUpPvId: null, paybackPvId: null, replacesId: null,
  source: "web", lines: [{ id: "L1", department: "supply", unitId: null, maintenanceIssueId: null, projectId: null, accountCode: "905-0000", amountSen: 4800, description: "Screws 2 boxes" }],
  files: [], ...over,
});
const receipts = [receipt({}), receipt({ id: "R2", receiptNo: "CLM-2612-011", status: "REJECTED", note: "Lalamove: tiles to Candela No.46" }), receipt({ id: "R3", receiptNo: "CLM-2612-012", purchaseOrderId: "P1", poNumber: "TC-PO-2612-001" }),
  /* One claim for several POs (chew, 16 Dec 2026): each line names its own, the claim none. */
  receipt({ id: "R4", receiptNo: "CLM-2612-013", status: "HANDED_IN", poNumber: "TC-PO-2612-093, TC-PO-2612-094", amountSen: 9000, lines: [1, 2, 3].map((n) => ({ id: `P${n}`, department: "supply" as const, unitId: null, maintenanceIssueId: null, projectId: n === 3 ? 86 : null, accountCode: null, amountSen: 3000, description: `PO line ${n}` })) })];
vi.mock("./claimsQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./claimsQueries")>()),
  useFloatReceipts: () => ({ data: { float: { id: "F1", floatSen: 100000, balanceSen: 50000, low: false, lastTopUpOn: null, accountCode: "315-0100", accountName: "PETTY CASH - ALEX", keeperName: "Alex", departmentName: "Renovation", canIssuePo } as FloatSummary, receipts }, isLoading: false, isError: false, refetch: vi.fn() }),
  useFinanceAction: () => ({ mutateAsync: sent, isPending: false }),
}));
vi.mock("./ClaimsParts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ClaimsParts")>()),
  usePettyOptions: () => ({ data: { departments: [], staff: [], banks: [], expenseAccounts: [{ code: "905-0000", name: "MATERIALS" }], writeOffAccounts: [], floatAccounts: [] } }),
}));
vi.mock("./subDepartmentQueries", () => ({ useSubDepartments: () => ({ data: { subDepartments: [] } }) }));
vi.mock("./projectLimitQueries", () => ({ useProjectOptions: () => ({ data: { projects: [{ id: 86, code: "RN-2611-086", name: "SHOWROOM" }] } }) }));
vi.mock("../lib/scmHandoffStorage", () => ({ writeScmHandoff: (k: string, p: unknown) => handoff(k, p) }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ can: () => edit }) }));
vi.mock("../vendor/scm/components/PromptDialog", () => ({ usePrompt: () => vi.fn() }));
vi.mock("../vendor/scm/components/ChoiceDialog", () => ({ useChoice: () => choose }));
vi.mock("../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => async () => true }));

const { PettyCashFloat } = await import("./PettyCashFloat");
function Probe() { const l = useLocation(); return <div data-testid="at">{l.pathname}{l.search}</div>; }
const draw = () => render(<MemoryRouter initialEntries={["/f/F1"]}><Routes><Route path="/f/:id" element={<PettyCashFloat />} /><Route path="/scm/purchase-orders/new" element={<Probe />} /></Routes></MemoryRouter>);

describe("Issue PO on a petty cash receipt", () => {
  it("shows once, on the open receipt with no PO; a click hands the receipt to the New purchase order page", () => {
    canIssuePo = true; edit = true;
    draw();
    const buttons = screen.getAllByRole("button", { name: "Issue PO" });
    expect(buttons).toHaveLength(1);
    expect(screen.getByText("PO TC-PO-2612-001")).toBeTruthy();
    fireEvent.click(buttons[0]!);
    expect(handoff).toHaveBeenCalledWith("poFromReceipt", expect.objectContaining({ receiptId: "R1", receiptNo: "CLM-2612-010", lines: [{ description: "Screws 2 boxes", amountSen: 4800, projectId: null }] }));
    expect(screen.getByTestId("at").textContent).toBe("/scm/purchase-orders/new?fromReceipt=R1");
  });
  it("is not there on a float without the setting, or for someone who is not finance", () => {
    canIssuePo = false; edit = true;
    const a = draw();
    expect(screen.queryByRole("button", { name: "Issue PO" })).toBeNull();
    a.unmount();
    canIssuePo = true; edit = false;
    draw();
    expect(screen.queryByRole("button", { name: "Issue PO" })).toBeNull();
  });
});

// A claim for several POs has a line for each (chew, 16 Dec 2026): finance chooses an account once for all of them.
describe("checking a claim with several lines", () => {
  const answers = (...values: Array<string | null>) => { choose.mockReset(); for (const v of values) choose.mockResolvedValueOnce(v); sent.mockClear(); };
  const check = async () => { const page = draw(); fireEvent.click(screen.getByRole("button", { name: "Check" })); await vi.waitFor(() => expect(choose.mock.calls.length + sent.mock.calls.length).toBeGreaterThan(0)); await new Promise((r) => setTimeout(r, 0)); page.unmount(); };
  const accounts = () => (sent.mock.calls[0]?.[0].body as { items: Array<{ lines: Array<{ id: string; accountCode: string }> }> } | undefined)?.items[0]!.lines.map((l) => [l.id, l.accountCode]);

  it("uses the first account on every line when finance says so", async () => {
    canIssuePo = true; edit = true;
    answers("905-0000", "all");
    await check();
    expect(choose.mock.calls.map(([ask]) => ask.title)).toEqual(["What was PO line 1 for?", "905-0000 MATERIALS for the other 2 lines too?"]);
    expect(accounts()).toEqual([["P1", "905-0000"], ["P2", "905-0000"], ["P3", "905-0000"]]);
  });
  it("asks for each line otherwise, and checks nothing when the list is closed", async () => {
    answers("905-0000", "each", "906-0000", "907-0000");
    await check();
    expect(accounts()).toEqual([["P1", "905-0000"], ["P2", "906-0000"], ["P3", "907-0000"]]);
    expect(choose.mock.calls.map(([ask]) => ask.body).slice(2)).toEqual(["RM 30.00 — handed in by Alex", "RM 30.00 for SHOWROOM · RN-2611-086 — handed in by Alex"]);
    answers("905-0000", null);
    await check();
    expect(sent).not.toHaveBeenCalled();
  });
});

// The note the submitter wrote for finance shows on the float page (finance, 16 Dec 2026: what was the Lalamove for?).
describe("the submitter's note", () => {
  it("shows under what the receipt was for, and only where there is one", () => {
    canIssuePo = true; edit = true;
    draw();
    const notes = screen.getAllByTestId("receipt-note");
    expect(notes).toHaveLength(1);
    expect(notes[0]!.textContent).toBe("Note: Lalamove: tiles to Candela No.46");
  });
});

// A receipt that is no formal invoice (chew, 18 Dec 2026): finance marks it from its row; the person sends the formal
// invoice from My claims, and finance accepts it from the row.
describe("no formal invoice on a petty cash receipt", () => {
  it("is offered on every receipt but a rejected one, to finance only", () => {
    canIssuePo = true; edit = true;
    const a = draw();
    expect(screen.getAllByRole("button", { name: "No formal invoice" })).toHaveLength(receipts.filter((r) => r.status !== "REJECTED").length);
    a.unmount();
    edit = false;
    draw();
    expect(screen.queryByRole("button", { name: "No formal invoice" })).toBeNull();
    edit = true;
  });
  it("one sent says so on the row, and is accepted from there", async () => {
    receipts.push(receipt({ id: "R5", receiptNo: "CLM-2612-015", formalInvoice: { state: "RECEIVED", note: "The tax invoice", at: "2026-12-17T03:00:00Z", by: "Alex", auto: false } }));
    try {
      sent.mockClear();
      draw();
      expect(screen.getByText("Formal invoice sent: check it")).toBeTruthy();
      expect(screen.getByText("Asked for: The tax invoice")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Formal invoice OK" }));
      await vi.waitFor(() => expect(sent).toHaveBeenCalledWith({ path: "/accounting/petty-cash/receipts/R5/formal-invoice", body: { action: "checked" } }));
    } finally {
      receipts.pop();
    }
  });
});

describe("a float left open while the month turns", () => {
  it("stays on the month finance is checking", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T23:59:00+08:00") });
    try {
      draw();
      await act(async () => { await vi.advanceTimersByTimeAsync(70_000); });
      expect(screen.getByText("Handed in, 2026-12")).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });
});
