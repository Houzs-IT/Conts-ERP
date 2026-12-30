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
    tradingIncome: [...(incomeSen ? [acct("550-0010", "AIRBNB", incomeSen)] : []), ...(cleaningSen ? [acct("570-0000", "CLEANING SERVICES INCOME", cleaningSen)] : [])],
    costOfSales: costSen ? [acct("600-0000", "ABNB - COST OF GOOD SOLD", costSen)] : [],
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
// The Unit report's figures for a month by contract type (finance, 18 Dec 2026; chew, 22 Dec 2026); splitDown makes it fail.
const nil = { income: 0, cleaning: 0, utilities: 0, additional: 0, misc: 0, ownerBase: 0, topUp: 0, rentBack: 0, late: 0 };
const SPLIT = {
  columns: {
    ps: { ...nil, income: 60_000, cleaning: 6_000, utilities: 4_000, ownerBase: 30_000 },
    lt: { ...nil, income: 50_000, cleaning: 2_000, ownerBase: 52_000, rentBack: 1_000 },
    lm: nil,
    r2r: { ...nil, income: 10_000, misc: 500, ownerBase: 8_000 },
  },
  leftOut: { own: 1, none: 0 }, cleaning: { internalSen: 7_000, cleans: 9, noCost: 0 }, repairsSen: 0, jobsSen: 0,
  paidBack: [{ code: "600-0000", name: "ABNB - COST OF GOOD SOLD", amountSen: 5_000 }], booked: [], o2Left: { chargesSen: 0, creditsSen: 0 },
};
let splitDown = false;
// The ledger's Rental lines by contract type, for the period; typesDown makes it fail.
const side = (incomeSen: number, costSen: number) => ({ incomeSen, costSen });
const BY_TYPE = { columns: { ps: pnl(70_000, 0, 30_000), lt: pnl(30_000, 0, 24_000), lm: pnl(0, 0, 0), r2r: pnl(0, 0, 0) }, left: { noUnit: side(0, 1_000), own: side(0, 0), none: side(0, 0) } };
let typesDown = false;
// Cleaning's cleans for Rental at their internal cost, from the records (chew, 22 Dec 2026); chargeDown makes it fail.
const CHARGE = {
  chargeSen: 30_000, cleans: 4, noCost: 1, ownerStay: 0,
  kinds: [{ kind: "turnover", label: "Basic clean", cleans: 3, chargeSen: 21_000 }, { kind: "deep_clean", label: "Deep clean", cleans: 1, chargeSen: 9_000 }],
};
let chargeDown = false;
// Its checks (the old Cleaning P&L page's), and Maintenance's jobs and repairs from the records.
const CHECKS = {
  noPrice: 2, notCharged: { cleans: 1, amountSen: 8_000 },
  elsewhere: { amountSen: 3_000, lines: [{ jeNo: "JE-4", date: "2026-11-21", source: "PV PV-4", accountCode: "670-0010", accountName: "CLEANING PURCHASE", amountSen: 3_000, notes: "Mop heads" }] },
};
let checksDown = false;
const JOBS = {
  chargeSen: 59_000, noKind: 3, noPrice: 0,
  jobs: { jobs: 2, chargeSen: 9_000, kinds: [{ kind: "Small item", jobs: 2, chargeSen: 9_000 }] },
  repairs: { repairs: 1, chargeSen: 50_000 },
};
/* Whether the ledger has a Maintenance team. */
let maintenanceTeam = false;
/* Ledger setup: the day the books start and the month the fiscal year ends. */
let settings: { ledgerStartDate: string | null; fiscalYearEndMonth: number } | null;
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string) => {
    fetched.push(url);
    if (url.startsWith("/accounting/sub-departments")) return maintenanceTeam ? { subDepartments: [...SUBS.subDepartments, { ...SUBS.subDepartments[1]!, id: "m", name: "Maintenance", sort: 2 }] } : SUBS;
    if (url === "/accounting/settings/ledger") { if (!settings) throw new Error("no answer"); return settings; }
    if (url.startsWith("/accounting/reports/rental-split")) { if (splitDown) throw new Error("The Unit report could not be reached."); return SPLIT; }
    if (url.startsWith("/accounting/reports/rental-ledger")) { if (typesDown) throw new Error("The Unit report could not be reached."); return BY_TYPE; }
    if (url.startsWith("/accounting/reports/cleaning-charge")) { if (chargeDown) throw new Error("The cleans could not be read."); return CHARGE; }
    if (url.startsWith("/accounting/reports/cleaning-checks")) { if (checksDown) throw new Error("no answer"); return CHECKS; }
    if (url.startsWith("/accounting/reports/maintenance-charge")) return JOBS;
    if (url.includes("subDepartment=c")) return pnl(0, 20_000, 5_000);
    if (url.includes("subDepartment=m")) return pnl(0, 0, 4_000);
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
  splitDown = false;
  typesDown = false;
  chargeDown = false;
  checksDown = false;
  maintenanceTeam = false;
  settings = { ledgerStartDate: "2020-01-01", fiscalYearEndMonth: 8 };
});
afterEach(() => vi.useRealTimers());

