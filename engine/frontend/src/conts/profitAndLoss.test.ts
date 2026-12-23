import { describe, expect, it } from "vitest";
import {
  COMPARISON_COLUMN, addSplits, cellOf, departmentRows, ledgerComparison, lessLines, periodColumns, planFor, queryString, rentalSplitLines, sideSheet,
  spanLabel, spanMonths, splitColumns, splitTilesOf, statementSheet, teamOf, tilesOf, viewOf, type PnlPart, type RentalSplit,
} from "./profitAndLoss";
import type { SubDepartment } from "./subDepartmentQueries";
import { mergeColumns, type FlatLine } from "../vendor/scm/lib/report-monthly";

const sub = (id: string, name: string, extra: Partial<SubDepartment> = {}): SubDepartment => ({
  id, department: "rental", name, fixedKey: null, staffDepartmentId: null, active: true, sort: 0, renoReview: false, ...extra,
});
const LIST = [
  sub("g", "Rental (general)", { fixedKey: "rental_general" }),
  sub("c-old", "Cleaning (old)", { active: false }),
  sub("c", "Cleaning"),
  sub("m", "Maintenance & repairs"),
  sub("r", "Housekeeping", { department: "supply" }),
];

describe("the views", () => {
  it("reads an unknown view as Overall", () => {
    expect(viewOf("rental")).toBe("rental");
    expect(viewOf("company")).toBe("company");
    expect(viewOf("nonsense")).toBe("overall");
    expect(viewOf(null)).toBe("overall");
  });

  it("finds each team among Rental's own sub-departments, an active one first", () => {
    expect(teamOf(LIST, "cleaning")?.id).toBe("c");
    expect(teamOf(LIST, "maintenance")?.id).toBe("m");
    expect(teamOf([sub("x", "Cleaning", { department: "supply" })], "cleaning")).toBeNull();
    expect(teamOf([sub("g", "Cleaning general", { fixedKey: "rental_general" })], "cleaning")).toBeNull();
  });

  it("reads Rental as the Rental department less both teams", () => {
    expect(planFor("overall", LIST)).toEqual({ plus: {}, minus: [] });
    expect(planFor("renovation", LIST)).toEqual({ plus: { department: "supply" }, minus: [] });
    expect(planFor("company", LIST)).toEqual({ plus: { department: "shared" }, minus: [] });
    expect(planFor("rental", LIST)).toEqual({ plus: { department: "rental" }, minus: [{ subDepartment: "c" }, { subDepartment: "m" }] });
    expect(planFor("cleaning", LIST)).toEqual({ plus: { subDepartment: "c" }, minus: [] });
    expect(planFor("maintenance", LIST)).toEqual({ plus: { subDepartment: "m" }, minus: [] });
  });

  it("says when a team is not in the ledger, and Rental then keeps its lines", () => {
    const noTeams = LIST.filter((s) => s.id === "g");
    expect(planFor("maintenance", noTeams)).toEqual({ missing: "maintenance" });
    expect(planFor("rental", noTeams)).toEqual({ plus: { department: "rental" }, minus: [] });
  });

  it("asks the ledger for a department or a sub-department", () => {
    expect(queryString({})).toBe("");
    expect(queryString({ department: "rental" })).toBe("&department=rental");
    expect(queryString({ subDepartment: "a b" })).toBe("&subDepartment=a%20b");
  });
});

const line = (id: string, amountSen: number, kind: FlatLine["kind"] = "row", depth = kind === "row" ? 1 : 0): FlatLine => ({ id, label: id, kind, depth, amountSen, pct: null });

