import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { MONEY, monthOf } from "./receiptsAndPayments.fixture";

// Receipts and payments (owner, 28 Dec 2026). The page is opened on 28 Dec 2026, so it starts on November.
const fetched: string[] = [];
let down = false;
let entriesDown = false;
const ENTRIES = [
  { jeNo: "JE-1", entryDate: "2026-11-05", sourceType: "PV", sourceDocNo: "PV-1", reference: "PV-1", who: "SUPPLIER ONE", note: "Floor tiles", account: "600-0001 · TILES", amountSen: 30_000 },
  { jeNo: "JE-2", entryDate: "2026-11-09", sourceType: "CLM", sourceDocNo: "C-1", reference: "C-1", who: null, note: "Paint", account: "600-0002 · PAINT", amountSen: 5_000 },
];
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string) => {
    fetched.push(url);
    if (url === "/accounting/settings/ledger") return { ledgerStartDate: "2026-10-01", fiscalYearEndMonth: 8 };
    if (url.startsWith("/accounting/reports/money-in-out/entries")) { if (entriesDown) throw new Error("The ledger is busy."); return { entries: ENTRIES }; }
    if (down) throw new Error("The ledger is busy.");
    return url.includes("from=2026-10-01") ? MONEY : monthOf(MONEY, "2026-11");
  }),
}));
const saved = vi.hoisted(() => ({ sheets: [] as unknown[] }));
vi.mock("../vendor/scm/lib/report-sheet-xlsx", () => ({ downloadReportXlsx: vi.fn(async (sheet: unknown, fileName: string) => { saved.sheets.push({ sheet, fileName }); }) }));

import { ReceiptsAndPayments } from "./ReceiptsAndPayments";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T04:00:00Z") });
  fetched.length = 0;
  saved.sheets.length = 0;
  down = false;
  entriesDown = false;
});
afterEach(() => vi.useRealTimers());

