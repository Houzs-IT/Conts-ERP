import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { MONEY, RENTAL_MONEY } from "./receiptsAndPayments.fixture";
import type { MoneyEntry, MoneyInOut } from "./receiptsAndPaymentsData";

// Receipts and payments (owner, 28 Dec 2026). The page is opened on 28 Dec 2026, so it starts on November.
const fetched: string[] = [];
let answer: MoneyInOut = MONEY;
/* Rental's own statement. */
let rental: MoneyInOut = RENTAL_MONEY;
let down = false;
let entriesDown = false;
const stay = (jeNo: string, entryDate: string, unit: string, note: string, amountSen: number): MoneyEntry =>
  ({ jeNo, entryDate, sourceType: "ABNB", sourceDocNo: `PAYOUT-${jeNo}`, reference: null, names: [unit], who: null, place: unit, note, bank: "BANK ONE", amountSen });
const TILES: MoneyEntry = { jeNo: "JE-1", entryDate: "2026-11-05", sourceType: "PV", sourceDocNo: "PV-1", reference: "PV-1", names: ["HOUSE SEVEN"], who: "SUPPLIER ONE", place: "HOUSE SEVEN", note: "Floor tiles", bank: "BANK ONE", amountSen: -30_000 };
const paidTo = (jeNo: string, who: string, place: string, paidSen: number): MoneyEntry =>
  ({ ...TILES, jeNo, entryDate: "2026-10-07", sourceType: "ACJ", sourceDocNo: jeNo, reference: jeNo, names: [who, place], who: null, place, note: null, amountSen: -paidSen });
/* The months asked for, out of what the made-up company has. */
const over = (d: MoneyInOut, url: string): MoneyInOut => {
  const asked = new URLSearchParams(url.split("?")[1]);
  const within = (month: string) => month >= asked.get("from")!.slice(0, 7) && month <= asked.get("to")!.slice(0, 7);
  return { ...d, from: asked.get("from")!, to: asked.get("to")!, months: d.months.filter(within), figures: d.figures.filter((f) => within(f.month)), autocount: d.autocount.filter(within) };
};
/* By the account they are asked for. */
const ENTRIES: Record<string, MoneyEntry[]> = {
  "income/550-0010": [stay("JE-9", "2026-11-04", "TOWER A-2", "STAY-3", 20_000)],
  "revenue/airbnb/550-0010": [stay("JE-6", "2026-11-02", "TOWER A-2", "STAY-1", 65_000), stay("JE-7", "2026-11-03", "TOWER A-1", "STAY-2", 30_000), stay("JE-8", "2026-11-20", "TOWER A-2", "STAY-1", -5_000)],
  "cost/renovation/fixture/601-0010": [TILES],
  "cost/renovation/400-0000": [paidTo("JE-3", "SUPPLIER ONE", "HOUSE SEVEN", 30_000), paidTo("JE-4", "SUPPLIER ONE", "HOUSE EIGHT", 20_000), paidTo("JE-5", "SUPPLIER TWO", "HOUSE SEVEN", 10_000)],
};
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string) => {
    fetched.push(url);
    if (url === "/accounting/settings/ledger") return { ledgerStartDate: "2026-10-01", fiscalYearEndMonth: 8 };
    if (url.startsWith("/accounting/reports/money-in-out/entries")) { if (entriesDown) throw new Error("The ledger is busy."); return { entries: ENTRIES[new URLSearchParams(url.split("?")[1]).get("row")!] ?? [] }; }
    if (down) throw new Error("The ledger is busy.");
    return over(url.endsWith("&view=rental") ? rental : answer, url);
  }),
}));
const saved = vi.hoisted(() => ({ sheets: [] as unknown[] }));
vi.mock("../vendor/scm/lib/report-sheet-xlsx", () => ({ downloadReportXlsx: vi.fn(async (sheet: unknown, fileName: string) => { saved.sheets.push({ sheet, fileName }); }) }));

