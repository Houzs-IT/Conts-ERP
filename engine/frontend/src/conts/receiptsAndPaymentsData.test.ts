import { describe, expect, it } from "vitest";
import { periodColumns } from "./profitAndLossData";
import { monthlyLinesAtLevel, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import { accountRows, closingOf, moneyLines, moneySheet, opensEntries, partRows, totalsOf } from "./receiptsAndPaymentsData";
import { MONEY } from "./receiptsAndPayments.fixture";

const columns = periodColumns("2026-11", 2);
const amounts = (l: MonthlyLine): Array<number | null> => columns.map((c) => l.cells[c.key]?.amountSen ?? null);
const printed = (lines: MonthlyLine[]) => lines.map((l) => [l.label, ...amounts(l)]);

describe("receipts and payments", () => {
  it("prints the period, then each month, every department together, down to the bank and cash", () => {
    expect(columns.map((c) => c.label)).toEqual(["Total Oct–Nov 2026", "Nov 2026", "Oct 2026"]);
    expect(printed(moneyLines(MONEY, "overall", columns))).toEqual([
      ["Receipts", null, null, null],
      ["Customers", 50_000, 50_000, null],
      ["300-0001 · CUSTOMERS", 50_000, 50_000, null],
      ["Trading income", 180_000, 100_000, 80_000],
      ["550-0010 · AIRBNB", 180_000, 100_000, 80_000],
      ["Loans and related parties", 200_000, null, 200_000],
      ["460-0001 · BANK LOAN", 200_000, null, 200_000],
      ["Total receipts", 430_000, 150_000, 280_000],
      ["Payments", null, null, null],
      ["Cost of sales", 35_000, 35_000, null],
      ["Materials", 35_000, 35_000, null],
      ["600-0001 · TILES", 30_000, 30_000, null],
      ["600-0002 · PAINT", 5_000, 5_000, null],
      ["Expenses", 20_000, 20_000, null],
      ["651-0001 · CLEANING COSTS", 20_000, 20_000, null],
      ["Suppliers, not split by cost", 60_000, null, 60_000],
      ["400-0000 · TRADE CREDITORS", 60_000, null, 60_000],
      ["Total payments", 115_000, 55_000, 60_000],
      ["Receipts less payments", 315_000, 95_000, 220_000],
      ["Loans and related parties", 200_000, 0, 200_000],
      ["Without loans and related parties", 115_000, 95_000, 20_000],
      ["Bank and cash at the start", 10_000, 230_000, 10_000],
      ["Bank and cash at the end", 325_000, 325_000, 230_000],
    ]);
    expect(closingOf(MONEY)).toBe(325_000);
  });

  it("shows a department its own rows alone, with no bank balance of its own", () => {
    expect(printed(moneyLines(MONEY, "cleaning", columns))).toEqual([
      ["Receipts", null, null, null], ["Total receipts", 0, 0, 0],
      ["Payments", null, null, null],
      ["Expenses", 20_000, 20_000, null], ["651-0001 · CLEANING COSTS", 20_000, 20_000, null],
      ["Total payments", 20_000, 20_000, 0],
      ["Receipts less payments", -20_000, -20_000, 0],
    ]);
    expect(totalsOf(MONEY, "company")).toEqual({ inSen: 200_000, outSen: 0, netSen: 200_000, loansSen: 200_000, withoutLoansSen: 0 });
  });

  it("folds to a level: a group, then its headings, then the accounts", () => {
    const labels = (level: number) => monthlyLinesAtLevel(moneyLines(MONEY, "renovation", columns), level).map((l) => l.label);
    expect(labels(1)).toEqual(["Receipts", "Customers", "Total receipts", "Payments", "Cost of sales", "Suppliers, not split by cost", "Total payments", "Receipts less payments"]);
    expect(labels(2)).toContain("Materials");
    expect(labels(2)).not.toContain("600-0001 · TILES");
    expect(labels(3)).toContain("600-0001 · TILES");
  });

  it("opens the entries behind a row or a heading, not behind a total", () => {
    const opened = moneyLines(MONEY, "renovation", columns).filter(opensEntries).map((l) => l.label);
    expect(opened).toEqual(["Customers", "300-0001 · CUSTOMERS", "Cost of sales", "Materials", "600-0001 · TILES", "600-0002 · PAINT", "Suppliers, not split by cost", "400-0000 · TRADE CREDITORS"]);
  });

  it("lists the departments there are, adding up to the company", () => {
    const { columns: heads, rows } = partRows(MONEY);
    expect(rows.map((r) => [r.label, r.view, ...heads.map((h) => r.cells[h.key]!.amountSen)])).toEqual([
      ["Rental", "rental", 180_000, 0, 180_000, 180_000],
      ["Cleaning", "cleaning", 0, 20_000, -20_000, -20_000],
      ["Renovation", "renovation", 50_000, 95_000, -45_000, -45_000],
      ["Company", "company", 200_000, 0, 200_000, 0],
      ["Overall", undefined, 430_000, 115_000, 315_000, 115_000],
    ]);
  });

  it("lists the bank and cash accounts, adding up to the statement's balances", () => {
    const { columns: heads, rows } = accountRows(MONEY);
    expect(rows.map((r) => [r.label, ...heads.map((h) => r.cells[h.key]!.amountSen)])).toEqual([
      ["310-0010 · BANK ONE", 10_000, 430_000, 95_000, -30_000, 315_000],
      ["315-0000 · PETTY CASH", 0, 0, 20_000, 30_000, 10_000],
      ["All accounts", 10_000, 430_000, 115_000, 0, 325_000],
    ]);
  });

  it("exports the lines as the page has them, a blank where a month has nothing", () => {
    const sheet = moneySheet(columns, moneyLines(MONEY, "renovation", columns));
    expect(sheet.columns).toEqual([{ label: "Total Oct–Nov 2026", kind: "amount", edge: true }, { label: "Nov 2026", kind: "amount", edge: false }, { label: "Oct 2026", kind: "amount", edge: false }]);
    expect(sheet.rows.find((r) => r.label === "Customers")!.cells).toEqual([50_000, 50_000, ""]);
    expect(sheet.rows[0]).toEqual({ kind: "block", depth: 0, label: "Receipts", cells: [] });
  });
});
