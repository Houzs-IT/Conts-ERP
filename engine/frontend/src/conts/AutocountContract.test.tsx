// "A contract AutoCount booked, entered again" on the Ledger setup page (chew, 3 Dec 2026): Check shows what would happen
// (the contract journals reversed, the customer code merged), Apply waits for a clean check and a confirm.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const PREVIEW = {
  soDocNo: "TC-SO-2611-046",
  customer: { code: "302-T002", name: "THORN SLATE FOXTROT" },
  contractSen: 1_899_900,
  current: { advanceAccountCode: "481-A030", goLiveContractSen: null, billedBeforeGoLiveSen: 0 },
  reverse: [
    { jeId: "1", jeNo: "JE-2611-0644", sourceType: "RCON", sourceDocNo: "TC-SO-2611-046", entryDate: "2026-11-27", advanceSen: 2_049_900 },
    { jeId: "2", jeNo: "JE-2612-0033", sourceType: "RVO", sourceDocNo: "TC-SO-2611-046-2", entryDate: "2026-12-03", advanceSen: -250_000 },
  ],
  merge: { from: "301-M138", to: "302-T002", date: "2026-12-03", moves: [{ accountCode: "302-0000", balanceSen: -949_950 }], orders: [], invoices: ["I-2607-104"], credits: 0, done: false },
  problems: [] as string[],
};
const checkAsync = vi.fn(async (_input: unknown) => ({ ok: true, preview: PREVIEW }));
const applyAsync = vi.fn(async (_input: unknown) => ({ ok: true, reversed: [{ jeNo: "JE-2611-0644", contraJeNo: "JE-2612-0100" }], merge: { ...PREVIEW.merge, done: true, jeNo: "JE-2612-0102" } }));
const confirmFn = vi.fn(async () => true);
vi.mock("./autocountContractApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./autocountContractApi")>()),
  useAutocountContractCheck: () => ({ mutateAsync: checkAsync, isPending: false }),
  useAutocountContractApply: () => ({ mutateAsync: applyAsync, isPending: false }),
}));
vi.mock("../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => confirmFn }));

import { AutocountContract, readForm } from "./AutocountContract";

const fill = () => {
  fireEvent.change(screen.getByLabelText("SO doc no"), { target: { value: " TC-SO-2611-046 " } });
  fireEvent.change(screen.getByLabelText("AutoCount customer code"), { target: { value: "301-M138" } });
  fireEvent.change(screen.getByLabelText("AutoCount advance account"), { target: { value: "481-A023" } });
  fireEvent.change(screen.getByLabelText("Invoiced in AutoCount before go-live (RM)"), { target: { value: "18,999.00" } });
};
const INPUT = { soDocNo: "TC-SO-2611-046", autocountDebtorCode: "301-M138", advanceAccountCode: "481-A023", billedBeforeGoLiveSen: 1_899_900 };

describe("a contract AutoCount booked, entered again", () => {
  it("reads the form as the server does, and refuses an amount that is not plain RM", () => {
    expect(readForm({ soDocNo: " TC-SO-2611-046 ", autocountDebtorCode: "301-M138", advanceAccountCode: "481-A023", billed: "18,999.00" })).toEqual(INPUT);
    expect(readForm({ soDocNo: "x", autocountDebtorCode: "y", advanceAccountCode: "z", billed: "abc" })).toBeNull();
    expect(readForm({ soDocNo: "x", autocountDebtorCode: "y", advanceAccountCode: "z", billed: "" })).toBeNull();
  });

  it("Check shows the journals it reverses and the customer merge; Apply does it after a confirm", async () => {
    render(<AutocountContract canSave />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    const table = await screen.findByRole("table", { name: "Contract journals reversed" });
    expect(checkAsync).toHaveBeenCalledWith(INPUT);
    expect(within(table).getByText("JE-2611-0644")).toBeTruthy();
    expect(within(table).getByText("20,499.00")).toBeTruthy();
    expect(within(table).getByText("(2,500.00)")).toBeTruthy();
    expect(screen.getByTestId("autocount-contract-preview").textContent).toContain("merged into 302-T002");
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(applyAsync).toHaveBeenCalledWith(INPUT));
    expect(confirmFn).toHaveBeenCalled();
    expect(await screen.findByText(/handed back to AutoCount's figures\. Reversed by JE-2612-0100\. Customer 301-M138 merged into 302-T002 \(JE-2612-0102\)\./)).toBeTruthy();
  });

  it("holds Apply while the check has a problem", async () => {
    checkAsync.mockResolvedValueOnce({ ok: true, preview: { ...PREVIEW, problems: ["The ERP has already moved revenue on TC-SO-2611-046 (TC-SI-2612-001)."] } });
    render(<AutocountContract canSave />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    expect(await screen.findByText(/already moved revenue/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
