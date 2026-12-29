import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Receipt, SplitDraftLine } from "./claimsQueries";

// Split on a petty cash claim (finance, 29 Dec 2026): the PDF is cut and read page by page, each receipt a line beside
// its page; it is booked only when every line is filled in and the lines equal the claim, or finance says the claim is wrong.
const totals = [30000, 20000];
const extract = vi.fn(async (bills: { files: { name: string }[] }[]) => {
  const i = Number(/p(\d+)\.pdf$/.exec(bills[0]!.files[0]!.name)![1]) - 1;
  return { bills: [{ index: 0, ok: true, supplierMatch: null, memory: null, extraction: { vendorName: `Shop ${i + 1}`, documentKind: "receipt", invoiceNumber: null, totalSen: totals[i], lines: [], summary: null } }] };
});
vi.mock("../vendor/scm/lib/payment-voucher-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../vendor/scm/lib/payment-voucher-queries")>()), useExtractBills: () => ({ mutateAsync: extract }), fileToBase64: async () => "AA",
}));
const cut = vi.fn(async (f: File) => [1, 2].map((n) => new File(["x"], f.name.replace(".pdf", ` p${n}.pdf`), { type: "application/pdf" })));
vi.mock("../vendor/scm/lib/pdf-split-request", () => ({ splitPdfPages: (f: File) => cut(f) }));
vi.mock("./claimsQueries", async (importOriginal) => ({ ...(await importOriginal<typeof import("./claimsQueries")>()), financeReceiptFileUrl: async () => "blob:file" }));
vi.mock("./subDepartmentQueries", () => ({ useSubDepartments: () => ({ data: { subDepartments: [] } }) }));
vi.mock("./projectLimitQueries", () => ({ useProjectOptions: () => ({ data: { projects: [] } }) }));
vi.mock("./Pickers", () => ({ ProjectPicker: () => null, UnitPicker: () => null }));
vi.mock("../vendor/scm/components/SearchCombo", () => ({
  SearchCombo: (p: { "aria-label"?: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) => (
    <select aria-label={p["aria-label"]} value={p.value} onChange={(e) => p.onChange(e.target.value)}><option value="" />{p.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
  ),
}));
const { SplitClaimDialog } = await import("./SplitClaimDialog");

const claim: Receipt = {
  id: "R1", receiptNo: "CLM-1", submitterUserId: "u", submitterName: "Keng", floatId: "F1", spendDate: "2026-12-05", amountSen: 50000, vendorName: null, note: null, status: "HANDED_IN",
  rejectReason: null, checkedAt: null, checkedBy: null, topUpPvId: null, paybackPvId: null, replacesId: null, source: "web",
  lines: [{ id: "L1", department: "shared", unitId: null, maintenanceIssueId: null, projectId: null, accountCode: null, amountSen: 50000, description: "Shopee" }],
  files: [{ id: "f1", fileName: "all.pdf", mime: "application/pdf" }, { id: "f2", fileName: "formal.pdf", mime: "application/pdf", officialDoc: true }],
};
let n = 0;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => ({ blob: async () => new Blob(["x"]) }));
  URL.createObjectURL = () => `blob:${++n}`;
  URL.revokeObjectURL = vi.fn();
  extract.mockClear(); cut.mockClear();
});
afterEach(() => vi.unstubAllGlobals());
const book = () => screen.getByRole<HTMLButtonElement>("button", { name: "Check and book" });
const onSaveDraft = vi.fn(async (_d: { lines: SplitDraftLine[]; changeTotal: boolean }) => null as string | null);
const open = async (onCheck = vi.fn(async (_l: unknown[]) => null as string | null), onClose = vi.fn(), receipt = claim) => {
  render(<SplitClaimDialog receipt={receipt} accounts={[{ code: "905-0000", name: "MATERIALS" }]} onCheck={onCheck} onSaveDraft={onSaveDraft} onClose={onClose} />);
  expect(book().disabled).toBe(true);
  await screen.findByLabelText("Line 1 description");
  return { onCheck, onClose };
};
const account = (i: number) => fireEvent.change(screen.getByLabelText(`Line ${i} account`), { target: { value: "905-0000" } });
const amount = (i: number, v: string) => { const f = screen.getByLabelText(`Line ${i} amount`); fireEvent.focus(f); fireEvent.change(f, { target: { value: v } }); fireEvent.blur(f); };