const draw = (view?: string) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/scm/receipts-and-payments${view ? `?view=${view}` : ""}`]}><ReceiptsAndPayments /></MemoryRouter>
  </QueryClientProvider>,
);
const tile = (name: string) => screen.getByRole("group", { name }).children[1]!.textContent;
const cells = (table: HTMLElement) => within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));

describe("the Receipts and payments page", () => {
  it("opens on the whole company last month: what came in less what went out, and what the bank holds", async () => {
    draw();
    const table = await screen.findByRole("table", { name: "Receipts and payments · Overall (whole company)" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Overall", "Nov 2026"]);
    const row = (label: string) => within(table).getByText(label).closest("tr")!;
    expect(within(row("Total receipts")).getByText("1,500.00")).toBeTruthy();
    expect(within(row("Total payments")).getByText("550.00")).toBeTruthy();
    expect(within(row("Receipts less payments")).getByText("950.00")).toBeTruthy();
    expect(within(row("Bank and cash at the start")).getByText("2,300.00")).toBeTruthy();
    expect([tile("Receipts less payments"), tile("Receipts"), tile("Payments"), tile("Bank and cash at the end")]).toEqual(["RM 950.00", "RM 1,500.00", "RM 550.00", "RM 3,250.00"]);
    expect(cells(screen.getByRole("table", { name: "By department" }))).toEqual([
      ["Rental", "1,000.00", "0.00", "1,000.00", "1,000.00"],
      ["Cleaning", "0.00", "200.00", "(200.00)", "(200.00)"],
      ["Renovation", "500.00", "350.00", "150.00", "150.00"],
      ["Company", "0.00", "0.00", "0.00", "0.00"],
      ["Overall", "1,500.00", "550.00", "950.00", "950.00"],
    ]);
    expect(within(screen.getByRole("table", { name: "By department" })).getByRole("link", { name: "Cleaning" }).getAttribute("href")).toBe("/scm/receipts-and-payments?view=cleaning");
    expect(within(screen.getByRole("table", { name: "Bank and cash accounts" })).getByText("310-0010 · BANK ONE")).toBeTruthy();
    expect(screen.getByText(/Card and online payments of RM 123\.45 had not reached the bank/)).toBeTruthy();
    // Nothing here is AutoCount's, so its note is not either.
    expect(screen.queryByText(/brought in from AutoCount/)).toBeNull();
    expect(fetched).toEqual(["/accounting/settings/ledger", "/accounting/reports/money-in-out?from=2026-11-01&to=2026-11-30"]);
  });

  it("shows a department on the same figures when it is picked, a missing team being no choice", async () => {
    draw();
    await screen.findByRole("table", { name: "By department" });
    const switcher = within(screen.getByRole("group", { name: "Department" }));
    expect(switcher.getAllByRole("button").map((b) => b.textContent)).toEqual(["Overall", "Rental", "Cleaning", "Renovation", "Company"]);
    fireEvent.click(switcher.getByRole("button", { name: "Cleaning" }));
    const table = await screen.findByRole("table", { name: "Receipts and payments · Airbnb › Cleaning" });
    expect(within(within(table).getByText("Receipts less payments").closest("tr")!).getByText("(200.00)")).toBeTruthy();
    expect(within(table).queryByText("Bank and cash at the end")).toBeNull();
    expect(tile("Without loans")).toBe("RM (200.00)");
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
    await waitFor(() => expect(within(table).getAllByRole("columnheader").slice(1).map((h) => h.textContent)).toEqual(["Total Oct–Nov 2026", "Nov 2026", "Oct 2026"]));
    expect(screen.getByRole("note").textContent).toBe("The books start in Oct 2026, so earlier months are not shown.");
    expect(within(within(table).getByText("Total payments").closest("tr")!).getAllByRole("cell").map((c) => c.textContent)).toEqual(["Total payments", "950.00", "350.00", "600.00"]);
    expect(screen.getByText(/brought in from AutoCount do not say which bill/)).toBeTruthy();
    expect(fetched).toContain("/accounting/reports/money-in-out?from=2026-10-01&to=2026-11-30");
  });

  it("opens the entries behind a figure, each with a way to its document", async () => {
    draw("renovation");
    const table = await screen.findByRole("table", { name: "Receipts and payments · Renovation" });
    fireEvent.click(within(within(table).getByText("Materials").closest("tr")!).getByRole("button", { name: "350.00" }));
    const dialog = await screen.findByRole("dialog", { name: "Materials · Nov 2026" });
    const list = await within(dialog).findByRole("table", { name: "Materials · Nov 2026" });
    expect(cells(list)).toEqual([
      ["05/11/2026", "JE-1", "PV-1", "SUPPLIER ONE", "Floor tiles", "600-0001 · TILES", "300.00"],
      ["09/11/2026", "JE-2", "C-1", "", "Paint", "600-0002 · PAINT", "50.00"],
      ["2 entries", "350.00"],
    ]);
    expect(within(list).getByRole("link", { name: "PV-1" }).getAttribute("href")).toContain("/scm/payment-vouchers/PV-1");
    expect(within(list).getByRole("link", { name: "JE-2" }).getAttribute("href")).toContain("entry=JE-2");
    expect(fetched).toContain("/accounting/reports/money-in-out/entries?from=2026-11-01&to=2026-11-30&view=renovation&row=out%3AcostOfSales%2Fmaterials");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // A total has nothing of its own to open.
    expect(within(within(table).getByText("Total payments").closest("tr")!).queryByRole("button")).toBeNull();
  });

  it("says why the entries did not load, and tries again", async () => {
    entriesDown = true;
    draw("renovation");
    const table = await screen.findByRole("table", { name: "Receipts and payments · Renovation" });
    fireEvent.click(within(within(table).getByText("600-0001 · TILES").closest("tr")!).getByRole("button", { name: "300.00" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The entries did not load (The ledger is busy.).");
    entriesDown = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const list = await screen.findByRole("table", { name: "600-0001 · TILES · Nov 2026" });
    // An account's entries are all on it, so it has no column of its own.
    expect(within(list).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Date", "Entry", "Document", "Who", "For", "Amount"]);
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

  it("exports what the page shows", async () => {
    draw();
    await screen.findByRole("table", { name: "By department" });
    fireEvent.click(screen.getByRole("button", { name: "Level 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Excel" }));
    const { sheet, fileName } = saved.sheets[0] as { sheet: import("../vendor/scm/lib/report-sheet").ReportSheet; fileName: string };
    expect(fileName).toBe("receipts-and-payments-overall-2026-11-to-2026-11.xlsx");
    expect([sheet.title, sheet.subtitle]).toEqual(["Receipts and payments · Overall (whole company)", "Nov 2026 · level 1"]);
    expect(sheet.tables.map((t) => t.title)).toEqual([undefined, "By department", "Bank and cash accounts"]);
    expect(sheet.tables[0]!.rows.map((r) => r.label)).not.toContain("550-0010 · AIRBNB");
    expect(sheet.notes!.at(-1)).toContain("had not reached the bank");
  });
});