const draw = (view: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/scm/pnl?view=${view}`]}><ProfitAndLoss /></MemoryRouter>
  </QueryClientProvider>,
);

const departments = () => within(screen.getByRole("group", { name: "Department" }));

describe("profit and loss by department", () => {
  it("has the departments on top of the page, and keeps the months when another is picked", async () => {
    draw("overall");
    await screen.findByRole("table", { name: "By department" });
    expect(departments().getAllByRole("button").map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
      ["Overall", "true"], ["Rental", "false"], ["Cleaning", "false"], ["Maintenance", "false"], ["Renovation", "false"], ["Company", "false"],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    fireEvent.click(departments().getByRole("button", { name: "Company" }));
    expect(screen.getByRole("heading", { name: "Profit and loss · Company" })).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Profit and loss · Company" });
    await waitFor(() => expect(within(table).getAllByRole("columnheader").slice(1).map((h) => h.textContent)).toEqual(["Total Sep–Nov 2026", "Nov 2026", "Oct 2026", "Sep 2026"]));
    expect(departments().getByRole("button", { name: "Company" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("table", { name: "By department" })).toBeNull();
  });

  it("splits Rental by contract type from the Unit report, down to Operator income, then its own lines in the ledger", async () => {
    draw("rental");
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Rental" });
    const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent);
    [/^PS/, /^LT/, /^LM/, /^R2R/, /^Total rental/].forEach((re, i) => expect(heads[i + 1]).toMatch(re));
    expect(heads).toHaveLength(6);
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    // Income 600.00 + 500.00 + 0 + 100.00; Operator income 200.00 - 30.00 + 0 + 15.00 = 185.00.
    await waitFor(() => expect(within(row("Income")).getByText("1,200.00")).toBeTruthy());
    expect(within(row("Net income")).getByText("1,075.00")).toBeTruthy();
    expect(within(row("Rent taken back from an owner (O2)")).getAllByText("–")).toHaveLength(3);
    expect(within(row("Total owners' part")).getByText("890.00")).toBeTruthy();
    expect(within(row("Operator income")).getByText("185.00")).toBeTruthy();
    expect(within(row("Operator income")).getByText("(30.00)")).toBeTruthy();
    // The ledger's cost 550.00, less the 50.00 an owner paid back; its Airbnb income is the units', so it is not here again.
    expect(within(row("600-0000 · ABNB - COST OF GOOD SOLD")).getByText("500.00")).toBeTruthy();
    expect(within(table).queryByText("550-0010 · AIRBNB")).toBeNull();
    expect(within(row("Net profit")).getByText("(315.00)")).toBeTruthy();
    expect(within(row("Net profit after add-backs")).getByText("(300.00)")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Operator income" })).getByText("185.00")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Deductions and owners' part" })).getByText("1,015.00")).toBeTruthy();
    expect(screen.getByText(/In no column: 1 unit kept for the company's own use\./)).toBeTruthy();
    expect(fetched).toContain("/accounting/reports/rental-split?month=2026-11");
    expect(fetched.some((u) => u.startsWith("/accounting/reports/rental-ledger"))).toBe(false);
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

  it("shows Rental from the ledger alone when asked, by contract type: the Rental department less the Cleaning team", async () => {
    draw("rental");
    expect(screen.getByRole("heading", { name: "Profit and loss · Airbnb › Rental" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Records" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/Split by contract type, from the Unit report/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ledger" }));
    expect(screen.getByText(/The Rental department's lines in the ledger/)).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Rental" });
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    await waitFor(() => expect(within(row("550-0010 · AIRBNB")).getByText("1,000.00")).toBeTruthy());
    // The Cleaning team's own account is not a line of Rental at 0.00 (finance, 21 Dec 2026).
    expect(within(table).queryByText("570-0000 · CLEANING SERVICES INCOME")).toBeNull();
    const heads = () => within(screen.getByRole("table")).getAllByRole("columnheader").slice(1).map((h) => h.firstChild!.textContent);
    expect(heads()).toEqual(["PS", "LT", "LM", "R2R", "Total rental"]);
    const cells = (label: string) => within(row(label)).getAllByRole("cell").slice(1).filter((_, i) => i % 2 === 0).map((c) => c.textContent);
    // 10.00 of the cost has no unit: in Total rental alone, and the page says so.
    expect(cells("600-0000 · ABNB - COST OF GOOD SOLD")).toEqual(["300.00", "240.00", "", "", "550.00"]);
    expect(cells("Gross profit")).toEqual(["400.00", "60.00", "0.00", "0.00", "450.00"]);
    expect(screen.getByText(/In Total rental alone: costs of RM 10\.00 with no unit\./)).toBeTruthy();
    expect(within(row("Total income")).getByText("1,000.00")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Gross margin" })).getByText("45.0%")).toBeTruthy();
    expect(fetched.some((u) => u.includes("department=rental"))).toBe(true);
    expect(fetched.some((u) => u.includes("subDepartment=c"))).toBe(true);
    expect(fetched).toContain("/accounting/reports/rental-ledger?from=2026-11-01&to=2026-11-30");
    expect(screen.queryByRole("table", { name: "Compared with the ledger" })).toBeNull();
    // The contract types are the period's; then month by month, as the other pages.
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    await waitFor(() => expect(heads()).toEqual(["PS", "LT", "LM", "R2R", "Total rental", "Nov 2026", "Oct 2026", "Sep 2026"]));
    expect(fetched).toContain("/accounting/reports/rental-ledger?from=2026-09-01&to=2026-11-30");
  });

  it("shows Rental's statement without the contract types when they do not load, and says so", async () => {
    typesDown = true;
    draw("rental");
    fireEvent.click(screen.getByRole("button", { name: "Ledger" }));
    expect(await screen.findByText(/The contract types for Nov 2026 did not load \(The Unit report could not be reached\.\)/)).toBeTruthy();
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Rental" });
    await waitFor(() => expect(within(table).getAllByRole("columnheader").slice(1).map((h) => h.textContent)).toEqual(["Nov 2026"]));
    expect(within(within(table).getByText("Gross profit").closest("tr")!).getByText("450.00")).toBeTruthy();
    typesDown = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(screen.getByRole("table")).getAllByRole("columnheader")).toHaveLength(6));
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
    expect(fetched.some((u) => u.startsWith("/accounting/reports/cleaning-charge?from="))).toBe(true);
  });

  it("ends Cleaning from the records with what finance should check, for the period alone", async () => {
    draw("cleaning");
    const checks = await screen.findByRole("region", { name: "Checks" });
    await waitFor(() => expect(within(checks).getAllByRole("listitem").map((x) => x.textContent)).toEqual([
      "1 finished clean on a unit has no internal cost: not counted.",
      "2 finished cleans have no price, so nobody can be charged for them.",
      "1 clean is not charged to the owner yet: RM 80.00 at the price list.",
      "Cleaning costs saved under Rental (general), not counted here: RM 30.00. Tag them to Cleaning on the voucher to count them.",
    ]));
    const lines = within(checks).getByRole("table", { name: "Cleaning costs under Rental (general)" });
    expect(within(lines).getByText("JE-4").closest("tr")!.textContent).toContain("Mop heads");
    expect(fetched).toContain("/accounting/reports/cleaning-checks?from=2026-11-01&to=2026-11-30");
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    await waitFor(() => expect(fetched).toContain("/accounting/reports/cleaning-checks?from=2026-09-01&to=2026-11-30"));
    expect(fetched.filter((u) => u.startsWith("/accounting/reports/cleaning-checks"))).toHaveLength(2);
    // The ledger's figures have no checks: they are the ledger's lines and nothing else.
    fireEvent.click(screen.getByRole("button", { name: "Ledger" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Checks" })).toBeNull());
  });

  it("leaves Cleaning's checks behind when Maintenance is picked on the same page", async () => {
    maintenanceTeam = true;
    draw("cleaning");
    expect(await screen.findByRole("table", { name: "Cleaning costs under Rental (general)" })).toBeTruthy();
    fireEvent.click(departments().getByRole("button", { name: "Maintenance" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Checks" })).getAllByRole("listitem")).toHaveLength(1));
    expect(within(screen.getByRole("region", { name: "Checks" })).getByRole("listitem").textContent).toContain("3 finished jobs");
    expect(screen.queryByRole("table", { name: "Cleaning costs under Rental (general)" })).toBeNull();
  });

  it("keeps Cleaning's figures when its checks do not load, and says so", async () => {
    checksDown = true;
    draw("cleaning");
    expect(await screen.findByText(/The rest of the checks did not load/)).toBeTruthy();
    expect(within(screen.getByRole("table", { name: "Profit and loss · Airbnb › Cleaning" })).getByText("Cleans for Rental, at internal cost")).toBeTruthy();
    expect(screen.queryByText(/Nothing to check/)).toBeNull();
  });

  it("shows Maintenance from the records: its jobs at their department charge, and the repairs charged to owners", async () => {
    maintenanceTeam = true;
    draw("maintenance");
    const table = await screen.findByRole("table", { name: "Profit and loss · Airbnb › Maintenance" });
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    await waitFor(() => expect(within(row("Jobs done, at the department charge")).getByText("90.00")).toBeTruthy());
    expect(within(row("Small item")).getByText("90.00")).toBeTruthy();
    expect(within(row("Contractors' repairs charged to owners")).getByText("500.00")).toBeTruthy();
    expect(within(row("Total income")).getByText("590.00")).toBeTruthy();
    // The team's own cost in the ledger, 40.00.
    expect(within(row("Gross profit")).getByText("550.00")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Checks" })).getByRole("listitem").textContent).toContain("3 finished jobs have no job picked from the Job list");
    expect(fetched.some((u) => u.startsWith("/accounting/reports/cleaning-"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Ledger" }));
    await waitFor(() => expect(within(screen.getByRole("table")).queryByText("Jobs done, at the department charge")).toBeNull());
    expect(screen.queryByRole("region", { name: "Checks" })).toBeNull();
    expect(within(screen.getByRole("group", { name: "Gross profit" })).getByText("(40.00)")).toBeTruthy();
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
    expect(sheet.notes!.some((n) => n.includes("not charged to the owner yet"))).toBe(true);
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
    fireEvent.click(screen.getByRole("button", { name: "Actual" }));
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
    draw("rental");
    const table = await screen.findByRole("table", { name: "Compared with the ledger" });
    const amounts = Object.fromEntries(within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent) as [string, string]));
    // (300.00) - 200.00 + 40.00 + 890.00 + 70.00 - 50.00 = 450.00.
    expect(amounts).toMatchObject({
      "Net profit after add-backs, on this page": "(300.00)", Income: "(200.00)", Utilities: "40.00", "Owners' part, with late changes": "890.00",
      "The cleans' internal cost, which is not booked": "70.00", "Payments owners paid back (O2)": "(50.00)",
      "Rental's net profit in the ledger, as on Overall": "450.00",
    });
  });

  it("exports what the page shows: the same tables, each line's % of its month's income, and its notes", async () => {
    settings = { ledgerStartDate: "2026-09-01", fiscalYearEndMonth: 8 };
    draw("overall");
    fireEvent.click(screen.getByRole("button", { name: "6 months" }));
    await screen.findByRole("table", { name: "By department" });
    const airbnb = within(screen.getByRole("table", { name: "Profit and loss · Overall (whole company)" })).getByText("550-0010 · AIRBNB").closest("tr")!;
    expect(within(airbnb).getAllByRole("cell").slice(1, 3).map((c) => c.textContent)).toEqual(["1,500.00", "88.2%"]);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Excel" }));
    const { sheet, fileName } = saved.sheets[0] as { sheet: import("../vendor/scm/lib/report-sheet").ReportSheet; fileName: string };
    expect(fileName).toBe("pnl-overall-2026-09-to-2026-11.xlsx");
    expect(sheet.tables.map((t) => [t.title, t.columns.length])).toEqual([[undefined, 8], ["By department", 6]]);
    const cells = (label: string) => sheet.tables[0]!.rows.find((r) => r.label === label)!.cells.slice(0, 2);
    expect(cells("550-0010 · AIRBNB")).toEqual([150_000, 88.2]);
    expect(cells("Gross profit")).toEqual([100_000, 58.8]);
    expect(sheet.notes![0]).toBe("The books start in Sep 2026, so earlier months are not shown.");
    expect(sheet.notes).toContain("Each % is of its own column's income.");
    expect(sheet.notes!.at(-1)).toBe("Opening and closing stock come from the stock records, not from vouchers.");
  });

  it("says so when the ledger has no Maintenance team", async () => {
    draw("maintenance");
    expect(await screen.findByText(/The ledger has no Maintenance team yet/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(fetched.some((u) => u.startsWith("/accounting/reports/"))).toBe(false);
    // The other departments are a click away.
    fireEvent.click(departments().getByRole("button", { name: "Company" }));
    expect(await screen.findByRole("table", { name: "Profit and loss · Company" })).toBeTruthy();
  });
});
