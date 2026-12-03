import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

// Cleaning P&L (chew, 2 Dec 2026): a month's cleans (charged, cleaners' pay, the company's share) less the Cleaning
// team's costs, with the laundry saved under Rental (general) (chew, 3 Dec 2026), company totals only; then the checks.
const PNL = {
  month: "2026-11", from: "2026-11-01", to: "2026-11-30",
  rows: [
    { who: "owner", kind: "turnover", label: "Basic clean", cleans: 3, chargedSen: 25000, cleanerPaySen: 21500, companySen: 3500 },
    { who: "owner", kind: "deep_clean", label: "Deep clean", cleans: 1, chargedSen: 13800, cleanerPaySen: 13800, companySen: 0 },
    { who: "outside", kind: "turnover", label: "Basic clean", cleans: 1, chargedSen: 12000, cleanerPaySen: 6000, companySen: 6000 },
  ],
  cleans: { cleans: 5, chargedSen: 50800, cleanerPaySen: 41300, companySen: 9500 },
  team: {
    name: "Cleaning", costSen: 739180,
    accounts: [
      { accountCode: "670-0010", accountName: "CLEANING PURCHASE", amountSen: 4000 },
      { accountCode: "670-0020", accountName: "LAUNDRY EXPENSE", amountSen: 735180 },
    ],
    lines: [
      { jeNo: "JE-1", date: "2026-11-16", source: "PV PV-1", accountCode: "670-0010", accountName: "CLEANING PURCHASE", amountSen: 4000, notes: "Bleach" },
      { jeNo: "JE-3", date: "2026-11-20", source: "ACJ ACJ-3", accountCode: "670-0020", accountName: "LAUNDRY EXPENSE", amountSen: 735180, notes: null, underGeneral: true },
    ],
  },
  profitSen: -729680,
  checks: {
    noPrice: 2, noPay: { cleans: 1, chargedSen: 6500 }, notCharged: { cleans: 1, amountSen: 8000 },
    elsewhere: { amountSen: 3000, lines: [{ jeNo: "JE-4", date: "2026-11-21", source: "PV PV-4", accountCode: "670-0010", accountName: "CLEANING PURCHASE", amountSen: 3000, notes: null }] },
  },
};
const fetched: string[] = [];
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string) => { fetched.push(url); return PNL; }),
}));

import { checkLines, CleaningPnl, monthName, shiftMonth } from "./CleaningPnl";

const draw = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><CleaningPnl /></MemoryRouter>
  </QueryClientProvider>,
);

describe("cleaning P&L", () => {
  it("moves a month at a time across the year", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(monthName("2026-11")).toContain("2026");
  });

  it("says what to check, and nothing when all is in order", () => {
    expect(checkLines(PNL.checks)).toEqual([
      "2 cleaning jobs have no price: left out.",
      "1 cleaning job has no cleaner's pay: left out (charged RM 65.00).",
      "1 cleaning job is not charged to the owner yet: counted at the price, RM 80.00.",
      "Cleaning costs saved under Rental (general), not counted: RM 30.00. Tag them to Cleaning on the voucher to count them here.",
    ]);
    expect(checkLines({ noPrice: 0, noPay: { cleans: 0, chargedSen: 0 }, notCharged: { cleans: 0, amountSen: 0 }, elsewhere: { amountSen: 0, lines: [] } })).toEqual([]);
  });

  it("shows the totals, the cleans by who pays and type, the team's costs and the checks", async () => {
    draw();
    const table = await screen.findByRole("table", { name: "Cleaning jobs" });
    expect(within(screen.getByRole("group", { name: "Company's share" })).getByText("95.00")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Profit" })).getByText("(7,296.80)")).toBeTruthy();
    expect(within(table).getByText("Owners' units")).toBeTruthy();
    expect(within(table).getByText("Outside clients")).toBeTruthy();
    expect(within(table).getByText("Total").closest("tr")!.textContent).toContain("508.00");
    const byAccount = screen.getByRole("table", { name: "Cleaning team costs by account" });
    expect(within(byAccount).getByText("CLEANING PURCHASE")).toBeTruthy();
    expect(within(byAccount).getByText("LAUNDRY EXPENSE").closest("tr")!.textContent).toContain("7,351.80");
    expect(within(byAccount).getByText("Total").closest("tr")!.textContent).toContain("7,391.80");
    // The laundry line says where it was saved; the team's own line does not.
    const teamLines = screen.getByRole("table", { name: "Cleaning team cost lines" });
    expect(within(teamLines).getByText("JE-3").closest("tr")!.textContent).toContain("saved under Rental (general)");
    expect(within(teamLines).getByText("JE-1").closest("tr")!.textContent).not.toContain("Rental (general)");
    expect(within(screen.getByRole("list", { name: "Checks" })).getByText("2 cleaning jobs have no price: left out.")).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Cleaning costs under Rental (general)" })).getByText("30.00")).toBeTruthy();
  });

  it("asks for the month chosen", async () => {
    draw();
    await screen.findByRole("table", { name: "Cleaning jobs" });
    fireEvent.change(screen.getByLabelText("Month"), { target: { value: "2026-10" } });
    await waitFor(() => expect(fetched).toContain("/accounting/reports/cleaning-pnl?month=2026-10"));
  });
});