describe("a P&L less others", () => {
  it("takes each line from its own, keeps the order and works the % on what is left", () => {
    const rental = [line("blk:tradingIncome", 0, "block"), line("a:550", 10_000), line("a:570", 2_500), line("tot:tradingIncome", 12_500, "total"), line("net:gross", 9_000, "net")];
    const cleaning = [line("a:570", 2_000), line("tot:tradingIncome", 2_000, "total"), line("net:gross", 500, "net")];
    const left = lessLines(rental, [cleaning]);
    expect(left.map((l) => [l.id, l.amountSen, l.pct])).toEqual([
      ["blk:tradingIncome", 0, null], ["a:550", 10_000, 95.2], ["a:570", 500, 4.8], ["tot:tradingIncome", 10_500, 100], ["net:gross", 8_500, 81],
    ]);
  });

  // Rental showed the Cleaning team's own accounts at 0.00 (finance, 21 Dec 2026).
  it("drops an account that was all the others', and a category left with nothing under it", () => {
    const rental = [
      line("blk:expenses", 0, "block"),
      line("c:staff", 900, "category", 1), line("a:wages", 700, "row", 2), line("a:uniforms", 200, "row", 2),
      line("c:laundry", 300, "category", 1), line("a:linen", 300, "row", 2),
      line("c:even", 0, "category", 1), line("a:up", 50, "row", 2), line("a:down", -50, "row", 2),
      line("a:nil", 0, "row", 1),
      line("tot:expenses", 1_200, "total"),
    ];
    const cleaning = [line("c:staff", 200, "category", 1), line("a:uniforms", 200, "row", 2), line("c:laundry", 300, "category", 1), line("a:linen", 300, "row", 2), line("tot:expenses", 500, "total")];
    expect(lessLines(rental, [cleaning]).map((l) => [l.id, l.amountSen])).toEqual([
      ["blk:expenses", 0], ["c:staff", 700], ["a:wages", 700], ["c:even", 0], ["a:up", 50], ["a:down", -50], ["a:nil", 0], ["tot:expenses", 700],
    ]);
    // A total stays at 0.00: the statement keeps its frame.
    expect(lessLines([line("a:570", 5), line("tot:tradingIncome", 5, "total")], [[line("a:570", 5), line("tot:tradingIncome", 5, "total")]]).map((l) => l.id)).toEqual(["tot:tradingIncome"]);
  });

  it("leaves a P&L with nothing taken as it is, with no % where income is nil or below zero", () => {
    const own = [line("a:1", 5)];
    expect(lessLines(own, [])).toEqual(own);
    const credited = lessLines([line("tot:tradingIncome", -400, "total"), line("net:gross", -400, "net")], []);
    expect(credited.map((l) => [l.amountSen, l.pct])).toEqual([[-400, null], [-400, null]]);
  });
});

describe("the period", () => {
  it("is one month alone", () => {
    expect(periodColumns("2026-11", 1).map((c) => c.label)).toEqual(["Nov 2026"]);
  });

  it("is the months together, then each month newest first", () => {
    expect(periodColumns("2026-11", 3).map((c) => c.label)).toEqual(["Total Sep–Nov 2026", "Nov 2026", "Oct 2026", "Sep 2026"]);
    expect(periodColumns("2026-02", 3)[0]!.label).toBe("Total Dec 2025–Feb 2026");
    expect(periodColumns("2026-11", 12)).toHaveLength(13);
  });

  // The day before the books start holds the opening entry, last year's whole figures: 12 months showed them as August.
  it("shows no month before the books start", () => {
    expect(periodColumns("2026-11", 12, "2026-09-01").map((c) => [c.label, c.from, c.to])).toEqual([
      ["Total Sep–Nov 2026", "2026-09-01", "2026-11-30"], ["Nov 2026", "2026-11-01", "2026-11-30"], ["Oct 2026", "2026-10-01", "2026-10-31"], ["Sep 2026", "2026-09-01", "2026-09-30"],
    ]);
    // The first month alone: one column, not a total of one month.
    expect(periodColumns("2026-09", 6, "2026-09-01").map((c) => c.label)).toEqual(["Sep 2026"]);
  });

  it("counts Year to date from the fiscal year's first month", () => {
    // A year that ends in August.
    expect(["2026-09", "2026-11", "2027-01", "2027-08", "2027-09"].map((m) => spanMonths("ytd", m, 8))).toEqual([1, 3, 5, 12, 1]);
    // A calendar year.
    expect(["2026-01", "2026-12"].map((m) => spanMonths("ytd", m, 12))).toEqual([1, 12]);
    expect(spanMonths(6, "2026-11", 8)).toBe(6);
    expect([1, 3, "ytd" as const].map((s) => spanLabel(s as 1 | 3 | "ytd"))).toEqual(["1 month", "3 months", "Year to date"]);
  });

  it("gives the four figures on top", () => {
    expect(tilesOf([line("tot:tradingIncome", 20_000, "total"), line("tot:costOfSales", 5_000, "total"), line("net:gross", 15_000, "net")]))
      .toEqual({ grossProfitSen: 15_000, incomeSen: 20_000, costSen: 5_000, marginPct: 75 });
    expect(tilesOf([]).marginPct).toBeNull();
    // Income below zero (more refunded than taken) is nothing to be a share of.
    expect(tilesOf([line("tot:tradingIncome", -500, "total"), line("net:gross", -500, "net")]).marginPct).toBeNull();
  });
});

