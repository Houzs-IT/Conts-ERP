import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { ReportSheet } from "../vendor/scm/lib/report-sheet";
import type { RenoOrder, RenoPerformanceAnswer, SignedOrders } from "./pnlReno";

// Profit and loss · Renovation (owner, 29 Dec 2026): a switch between Performance, the orders signed in the period, and
// Actual, the ledger's own. The page is opened on 21 Dec 2026, so it starts on November.
const acct = (code: string, label: string, amountSen: number) => ({ kind: "account", id: `acc:${code}`, code, label: `${code} · ${label}`, amountSen, pct: null, children: [] });
type Part = { incomeSen: number; projectsSen: number; salariesSen: number; expensesSen: number };
const pnl = ({ incomeSen, projectsSen, salariesSen, expensesSen }: Part) => ({
  tradingIncome: [], costOfSales: [], otherIncome: [], expenses: [],
  layout: {
    stored: true, baseSen: incomeSen, otherIncome: [], taxation: [],
    tradingIncome: [acct("502-0010", "CARPENTRY", incomeSen)],
    costOfSales: [acct("602-0010", "CARPENTRY COSTS", projectsSen), acct("606-0010", "OPERATION SALARIES", salariesSen)],
    expenses: [acct("900-0010", "SALARIES", expensesSen)],
  },
  totals: {
    tradingIncomeSen: incomeSen, costOfSalesSen: projectsSen + salariesSen, grossProfitSen: incomeSen - projectsSen - salariesSen,
    otherIncomeSen: 0, expensesSen, netProfitSen: incomeSen - projectsSen - salariesSen - expensesSen,
  },
});
const SUPPLY: Part = { incomeSen: 30_000, projectsSen: 70_000, salariesSen: 9_000, expensesSen: 12_000 };
const THE_CONTS: Part = { incomeSen: 10_000, projectsSen: 20_000, salariesSen: 4_000, expensesSen: 5_000 };
const team = (id: string, name: string, fixedKey: string) => ({ id, department: "supply", name, fixedKey, staffDepartmentId: null, active: true, sort: 0, renoReview: false });

const order = (docNo: string, over: Partial<RenoOrder> = {}): RenoOrder =>
  ({ docNo, name: `Unit of ${docNo}`, brand: "dreamcrafter", orderDate: "2026-11-05", signedOn: null, salesSen: 0, why: null, ...over });
const SET = { fromMonth: "2026-11", package: 6_000, fixture: 3_000, carpentry: 5_000, furniture: 4_000, setup: 0, fee: 0, setBy: "Finance", setAt: "2026-12-20T02:00:00Z" };
const SIGNED: SignedOrders = {
  kinds: [{ kind: "package", salesSen: 100_000, costSen: 60_000, ratesBp: [6_000] }, { kind: "carpentry", salesSen: 80_000, costSen: 40_000, ratesBp: [5_000] }],
  discountSen: 0,
};
const ANSWER: RenoPerformanceAnswer = {
  ...SIGNED,
  startMonth: "2026-11",
  months: [{ month: "2026-11", ...SIGNED }],
  orders: [
    order("SO-1", { brand: "theconts", salesSen: 100_000 }), order("SO-2", { salesSen: 80_000 }),
    order("SO-3", { salesSen: 50_000, why: "autocount" }), order("SO-4", { salesSen: 20_000, why: "other_month", signedOn: "2026-07-17" }),
    order("SO-5", { salesSen: 7_000, brand: null, why: "not_contract" }),
  ],
  unsorted: [], rates: [SET],
};

