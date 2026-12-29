// Reading HR's payroll summary (payrollFile.ts): chew's format, 28 Dec 2026.
import { describe, expect, test } from "vitest";
import { DREAM_CRAFTER, excelFile, HEADINGS, payrollGrid, payrollRow, THE_CONTS } from "./payroll.fixture";
import { monthOfCell, payrollFaults, payrollOfGrid, readPayrollFile, readPayrollFiles, type Payroll } from "./payrollFile";

const grid = payrollGrid(THE_CONTS, [
  ["October 2026", [payrollRow("SALES - SALES", 1_000), payrollRow("HR - HR", 0)]],
  ["November 2026", [payrollRow("SALES - SALES", 2_000, { ded: -50, pcb: 12.35 }), payrollRow("CLEANING - CLEANING WORKERS", 3_000, { bare: true })]],
]);
const read = (g: unknown[][]) => payrollOfGrid(g, "Sheet 1", "pay.xlsx") as Payroll;

describe("a sheet", () => {
  test("a company's months, their departments and the Grand Total, in sen", () => {
    const p = read(grid);
    expect(p.company).toBe("theconts");
    expect(p.months.map((m) => [m.month, m.rows.map((r) => r.name)])).toEqual([["2026-10", ["SALES - SALES"]], ["2026-11", ["SALES - SALES", "CLEANING - CLEANING WORKERS"]]]);
    expect(p.months[1]!.rows[0]).toMatchObject({ gross: 200_000, deductions: -5_000, epfEmployer: 26_000, epfEmployee: 22_000, socsoEmployer: 4_000, eisEmployer: 400, skbbk: 1_000, hrdf: 2_000, pcb: 1_235, net: 168_365, cost: 232_400 });
    expect(p.months[1]!.total).toMatchObject({ gross: 500_000, net: 468_365 });
    expect(p.months.flatMap(payrollFaults)).toEqual([]);
  });

  test("the month somebody typed is a date in Excel, and an amount can be text", () => {
    expect(["November 2026", "Nov 2026", "Sept 2026", 46_357, "Total 2026", "SALES", 12, null].map(monthOfCell)).toEqual(["2026-11", "2026-11", "2026-09", "2026-12", null, null, null, null]);
    const typed = payrollGrid(THE_CONTS, [[46_357, [payrollRow("SALES - SALES", 1_000)]]]);
    typed[5]![8] = "1,000.00";
    typed[5]![9] = "(20.00)";
    typed[5]![21] = "n/a";
    const [december] = read(typed).months;
    expect(december).toMatchObject({ month: "2026-12", rows: [{ gross: 100_000, deductions: -2_000, zakat: 0 }], unread: ["SALES - SALES: “n/a” under Zakat is not a figure."] });
  });

  test("Dream Crafter's has a Division column", () => {
    const rows = payrollGrid(DREAM_CRAFTER, [["November 2026", [payrollRow("RENOVATION DEPARTMENT", 1_000)]]]);
    rows[4] = [...HEADINGS, "Division"];
    rows[5]!.push("RENOVATION + RENOVATION WORKERS");
    expect(read(rows)).toMatchObject({ company: "dreamcrafter", months: [{ rows: [{ name: "RENOVATION DEPARTMENT", division: "RENOVATION + RENOVATION WORKERS" }] }] });
  });

  test("what cannot be used is said, and a sheet without the table is passed over", () => {
    expect(payrollOfGrid([["Summary"], ["Month", "TTL CTC"], ["November 2026", 1]], "TTL", "pay.xlsx")).toBeNull();
    const oneMonth: [string, (string | number)[][]] = ["November 2026", [payrollRow("SALES - SALES", 1_000)]];
    const noHrdf = payrollGrid(THE_CONTS, [oneMonth]).map((r) => r.map((c) => (c === "HRDF" ? "Levy" : c)));
    expect(payrollOfGrid(noHrdf, "Sheet 1", "pay.xlsx")).toEqual({ problem: "pay.xlsx has no column HRDF." });
    expect(payrollOfGrid(payrollGrid(THE_CONTS, [oneMonth, oneMonth]), "Sheet 1", "pay.xlsx")).toEqual({ problem: "pay.xlsx has November 2026 twice." });
    expect(payrollOfGrid(payrollGrid("Payroll", [oneMonth]), "Sheet 1", "pay.xlsx")).toMatchObject({ problem: expect.stringContaining("does not say whose payroll it is") });
    expect(payrollOfGrid(payrollGrid("Payroll", [oneMonth]), "Sheet 1", "The_Conts_2026.xlsx")).toMatchObject({ company: "theconts" });
  });
});

describe("the files chosen", () => {
  test("the table on whichever sheet has it, and a file that is no workbook", async () => {
    expect(await readPayrollFile(excelFile("pay.xlsx", [["Cover"]], grid))).toMatchObject({ company: "theconts", fileName: "pay.xlsx" });
    expect(await readPayrollFile(excelFile("cover.xlsx", [["Cover"]]))).toMatchObject({ problem: expect.stringContaining("cover.xlsx has no payroll table") });
    expect(await readPayrollFile(new File(["x"], "broken.xlsx"))).toMatchObject({ problem: expect.stringContaining("broken.xlsx could not be read") });
  });

  test("The Conts first, and one file a company", async () => {
    const dc = excelFile("dc.xlsx", payrollGrid(DREAM_CRAFTER, [["November 2026", [payrollRow("SALES DEPARTMENT", 1_000)]]]));
    const both = await readPayrollFiles([dc, excelFile("a.xlsx", grid), excelFile("b.xlsx", grid)]);
    expect(both.payrolls.map((p) => p.fileName)).toEqual(["a.xlsx", "dc.xlsx"]);
    expect(both.problems).toEqual(["b.xlsx is for The Conts too. Only the first file is used."]);
  });
});

describe("a month that does not agree with itself", () => {
  const month = (change: (row: (string | number)[], totals: (string | number)[]) => void) => {
    const g = payrollGrid(THE_CONTS, [["November 2026", [payrollRow("SALES - SALES", 1_000, { ded: -50 })]]]);
    change(g[5] as (string | number)[], g[6] as (string | number)[]);
    return payrollFaults(read(g).months[0]!);
  };
  test("net pay, cost and the Grand Total", () => {
    expect(month(() => {})).toEqual([]);
    expect(month((row, totals) => { row[24] = 900; totals[24] = 900; })).toEqual(["SALES - SALES: NettWgs is 900.00, its other figures give 823.00."]);
    expect(month((row, totals) => { row[25] = 1; totals[25] = 1; })).toEqual(["SALES - SALES: TTL CTC is 1.00, its other figures give 1,162.00."]);
    expect(month((_, totals) => { totals[8] = 999; })).toEqual(["Gross: the rows add up to 1,000.00, the Grand Total is 999.00."]);
    expect(month((_, totals) => { totals[0] = ""; })).toEqual(["There is no Grand Total row."]);
  });
  test("HR takes a deduction off the cost in some months and not in others", () => {
    expect(month((row, totals) => { row[25] = 1_112; totals[25] = 1_112; })).toEqual([]);
  });
});
