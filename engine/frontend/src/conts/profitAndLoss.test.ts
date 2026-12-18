import { describe, expect, it } from "vitest";
import { addSplits, lessLines, periodColumns, planFor, queryString, rentalSplitLines, splitColumns, splitTilesOf, teamOf, tilesOf, viewOf, type RentalSplit } from "./profitAndLoss";
import type { SubDepartment } from "./subDepartmentQueries";
import type { FlatLine } from "../vendor/scm/lib/report-monthly";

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

const line = (id: string, amountSen: number, kind: FlatLine["kind"] = "row"): FlatLine => ({ id, label: id, kind, depth: kind === "row" ? 1 : 0, amountSen, pct: null });

describe("a P&L less others", () => {
  it("takes each line from its own, keeps the order and works the % on what is left", () => {
    const rental = [line("blk:tradingIncome", 0, "block"), line("a:550", 10_000), line("a:570", 2_000), line("tot:tradingIncome", 12_000, "total"), line("net:gross", 9_000, "net")];
    const cleaning = [line("a:570", 2_000), line("tot:tradingIncome", 2_000, "total"), line("net:gross", 500, "net")];
    const left = lessLines(rental, [cleaning]);
    expect(left.map((l) => [l.id, l.amountSen, l.pct])).toEqual([
      ["blk:tradingIncome", 0, null], ["a:550", 10_000, 100], ["a:570", 0, 0], ["tot:tradingIncome", 10_000, 100], ["net:gross", 8_500, 85],
    ]);
  });

  it("leaves a P&L with nothing taken as it is", () => {
    const own = [line("a:1", 5)];
    expect(lessLines(own, [])).toBe(own);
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

  it("gives the four figures on top", () => {
    expect(tilesOf([line("tot:tradingIncome", 20_000, "total"), line("tot:costOfSales", 5_000, "total"), line("net:gross", 15_000, "net")]))
      .toEqual({ grossProfitSen: 15_000, incomeSen: 20_000, costSen: 5_000, marginPct: 75 });
    expect(tilesOf([]).marginPct).toBeNull();
  });
});

describe("Rental by contract type (finance, 18 Dec 2026)", () => {
  // Nov 2026 as the P&L design has it: PS 113,720.55; LT 99,265.26 less 98,126.39; R2R 0 less 16,142.75; LM from 550-0060.
  const SPLIT: RentalSplit = { ps: { income: 11372055, units: 40 }, lt: { income: 9926526, cost: 9812639, units: 30 }, r2r: { income: 0, cost: 1614275, units: 3 } };
  const L = (id: string, kind: FlatLine["kind"], amountSen: number, extra: Partial<FlatLine> = {}): FlatLine => ({ id, label: id, kind, depth: 0, amountSen, pct: null, ...extra });
  // The ledger's Rental P&L for the month: 550-0060 917,988 sen; gross 50,000.00; other income 4,180.00; expenses 22,620.00.
  const LEDGER: FlatLine[] = [
    L("blk:tradingIncome", "block", 0),
    L("a:550-0060", "row", 917988, { code: "550-0060", depth: 1 }),
    L("tot:tradingIncome", "total", 6000000),
    L("net:gross", "net", 5000000),
    L("blk:otherIncome", "block", 0),
    L("a:520-0010", "row", 418000, { code: "520-0010", depth: 1 }),
    L("tot:otherIncome", "total", 418000),
    L("blk:expenses", "block", 0),
    L("a:900-0010", "row", 2262000, { code: "900-0010", depth: 1 }),
    L("tot:expenses", "total", 2262000),
    L("net:net", "net", 5000000 + 418000 - 2262000),
  ];
  const lines = rentalSplitLines(SPLIT, LEDGER);
  const row = (id: string) => lines.find((l) => l.id === id)!;

  it("puts each contract type's income, cost and gross profit in its own column", () => {
    expect(row("split:income").cells).toMatchObject({ ps: { amountSen: 11372055 }, lt: { amountSen: 9926526 }, lm: { amountSen: 917988 }, r2r: { amountSen: 0 }, total: { amountSen: 22216569 } });
    expect(row("split:cost").cells.ps).toBeUndefined();
    expect(row("split:cost").cells.lm).toBeUndefined();
    expect(row("split:cost").cells).toMatchObject({ lt: { amountSen: 9812639 }, r2r: { amountSen: 1614275 }, total: { amountSen: 11426914 } });
    const gross = row("net:gross").cells;
    expect(gross.ps).toEqual({ amountSen: 11372055, pct: 100 });
    expect(gross.lt).toEqual({ amountSen: 113887, pct: 1.1 });
    expect(gross.r2r).toEqual({ amountSen: -1614275, pct: null });
    expect(gross.total).toEqual({ amountSen: 10789655, pct: 48.6 });
  });

  it("keeps the ledger's lines below Gross profit in Total rental, and Net profit follows the split", () => {
    expect(lines.map((l) => l.id).slice(5)).toEqual(["blk:otherIncome", "a:520-0010", "tot:otherIncome", "blk:expenses", "a:900-0010", "tot:expenses", "net:net"]);
    expect(row("a:520-0010").cells).toEqual({ total: { amountSen: 418000, pct: null } });
    expect(row("net:net").cells.total!.amountSen).toBe(10789655 + 418000 - 2262000);
    expect(row("tot:tradingIncome")).toBeUndefined();
    expect(splitTilesOf(lines)).toEqual({ grossProfitSen: 10789655, incomeSen: 22216569, costSen: 11426914, marginPct: 48.6 });
  });

  it("adds months together and names the period on Total rental", () => {
    expect(addSplits([SPLIT, SPLIT]).lt).toEqual({ income: 19853052, cost: 19625278, units: 60 });
    expect(splitColumns("Sep–Nov 2026").map((c) => c.label)).toEqual(["PS", "LT", "LM", "R2R", "Total rental"]);
    expect(splitColumns("Sep–Nov 2026")[4]).toMatchObject({ sub: "Sep–Nov 2026", cumulative: true });
  });
});