let answer: RenoPerformanceAnswer;
let isDown = false;
/* The Conts team's own P&L does not load. */
let isTeamDown = false;
let canPost = true;
const asked: string[] = [];
const sent: Array<{ url: string; body: unknown }> = [];
vi.mock("../vendor/scm/lib/authed-fetch", () => ({
  authedFetch: vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "PUT") { sent.push({ url, body: JSON.parse(init.body!) }); return {}; }
    asked.push(url);
    if (url.startsWith("/accounting/sub-departments")) return { subDepartments: [team("dc", "Renovation (Dream Crafter)", "dreamcrafter"), team("tc", "In-house Reno (The Conts)", "theconts")] };
    if (url === "/accounting/settings/ledger") return { ledgerStartDate: "2026-09-01", fiscalYearEndMonth: 8 };
    if (url.startsWith("/accounting/reports/reno-performance")) { if (isDown) throw new Error("The orders could not be read."); return answer; }
    if (isTeamDown && url.includes("subDepartment=tc")) throw new Error("The ledger is busy.");
    return pnl(url.includes("subDepartment=tc") ? THE_CONTS : SUPPLY);
  }),
}));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ can: (key: string) => canPost && key === "scm.payment_voucher.post" }) }));
const saved = vi.hoisted(() => ({ sheets: [] as Array<{ sheet: unknown; fileName: string }>, confirm: vi.fn(async () => true) }));
vi.mock("../vendor/scm/lib/report-sheet-xlsx", () => ({ downloadReportXlsx: vi.fn(async (sheet: unknown, fileName: string) => { saved.sheets.push({ sheet, fileName }); }) }));
vi.mock("../vendor/scm/lib/dialog-service", () => ({ serviceConfirm: saved.confirm }));

import { ProfitAndLoss } from "./ProfitAndLoss";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T04:00:00Z") });
  answer = ANSWER;
  isDown = false;
  isTeamDown = false;
  canPost = true;
  asked.length = 0;
  sent.length = 0;
  saved.sheets.length = 0;
});
afterEach(() => vi.useRealTimers());

const Where = () => { const { pathname, search } = useLocation(); return <p data-testid="where">{pathname}{search}</p>; };
const draw = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={["/scm/pnl?view=renovation"]}><ProfitAndLoss /><Where /></MemoryRouter>
  </QueryClientProvider>,
);
const statement = () => screen.findByRole("table", { name: "Profit and loss · Renovation" });
/** A row's cells after its name, without the % columns. */
const cells = (table: HTMLElement, label: string) =>
  within(within(table).getByText(label).closest("tr")!).getAllByRole("cell").slice(1).filter((_, i) => i % 2 === 0).map((c) => c.textContent);
/** The % beside each of them. */
const pcts = (table: HTMLElement, label: string) =>
  within(within(table).getByText(label).closest("tr")!).getAllByRole("cell").slice(1).filter((_, i) => i % 2 === 1).map((c) => c.textContent);
/** The column names; with several periods, after the periods' own. */
const heads = (table: HTMLElement) => within(table).getAllByRole("columnheader").slice(1).map((h) => h.firstChild!.textContent);
const BRANDS = ["The Conts", "Dream Crafter", "Total renovation"];
const byBrandIn = (periods: string[]) => [...periods, ...periods.flatMap(() => BRANDS)];
const orders = (title = "Orders signed") => within(screen.getByRole("table", { name: title })).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));
const reports = () => asked.filter((u) => u.startsWith("/accounting/reports/"));