import { ReceiptsAndPayments } from "./ReceiptsAndPayments";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T04:00:00Z") });
  fetched.length = 0;
  saved.sheets.length = 0;
  answer = MONEY;
  rental = RENTAL_MONEY;
  down = false;
  entriesDown = false;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const draw = (view?: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/scm/receipts-and-payments${view ? `?view=${view}` : ""}`]}><ReceiptsAndPayments /></MemoryRouter>
  </QueryClientProvider>,
);
const tile = (name: string) => screen.getByRole("group", { name }).children[1]!.textContent;
const texts = (row: HTMLElement) => within(row).getAllByRole("cell").map((c) => c.textContent);
const cells = (table: HTMLElement) => within(table).getAllByRole("row").slice(1).map(texts);
const heads = (table: HTMLElement) => within(table).getAllByRole("columnheader").map((h) => h.textContent);
/** The statement's lines by their names, as a person opens them. */
const lines = (table: HTMLElement) => {
  const line = (name: string) => within(table).queryByRole("button", { name });
  return { line, row: (name: string) => line(name)!.closest("tr")!, click: (name: string) => fireEvent.click(line(name)!), isOpen: (name: string) => line(name)!.getAttribute("aria-expanded") };
};
const entriesAsked = () => fetched.filter((u) => u.includes("/entries?"));

describe("the Receipts and payments page", () => {
  it("opens on the whole company last month: what came in less what went out, and what the bank holds", async () => {
    draw();
    const table = await screen.findByRole("table", { name: "Receipts and payments · Overall (whole company)" });
    // The month alone, compared with no other. Money out is in parentheses.
    expect(heads(table)).toEqual(["Overall", "Nov 2026", "% of revenue"]);
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    expect(texts(row("Airbnb income"))).toEqual(["Airbnb income", "1,000.00", "66.7%"]);
    expect(texts(row("Less: Cost of sales"))).toEqual(["Less: Cost of sales", "(470.00)", "-31.3%"]);
    expect(texts(row("Gross profit"))).toEqual(["Gross profit", "1,030.00", "68.7%"]);
    expect(texts(row("Receipts less payments"))).toEqual(["Receipts less payments", "950.00", "63.3%"]);
    expect(texts(row("Payments"))).toEqual(["Payments", "(550.00)", ""]);
    expect(texts(row("Bank and cash at the start"))).toEqual(["Bank and cash at the start", "2,300.00", ""]);
    // A subtotal is on a band, a running total on a darker one, and an account on neither.
    expect(["Revenue", "Fixture", "Gross profit", "601-0010 · TILES"].map((label) => row(label).style.background)).toEqual(["surface-2", "surface-2", "surface-dim", "surface"].map((name) => `rgb(var(--eng-${name}))`));
    expect([tile("Receipts less payments"), tile("Receipts"), tile("Payments"), tile("Bank and cash at the end")]).toEqual(["RM 950.00", "RM 1,500.00", "RM 550.00", "RM 3,250.00"]);
    expect(cells(screen.getByRole("table", { name: "By department" }))).toEqual([
      ["Rental", "1,000.00", "0.00", "1,000.00", "1,000.00"],
      ["Cleaning", "0.00", "200.00", "(200.00)", "(200.00)"],
      ["Renovation", "500.00", "350.00", "150.00", "150.00"],
      ["Company", "0.00", "0.00", "0.00", "0.00"],
      ["Overall", "1,500.00", "550.00", "950.00", "950.00"],
    ]);
    expect(within(screen.getByRole("table", { name: "By department" })).getByRole("link", { name: "Cleaning" }).getAttribute("href")).toBe("/scm/receipts-and-payments?view=cleaning");
    expect(within(screen.getByRole("table", { name: "Bank and cash accounts" })).getByRole("link", { name: "310-0010 · BANK ONE" }).getAttribute("href")).toBe("/scm/accounting?tab=gl&accounts=310-0010&from=2026-11-01&to=2026-11-30");
    expect(screen.getByText(/Card and online payments of RM 123\.45 had not reached the bank/)).toBeTruthy();
    // It has no payment of AutoCount's, so nothing is said of them.
    expect(screen.queryByText(/AutoCount/)).toBeNull();
    expect(fetched).toEqual(["/accounting/settings/ledger", "/accounting/reports/money-in-out?from=2026-11-01&to=2026-11-30"]);
  });

  it("shows a department on the same figures when it is picked, a missing team being no choice", async () => {
    draw();
    await screen.findByRole("table", { name: "By department" });
    const switcher = within(screen.getByRole("group", { name: "Department" }));
    expect(switcher.getAllByRole("button").map((b) => b.textContent)).toEqual(["Overall", "Rental", "Cleaning", "Renovation", "Company"]);
    fireEvent.click(switcher.getByRole("button", { name: "Cleaning" }));
    const table = await screen.findByRole("table", { name: "Receipts and payments · Airbnb › Cleaning" });
    // It only spends, so there is no share of its revenue.
    expect(heads(table)).toEqual(["Cleaning", "Nov 2026"]);
    expect(texts(within(table).getByText("Receipts less payments").closest("tr")!)).toEqual(["Receipts less payments", "(200.00)"]);
    expect(within(table).queryByText("Bank and cash at the end")).toBeNull();
    expect(tile("Before loans")).toBe("RM (200.00)");
    expect(screen.queryByRole("table", { name: "By department" })).toBeNull();
    expect(screen.queryByRole("table", { name: "Bank and cash accounts" })).toBeNull();
    expect(screen.queryByText(/had not reached the bank/)).toBeNull();
    expect(fetched.filter((u) => u.startsWith("/accounting/reports/"))).toHaveLength(1);
  });

  it("opens on the department its address names, and on Overall for a team the ledger does not have", async () => {
    draw("maintenance");
    expect(await screen.findByRole("table", { name: "Receipts and payments · Overall (whole company)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Overall" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows the months together, then each month, from the day the books start", async () => {
    draw("renovation");
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    const table = await screen.findByRole("table", { name: "Receipts and payments · Renovation" });
    await waitFor(() => expect(heads(table).slice(1)).toEqual(["The ContsWhole packages", "Dream CrafterBy kind of work", "Total renovationOct–Nov 2026", "Nov 2026", "Oct 2026"]));
    expect(screen.getByRole("note").textContent).toBe("The books start in Oct 2026, so earlier months are not shown.");
    expect(texts(within(table).getByText("Less: Cost of sales").closest("tr")!)).toEqual(["Less: Cost of sales", "(250.00)", "(700.00)", "(950.00)", "(350.00)", "(600.00)"]);
    expect(screen.getByText(/AutoCount's payments to suppliers \(to Oct 2026\) do not say which bill they paid\./)).toBeTruthy();
    expect(fetched).toContain("/accounting/reports/money-in-out?from=2026-10-01&to=2026-11-30");
  });

  it("has a column for each brand on Renovation, on the figures it has, and says how a line's brand is told", async () => {
    draw();
    await screen.findByRole("table", { name: "By department" });
    expect(screen.queryByText(/Each line counts for the brand/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Renovation" }));
    const table = await screen.findByRole("table", { name: "Receipts and payments · Renovation" });
    expect(heads(table)).toEqual(["Renovation", "The ContsWhole packages", "Dream CrafterBy kind of work", "Total renovationNov 2026", "% of revenue"]);
    expect(texts(within(table).getByText("Receipts less payments").closest("tr")!)).toEqual(["Receipts less payments", "(50.00)", "200.00", "150.00", "30.0%"]);
    expect([tile("Receipts less payments"), tile("Receipts"), tile("Payments")]).toEqual(["RM 150.00", "RM 500.00", "RM 350.00"]);
    expect(screen.getByText(/Each line counts for the brand of the team it is tagged to\./).textContent).toContain("Any other line with no team is Dream Crafter's, as on the Profit and loss.");
    expect(fetched.filter((u) => u.startsWith("/accounting/reports/"))).toHaveLength(1);
  });

  it("has Rental in the categories of its Profit and loss, a column for each contract type, and asks for it when it is picked", async () => {
    draw();
    await screen.findByRole("table", { name: "By department" });
    fireEvent.click(screen.getByRole("button", { name: "Rental" }));
    const table = await screen.findByRole("table", { name: "Receipts and payments · Airbnb › Rental" });
    expect(fetched.filter((u) => u.startsWith("/accounting/reports/"))).toEqual(["/accounting/reports/money-in-out?from=2026-11-01&to=2026-11-30", "/accounting/reports/money-in-out?from=2026-11-01&to=2026-11-30&view=rental"]);
    expect(heads(table)).toEqual(["Rental", "PSProfit sharing\u00a0· Pkg A, B, D", "LTLong term\u00a0· Pkg C", "LMListing management", "R2RRent to rent", "Total rentalNov 2026"]);
    const { row, click } = lines(table);
    expect(texts(row("Income"))).toEqual(["Income", "500.00", "", "", "", "900.00"]);
    expect(texts(row("Less: Owners' part"))).toEqual(["Less: Owners' part", "(350.00)", "", "", "", "(350.00)"]);
    expect(texts(within(table).getByText("Operator income").closest("tr")!)).toEqual(["Operator income", "90.00", "0.00", "0.00", "0.00", "490.00"]);
    expect([tile("Receipts less payments"), tile("Receipts"), tile("Payments")]).toEqual(["RM 450.00", "RM 900.00", "RM 450.00"]);
    // What is in no type's column is said, and that these are not the Profit and loss's own figures.
    expect(screen.getByText(/In Total rental alone: payments of RM 40\.00 with no unit;/).textContent).toContain("so its totals are not the same as there.");
    click("550-0010 · AIRBNB");
    click("TOWER 2 units");
    click("A-2");
    expect(cells(await within(table).findByRole("table", { name: "550-0010 · AIRBNB · TOWER A-2 · Nov 2026" })).at(-1)).toEqual(["1 entry", "", "200.00"]);
    expect(entriesAsked()).toEqual(["/accounting/reports/money-in-out/entries?from=2026-11-01&to=2026-11-30&view=rental&row=income%2F550-0010"]);
  });

  it("shows Rental without the contract types when they do not load, says why, and tries again", async () => {
    rental = { ...RENTAL_MONEY, untyped: "The Unit report could not be reached." };
    draw("rental");
    const table = await screen.findByRole("table", { name: "Receipts and payments · Airbnb › Rental" });
    expect(heads(table)).toEqual(["Rental", "Nov 2026", "% of income"]);
    expect(texts(lines(table).row("Income"))).toEqual(["Income", "900.00", "100.0%"]);
    expect(screen.getByRole("alert").textContent).toContain("The contract types for Nov 2026 did not load (The Unit report could not be reached.), so this is Rental's statement without them.");
    expect(screen.queryByText(/In Total rental alone/)).toBeNull();
    rental = RENTAL_MONEY;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(heads(screen.getByRole("table", { name: "Receipts and payments · Airbnb › Rental" }))).toHaveLength(6));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens where it is: an account to its buildings, a building to its units, a unit to its entries right under it", async () => {
    draw();
    const table = await screen.findByRole("table", { name: "Receipts and payments · Overall (whole company)" });
    const { line, row, click, isOpen } = lines(table);
    expect([isOpen("Airbnb income"), isOpen("550-0010 · AIRBNB")]).toEqual(["true", "false"]);
    click("550-0010 · AIRBNB");
    expect(texts(row("TOWER 2 units"))).toEqual(["TOWER 2 units", "900.00", ""]);
    expect([isOpen("TOWER 2 units"), isOpen("GARDEN 1-2"), line("A-2")]).toEqual(["false", "false", null]);
    click("TOWER 2 units");
    expect(entriesAsked()).toEqual([]);
    click("A-2");
    const ledger = await within(table).findByRole("table", { name: "550-0010 · AIRBNB · TOWER A-2 · Nov 2026" });
    expect([isOpen("A-2"), row("A-2").nextElementSibling!.contains(ledger)]).toEqual(["true", true]);
    // Money in is a credit; what was taken back, a debit. The two give the unit's figure.
    expect(heads(ledger)).toEqual(["Date", "Description", "Bank or cash", "Ref", "DR", "CR"]);
    expect(cells(ledger)).toEqual([
      ["02/11/2026", "STAY-1", "BANK ONE", "PAYOUT-JE-6", "", "650.00"],
      ["20/11/2026", "STAY-1", "BANK ONE", "PAYOUT-JE-8", "50.00", ""],
      ["2 entries", "50.00", "650.00"],
    ]);
    expect(within(ledger).getByRole("link", { name: "PAYOUT-JE-6" }).getAttribute("href")).toContain("entry=JE-6");
    // The next unit is out of the same read, beside the one that is open.
    click("A-1");
    expect(cells(await within(table).findByRole("table", { name: "550-0010 · AIRBNB · TOWER A-1 · Nov 2026" })).at(-1)).toEqual(["1 entry", "", "300.00"]);
    expect(entriesAsked()).toEqual(["/accounting/reports/money-in-out/entries?from=2026-11-01&to=2026-11-30&view=overall&row=revenue%2Fairbnb%2F550-0010"]);
    click("GARDEN 1-2");
    expect(row("GARDEN 1-2").nextElementSibling!.textContent).toBe("Nothing in Nov 2026.");
    click("A-2");
    expect(within(table).queryByRole("table", { name: /TOWER A-2/ })).toBeNull();
    // A group closes over its own lines alone; a running total has nothing of its own to open.
    click("Revenue");
    expect([line("Airbnb income"), line("Gross profit"), within(table).queryByText("Gross profit") === null]).toEqual([null, null, false]);
  });

  it("opens a supplier to the units or projects it was paid for, over the months together", async () => {
    draw("renovation");
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    const table = await screen.findByRole("table", { name: "Receipts and payments · Renovation" });
    await waitFor(() => expect(within(table).getAllByRole("columnheader")).toHaveLength(6));
    const { line, row, click, isOpen } = lines(table);
    click("400-0000 · TRADE CREDITORS");
    expect(texts(row("SUPPLIER ONE"))).toEqual(["SUPPLIER ONE", "(200.00)", "(300.00)", "(500.00)", "", "(500.00)"]);
    click("SUPPLIER ONE");
    click("HOUSE EIGHT");
    const ledger = await within(table).findByRole("table", { name: "400-0000 · TRADE CREDITORS · SUPPLIER ONE · HOUSE EIGHT · Oct–Nov 2026" });
    expect(cells(ledger)).toEqual([["07/10/2026", "BANK ONE", "JE-4", "200.00", ""], ["1 entry", "200.00", ""]]);
    expect(entriesAsked()).toEqual(["/accounting/reports/money-in-out/entries?from=2026-10-01&to=2026-11-30&view=renovation&row=cost%2Frenovation%2F400-0000"]);
    // One with a single project opens to its entries at once, which say which project it was.
    click("SUPPLIER TWO");
    expect(cells(await within(table).findByRole("table", { name: "400-0000 · TRADE CREDITORS · SUPPLIER TWO · Oct–Nov 2026" }))[0]).toEqual(["07/10/2026", "HOUSE SEVEN", "BANK ONE", "JE-5", "100.00", ""]);
    // A heading closes over what is open under it, and a level starts afresh.
    click("Less: Cost of sales");
    expect([line("400-0000 · TRADE CREDITORS"), line("SUPPLIER ONE"), within(table).queryByRole("table")]).toEqual([null, null, null]);
    fireEvent.click(screen.getByRole("button", { name: "Level 5" }));
    expect(isOpen("400-0000 · TRADE CREDITORS")).toBe("false");
  });

  it("says why the entries did not load, and tries again", async () => {
    entriesDown = true;
    draw("renovation");
    const table = await screen.findByRole("table", { name: "Receipts and payments · Renovation" });
    const { click } = lines(table);
    click("601-0010 · TILES");
    click("HOUSE SEVEN");
    expect((await screen.findByRole("alert")).textContent).toContain("The entries did not load (The ledger is busy.).");
    entriesDown = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const ledger = await screen.findByRole("table", { name: "601-0010 · TILES · HOUSE SEVEN · Nov 2026" });
    expect(cells(ledger)[0]).toEqual(["05/11/2026", "Floor tiles", "SUPPLIER ONE", "BANK ONE", "PV-1", "300.00", ""]);
    expect(within(ledger).getByRole("link", { name: "PV-1" }).getAttribute("href")).toContain("/scm/payment-vouchers/PV-1");
  });

  it("keeps the months in sight while the lines go by, unless the table is wider than the page", async () => {
    const told: Array<() => void> = [];
    vi.stubGlobal("ResizeObserver", class { constructor(tell: () => void) { told.push(tell); } observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
    const wide = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(900);
    draw();
    const table = await screen.findByRole("table", { name: "Receipts and payments · Overall (whole company)" });
    const kept = () => within(table).getAllByRole("columnheader").map((h) => h.classList.contains("sticky"));
    const measure = () => act(() => told.forEach((tell) => tell()));
    measure();
    expect(kept()).toEqual([true, true, true]);
    expect(table.parentElement!.style.overflowX).toBe("clip");
    wide.mockReturnValue(1200);
    measure();
    expect(kept()).toEqual([false, false, false]);
    expect(table.parentElement!.style.overflowX).toBe("auto");
  });

  it("says why it did not load, and tries again", async () => {
    down = true;
    draw();
    expect((await screen.findByRole("alert")).textContent).toContain("Receipts and payments did not load (The ledger is busy.).");
    expect((screen.getByRole("button", { name: "Export" }) as HTMLButtonElement).disabled).toBe(true);
    expect(tile("Receipts")).toBe("–");
    down = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("table", { name: "By department" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("exports what the page shows, the entries that are open with it", async () => {
    draw();
    await screen.findByRole("table", { name: "By department" });
    const table = screen.getByRole("table", { name: "Receipts and payments · Overall (whole company)" });
    type Saved = { sheet: import("../vendor/scm/lib/report-sheet").ReportSheet; fileName: string };
    const save = (): Saved => { fireEvent.click(screen.getByRole("button", { name: "Export" })); fireEvent.click(screen.getByRole("menuitem", { name: "Excel" })); return saved.sheets.at(-1) as Saved; };
    const labels = ({ sheet }: Saved) => sheet.tables[0]!.rows.map((r) => r.label);
    fireEvent.click(screen.getByRole("button", { name: "Level 1" }));
    const first = save();
    expect(first.fileName).toBe("receipts-and-payments-overall-2026-11-to-2026-11.xlsx");
    expect([first.sheet.title, first.sheet.subtitle]).toEqual(["Receipts and payments · Overall (whole company)", "Nov 2026 · level 1"]);
    expect(first.sheet.tables.map((t) => t.title)).toEqual([undefined, "By department", "Bank and cash accounts"]);
    expect(first.sheet.tables[0]!.columns.map((c) => c.label)).toEqual(["Nov 2026", "% of revenue"]);
    expect(labels(first)).not.toContain("550-0010 · AIRBNB");
    expect(first.sheet.notes!.at(-1)).toContain("had not reached the bank");
    // Every name at once, whatever the level was, but no entries until a name is clicked.
    const detail = within(screen.getByRole("group", { name: "Detail" }));
    fireEvent.click(detail.getByRole("button", { name: "Every name" }));
    expect(labels(save()).slice(2, 7)).toEqual(["550-0010 · AIRBNB", "TOWER (2 units)", "A-2", "A-1", "GARDEN 1-2"]);
    expect(entriesAsked()).toEqual([]);
    const { click, isOpen } = lines(table);
    expect([isOpen("TOWER 2 units"), isOpen("A-2")]).toEqual(["true", "false"]);
    click("A-2");
    await within(table).findByRole("table", { name: /TOWER A-2/ });
    expect(labels(save()).slice(4, 8)).toEqual(["A-2", "02/11/2026 · STAY-1 · BANK ONE · PAYOUT-JE-6", "20/11/2026 · STAY-1 · BANK ONE · PAYOUT-JE-8", "A-1"]);
    // Back to the accounts.
    fireEvent.click(detail.getByRole("button", { name: "Accounts" }));
    const last = labels(save());
    expect([last.includes("550-0010 · AIRBNB"), last.includes("TOWER (2 units)")]).toEqual([true, false]);
  });
});
