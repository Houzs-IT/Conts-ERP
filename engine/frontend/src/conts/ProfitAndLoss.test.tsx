import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

// Profit and loss by department (finance, 18 Dec 2026): Rental is the Rental department less the Cleaning and
// Maintenance teams; each view is the ledger's own P&L.
const acct = (code: string, label: string, amountSen: number) => ({ kind: "account", id: `a:${code}`, code, label: `${code} · ${label}`, amountSen, pct: null, children: [] });
const pnl = (incomeSen: number, cleaningSen: number, costSen: number) => ({
  tradingIncome: [], costOfSales: [], otherIncome: [], expenses: [],
  layout: {
    stored: true, baseSen: incomeSen + cleaningSen,
    tradingIncome: [acct("550-0010", "AIRBNB", incomeSen), acct("570-0000", "CLEANING SERVICES INCOME", cleaningSen)],
    costOfSales: [acct("600-0000", "ABNB - COST OF GOOD SOLD", costSen)],
    otherIncome: [], expenses: [], taxation: [],
  },
  totals: {
    tradingIncomeSen: incomeSen + cleaningSen, costOfSalesSen: costSen, grossProfitSen: incomeSen + cleaningSen - costSen,
    otherIncomeSen: 0, expensesSen: 0, netProfitSen: incomeSen + cleaningSen - costSen,
  },
});
const SUBS = {
  subDepartments: [
    { id: "g", department: "rental", name: "Rental (general)", fixedKey: "rental_general", staffDepartmentId: null, active: true, sort: 0, renoReview: false },
    { id: "c", department: "rental", name: "Cleaning", fixedKey: null, staffDepartmentId: null, active: true, sort: 1, renoReview: false },
  ],
};
const fetched: string[] = [];
// The Unit report's totals for a month (Rental by contract type, finance 18 Dec 2026); splitDown makes it fail.
const SPLIT = { ps: { income: 30_000, units: 2 }, lt: { income: 50_000, cost: 40_000, units: 1 }, r2r: { income: 10_000, cost: 12_000, units: 1 } };
let splitDown = false;
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string) => {
    fetched.push(url);
    if (url.startsWith("/accounting/sub-departments")) return SUBS;
    if (url.startsWith("/accounting/reports/rental-split")) { if (splitDown) throw new Error("The Unit report could not be reached."); return SPLIT; }
    if (url.includes("subDepartment=c")) return pnl(0, 20_000, 5_000);
    if (url.includes("department=rental")) return pnl(100_000, 20_000, 60_000);
    return pnl(150_000, 20_000, 70_000);
  }),
}));

import { ProfitAndLoss } from "./ProfitAndLoss";

const draw = (view: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/scm/pnl?view=${view}`]}><ProfitAndLoss /></MemoryRouter>
  </QueryClientProvider>,
);

describe("profit and loss by department", () => {
  it("splits Rental by contract type from the Unit report, with the ledger's lines below Gross profit", async () => {
    splitDown = false;
    draw("rental");
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Rental" });
    const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent ?? "");
    [/^PS/, /^LT/, /^LM/, /^R2R/, /^Total rental/].forEach((re, i) => expect(heads[i + 1]).toMatch(re));
    expect(heads).toHaveLength(6);
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    // Income 300.00 + 500.00 + 0 (no 550-0060 in this ledger) + 100.00 = 900.00; cost 400.00 + 120.00 = 520.00.
    await waitFor(() => expect(within(row("Unit Managing Income")).getByText("900.00")).toBeTruthy());
    expect(within(row("Rental (Cost)")).getByText("520.00")).toBeTruthy();
    expect(within(row("Rental (Cost)")).getAllByText("–")).toHaveLength(2);
    expect(within(row("Gross profit")).getByText("380.00")).toBeTruthy();
    expect(within(row("Gross profit")).getByText("(20.00)")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Gross profit" })).getByText("380.00")).toBeTruthy();
    expect(fetched.some((u) => u.startsWith("/accounting/reports/rental-split?month="))).toBe(true);
  });

  it("shows the ledger's ordinary Rental statement when the Unit report's figures do not load", async () => {
    splitDown = true;
    draw("rental");
    expect(await screen.findByText(/did not load \(The Unit report could not be reached\.\)/)).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Rental" });
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    await waitFor(() => expect(within(row("550-0010 · AIRBNB")).getByText("1,000.00")).toBeTruthy());
    expect(within(row("Gross profit")).getByText("450.00")).toBeTruthy();
    splitDown = false;
  });

  it("shows Rental as the Rental department less the Cleaning team", async () => {
    splitDown = true;
    draw("rental");
    expect(screen.getByRole("heading", { name: "Profit and loss · Airbnb › Rental" })).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Rental" });
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    await waitFor(() => expect(within(row("570-0000 · CLEANING SERVICES INCOME")).getByText("0.00")).toBeTruthy());
    expect(within(row("550-0010 · AIRBNB")).getByText("1,000.00")).toBeTruthy();
    expect(within(row("Total income")).getByText("1,000.00")).toBeTruthy();
    expect(within(row("Gross profit")).getByText("450.00")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Gross margin" })).getByText("45.0%")).toBeTruthy();
    expect(fetched.some((u) => u.includes("department=rental"))).toBe(true);
    expect(fetched.some((u) => u.includes("subDepartment=c"))).toBe(true);
    splitDown = false;
  });

  it("shows the months together, then each month, when more months are asked for", async () => {
    draw("overall");
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    const table = await screen.findByRole("table", { name: "Profit and loss · Overall (whole company)" });
    await waitFor(() => expect(within(table).getAllByRole("columnheader")).toHaveLength(5));
    expect(within(table).getAllByRole("columnheader")[1]!.textContent).toMatch(/^Total /);
  });

  it("says so when the ledger has no Maintenance team", async () => {
    draw("maintenance");
    expect(await screen.findByText(/The ledger has no Maintenance team yet/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