describe("Profit and loss · Renovation", () => {
  it("opens on Performance: the orders signed, their expected cost, then the ledger's other costs and expenses, by brand", async () => {
    draw();
    const table = await statement();
    expect(screen.getByRole("button", { name: "Performance" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/^The orders signed in the period, less what they are expected to cost/)).toBeTruthy();
    expect(heads(table)).toEqual(BRANDS);
    expect(cells(table, "Orders signed")).toEqual(["1,000.00", "800.00", "1,800.00"]);
    expect(cells(table, "Packages, at 60%")).toEqual(["600.00", "–", "600.00"]);
    expect(cells(table, "Carpentry, at 50%")).toEqual(["–", "400.00", "400.00"]);
    expect(cells(table, "606-0010 · OPERATION SALARIES")).toEqual(["40.00", "50.00", "90.00"]);
    // Each of its own column's income.
    expect(pcts(table, "606-0010 · OPERATION SALARIES")).toEqual(["4.0%", "6.3%", "5.0%"]);
    expect(pcts(table, "Packages, at 60%")).toEqual(["60.0%", "", "33.3%"]);
    expect(screen.getByText(/Each % is of its own column's income\./)).toBeTruthy();
    expect(within(table).queryByText("602-0010 · CARPENTRY COSTS")).toBeNull();
    expect(cells(table, "Gross profit")).toEqual(["360.00", "350.00", "710.00"]);
    expect(cells(table, "Net profit")).toEqual(["310.00", "280.00", "590.00"]);
    expect(within(screen.getByRole("group", { name: "Orders signed" })).getByText("1,800.00")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Orders signed" })).getByText("2 orders")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Gross margin" })).getByText("39.4%")).toBeTruthy();
    expect(reports()).toEqual([
      "/accounting/reports/reno-performance?from=2026-11-01&to=2026-11-30",
      "/accounting/reports/pnl?from=2026-11-01&to=2026-11-30&department=supply",
      "/accounting/reports/pnl?from=2026-11-01&to=2026-11-30&subDepartment=tc",
    ]);
  });

  it("goes from its net profit to Actual's, and Actual is the ledger's own statement, by brand too", async () => {
    draw();
    await statement();
    const compared = Object.fromEntries(within(screen.getByRole("table", { name: "Compared with Actual" })).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent) as [string, string]));
    // 590.00 - 1,500.00 + 300.00 = (610.00).
    expect(compared).toMatchObject({ "Net profit on this page": "590.00", Income: "(1,500.00)", "Cost of the projects": "300.00", "Net profit on Actual": "(610.00)" });
    fireEvent.click(screen.getByRole("button", { name: "Actual" }));
    const table = await statement();
    await waitFor(() => expect(cells(table, "Net profit")).toEqual(["(190.00)", "(420.00)", "(610.00)"]));
    expect(heads(table)).toEqual(BRANDS);
    expect(cells(table, "Total income")).toEqual(["100.00", "200.00", "300.00"]);
    expect(cells(table, "602-0010 · CARPENTRY COSTS")).toEqual(["200.00", "500.00", "700.00"]);
    expect(within(screen.getByRole("group", { name: "Gross profit" })).getByText("(490.00)")).toBeTruthy();
    expect(screen.getByText(/^What was invoiced in the period/)).toBeTruthy();
    expect(screen.getByText(/The Conts has the lines tagged to its team; Dream Crafter has every other line of Renovation, and the stock\./)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Orders" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cost %" })).toBeNull();
  });

  it("has Actual's period and each of its months by brand, in Excel too", async () => {
    const periods = ["Total Sep–Nov 2026", "Nov 2026", "Oct 2026", "Sep 2026"];
    draw();
    await statement();
    fireEvent.click(screen.getByRole("button", { name: "Actual" }));
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    await waitFor(async () => expect(heads(await statement())).toEqual(byBrandIn(periods)));
    await waitFor(async () => expect(cells(await statement(), "Net profit")).toEqual(periods.flatMap(() => ["(190.00)", "(420.00)", "(610.00)"])));
    // The Conts team's own P&L, once for each of them, and none before the department's are in: fewer at a time.
    expect(reports().slice(-6).map((u) => u.includes("subDepartment=tc"))).toEqual([false, false, false, true, true, true]);
    expect(reports().filter((u) => u.includes("subDepartment=tc")).sort()).toEqual(["09-01&to=2026-09-30", "09-01&to=2026-11-30", "10-01&to=2026-10-31", "11-01&to=2026-11-30"].map((days) => `/accounting/reports/pnl?from=2026-${days}&subDepartment=tc`));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Excel" }));
    const { sheet, fileName } = saved.sheets[0] as { sheet: ReportSheet; fileName: string };
    expect(fileName).toBe("pnl-renovation-actual-2026-09-to-2026-11.xlsx");
    expect(sheet.tables[0]!.columns.filter((c) => c.kind === "amount").map((c) => [c.headerGroup, c.label])).toEqual(periods.flatMap((name) => BRANDS.map((brand) => [name, brand])));
    expect(sheet.tables[0]!.rows.at(-1)!.cells.filter((_, i) => i % 2 === 0)).toEqual(periods.flatMap(() => [-19_000, -42_000, -61_000]));
  });

  it("has Performance's months by brand too, each with the orders signed in it", async () => {
    const [packages, carpentry] = SIGNED.kinds;
    answer = { ...ANSWER, months: [{ month: "2026-11", kinds: [packages!], discountSen: 0 }, { month: "2026-12", kinds: [carpentry!], discountSen: 0 }] };
    draw();
    await statement();
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    await waitFor(async () => expect(heads(await statement())).toEqual(byBrandIn(["Total Nov–Dec 2026", "Dec 2026", "Nov 2026"])));
    const table = await statement();
    expect(cells(table, "Orders signed")).toEqual(["1,000.00", "800.00", "1,800.00", "0.00", "800.00", "800.00", "1,000.00", "0.00", "1,000.00"]);
    expect(cells(table, "Packages, at 60%")).toEqual(["600.00", "–", "600.00", "–", "–", "–", "600.00", "–", "600.00"]);
    // The ledger's lines are each month's own; no share of an income there is not.
    expect(cells(table, "606-0010 · OPERATION SALARIES")).toEqual(["40.00", "50.00", "90.00", "40.00", "50.00", "90.00", "40.00", "50.00", "90.00"]);
    expect(pcts(table, "606-0010 · OPERATION SALARIES")).toEqual(["4.0%", "6.3%", "5.0%", "", "6.3%", "11.3%", "4.0%", "", "9.0%"]);
    expect(cells(table, "Net profit")).toEqual(["310.00", "280.00", "590.00", "(90.00)", "280.00", "190.00", "310.00", "(120.00)", "190.00"]);
  });

  it("shows Actual without the brands when they do not load, says why, and tries again", async () => {
    answer = { ...ANSWER, startMonth: null };
    isTeamDown = true;
    draw();
    expect(await screen.findByText(/The brands for Nov 2026 did not load \(The ledger is busy\.\), so this is Renovation's statement without them\./)).toBeTruthy();
    await waitFor(async () => expect(cells(await statement(), "Net profit")).toEqual(["(610.00)"]));
    expect(screen.queryByText(/The Conts has the lines tagged to its team/)).toBeNull();
    isTeamDown = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(async () => expect(cells(await statement(), "Net profit")).toEqual(["(190.00)", "(420.00)", "(610.00)"]));
  });

  it("has the departments on top, on either side, and keeps the side and the period from one to the next", async () => {
    draw();
    await statement();
    const pick = (name: string) => fireEvent.click(within(screen.getByRole("group", { name: "Department" })).getByRole("button", { name }));
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    pick("Overall");
    expect(await screen.findByRole("table", { name: "Profit and loss · Overall (whole company)" })).toBeTruthy();
    expect([screen.getByTestId("where").textContent, (screen.getByRole("combobox", { name: "Month" }) as HTMLSelectElement).value]).toEqual(["/scm/pnl?view=overall", "12"]);
    pick("Renovation");
    expect(await screen.findByRole("table", { name: "Orders signed" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Actual" }));
    pick("Company");
    await screen.findByRole("table", { name: "Profit and loss · Company" });
    pick("Renovation");
    await waitFor(async () => expect(cells(await statement(), "Net profit")).toEqual(["(190.00)", "(420.00)", "(610.00)"]));
  });

  it("starts in the first month with percentages, and reads the ledger from there too", async () => {
    draw();
    await statement();
    fireEvent.click(screen.getByRole("button", { name: "3 months" }));
    await waitFor(() => expect(screen.getByRole("note").textContent).toBe("Performance starts in Nov 2026, the first month with expected cost percentages, so earlier months are not shown."));
    expect(reports()).toContain("/accounting/reports/reno-performance?from=2026-09-01&to=2026-11-30");
    expect(reports().filter((u) => u.includes("/pnl?")).every((u) => u.includes("from=2026-11-01&to=2026-11-30"))).toBe(true);
    expect(within(await statement()).getByRole("columnheader", { name: /^Total renovation/ }).textContent).toContain("Nov 2026");
    // December with it: the two together.
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    await waitFor(() => expect(reports()).toContain("/accounting/reports/pnl?from=2026-11-01&to=2026-12-31&department=supply"));
    await waitFor(async () => expect(heads(await statement())).toEqual(byBrandIn(["Total Nov–Dec 2026", "Dec 2026", "Nov 2026"])));
    expect(screen.getByText(/Dec 2026 is still open/)).toBeTruthy();
  });

  it("shows Actual, and says why, for a month before it starts and while no percentages are set", async () => {
    draw();
    await statement();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await waitFor(() => expect(screen.getByRole("note").textContent).toBe("Performance starts in Nov 2026, the first month with expected cost percentages, so this is Actual."));
    await waitFor(async () => expect(cells(await statement(), "Net profit")).toEqual(["(190.00)", "(420.00)", "(610.00)"]));
    answer = { ...ANSWER, startMonth: null, kinds: [], orders: [], rates: [] };
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await waitFor(() => expect(screen.getByRole("note").textContent).toBe("Performance needs the expected cost percentages, and none are set yet, so this is Actual."));
    // Finance sets the first ones right there, from the month on the page.
    fireEvent.click(screen.getByRole("button", { name: "Cost %" }));
    expect((within(screen.getByRole("dialog")).getByLabelText("From month") as HTMLInputElement).value).toBe("2026-09");
  });

  it("shows Actual when the orders do not load, with a way to try again", async () => {
    isDown = true;
    draw();
    expect(await screen.findByText(/Performance for Nov 2026 did not load \(The orders could not be read\.\), so this is Actual\./)).toBeTruthy();
    await waitFor(async () => expect(cells(await statement(), "Net profit")).toEqual(["(190.00)", "(420.00)", "(610.00)"]));
    isDown = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(async () => expect(cells(await statement(), "Net profit")).toEqual(["310.00", "280.00", "590.00"]));
  });

  it("lists the orders it counts, and behind a click the others with why; a double click opens one", async () => {
    draw();
    await statement();
    expect(orders()).toEqual([
      ["05/11/2026", "SO-1", "Unit of SO-1", "1,000.00", ""], ["05/11/2026", "SO-2", "Unit of SO-2", "", "800.00"], ["2 orders", "1,000.00", "800.00"],
    ]);
    expect(screen.queryByRole("table", { name: "Orders not counted" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Not counted: 3 orders" }));
    expect(orders("Orders not counted")).toEqual([
      ["05/11/2026", "SO-3", "Unit of SO-3", "Not given", "Already in AutoCount", "500.00"],
      ["05/11/2026", "SO-4", "Unit of SO-4", "17/07/2026", "Signed outside the period", "200.00"],
      ["05/11/2026", "SO-5", "Unit of SO-5", "–", "Not a contract yet", "70.00"],
      ["3 orders", "770.00"],
    ]);
    expect(within(screen.getByRole("region", { name: "Checks" })).getAllByRole("listitem").map((x) => x.textContent)).toEqual(["1 order on a project is not a renovation contract yet, so not counted: SO-5."]);
    fireEvent.doubleClick(screen.getByText("Unit of SO-2"));
    expect(screen.getByTestId("where").textContent).toBe("/scm/sales-orders/SO-2");
  });

  it("lets finance give the day an order was signed, or take it back", async () => {
    draw();
    await statement();
    fireEvent.click(screen.getByRole("button", { name: "Not counted: 3 orders" }));
    fireEvent.click(screen.getByRole("button", { name: "Not given" }));
    const dialog = screen.getByRole("dialog", { name: "When SO-3 was signed" });
    const save = within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Signed on" }), { target: { value: "18/11/2026" } });
    fireEvent.click(save);
    await waitFor(() => expect(sent).toEqual([{ url: "/accounting/reports/reno-performance/contracts/SO-3/signed-on", body: { signedOn: "2026-11-18" } }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The orders are read again.
    expect(reports().filter((u) => u.includes("reno-performance"))).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "17/07/2026" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Signed on" }), { target: { value: "" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent[1]).toEqual({ url: "/accounting/reports/reno-performance/contracts/SO-4/signed-on", body: { signedOn: null } }));
  });

  it("keeps the percentages by month: finance changes the set in force, starts another, or takes one back", async () => {
    draw();
    await statement();
    fireEvent.click(screen.getByRole("button", { name: "Cost %" }));
    const dialog = screen.getByRole("dialog", { name: "Expected cost percentages" });
    const box = (name: string) => within(dialog).getByLabelText(name) as HTMLInputElement;
    expect([box("From month").value, box("Packages %").value, box("Carpentry %").value, box("Unit set-up %").value]).toEqual(["2026-11", "60", "50", ""]);
    expect(within(dialog).getByRole("button", { name: "From Nov 2026: Packages 60%, Fixture 30%, Carpentry 50%, Furniture and fittings 40%, Unit set-up 0%, Project management fee and others 0%" })).toBeTruthy();
    expect(within(dialog).getByText("Finance, 20/12/2026")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    // Another month starts from the ones in force.
    fireEvent.change(box("From month"), { target: { value: "2027-01" } });
    expect(within(dialog).queryByRole("button", { name: "Remove" })).toBeNull();
    fireEvent.change(box("Carpentry %"), { target: { value: "52.5" } });
    fireEvent.blur(box("Carpentry %"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toEqual([{
      url: "/accounting/reports/reno-performance/rates",
      body: { fromMonth: "2027-01", rates: { package: 6_000, fixture: 3_000, carpentry: 5_250, furniture: 4_000, setup: 0, fee: 0 } },
    }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Cost %" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(sent[1]).toEqual({ url: "/accounting/reports/reno-performance/rates", body: { fromMonth: "2026-11", rates: null } }));
    expect(saved.confirm).toHaveBeenCalledOnce();
  });

  it("lets nobody else change either", async () => {
    canPost = false;
    draw();
    await statement();
    fireEvent.click(screen.getByRole("button", { name: "Not counted: 3 orders" }));
    expect(screen.queryByRole("button", { name: "Cost %" })).toBeNull();
    expect(orders("Orders not counted")[0]![3]).toBe("Not given");
    expect(screen.queryByRole("button", { name: "Not given" })).toBeNull();
    expect(screen.queryByText("Click a signed day to change it.")).toBeNull();
  });

  it("exports the page: the statement, the comparison, the orders and what it says", async () => {
    draw();
    await statement();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Excel" }));
    const { sheet, fileName } = saved.sheets[0] as { sheet: ReportSheet; fileName: string };
    expect(fileName).toBe("pnl-renovation-performance-2026-11-to-2026-11.xlsx");
    expect(sheet.meta).toContainEqual({ label: "Figures from", value: "Performance" });
    expect(sheet.tables.map((t) => [t.title, t.rows.at(-1)!.label])).toEqual([
      [undefined, "Net profit"], ["Compared with Actual", "Net profit on Actual"], ["Orders signed", "2 orders"], ["Not counted", "05/11/2026 · SO-5 · Unit of SO-5 · Not a contract yet"],
    ]);
    expect(sheet.notes!.some((n) => n.includes("not a renovation contract yet"))).toBe(true);
    expect(sheet.notes!.at(-1)).toContain("What was spent on the projects themselves is on Actual alone.");
  });
});
