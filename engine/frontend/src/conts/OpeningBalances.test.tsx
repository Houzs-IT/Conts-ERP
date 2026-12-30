// The lists of the Ledger setup page's Opening balances block, brought in from pasted rows: the same preview and the same
// button as a file, and a row with a problem still stops the import.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { OpeningImportResult } from "./opening";

const importAsync = vi.fn(async (_v: unknown): Promise<OpeningImportResult> => ({ created: 2, skipped: 0, errors: [] }));
const bookDocs = vi.fn(async (docs: unknown[], onBatch: (done: number, total: number) => void) => { onBatch(docs.length, docs.length); return { posted: docs.length, already: 0, errors: [] }; });
vi.mock("./opening", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./opening")>()),
  useOpeningCheck: () => ({ isError: false, isSuccess: false, data: undefined }),
  useImportOpening: () => ({ mutateAsync: importAsync, isPending: false }),
  useReverseOpening: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRefreshAfterOpening: () => () => undefined,
  importAutocount: (docs: unknown[], onBatch: (done: number, total: number) => void) => bookDocs(docs, onBatch),
}));
vi.mock("../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => async () => true }));

import { OpeningBalances } from "./OpeningBalances";

/** One list's block, from its heading. */
const block = (title: RegExp) => within(screen.getByText(title).parentElement as HTMLElement);
const tsv = (rows: string[][]) => rows.map((r) => r.join("\t")).join("\r\n");
const INVOICES = [
  ["Invoice no", "Customer code", "Customer", "Invoice date", "Due date", "Outstanding"],
  ["I-0001", "300-T001", "TEST CUSTOMER", "31/10/2026", "31/10/2026", "1,000.00"],
  ["I-0002", "300-T002", "ANOTHER CUSTOMER", "31/10/2026", "31/10/2026", "250.50"],
];

beforeEach(() => { importAsync.mockClear(); bookDocs.mockClear(); });

describe("Opening balances from pasted rows", () => {
  it("previews the invoices as they are pasted, imports them, then closes the box", async () => {
    render(<OpeningBalances canSave ledgerStartDate="2026-09-01" />);
    const list = block(/^2\. Invoices customers still owe/);
    fireEvent.click(list.getByRole("button", { name: "Paste rows" }));
    fireEvent.change(list.getByRole("textbox"), { target: { value: tsv(INVOICES) } });
    expect(list.getByTestId("opening-receivables-summary").textContent).toBe("2 rows · RM 1,250.50");
    fireEvent.click(list.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(list.getByText("2 imported, 0 already there.")).toBeTruthy());
    expect(importAsync).toHaveBeenCalledWith({ kind: "receivables", items: [
      { docNo: "I-0001", debtorCode: "300-T001", debtorName: "TEST CUSTOMER", invoiceDate: "2026-10-31", dueDate: "2026-10-31", outstandingSen: 100000 },
      { docNo: "I-0002", debtorCode: "300-T002", debtorName: "ANOTHER CUSTOMER", invoiceDate: "2026-10-31", dueDate: "2026-10-31", outstandingSen: 25050 },
    ] });
    expect(list.queryByRole("textbox")).toBeNull();
  });

  it("brings in the receipts behind what customers had paid, and names an order the server refused", async () => {
    importAsync.mockResolvedValueOnce({ created: 2, skipped: 0, errors: [{ docNo: "TC-SO-2611-904", error: "Not a live sales order of this company." }] });
    render(<OpeningBalances canSave ledgerStartDate="2026-09-01" />);
    const list = block(/^5\. Receipts for what customers had paid before go-live/);
    fireEvent.click(list.getByRole("button", { name: "Paste rows" }));
    fireEvent.change(list.getByRole("textbox"), { target: { value: tsv([
      ["Order", "Receipt no", "Date", "Amount", "Method"],
      ["TC-SO-2608-901", "OR-009001", "20/08/2026", "2,000.00", ""],
      ["TC-SO-2608-901", "OR-009002", "05/10/2026", "1,000.00", "Bank"],
      ["TC-SO-2611-904", "OR-009003", "02/11/2026", "450.00", ""],
    ]) } });
    expect(list.getByTestId("opening-receipts-summary").textContent).toBe("3 rows · RM 3,450.00");
    expect(list.getByText("OR-009002").closest("tr")?.textContent).toBe("3TC-SO-2608-901OR-0090022026-10-05Bank1,000.00");
    fireEvent.click(list.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(list.getByText("2 imported, 0 already there, 1 refused.")).toBeTruthy());
    expect(list.getByText("TC-SO-2611-904: Not a live sales order of this company.")).toBeTruthy();
    expect(importAsync.mock.calls[0][0]).toMatchObject({ kind: "receipts", items: [
      { soDocNo: "TC-SO-2608-901", receiptNo: "OR-009001", receivedOn: "2026-08-20", method: "", amountSen: 200000 },
      { receiptNo: "OR-009002", method: "Bank", amountSen: 100000 }, { soDocNo: "TC-SO-2611-904", amountSen: 45000 },
    ] });
  });

  it("holds Import while a pasted row has a problem, and says when the column names are missing", () => {
    render(<OpeningBalances canSave ledgerStartDate="2026-09-01" />);
    const list = block(/^2\. Invoices customers still owe/);
    fireEvent.click(list.getByRole("button", { name: "Paste rows" }));
    fireEvent.change(list.getByRole("textbox"), { target: { value: tsv([INVOICES[0], ["I-0001", "300-T001", "TEST CUSTOMER", "10/31/2026", "31/10/2026", "1,000.00"]]) } });
    expect(list.getByText("The invoice date is not a date.")).toBeTruthy();
    expect((list.getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(list.getByRole("textbox"), { target: { value: tsv(INVOICES.slice(1)) } });
    expect(list.getByText(/^The sheet needs the columns Invoice no/)).toBeTruthy();
    expect(list.queryByRole("button", { name: "Import" })).toBeNull();
  });

  it("books AutoCount's journals from pasted lines", async () => {
    render(<OpeningBalances canSave ledgerStartDate="2026-09-01" />);
    const list = block(/^4\. AutoCount's books after the start/);
    fireEvent.click(list.getByRole("button", { name: "Paste rows" }));
    fireEvent.change(list.getByRole("textbox"), { target: { value: tsv([
      ["Doc no", "Date", "Account", "Debit", "Credit", "Department", "Team"],
      ["I-0001", "31/10/2026", "300-T001", "1,000.00", "", "rental", "Cleaning"],
      ["I-0001", "31/10/2026", "500-0000", "", "1,000.00", "rental", "Cleaning"],
    ]) } });
    expect(list.getByTestId("autocount-summary").textContent).toBe("1 documents · 2 lines · Dr 1,000.00 · Cr 1,000.00");
    fireEvent.click(list.getByRole("button", { name: "Book the journals" }));
    await waitFor(() => expect(list.getByTestId("autocount-result").textContent).toContain("1 booked, 0 already there."));
    expect(bookDocs.mock.calls[0][0]).toEqual([{ docNo: "I-0001", date: "2026-10-31", kind: undefined, lines: [
      { accountCode: "300-T001", debitSen: 100000, creditSen: 0, department: "rental", team: "Cleaning" },
      { accountCode: "500-0000", debitSen: 0, creditSen: 100000, department: "rental", team: "Cleaning" },
    ] }]);
  });

  it("offers no pasting to someone who may not save", () => {
    render(<OpeningBalances canSave={false} ledgerStartDate="2026-09-01" />);
    for (const b of screen.getAllByRole("button", { name: "Paste rows" })) expect((b as HTMLButtonElement).disabled).toBe(true);
  });
});
