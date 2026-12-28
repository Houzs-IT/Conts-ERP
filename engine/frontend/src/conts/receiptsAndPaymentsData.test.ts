import { describe, expect, it } from "vitest";
import { periodColumns } from "./profitAndLossData";
import { linesVisible } from "../vendor/scm/lib/report-layout";
import type { MonthlyLine } from "../vendor/scm/lib/report-monthly";
import { accountRows, closingOf, moneyLines, moneySheet, openRows, opensEntries, partRows, totalsOf } from "./receiptsAndPaymentsData";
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
      // One project under a customer says nothing more, so it is not printed.
      ["MR ONE", 50_000, 50_000, null],
      ["Trading income", 180_000, 100_000, 80_000],
      ["550-0010 · AIRBNB", 180_000, 100_000, 80_000],
      // The period's largest first.
      ["TOWER A-2", 100_000, 70_000, 30_000],
      ["TOWER A-1", 80_000, 30_000, 50_000],
      ["Loans and related parties", 200_000, null, 200_000],
      ["460-0001 · BANK LOAN", 200_000, null, 200_000],
      ["BANK TWO", 200_000, null, 200_000],
      ["Total receipts", 430_000, 150_000, 280_000],
      ["Payments", null, null, null],
      ["Cost of sales", 35_000, 35_000, null],
      ["Materials", 35_000, 35_000, null],
      ["600-0001 · TILES", 30_000, 30_000, null],
      ["HOUSE SEVEN", 30_000, 30_000, null],
      ["600-0002 · PAINT", 5_000, 5_000, null],
      ["HOUSE SEVEN", 5_000, 5_000, null],
      ["Expenses", 20_000, 20_000, null],
      ["651-0001 · CLEANING COSTS", 20_000, 20_000, null],
      ["MR THREE", 20_000, 20_000, null],
      ["Suppliers, not split by cost", 60_000, null, 60_000],
      ["400-0000 · TRADE CREDITORS", 60_000, null, 60_000],
      ["SUPPLIER ONE", 50_000, null, 50_000],
      ["HOUSE SEVEN", 30_000, null, 30_000],
      ["HOUSE EIGHT", 20_000, null, 20_000],
      ["SUPPLIER TWO", 10_000, null, 10_000],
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
      ["Expenses", 20_000, 20_000, null], ["651-0001 · CLEANING COSTS", 20_000, 20_000, null], ["MR THREE", 20_000, 20_000, null],
      ["Total payments", 20_000, 20_000, 0],
      ["Receipts less payments", -20_000, -20_000, 0],
    ]);
    expect(totalsOf(MONEY, "company")).toEqual({ inSen: 200_000, outSen: 0, netSen: 200_000, loansSen: 200_000, withoutLoansSen: 0 });
  });

  const lines = moneyLines(MONEY, "renovation", columns);
  const labels = (level: number, every = false, clicked: Record<string, boolean> = {}) => linesVisible(lines, level, openRows(lines, every, clicked)).map((l) => l.label);
  const outside = ["Receipts", "Customers", "Total receipts", "Payments", "Cost of sales", "Suppliers, not split by cost", "Total payments", "Receipts less payments"];

  it("folds to a level: a group, then its headings, then the accounts, their names closed", () => {
    expect(labels(1)).toEqual(outside);
    expect(labels(2)).toContain("Materials");
    expect(labels(2)).not.toContain("600-0001 · TILES");
    expect(labels(3)).toContain("600-0001 · TILES");
    for (const level of [1, 2, 3, 4, 5]) expect(labels(level).filter((l) => /^(MR|HOUSE|SUPPLIER) /.test(l))).toEqual([]);
  });

  it("opens and closes what is clicked, a name with others under it too, and every one together", () => {
    const account = { "out:suppliers/400-0000": true };
    expect(labels(5, false, account).slice(-5)).toEqual(["400-0000 · TRADE CREDITORS", "SUPPLIER ONE", "SUPPLIER TWO", "Total payments", "Receipts less payments"]);
    expect(labels(5, false, { ...account, "out:suppliers/400-0000/SUPPLIER ONE": true })).toEqual(expect.arrayContaining(["HOUSE SEVEN", "HOUSE EIGHT"]));
    expect(labels(5, true)).toEqual(lines.map((l) => l.label));
    // A heading that is closed hides what is open under it.
    expect(labels(5, true, { "in:customers": false, "out:costOfSales": false, "out:suppliers": false })).toEqual(outside);
  });

  it("opens the entries behind a row or a heading, not behind a total", () => {
    expect(lines.filter((l) => !opensEntries(l)).map((l) => l.label)).toEqual(["Receipts", "Total receipts", "Payments", "Total payments", "Receipts less payments"]);
    // A name knows the account it is under and the names down to it.
    const at = lines.find((l) => l.label === "HOUSE EIGHT")!;
    expect([at.depth, at.name]).toEqual([4, { row: MONEY.payments.at(-1), path: ["SUPPLIER ONE", "HOUSE EIGHT"] }]);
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
    // An account opens in the General ledger, all of them together nowhere.
    const ledger = (code: string) => `/scm/accounting?tab=gl&accounts=${code}&from=2026-10-01&to=2026-11-30`;
    expect(rows.map((r) => r.to)).toEqual([ledger("310-0010"), ledger("315-0000"), undefined]);
  });

  it("exports the lines as the page has them, a blank where a month has nothing", () => {
    const sheet = moneySheet(columns, lines);
    expect(sheet.columns).toEqual([{ label: "Total Oct–Nov 2026", kind: "amount", edge: true }, { label: "Nov 2026", kind: "amount", edge: false }, { label: "Oct 2026", kind: "amount", edge: false }]);
    expect(sheet.rows.find((r) => r.label === "Customers")!.cells).toEqual([50_000, 50_000, ""]);
    expect(sheet.rows[0]).toEqual({ kind: "block", depth: 0, label: "Receipts", cells: [] });
  });
});