describe("Overall, by department (finance, 21 Dec 2026)", () => {
  const part = (department: string | null, subDepartmentId: string | null, income: number, cost: number, other = 0, expenses = 0, taxation = 0): PnlPart => ({
    department, subDepartmentId,
    totals: {
      tradingIncomeSen: income, costOfSalesSen: cost, grossProfitSen: income - cost, otherIncomeSen: other, expensesSen: expenses,
      taxationSen: taxation, netProfitSen: income - cost + other - expenses - taxation,
    },
  });
  const PARTS = [
    part("rental", null, 900, 300, 10, 100), part("rental", "g", 100, 0), part("rental", "c", 200, 50, 0, 70), part("rental", "m", 0, 80),
    part("supply", "dc", 500, 350, 0, 40), part("supply", null, 0, -20), part("shared", null, 0, 0, 5, 260),
  ];

  it("gives each page's department its row, and the rows add up to Overall", () => {
    const { columns, rows } = departmentRows(PARTS, LIST);
    expect(columns.map((c) => c.label)).toEqual(["Income", "Cost of sales", "Gross profit", "Other income", "Expenses", "Net profit"]);
    expect(rows.map((r) => [r.label, r.view, r.cells.tradingIncomeSen!.amountSen, r.cells.netProfitSen!.amountSen])).toEqual([
      ["Rental", "rental", 1_000, 610], ["Cleaning", "cleaning", 200, 80], ["Maintenance", "maintenance", 0, -80],
      ["Renovation", "renovation", 500, 130], ["Company", "company", 0, -255], ["Overall", undefined, 1_700, 485],
    ]);
    for (const { key } of columns) expect(rows.slice(0, -1).reduce((n, r) => n + r.cells[key]!.amountSen, 0)).toBe(rows.at(-1)!.cells[key]!.amountSen);
  });

  it("shows a department with nothing booked at 0.00, but not a team the ledger does not have", () => {
    const none = departmentRows([part("rental", null, 100, 0)], LIST.filter((s) => s.id === "g"));
    expect(none.rows.map((r) => [r.label, r.cells.netProfitSen!.amountSen])).toEqual([["Rental", 100], ["Renovation", 0], ["Company", 0], ["Overall", 100]]);
  });

  it("keeps lines with no department in sight, and shows Taxation only when there is some", () => {
    const { columns, rows } = departmentRows([...PARTS, part(null, null, 0, 0, 0, 30, 12)], LIST);
    expect(columns.map((c) => c.label)).toContain("Taxation");
    expect(rows.map((r) => r.label).slice(-2)).toEqual(["No department", "Overall"]);
    expect(rows.at(-2)!.cells.netProfitSen!.amountSen).toBe(-42);
    expect(departmentRows([...PARTS, part(null, null, 0, 0)], LIST).rows.map((r) => r.label)).not.toContain("No department");
  });
});

