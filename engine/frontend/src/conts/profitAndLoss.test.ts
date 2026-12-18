import { describe, expect, it } from "vitest";
import { lessLines, periodColumns, planFor, queryString, teamOf, tilesOf, viewOf } from "./profitAndLoss";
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
