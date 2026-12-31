// @vitest-environment jsdom
/* The Revised documents tab (RevisedDocuments.tsx): the papers are read when it opens, a new line waits for its account,
   and Accept sends what finance checked. */
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const fetched = vi.hoisted(() => vi.fn());
vi.mock("../vendor/scm/lib/authed-fetch", () => ({ authedFetch: fetched }));
vi.mock("../api/client", () => ({ api: { fetchBlobUrl: vi.fn() } }));
vi.mock("../vendor/scm/lib/accounting-queries", () => ({ useAccounts: () => ({ data: { accounts: [{ account_code: "610-0001", account_name: "RENOVATION COST" }, { account_code: "610-0002", account_name: "FURNITURE" }] } }) }));
vi.mock("../vendor/scm/components/AccountSelect", () => ({
  AccountSelect: (p: { value: string; onChange: (v: string) => void; ariaLabel?: string }) => <select aria-label={p.ariaLabel} value={p.value} onChange={(e) => p.onChange(e.target.value)}><option value="" /><option value="610-0001">a</option><option value="610-0002">b</option></select>,
}));
vi.mock("./Pickers", () => ({ ProjectPicker: () => <span>project</span> }));
vi.mock("../components/DataTable", () => ({
  DataTable: ({ rows, columns }: { rows: { id: string }[] | null; columns: { key: string; render: (r: { id: string }) => React.ReactNode }[] }) => <div>{(rows ?? []).map((r) => <div key={r.id}>{columns.map((c) => <span key={c.key}>{c.render(r)}</span>)}</div>)}</div>,
}));
import { RevisedDocuments } from "./RevisedDocuments";

const BASE = { id: "r1", requestId: "q1", no: 1, kind: "QUOTATION", status: "FINANCE", oldTotalSen: 1_000_000, newTotalSen: 1_200_000, note: "Added a wardrobe", sentAt: "2026-12-30T02:00:00Z", sentBy: "Wei Wen",
  reviewedBy: "Fong", reviewedAt: null, decidedBy: null, decidedAt: null, reason: null, requestNo: "PRQ-2611-001", supplierName: "MATCH CABINET", project: "RN-7" };
const KITCHEN = { description: "Kitchen", oldSen: 1_000_000, newSen: 1_000_000, accountCode: "610-0001" };
const detail = (over = {}) => ({ ...BASE, oldKind: "QUOTATION", bill: { id: "b1", invoiceNumber: "API-2611-010", status: "PARTIALLY_PAID", provisional: true, totalSen: 1_000_000, paidSen: 500_000 },
  oldFiles: [], newFiles: [], read: null, lines: [KITCHEN], pos: { linked: [{ id: "p", poNumber: "PO-1", totalSen: 1_200_000 }], gate: { state: "AGREES", totalSen: 1_200_000, gapSen: 0 } }, noPoNeeded: false, poChanges: null, projectIds: [7], ...over });
const affects = { paidSen: 500_000, drafts: [] as string[], deposit: null, balance: null };

function open(a: object = affects) {
  fetched.mockImplementation((path: string, init?: { method?: string }) => {
    if (path.endsWith("/read")) return Promise.resolve({ revision: detail({ read: { vendorName: "Match Cabinet", number: "Q-2", date: null, totalSen: 1_200_000 }, lines: [KITCHEN, { description: "Wardrobe", oldSen: 0, newSen: 200_000, accountCode: null }] }) });
    if (path.endsWith("/accept") && init?.method === "POST") return Promise.resolve({ result: { invoiceNumber: "API-2611-010", billTotalSen: 1_200_000, creditNoteNo: null, creditSen: 0, deposit: null, balance: null } });
    if (path.endsWith("/r1")) return Promise.resolve({ revision: detail(), affects: a, bills: [], result: null });
    return Promise.resolve({ revisions: [{ ...BASE, invoiceNumber: "API-2611-010", paidSen: 500_000, deposit: null, result: null }] });
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><RevisedDocuments edit /></MemoryRouter></QueryClientProvider>);
}
afterEach(() => { cleanup(); fetched.mockReset(); });

describe("checking a revised document", () => {
  test("read, given an account, and accepted with the lines as they stand", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Check" }));
    expect(await screen.findByDisplayValue("Wardrobe")).toBeTruthy();
    const accept = screen.getByRole<HTMLButtonElement>("button", { name: "Accept the revised quotation" });
    expect(accept.disabled).toBe(true);
    expect(screen.getByText("Choose the account for 1 line.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Line 2 account"), { target: { value: "610-0002" } });
    expect(accept.disabled).toBe(false);
    expect(screen.getByText("New balance").parentElement!.parentElement!.textContent).toContain("7,000.00");
    fireEvent.click(accept);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Still to pay RM 7,000.00"));
    const sent = fetched.mock.calls.find(([p]) => String(p).endsWith("/accept"))!;
    expect(JSON.parse(String((sent[1] as { body: string }).body))).toEqual({ lines: [KITCHEN, { description: "Wardrobe", oldSen: 0, newSen: 200_000, accountCode: "610-0002" }], newTotalSen: 1_200_000, projectId: 7, apInvoiceId: "b1" });
  });
  test("a deposit voucher drafted for the old amount is cancelled first", async () => {
    open({ ...affects, paidSen: 0, drafts: ["PV-1"], deposit: { requestNo: "PRQ-2611-001", amountSen: 500_000, share: 0.5 } });
    fireEvent.click(await screen.findByRole("button", { name: "Check" }));
    expect(await screen.findByText(/PV-1 is drafted for the old amount/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Accept the revised quotation" }).disabled).toBe(true);
  });
});