describe("Rental by contract type (finance, 18 Dec 2026)", () => {
  // A month in round figures: PS 100,000.00; LT 80,000.00 less 78,800.00; R2R 0 less 15,000.00; LM 9,000.00 from 550-0060.
  const SPLIT: RentalSplit = {
    ps: { income: 10_000_000, units: 40 }, lt: { income: 8_000_000, cost: 7_880_000, units: 30 }, r2r: { income: 0, cost: 1_500_000, units: 3 },
    cleaning: 0, rent: { lt: 0, r2r: 0, counted: 0 },
  };
  const L = (id: string, kind: FlatLine["kind"], amountSen: number, extra: Partial<FlatLine> = {}): FlatLine => ({ id, label: id, kind, depth: 0, amountSen, pct: null, ...extra });
  // The ledger's Rental P&L for the month: gross 50,000.00; other income 4,000.00; expenses 20,000.00.
  const LEDGER: FlatLine[] = [
    L("blk:tradingIncome", "block", 0),
    L("a:550-0060", "row", 900_000, { code: "550-0060", depth: 1 }),
    L("tot:tradingIncome", "total", 6_000_000),
    L("net:gross", "net", 5_000_000),
    L("blk:otherIncome", "block", 0),
    L("a:520-0010", "row", 400_000, { code: "520-0010", depth: 1 }),
    L("tot:otherIncome", "total", 400_000),
    L("blk:expenses", "block", 0),
    L("a:900-0010", "row", 2_000_000, { code: "900-0010", depth: 1 }),
    L("tot:expenses", "total", 2_000_000),
    L("net:net", "net", 3_400_000),
  ];
  const lines = rentalSplitLines(SPLIT, LEDGER);
  const row = (id: string) => lines.find((l) => l.id === id)!;

  it("puts each contract type's income, cost and gross profit in its own column", () => {
    expect(row("split:income").cells).toMatchObject({ ps: { amountSen: 10_000_000 }, lt: { amountSen: 8_000_000 }, lm: { amountSen: 900_000 }, r2r: { amountSen: 0 }, total: { amountSen: 18_900_000 } });
    expect(row("split:cost").cells.ps).toBeUndefined();
    expect(row("split:cost").cells.lm).toBeUndefined();
    expect(row("split:cost").cells).toMatchObject({ lt: { amountSen: 7_880_000 }, r2r: { amountSen: 1_500_000 }, total: { amountSen: 9_380_000 } });
    const gross = row("net:gross").cells;
    expect(gross.ps).toEqual({ amountSen: 10_000_000, pct: 100 });
    expect(gross.lt).toEqual({ amountSen: 120_000, pct: 1.5 });
    expect(gross.r2r).toEqual({ amountSen: -1_500_000, pct: null });
    expect(gross.total).toEqual({ amountSen: 9_520_000, pct: 50.4 });
  });

  it("keeps the ledger's lines below Gross profit in Total rental, and Net profit follows the split", () => {
    expect(lines.map((l) => l.id).slice(5)).toEqual(["blk:otherIncome", "a:520-0010", "tot:otherIncome", "blk:expenses", "a:900-0010", "tot:expenses", "net:net"]);
    expect(row("a:520-0010").cells).toEqual({ total: { amountSen: 400_000, pct: null } });
    expect(row("net:net").cells.total!.amountSen).toBe(9_520_000 + 400_000 - 2_000_000);
    expect(row("tot:tradingIncome")).toBeUndefined();
    expect(splitTilesOf(lines)).toEqual({ grossProfitSen: 9_520_000, incomeSen: 18_900_000, costSen: 9_380_000, marginPct: 50.4 });
  });

  it("adds months together and names the period on Total rental", () => {
    expect(addSplits([SPLIT, SPLIT]).lt).toEqual({ income: 16_000_000, cost: 15_760_000, units: 60 });
    expect(splitColumns("Sep–Nov 2026").map((c) => c.label)).toEqual(["PS", "LT", "LM", "R2R", "Total rental"]);
    expect(splitColumns("Sep–Nov 2026")[4]).toMatchObject({ sub: "Sep–Nov 2026", cumulative: true });
  });
});