describe("Split a petty cash claim", () => {
  it("reads each page into its own line and books them once every account is chosen", async () => {
    const { onCheck, onClose } = await open();
    expect(cut).toHaveBeenCalledTimes(1); // not the formal invoice sent later
    expect(extract).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Line 2, page 2")).toBeTruthy();
    account(1);
    expect(book().disabled).toBe(true);
    account(2);
    fireEvent.click(book());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onCheck).toHaveBeenCalledWith([
      expect.objectContaining({ id: "L1", description: "SHOP 1", amountSen: 30000, accountCode: "905-0000" }),
      expect.objectContaining({ id: "L1", description: "SHOP 2", amountSen: 20000, accountCode: "905-0000" }),
    ]);
  });
  it("does not book lines that differ from the claim, unless finance says the claim is wrong", async () => {
    await open();
    account(1); account(2); amount(2, "150");
    expect(screen.getByText("RM 50.00 still to add")).toBeTruthy();
    expect(book().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/change it to RM 450.00/));
    expect(book().disabled).toBe(false);
    amount(2, "200");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(book().disabled).toBe(false);
  });
  it("saves a draft half done, and goes on from it without reading the pages again", async () => {
    const { onCheck, onClose } = await open();
    account(1); amount(2, "150");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onCheck).not.toHaveBeenCalled();
    const saved = onSaveDraft.mock.calls.at(-1)![0];
    expect(saved).toMatchObject({ changeTotal: false, lines: [{ fromId: "L1", page: 1, accountCode: "905-0000", amountSen: 30000 }, { fromId: "L1", page: 2, accountCode: "", amountSen: 15000 }] });
    cleanup(); extract.mockClear();
    const again = await open(undefined, undefined, { ...claim, splitDraft: { ...saved, savedBy: "Chew", savedAt: "2026-12-29T08:00:00Z" } });
    await waitFor(() => expect(screen.getByText(/Draft saved by Chew/)).toBeTruthy());
    expect(extract).not.toHaveBeenCalled();
    expect(screen.getByText("Line 2, page 2")).toBeTruthy();
    account(2); amount(2, "200");
    fireEvent.click(book());
    await waitFor(() => expect(again.onClose).toHaveBeenCalled());
    expect(again.onCheck).toHaveBeenCalledWith([expect.objectContaining({ id: "L1", amountSen: 30000 }), expect.objectContaining({ id: "L1", amountSen: 20000, accountCode: "905-0000" })]);
  });
  it("a draft of a claim that has changed since is not used, and says so", async () => {
    const line = { fromId: "GONE", page: 1, description: "Old", accountCode: "", amountSen: 1, department: "shared" as const, subDepartmentId: null, unitId: null, projectId: null };
    await open(undefined, undefined, { ...claim, splitDraft: { lines: [line], changeTotal: false, savedBy: null, savedAt: "2026-12-29T08:00:00Z" } });
    expect(screen.getByText(/the draft is not used/)).toBeTruthy();
    expect(extract).toHaveBeenCalledTimes(2);
  });
  it("stays open and says why when the claim is not checked", async () => {
    const { onClose } = await open(vi.fn(async () => "CLM-1 is not waiting for a check."));
    account(1); account(2);
    fireEvent.click(book());
    expect((await screen.findByRole("alert")).textContent).toBe("CLM-1 is not waiting for a check.");
    expect(onClose).not.toHaveBeenCalled();
  });
  it("a PDF that cannot be cut is read as one paper; one that cannot be read leaves the claim's own line to split by hand", async () => {
    cut.mockRejectedValueOnce(new Error("too big"));
    extract.mockRejectedValueOnce(new Error("busy"));
    await open();
    expect(screen.getByText(/all.pdf is read as one paper/)).toBeTruthy();
    expect(screen.getByText("Page 1 could not be read.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Line 1 description").value).toBe("Shopee");
    fireEvent.click(screen.getByRole("button", { name: "Add a line" }));
    expect(screen.getByLabelText("Line 2 amount")).toBeTruthy();
  });
});
