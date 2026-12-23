import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

// Profit and loss by department (finance, 18 Dec 2026): Rental is the Rental department less the Cleaning and
// Maintenance teams; each view is the ledger's own P&L. The page is opened on 21 Dec 2026, so it starts on November.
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
/* The whole company's parts, as the ledger's P&L answers them for Overall (finance, 21 Dec 2026). */
const part = (department: string, subDepartmentId: string | null, incomeSen: number, costSen: number, expensesSen = 0) => ({
  department, subDepartmentId,
  totals: { tradingIncomeSen: incomeSen, costOfSalesSen: costSen, grossProfitSen: incomeSen - costSen, otherIncomeSen: 0, expensesSen, profitBeforeTaxSen: incomeSen - costSen - expensesSen, taxationSen: 0, netProfitSen: incomeSen - costSen - expensesSen },
});
const PARTS = [part("rental", "g", 100_000, 55_000), part("rental", "c", 20_000, 5_000), part("supply", null, 50_000, 10_000), part("shared", null, 0, 0, 4_000)];
const fetched: string[] = [];
// The Unit report's totals for a month (Rental by contract type, finance 18 Dec 2026); splitDown makes it fail.
const SPLIT = {
  ps: { income: 30_000, units: 2 }, lt: { income: 50_000, cost: 40_000, units: 1 }, r2r: { income: 10_000, cost: 12_000, units: 1 },
  cleaning: 2_000, rent: { lt: 0, r2r: 0, counted: 0 },
};
let split: typeof SPLIT;
let splitDown = false;
// Cleaning's cleans for Rental at their internal cost, from the records (chew, 22 Dec 2026); chargeDown makes it fail.
const CHARGE = {
  chargeSen: 30_000, cleans: 4, noCost: 1, ownerStay: 0,
  kinds: [{ kind: "turnover", label: "Basic clean", cleans: 3, chargeSen: 21_000 }, { kind: "deep_clean", label: "Deep clean", cleans: 1, chargeSen: 9_000 }],
};
let chargeDown = false;
/* Ledger setup: the day the books start and the month the fiscal year ends. */
let settings: { ledgerStartDate: string | null; fiscalYearEndMonth: number } | null;
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string) => {
    fetched.push(url);
    if (url.startsWith("/accounting/sub-departments")) return SUBS;
    if (url === "/accounting/settings/ledger") { if (!settings) throw new Error("no answer"); return settings; }
    if (url.startsWith("/accounting/reports/rental-split")) { if (splitDown) throw new Error("The Unit report could not be reached."); return split; }
    if (url.startsWith("/accounting/reports/cleaning-charge")) { if (chargeDown) throw new Error("The cleans could not be read."); return CHARGE; }
    if (url.includes("subDepartment=c")) return pnl(0, 20_000, 5_000);
    if (url.includes("department=rental")) return pnl(100_000, 20_000, 60_000);
    return { ...pnl(150_000, 20_000, 70_000), departments: PARTS };
  }),
}));
const saved = vi.hoisted(() => ({ sheets: [] as unknown[] }));
vi.mock("../vendor/scm/lib/report-sheet-xlsx", () => ({ downloadReportXlsx: vi.fn(async (sheet: unknown, fileName: string) => { saved.sheets.push({ sheet, fileName }); }) }));

import { ProfitAndLoss } from "./ProfitAndLoss";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T04:00:00Z") });
  fetched.length = 0;
  saved.sheets.length = 0;
  split = SPLIT;
  splitDown = false;
  chargeDown = false;
  settings = { ledgerStartDate: "2020-01-01", fiscalYearEndMonth: 8 };
});
afterEach(() => vi.useRealTimers());