describe("Rental and the ledger (finance, 21 Dec 2026)", () => {
  // A month in round figures. The ledger's 550-0060 holds 900.00: 100.00 of an LT unit's rent, 50.00 of an R2R unit with
  // no rent to rent contract, 250.00 of R2R rent the Unit report has from the contract, and 500.00 of listing management.
  const SPLIT: RentalSplit = {
    ps: { income: 300_000, units: 4 }, lt: { income: 200_000, cost: 150_000, units: 3 }, r2r: { income: 25_000, cost: 20_000, units: 1 },
    cleaning: 12_000, rent: { lt: 10_000, r2r: 5_000, counted: 25_000 },
  };
  const L = (id: string, kind: FlatLine["kind"], amountSen: number, code?: string): FlatLine =>
    ({ id, label: id, kind, depth: kind === "row" ? 2 : kind === "category" ? 1 : 0, amountSen, pct: null, ...(code ? { code } : {}) });
  const LEDGER: FlatLine[] = [
    L("blk:tradingIncome", "block", 0), L("a:550-0060", "row", 90_000, "550-0060"), L("a:550-0010", "row", 800_000, "550-0010"), L("tot:tradingIncome", "total", 890_000),
    L("blk:costOfSales", "block", 0), L("c:cost", "category", 640_000, "650-0000"),
    L("a:650-0010", "row", 40_000, "650-0010"), L("a:650-0080", "row", 30_000, "650-0080"), L("a:651-0000", "row", 565_000, "651-0000"), L("a:653-0000", "row", 5_000, "653-0000"),
    L("tot:costOfSales", "total", 640_000), L("net:gross", "net", 250_000),
    L("blk:expenses", "block", 0), L("a:900-0010", "row", 70_000, "900-0010"), L("tot:expenses", "total", 70_000), L("net:net", "net", 180_000),
  ];
  const lines = rentalSplitLines(SPLIT, LEDGER);
  const at = (id: string) => lines.find((l) => l.id === id)!.cells;

  it("counts a tenant's rent once: LM is 550-0060 less the rent of LT and R2R units", () => {
    expect(at("split:income")).toMatchObject({ lt: { amountSen: 210_000 }, r2r: { amountSen: 30_000 }, lm: { amountSen: 50_000 }, total: { amountSen: 590_000 } });
    expect(at("net:gross")).toMatchObject({ lt: { amountSen: 60_000 }, r2r: { amountSen: 10_000 }, lm: { amountSen: 50_000 }, total: { amountSen: 420_000 } });
    expect(at("net:net").total!.amountSen).toBe(350_000);
  });

  it("adds the months' rent and cleaning too", () => {
    expect(addSplits([SPLIT, SPLIT])).toMatchObject({ cleaning: 24_000, rent: { lt: 20_000, r2r: 10_000, counted: 50_000 } });
  });

  it("walks from the page's net profit to the ledger's, line by line", () => {
    const rows = ledgerComparison(SPLIT, lines, LEDGER);
    expect(rows.map((r) => [r.id, r.cells.total!.amountSen])).toEqual([
      ["cmp:page", 350_000], ["cmp:left", -35_000], ["cmp:a:650-0080", -30_000], ["cmp:a:653-0000", -5_000],
      ["cmp:cleaning", 12_000], ["cmp:other", 180_000 - (350_000 - 35_000 + 12_000)], ["cmp:ledger", 180_000],
    ]);
    expect(rows.filter((r) => r.depth === 1).reduce((n, r) => n + r.cells.total!.amountSen, 0)).toBe(180_000 - 350_000);
  });

  it("leaves nothing out when the ledger has no other cost of sales", () => {
    const rows = ledgerComparison(SPLIT, lines, LEDGER.filter((l) => l.code !== "650-0080" && l.code !== "653-0000"));
    expect(rows.map((r) => r.id)).toEqual(["cmp:page", "cmp:left", "cmp:cleaning", "cmp:other", "cmp:ledger"]);
    expect(Object.is(rows[1]!.cells.total!.amountSen, 0)).toBe(true);
  });

  it("shows on paper what the page shows: a % on the profits alone, a dash where a contract type has no figure", () => {
    const [cost, gross, wages] = ["split:cost", "net:gross", "a:900-0010"].map((id) => lines.find((l) => l.id === id)!);
    expect(cellOf(cost!, "ps")).toEqual({ amountSen: null, text: "–", pct: null });
    expect(cellOf(gross!, "total")).toEqual({ amountSen: 420_000, text: "", pct: 71.2 });
    expect(cellOf(wages!, "ps")).toEqual({ amountSen: null, text: "", pct: null });
    const t = statementSheet(splitColumns("Nov 2026"), [lines[0]!, cost!, gross!, wages!]);
    expect(t.columns.map((c) => c.label)).toEqual(["PS", "%", "LT", "%", "LM", "%", "R2R", "%", "Total rental", "%"]);
    expect(t.rows.map((r) => r.cells)).toEqual([
      [],
      ["–", "", 150_000, "", "–", "", 20_000, "", 170_000, ""],
      [300_000, 100, 60_000, 28.6, 50_000, 100, 10_000, 33.3, 420_000, 71.2],
      ["", "", "", "", "", "", "", "", 70_000, ""],
    ]);
  });

  it("leaves a month blank where the statement has no such line", () => {
    const merged = mergeColumns([{ key: "2026-11", lines: [line("a:1", 500)] }, { key: "2026-10", lines: [line("a:2", 700)] }]);
    const t = statementSheet(periodColumns("2026-11", 2).slice(1), merged);
    expect(t.rows.map((r) => r.cells)).toEqual([["", "", 700, ""], [500, "", "", ""]]);
  });

  it("prints a small table beside the statement as amounts alone", () => {
    const t = sideSheet("Compared with the ledger", [COMPARISON_COLUMN], ledgerComparison(SPLIT, lines, LEDGER));
    expect(t).toMatchObject({ side: true, title: "Compared with the ledger", columns: [{ label: "Total rental", kind: "amount" }] });
    expect(t.rows[0]).toMatchObject({ kind: "net", label: "Net profit on this page", cells: [350_000] });
  });
});
