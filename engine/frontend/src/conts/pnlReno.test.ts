import { describe, expect, it } from "vitest";
import { mergeColumns, type FlatLine, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import {
  actualComparison, actualLines, amountOf, brandColumns, countedOf, ordersSheets, performanceChecks, renoStatement, sharesAt,
  type CostShareSet, type RenoOrder, type RenoPerformanceAnswer, type SignedOrders,
} from "./pnlReno";
import { linesAtLevel, periodColumns, statementSheet, tilesOf } from "./profitAndLossData";

// Renovation's Performance (owner, 29 Dec 2026): the orders signed and what they are expected to cost, over the ledger's
// own costs and expenses. A month in round figures, in sen.
const order = (docNo: string, over: Partial<RenoOrder> = {}): RenoOrder =>
  ({ docNo, name: `Unit of ${docNo}`, brand: "dreamcrafter", orderDate: "2026-11-05", signedOn: null, salesSen: 0, why: null, ...over });
const SIGNED: SignedOrders = {
  kinds: [
    { kind: "package", salesSen: 100_000, costSen: 60_000, ratesBp: [6_000] },
    { kind: "fixture", salesSen: 40_000, costSen: 12_000, ratesBp: [3_000] },
    { kind: "carpentry", salesSen: 50_000, costSen: 25_000, ratesBp: [5_000] },
    { kind: "fee", salesSen: 20_000, costSen: 0, ratesBp: [0] },
  ],
  discountSen: -5_000,
};
const ANSWER: RenoPerformanceAnswer = {
  ...SIGNED,
  startMonth: "2026-11",
  months: [{ month: "2026-11", ...SIGNED }],
  orders: [
    order("SO-1", { brand: "theconts", salesSen: 100_000 }), order("SO-2", { salesSen: 65_000 }), order("SO-3", { salesSen: 40_000, signedOn: "2026-11-20" }),
    order("SO-4", { salesSen: 90_000, why: "autocount" }),
  ],
  unsorted: [], rates: [],
};
const row = (depth: number, code: string, amountSen: number): FlatLine => ({ id: `acc:${code}`, label: `${code} · X`, kind: "row", depth, amountSen, pct: null, code });
const heading = (depth: number, code: string, amountSen: number): FlatLine => ({ ...row(depth, code, amountSen), label: `HEADING ${code}`, kind: "category", code: undefined });
const fixed = (id: string, kind: FlatLine["kind"], amountSen = 0): FlatLine => ({ id, label: id, kind, depth: 0, amountSen, pct: null });
/* The department: two brands' costs of the projects, their salaries, another cost, the suppliers' discounts and the stock. */
const SUPPLY: FlatLine[] = [
  fixed("blk:tradingIncome", "block"), row(1, "501-0010", 30_000), fixed("tot:tradingIncome", "total", 30_000),
  fixed("blk:costOfSales", "block"),
  heading(1, "620-0000", 27_000),
  heading(2, "601-0000", 8_000), row(3, "601-0010", 8_000), heading(2, "602-0000", 9_000), row(3, "602-0010", 9_000),
  heading(2, "606-0000", 10_000), row(3, "606-0010", 4_000), row(3, "606-0020", 6_000),
  row(1, "655-0000", 500), row(1, "690-0020", -1_000), row(1, "600-0000", 2_000), row(1, "699-0000", -3_000),
  fixed("tot:costOfSales", "total", 25_500), fixed("net:gross", "net", 4_500),
  fixed("blk:otherIncome", "block"), row(1, "800-0010", 700), fixed("tot:otherIncome", "total", 700),
  fixed("blk:expenses", "block"), row(1, "900-0010", 3_000), fixed("tot:expenses", "total", 3_000),
  fixed("net:net", "net", 2_200),
];
/* The Conts' own part. The stock is not in it: it is with the lines of no team. */
const THE_CONTS: FlatLine[] = [
  fixed("blk:tradingIncome", "block"), row(1, "501-0010", 10_000), fixed("tot:tradingIncome", "total", 10_000),
  fixed("blk:costOfSales", "block"),
  heading(1, "620-0000", 6_000), heading(2, "602-0000", 2_000), row(3, "602-0010", 2_000), heading(2, "606-0000", 4_000), row(3, "606-0010", 4_000),
  fixed("tot:costOfSales", "total", 6_000), fixed("net:gross", "net", 4_000),
  fixed("blk:otherIncome", "block"), fixed("tot:otherIncome", "total", 0),
  fixed("blk:expenses", "block"), row(1, "900-0010", 1_000), fixed("tot:expenses", "total", 1_000),
  fixed("net:net", "net", 3_000),
];
const NOV = "2026-11";
/** A month's statement. */
const statementOf = (signed: SignedOrders, theConts = THE_CONTS) => renoStatement([{ key: NOV, signed, supply: SUPPLY, theConts }]);
const { lines, whole } = statementOf(SIGNED);
const columnsOf = (period: string) => [`${period}:theconts`, `${period}:dreamcrafter`, period];
const amounts = (id: string, from: readonly MonthlyLine[] = lines, period = NOV) => columnsOf(period).map((k) => from.find((l) => l.id === id)?.cells[k]?.amountSen);

describe("Renovation's Performance", () => {
  it("is the orders signed less their expected cost, then the other costs and the expenses as the ledger has them", () => {
    expect(linesAtLevel(lines, 1).map((l) => [l.label, ...amounts(l.id)])).toEqual([
      ["Trading income", 0, 0, 0],
      ["Orders signed", 100_000, 105_000, 205_000],
      ["Total income", 100_000, 105_000, 205_000],
      ["Cost of sales", 0, 0, 0],
      ["Expected cost of these orders", 60_000, 37_000, 97_000],
      ["Other cost of sales, as booked", 4_000, 6_500, 10_500],
      ["Total cost of sales", 64_000, 43_500, 107_500],
      ["Gross profit", 36_000, 61_500, 97_500],
      ["blk:otherIncome", 0, 0, 0],
      ["800-0010 · X", undefined, 700, 700],
      ["tot:otherIncome", 0, 700, 700],
      ["blk:expenses", 0, 0, 0],
      ["900-0010 · X", 1_000, 2_000, 3_000],
      ["tot:expenses", 1_000, 2_000, 3_000],
      ["Net profit", 35_000, 60_200, 95_200],
    ]);
    expect(tilesOf(whole)).toEqual({ profitSen: 97_500, incomeSen: 205_000, costSen: 107_500, marginPct: 47.6 });
  });

  it("goes by kind of work, each at its percentage; a discount lowers the orders and not their cost", () => {
    expect(linesAtLevel(lines, 2).filter((l) => l.id.startsWith("perf:") && l.depth === 2).map((l) => [l.label, l.cells[NOV]?.amountSen])).toEqual([
      ["Packages", 100_000], ["Fixture", 40_000], ["Carpentry", 50_000], ["Project management fee and others", 20_000], ["Discount", -5_000],
      ["Packages, at 60%", 60_000], ["Fixture, at 30%", 12_000], ["Carpentry, at 50%", 25_000], ["Project management fee and others, at 0%", 0],
    ]);
    const two = statementOf({ kinds: [{ kind: "carpentry", salesSen: 50_000, costSen: 26_000, ratesBp: [5_000, 5_525] }], discountSen: 0 });
    expect(two.lines.find((l) => l.id === "perf:cost:carpentry")!.label).toBe("Carpentry, at 50% and 55.25%");
  });

  it("leaves out what the expected cost stands in for: the projects' costs, the suppliers' discounts and the stock", () => {
    const codes = lines.flatMap((l) => (l.kind === "row" && l.code ? [l.code] : []));
    expect(codes).toEqual(["606-0010", "606-0020", "655-0000", "800-0010", "900-0010"]);
    // The salaries keep the chart's headings, one step in, at what is left under them.
    const salaries = lines.filter((l) => l.label.startsWith("HEADING"));
    expect(salaries.map((l) => [l.label, l.depth, ...amounts(l.id)])).toEqual([["HEADING 620-0000", 2, 4_000, 6_000, 10_000], ["HEADING 606-0000", 3, 4_000, 6_000, 10_000]]);
  });

  it("gives each brand its side of an account the two cancel out on, which the department's own P&L leaves out", () => {
    const theirs = [...THE_CONTS];
    theirs.splice(theirs.findIndex((l) => l.code === "606-0010") + 1, 0, row(3, "606-0030", 700));
    const own = theirs.map((l) => (["tot:costOfSales", "acc:606-0000", "acc:620-0000"].includes(l.id) ? { ...l, amountSen: l.amountSen + 700 } : l.kind === "net" ? { ...l, amountSen: l.amountSen - 700 } : l));
    const { lines: out } = statementOf(SIGNED, own);
    expect(amounts("costOfSales:row:acc:606-0030", out)).toEqual([700, -700, 0]);
    expect(amounts("tot:costOfSales", out)).toEqual([64_700, 42_800, 107_500]);
    expect(amounts("net:net", out)).toEqual([34_300, 60_900, 95_200]);
  });

  it("prints each figure's % of its own column's income, and a dash where a brand has no such kind of work", () => {
    const sheet = statementSheet(brandColumns(periodColumns(NOV, 1)), linesAtLevel(lines, 5));
    const cells = (label: string) => sheet.rows.find((r) => r.label === label)!.cells;
    expect(cells("Packages")).toEqual([100_000, 100, "–", "", 100_000, 48.8]);
    expect(cells("Fixture")).toEqual(["–", "", 40_000, 38.1, 40_000, 19.5]);
    expect(cells("900-0010 · X")).toEqual([1_000, 1, 2_000, 1.9, 3_000, 1.5]);
    expect(cells("Net profit")).toEqual([35_000, 35, 60_200, 57.3, 95_200, 46.4]);
  });

  it("with no order signed, still has the period's costs and expenses, and no margin", () => {
    const nothing = statementOf({ kinds: [], discountSen: 0 });
    expect(nothing.lines.find((l) => l.id === "net:net")!.cells[NOV]).toEqual({ amountSen: -12_800, pct: null });
    expect(tilesOf(nothing.whole)).toEqual({ profitSen: -10_500, incomeSen: 0, costSen: 10_500, marginPct: null });
  });
});

describe("the brands in several months", () => {
  const several = periodColumns("2026-12", 2);

  it("have three columns in the period and in each month, under its name; a month alone says what each brand sells", () => {
    expect(brandColumns(several).map((c) => [c.headerGroup, c.label, c.sub])).toEqual(["Total Nov–Dec 2026", "Dec 2026", "Nov 2026"].flatMap((name) =>
      ["The Conts", "Dream Crafter", "Total renovation"].map((label) => [name, label, undefined])));
    expect(brandColumns(several).map((c) => c.key)).toEqual(several.flatMap((c) => columnsOf(c.key)));
    expect(brandColumns(periodColumns(NOV, 1)).map((c) => [c.headerGroup, c.label, c.sub])).toEqual([[undefined, "The Conts", "Whole packages"], [undefined, "Dream Crafter", "By kind of work"], [undefined, "Total renovation", "Nov 2026"]]);
  });

  it("each have their own orders over their own ledger, and the first of them is the page's", () => {
    const december: SignedOrders = { kinds: [{ kind: "furniture", salesSen: 10_000, costSen: 4_000, ratesBp: [4_000] }], discountSen: 0 };
    const [ledger, nothingBooked] = [{ supply: SUPPLY, theConts: THE_CONTS }, { supply: SUPPLY.map((l) => ({ ...l, amountSen: 0 })), theConts: THE_CONTS.map((l) => ({ ...l, amountSen: 0 })) }];
    const both: SignedOrders = { kinds: [...SIGNED.kinds.slice(0, 3), ...december.kinds, SIGNED.kinds[3]!], discountSen: SIGNED.discountSen };
    const out = renoStatement([{ key: "cumulative", signed: both, ...ledger }, { key: "2026-12", signed: december, ...nothingBooked }, { key: NOV, signed: SIGNED, ...ledger }]);
    const of = (id: string) => ["cumulative", "2026-12", NOV].map((period) => amounts(id, out.lines, period));
    expect(of("perf:sales")).toEqual([[100_000, 115_000, 215_000], [0, 10_000, 10_000], [100_000, 105_000, 205_000]]);
    expect(of("perf:sales:furniture")).toEqual([[undefined, 10_000, 10_000], [undefined, 10_000, 10_000], [undefined, undefined, undefined]]);
    expect(of("net:net")).toEqual([[35_000, 66_200, 101_200], [0, 6_000, 6_000], [35_000, 60_200, 95_200]]);
    expect(out.lines.find((l) => l.id === "net:net")!.cells).toMatchObject({ "2026-12:theconts": { pct: null }, "2026-12:dreamcrafter": { pct: 60 }, [NOV]: { pct: 46.4 } });
    // The kinds of work keep their order, whichever month has them.
    expect(out.lines.filter((l) => l.id.startsWith("perf:sales:")).map((l) => l.label)).toEqual(["Packages", "Fixture", "Carpentry", "Furniture and fittings", "Project management fee and others", "Discount"]);
    expect(tilesOf(out.whole)).toMatchObject({ incomeSen: 215_000 });
  });
});

describe("Renovation's Actual", () => {
  const actual = (theConts: FlatLine[]) => mergeColumns(actualLines({ key: NOV, supply: SUPPLY, theConts }));
  const cellsOf = (id: string, from: readonly MonthlyLine[]) => columnsOf(NOV).map((k) => { const c = from.find((l) => l.id === id)?.cells[k]; return c ? [c.amountSen, c.pct] : null; });

  it("is the ledger's own statement with each brand's part of it: what is not The Conts' is Dream Crafter's, the stock too", () => {
    const own = actual(THE_CONTS);
    expect(own.map((l) => l.id)).toEqual(SUPPLY.map((l) => l.id));
    expect(own.map((l) => l.cells[NOV]!.amountSen)).toEqual(SUPPLY.map((l) => l.amountSen));
    expect(cellsOf("tot:tradingIncome", own)).toEqual([[10_000, 100], [20_000, 100], [30_000, 100]]);
    expect(cellsOf("acc:602-0010", own)).toEqual([[2_000, 20], [7_000, 35], [9_000, 30]]);
    // An account one brand alone has is not the other's at 0.00.
    expect([cellsOf("acc:606-0010", own), cellsOf("acc:699-0000", own)]).toEqual([[[4_000, 40], null, [4_000, 13.3]], [null, [-3_000, -15], [-3_000, -10]]]);
    expect(cellsOf("net:gross", own)).toEqual([[4_000, 40], [500, 2.5], [4_500, 15]]);
    expect(cellsOf("net:net", own)).toEqual([[3_000, 30], [-800, -4], [2_200, 7.3]]);
  });

  it("has an account the two brands cancel out on, at nothing in the whole", () => {
    const theirs = [...THE_CONTS];
    theirs.splice(theirs.findIndex((l) => l.code === "606-0010") + 1, 0, row(3, "606-0030", 700));
    expect(cellsOf("acc:606-0030", actual(theirs)).map((c) => c?.[0])).toEqual([700, -700, 0]);
  });
});

describe("Performance compared with Actual", () => {
  it("goes from one net profit to the other by the income and the cost of the projects", () => {
    const steps = actualComparison(whole, SUPPLY).map((l) => [l.label, l.depth, l.cells.total!.amountSen] as const);
    expect(steps).toEqual([
      ["Net profit on this page", 0, 95_200],
      ["Income", 1, -175_000], ["Orders signed", 2, -205_000], ["Invoiced, in the ledger", 2, 30_000],
      ["Cost of the projects", 1, 82_000], ["Expected, of the orders signed", 2, 97_000], ["Booked, with stock and supplier discounts", 2, -15_000],
      ["Net profit on Actual", 0, 2_200],
    ]);
    const [here, , , , , , , actual] = steps.map(([, , sen]) => sen);
    expect(here! + steps.filter(([, depth]) => depth === 1).reduce((n, [, , sen]) => n + sen, 0)).toBe(actual);
  });
});

describe("the orders", () => {
  it("add up to the statement, by brand", () => {
    const counted = countedOf(ANSWER);
    expect([amountOf(counted, "theconts"), amountOf(counted, "dreamcrafter"), amountOf(counted)]).toEqual(amounts("perf:sales"));
  });

  it("print with the day they count on and an amount under their brand; the ones not counted apart, with why", () => {
    const [counted, left] = ordersSheets(ANSWER);
    expect(counted!.columns.map((c) => c.label)).toEqual(["The Conts", "Dream Crafter"]);
    expect(counted!.rows.map((r) => [r.label, ...r.cells])).toEqual([
      ["05/11/2026 · SO-1 · Unit of SO-1", 100_000, ""], ["05/11/2026 · SO-2 · Unit of SO-2", "", 65_000], ["20/11/2026 · SO-3 · Unit of SO-3", "", 40_000],
      ["3 orders", 100_000, 105_000],
    ]);
    expect(left!.rows.map((r) => [r.label, ...r.cells])).toEqual([["05/11/2026 · SO-4 · Unit of SO-4 · Already in AutoCount", 90_000]]);
    expect(ordersSheets({ ...ANSWER, orders: countedOf(ANSWER) })).toHaveLength(1);
  });
});

describe("what finance should check", () => {
  it("names the ordinary orders, the orders with no amount and the products of no kind, and nothing else", () => {
    expect(performanceChecks(ANSWER)).toEqual([]);
    expect(performanceChecks({
      ...ANSWER,
      orders: [...ANSWER.orders, order("SO-5", { brand: null, why: "not_contract", salesSen: 7_000 }), order("SO-6"), order("SO-7")],
      unsorted: ["AB-1", "AB-2"],
    })).toEqual([
      "1 order on a project is not a renovation contract yet, so not counted: SO-5.",
      "2 orders signed have no amount: SO-6, SO-7.",
      "No income account says what kind of work these products are, so they are with the fee and others: AB-1, AB-2.",
    ]);
  });
});

describe("the percentages of a month", () => {
  it("are the newest set up to it, and nothing before the first", () => {
    const set = (fromMonth: string, bp: number): CostShareSet => ({ fromMonth, package: bp, fixture: bp, carpentry: bp, furniture: bp, setup: bp, fee: bp, setBy: null, setAt: null });
    const rates = [set("2027-01", 7_000), set("2026-11", 6_000)];
    expect(["2026-10", "2026-11", "2026-12", "2027-01", "2027-03"].map((m) => sharesAt(rates, m).carpentry)).toEqual([0, 6_000, 6_000, 7_000, 7_000]);
  });
});