const draw = (view: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/scm/pnl?view=${view}`]}><ProfitAndLoss /></MemoryRouter>
  </QueryClientProvider>,
);

describe("profit and loss by department", () => {
  it("splits Rental by contract type from the Unit report, with the ledger's lines below Gross profit", async () => {
    draw("rental");
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Rental" });
    const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent);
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
    expect(screen.queryByRole("table", { name: "Compared with the ledger" })).toBeNull();
  });

  it("shows Rental as the Rental department less the Cleaning team", async () => {
    splitDown = true;
    draw("rental");
    expect(screen.getByRole("heading", { name: "Profit and loss · Airbnb › Rental" })).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Rental" });
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    await waitFor(() => expect(within(row("550-0010 · AIRBNB")).getByText("1,000.00")).toBeTruthy());
    // The Cleaning team's own account is not a line of Rental at 0.00 (finance, 21 Dec 2026).
    expect(within(table).queryByText("570-0000 · CLEANING SERVICES INCOME")).toBeNull();
    expect(within(row("Total income")).getByText("1,000.00")).toBeTruthy();
    expect(within(row("Gross profit")).getByText("450.00")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Gross margin" })).getByText("45.0%")).toBeTruthy();
    expect(fetched.some((u) => u.includes("department=rental"))).toBe(true);
    expect(fetched.some((u) => u.includes("subDepartment=c"))).toBe(true);
  });

  it("shows the months together, then each month, when more months are asked for", async () => {
    draw("overall");
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    const table = await screen.findByRole("table", { name: "Profit and loss · Overall (whole company)" });
    await waitFor(() => expect(within(table).getAllByRole("columnheader")).toHaveLength(5));
    expect(within(table).getAllByRole("columnheader")[1]!.textContent).toMatch(/^Total /);
  });

  it("shows Cleaning from the records: its cleans for Rental at their internal cost, added to its income", async () => {
    draw("cleaning");
    expect(screen.getByRole("button", { name: "Records" }).getAttribute("aria-pressed")).toBe("true");
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Cleaning" });
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    await waitFor(() => expect(within(row("Cleans for Rental, at internal cost")).getByText("300.00")).toBeTruthy());
    expect(within(row("Basic clean")).getByText("210.00")).toBeTruthy();
    expect(within(row("Deep clean")).getByText("90.00")).toBeTruthy();
    // The ledger's own income 200.00 (570-0000), and 300.00 from the records; the cost of sales 50.00.
    expect(within(row("Total income")).getByText("500.00")).toBeTruthy();
    expect(within(row("Gross profit")).getByText("450.00")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Total income" })).getByText("500.00")).toBeTruthy();
    expect(screen.getByText(/is not booked in the ledger/)).toBeTruthy();
    expect(screen.getByText(/1 finished clean on a unit has no internal cost/)).toBeTruthy();
    expect(fetched.some((u) => u.startsWith("/accounting/reports/cleaning-charge?from="))).toBe(true);
  });

  it("shows Cleaning from the ledger alone when asked, and when the records do not load", async () => {
    draw("cleaning");
    fireEvent.click(screen.getByRole("button", { name: "Ledger" }));
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Cleaning" });
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    await waitFor(() => expect(within(row("Total income")).getByText("200.00")).toBeTruthy());
    expect(within(table).queryByText("Cleans for Rental, at internal cost")).toBeNull();
    expect(screen.getByText(/What Rental pays Cleaning for its cleans is not booked/)).toBeTruthy();
  });

  it("says so, and shows the ledger alone, when the cleaning records do not load", async () => {
    chargeDown = true;
    draw("cleaning");
    expect(await screen.findByText(/did not load \(The cleans could not be read\.\), so this is the ledger alone/)).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Cleaning" });
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    await waitFor(() => expect(within(row("Total income")).getByText("200.00")).toBeTruthy());
    expect(within(table).queryByText("Cleans for Rental, at internal cost")).toBeNull();
  });

  it("exports Cleaning from the records, saying where its figures are from, with its notes", async () => {
    draw("cleaning");
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Cleaning" });
    await waitFor(() => expect(within(table).getByText("Cleans for Rental, at internal cost")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Excel" }));
    const { sheet, fileName } = saved.sheets[0] as { sheet: import("../vendor/scm/lib/report-sheet").ReportSheet; fileName: string };
    expect(fileName).toBe("pnl-cleaning-records-2026-11-to-2026-11.xlsx");
    expect(sheet.meta).toContainEqual({ label: "Figures from", value: "Records" });
    expect(sheet.tables[0]!.rows.find((r) => r.label === "Cleans for Rental, at internal cost")!.cells[0]).toBe(30_000);
    expect(sheet.notes!.some((n) => n.includes("is not booked in the ledger"))).toBe(true);
  });

  // The day before the books start holds the opening entry, last year's whole figures: 12 months showed them as August.
  it("shows no month before the books start, and says so", async () => {
    settings = { ledgerStartDate: "2026-09-01", fiscalYearEndMonth: 8 };
    draw("overall");
    fireEvent.click(screen.getByRole("button", { name: "12 months" }));
    const table = await screen.findByRole("table", { name: "Profit and loss · Overall (whole company)" });
    await waitFor(() => expect(within(table).getAllByRole("columnheader").slice(1).map((h) => h.textContent)).toEqual(["Total Sep–Nov 2026", "Nov 2026", "Oct 2026", "Sep 2026"]));
    expect(screen.getByRole("note").textContent).toBe("The books start in Sep 2026, so earlier months are not shown.");
    const asked = fetched.filter((u) => u.startsWith("/accounting/reports/pnl"));
    expect(asked).toHaveLength(4);
    expect(asked.every((u) => u.includes("from=2026-") && !u.includes("from=2026-08"))).toBe(true);
    // Nor can one be chosen.
    for (let i = 0; i < 3; i += 1) fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect((screen.getByRole("combobox", { name: "Month" }) as HTMLSelectElement).value).toBe("9");
    expect((screen.getByRole("button", { name: "Previous month" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("option", { name: "Aug" }) as HTMLOptionElement).disabled).toBe(true);
  });

  it("shows the fiscal year to date", async () => {
    draw("renovation");
    fireEvent.click(screen.getByRole("button", { name: "Year to date" }));
    const table = await screen.findByRole("table", { name: "Profit and loss · Renovation" });
    await waitFor(() => expect(within(table).getAllByRole("columnheader").slice(1).map((h) => h.textContent)).toEqual(["Total Sep–Nov 2026", "Nov 2026", "Oct 2026", "Sep 2026"]));
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    await waitFor(() => expect(within(screen.getByRole("table")).getAllByRole("columnheader")[1]!.textContent).toBe("Total Sep–Dec 2026"));
    expect(screen.getByText(/Dec 2026 is still open/)).toBeTruthy();
  });

  it("asks the ledger for nothing until it knows when the books start", async () => {
    settings = null;
    draw("overall");
    expect(await screen.findByText(/Part of the statement did not load/)).toBeTruthy();
    expect(fetched.some((u) => u.startsWith("/accounting/reports/"))).toBe(false);
    settings = { ledgerStartDate: "2026-09-01", fiscalYearEndMonth: 8 };
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("table", { name: "Profit and loss · Overall (whole company)" })).toBeTruthy();
  });

  it("lists each department on Overall, adding up to it, with a way to its page", async () => {
    draw("overall");
    const table = await screen.findByRole("table", { name: "By department" });
    const cells = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));
    expect(cells).toEqual([
      ["Rental", "1,000.00", "550.00", "450.00", "0.00", "0.00", "450.00"],
      ["Cleaning", "200.00", "50.00", "150.00", "0.00", "0.00", "150.00"],
      ["Renovation", "500.00", "100.00", "400.00", "0.00", "0.00", "400.00"],
      ["Company", "0.00", "0.00", "0.00", "0.00", "40.00", "(40.00)"],
      ["Overall", "1,700.00", "700.00", "1,000.00", "0.00", "40.00", "960.00"],
    ]);
    expect(within(table).getByRole("link", { name: "Company" }).getAttribute("href")).toBe("/scm/pnl?view=company");
    expect(within(table).queryByRole("link", { name: "Overall" })).toBeNull();
  });

  it("says on Rental what sets its profit apart from the ledger's", async () => {
    split = { ...SPLIT, rent: { lt: 1_500, r2r: 0, counted: 2_500 } };
    draw("rental");
    const table = await screen.findByRole("table", { name: "Compared with the ledger" });
    const amounts = Object.fromEntries(within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent) as [string, string]));
    // LM is what 550-0060 (none here) leaves once the units' rent is out: (40.00). Page 355.00; the ledger 450.00.
    expect(amounts["Net profit on this page"]).toBe("355.00");
    expect(amounts["600-0000 · ABNB - COST OF GOOD SOLD"]).toBe("(550.00)");
    expect(amounts["Cleaning charged to the units: the cleaners' pay is on the Cleaning page"]).toBe("20.00");
    expect(amounts["Rental's net profit in the ledger, as on Overall"]).toBe("450.00");
    expect(screen.getByText(/LT has RM 15\.00 of its tenants' rent from 550-0060/)).toBeTruthy();
    expect(screen.getByText(/RM 25\.00 of LT and R2R rent on 550-0060 is not added again/)).toBeTruthy();
  });

  it("exports what the page shows: the same tables, a % on the profits alone, and its notes", async () => {
    settings = { ledgerStartDate: "2026-09-01", fiscalYearEndMonth: 8 };
    draw("overall");
    fireEvent.click(screen.getByRole("button", { name: "6 months" }));
    await screen.findByRole("table", { name: "By department" });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Excel" }));
    const { sheet, fileName } = saved.sheets[0] as { sheet: import("../vendor/scm/lib/report-sheet").ReportSheet; fileName: string };
    expect(fileName).toBe("pnl-overall-2026-09-to-2026-11.xlsx");
    expect(sheet.tables.map((t) => [t.title, t.columns.length])).toEqual([[undefined, 8], ["By department", 6]]);
    const cells = (label: string) => sheet.tables[0]!.rows.find((r) => r.label === label)!.cells.slice(0, 2);
    expect(cells("550-0010 · AIRBNB")).toEqual([150_000, ""]);
    expect(cells("Gross profit")).toEqual([100_000, 58.8]);
    expect(sheet.notes![0]).toBe("The books start in Sep 2026, so earlier months are not shown.");
    expect(sheet.notes!.at(-1)).toBe("Opening and closing stock come from the stock records, not from vouchers.");
  });

  it("says so when the ledger has no Maintenance team", async () => {
    draw("maintenance");
    expect(await screen.findByText(/The ledger has no Maintenance team yet/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
