import { describe, expect, it } from "vitest";
import { pnlLines, type FlatLine, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import {
  COMPARISON_COLUMN, addSplits, ledgerComparison, recordsLines, recordsNotes, splitColumns, splitTilesOf, typeLines, typeNotes,
  type ColumnFigures, type RentalLedger, type RentalSplit,
} from "./pnlRental";
import { cellOf, sideSheet, statementSheet } from "./profitAndLossData";

// Rental by contract type, from the records and from the ledger (finance, 18 Dec 2026; chew, 22 Dec 2026). A month in
// round figures, in sen.
const nothing: ColumnFigures = { income: 0, cleaning: 0, utilities: 0, additional: 0, misc: 0, ownerBase: 0, topUp: 0, rentBack: 0, late: 0 };
const SPLIT: RentalSplit = {
  columns: {
    ps: { ...nothing, income: 1_000_000, cleaning: 100_000, utilities: 60_000, additional: 30_000, misc: 5_000, ownerBase: 600_000, topUp: 20_000 },
    lt: { ...nothing, income: 300_000, cleaning: 40_000, utilities: 25_000, misc: 1_000, ownerBase: 280_000, rentBack: 22_000, late: -3_000 },
    lm: { ...nothing, income: 50_000, ownerBase: 45_000 },
    r2r: { ...nothing, income: 180_000, utilities: 10_000, ownerBase: 165_000 },
  },
  leftOut: { own: 2, none: 1 },
  cleaning: { internalSen: 110_000, cleans: 30, noCost: 2 },
  repairsSen: 12_000, jobsSen: 4_000,
  // One on an account of the department's, one the period has no line for, one on an account of the units'.
  paidBack: [{ code: "650-0020", name: "ELECTRICITY", amountSen: 800 }, { code: "650-0120", name: "UPKEEP", amountSen: 15_000 }, { code: "901-0001", name: "LICENCES", amountSen: 2_500 }],
  booked: [],
  o2Left: { chargesSen: 1_000, creditsSen: 300 },
};
const L = (kind: FlatLine["kind"], depth: number, code: string, amountSen: number): FlatLine => ({ id: `acc:${code}`, label: `${code} · X`, kind, depth, amountSen, pct: null, code });
const fixed = (id: string, kind: FlatLine["kind"], amountSen = 0): FlatLine => ({ id, label: id, kind, depth: 0, amountSen, pct: null });
/* The ledger's Rental P&L for the month: the units' accounts, and the department's own among them. */
const LEDGER: FlatLine[] = [
  fixed("blk:tradingIncome", "block"),
  L("category", 1, "550-0000", 1_423_000), L("row", 2, "550-0010", 1_400_000), L("row", 2, "550-0060", 20_000), L("row", 2, "550-0090", 3_000),
  L("row", 1, "570-0000", 2_000),
  fixed("tot:tradingIncome", "total", 1_425_000),
  fixed("blk:costOfSales", "block"),
  L("category", 1, "630-0000", 1_135_500),
  L("category", 2, "640-0000", 8_000), L("row", 3, "640-0010", 8_000),
  L("category", 2, "650-0000", 127_500), L("row", 3, "650-0010", 30_000), L("row", 3, "650-0020", 70_000), L("row", 3, "650-0040", 1_500), L("row", 3, "650-0120", 26_000),
  L("row", 2, "651-0000", 900_000), L("row", 2, "652-0000", 100_000),
  fixed("tot:costOfSales", "total", 1_135_500), fixed("net:gross", "net", 289_500),
  fixed("blk:otherIncome", "block"), L("row", 1, "800-0010", 4_000), L("row", 1, "800-0090", -6_000), fixed("tot:otherIncome", "total", -2_000),
  fixed("blk:expenses", "block"), L("row", 1, "900-0010", 5_000), L("row", 1, "900-0020", 0), fixed("tot:expenses", "total", 5_000),
  fixed("net:net", "net", 282_500),
];
const EMPTY: FlatLine[] = ["tradingIncome", "costOfSales", "otherIncome", "expenses"].flatMap((b) => [fixed(`blk:${b}`, "block"), fixed(`tot:${b}`, "total")]).concat(fixed("net:net", "net"));

const lines = recordsLines(SPLIT, LEDGER);
const row = (id: string, from: MonthlyLine[] = lines): MonthlyLine => from.find((l) => l.id === id)!;
const amounts = (id: string, from: MonthlyLine[] = lines) => ["ps", "lt", "lm", "r2r", "total"].map((k) => row(id, from).cells[k]?.amountSen);
const inTotal = (l: MonthlyLine) => l.cells.total?.amountSen;
const between = (from: string, to: string) => lines.slice(lines.findIndex((l) => l.id === from) + 1, lines.findIndex((l) => l.id === to));

describe("Rental from the records", () => {
  it("goes from the income to Operator income in every column, as the Unit report does", () => {
    expect(lines.slice(0, 14).map((l) => l.label)).toEqual([
      "Income", "Deductions", "Cleaning", "Utilities", "Additional deductions", "Misc", "Net income",
      "Owners' part", "Share or rent (O1, LT / GRR)", "Yearly GRR top-up", "Rent taken back from an owner (O2)", "Total owners' part", "Late changes to earlier months", "Operator income",
    ]);
    expect(amounts("split:income")).toEqual([1_000_000, 300_000, 50_000, 180_000, 1_530_000]);
    expect(amounts("split:cleaning")).toEqual([100_000, 40_000, 0, 0, 140_000]);
    expect(amounts("split:net")).toEqual([805_000, 234_000, 50_000, 170_000, 1_259_000]);
    expect(amounts("split:owners")).toEqual([620_000, 258_000, 45_000, 165_000, 1_088_000]);
    expect(amounts("net:operator")).toEqual([185_000, -27_000, 5_000, 5_000, 168_000]);
    expect(row("net:operator").cells).toMatchObject({ ps: { pct: 18.5 }, lt: { pct: -9 }, total: { pct: 11 } });
    expect(splitTilesOf(SPLIT)).toEqual({ profitSen: 168_000, incomeSen: 1_530_000, costSen: 1_362_000, marginPct: 11 });
  });

  it("shows a rent taken back on LT alone, and late changes, only when there are any", () => {
    expect(amounts("split:owners:back")).toEqual([undefined, -22_000, undefined, undefined, -22_000]);
    expect(cellOf(row("split:owners:back"), "ps")).toEqual({ amountSen: null, text: "–", pct: null });
    expect(amounts("split:late")).toEqual([0, -3_000, 0, 0, -3_000]);
    const plain = recordsLines({ ...SPLIT, columns: { ...SPLIT.columns, lt: { ...SPLIT.columns.lt, rentBack: 0, late: 0 } } }, LEDGER);
    expect(plain.map((l) => l.id)).not.toContain("split:owners:back");
    expect(plain.map((l) => l.id)).not.toContain("split:late");
  });

  it("goes on in Total rental with the department's own accounts: none the Unit report has the figures of", () => {
    expect(between("blk:otherIncome", "tot:otherIncome").map((l) => [l.code, l.depth, inTotal(l)])).toEqual([["550-0000", 1, 3_000], ["550-0090", 2, 3_000], ["570-0000", 1, 2_000], ["800-0010", 1, 4_000], ["800-0090", 1, -6_000]]);
    expect(inTotal(row("tot:otherIncome"))).toBe(3_000);
    // A heading is the sum of what is left under it, less what owners paid back; a payment with no line this month has its own.
    expect(between("blk:expenses", "tot:expenses").map((l) => [l.code, l.kind, inTotal(l)])).toEqual([
      ["630-0000", "category", 19_000], ["640-0000", "category", 8_000], ["640-0010", "row", 8_000], ["650-0000", "category", 11_000], ["650-0120", "row", 11_000],
      ["900-0010", "row", 5_000], ["901-0001", "row", -2_500],
    ]);
    expect(inTotal(row("tot:expenses"))).toBe(21_500);
    expect(lines.slice(lines.indexOf(row("net:operator")) + 1).every((l) => Object.keys(l.cells).every((k) => k === "total"))).toBe(true);
    expect(row("net:net").cells.total).toEqual({ amountSen: 168_000 + 3_000 - 21_500, pct: 9.8 });
    expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
  });

  it("says the same once the month's own entries are in the ledger: what they took off there is not taken off twice", () => {
    // The two charges are booked; so is a penalty an owner paid for us, which the ledger had no line for before.
    const paid: RentalSplit = { ...SPLIT, paidBack: [...SPLIT.paidBack, { code: "900-P006", name: "PENALTY", amountSen: -700 }] };
    const booked = [{ code: "650-0020", name: "ELECTRICITY", amountSen: 800 }, { code: "650-0120", name: "UPKEEP", amountSen: 15_000 }, { code: "900-P006", name: "PENALTY", amountSen: -700 }, { code: "901-0001", name: "LICENCES", amountSen: 2_500 }];
    const at = LEDGER.findIndex((l) => l.id === "tot:expenses");
    const ledger = [...LEDGER.slice(0, at), L("row", 1, "900-P006", 700), L("row", 1, "901-0001", -2_500), ...LEDGER.slice(at)]
      .map((l) => (l.code === "650-0120" ? { ...l, amountSen: 11_000 } : l.id === "net:net" ? { ...l, amountSen: 282_500 + 15_000 + 2_500 - 700 } : l));
    const [before, after] = [recordsLines(paid, LEDGER), recordsLines({ ...paid, booked }, ledger)];
    const own = (from: MonthlyLine[]) => from.filter((l) => l.code || l.id.startsWith("net:") || l.id.startsWith("tot:")).map((l) => [l.code ?? l.id, inTotal(l)]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(own(after)).toEqual(own(before));
    expect(own(after).filter(([code]) => code === "650-0120" || code === "900-P006" || code === "901-0001")).toEqual([["650-0120", 11_000], ["900-P006", 700], ["901-0001", -2_500]]);
    // A payment that was all paid back keeps its line, at nothing, on either side of the month's entry.
    const whole = { ...SPLIT, paidBack: [{ code: "650-0120", name: "UPKEEP", amountSen: 26_000 }] };
    const gone = LEDGER.filter((l) => l.code !== "650-0120");
    expect([recordsLines(whole, LEDGER), recordsLines({ ...whole, booked: whole.paidBack }, gone)].map((l) => l.filter((x) => x.code === "650-0120").map(inTotal))).toEqual([[0], [0]]);
  });

  it("adds back, after Net profit, what Rental keeps of the deductions", () => {
    expect(between("blk:kept", "net:after").map((l) => [l.label, l.kind, inTotal(l)])).toEqual([
      ["Cleaning", "category", 30_000], ["Charged to the units", "row", 140_000], ["Less the cleans' internal cost, which is Cleaning's income", "row", -110_000],
      ["Misc", "row", 6_000],
      ["Additional deductions", "category", 18_000], ["Charged to the units", "row", 30_000], ["Less contractors' repairs, which are Maintenance's income", "row", -12_000],
      ["Less Maintenance's jobs, at the department charge", "row", -4_000],
    ]);
    expect(row("net:after").cells.total).toEqual({ amountSen: 149_500 + 30_000 + 6_000 + 18_000 - 4_000, pct: 13 });
    // No team has a part of it: one line, no more.
    const none = recordsLines({ ...SPLIT, cleaning: { internalSen: 0, cleans: 0, noCost: 0 }, repairsSen: 0, jobsSen: 0 }, LEDGER);
    expect(none.filter((l) => l.id.startsWith("kept:")).map((l) => [l.id, l.kind, inTotal(l)])).toEqual([["kept:cleaning", "row", 140_000], ["kept:misc", "row", 6_000], ["kept:additional", "row", 30_000]]);
  });

  it("adds months together", () => {
    const two = addSplits([SPLIT, { ...SPLIT, leftOut: { own: 1, none: 3 }, paidBack: [{ code: "650-0120", name: "UPKEEP", amountSen: 1_000 }], booked: [{ code: "650-0120", name: "UPKEEP", amountSen: 900 }] }]);
    expect(two.columns.lt).toMatchObject({ income: 600_000, rentBack: 44_000, late: -6_000 });
    expect(two).toMatchObject({ leftOut: { own: 2, none: 3 }, cleaning: { internalSen: 220_000, cleans: 60, noCost: 4 }, repairsSen: 24_000, jobsSen: 8_000, o2Left: { chargesSen: 2_000, creditsSen: 600 } });
    expect(two.paidBack.map((x) => [x.code, x.amountSen])).toEqual([["650-0020", 800], ["650-0120", 16_000], ["901-0001", 2_500]]);
    expect(two.booked).toEqual([{ code: "650-0120", name: "UPKEEP", amountSen: 900 }]);
    expect(splitColumns("Sep–Nov 2026").map((c) => c.label)).toEqual(["PS", "LT", "LM", "R2R", "Total rental"]);
    expect(splitColumns("Sep–Nov 2026")[4]).toMatchObject({ key: "total", sub: "Sep–Nov 2026", cumulative: true });
  });

  it("says what it leaves out, and only then", () => {
    const said = recordsNotes(SPLIT, false).slice(2);
    expect(said).toEqual([
      "RM 175.00 that owners paid back (O2) is off the accounts the payments were booked on: 650-0120, 901-0001.",
      "In no column: 2 units kept for the company's own use and 1 unit with no contract that month.",
      "2 finished cleans have no internal cost, so nothing is taken off for them.",
      "Owner charges of RM 8.00 (O2) on the units' own accounts are on no line here: 650-0020.",
      "Other owner charges of RM 10.00 and credits of RM 3.00 (O2) take back no payment of Rental's, so they are on no line here.",
    ]);
    const forUs = recordsNotes({ ...SPLIT, paidBack: [{ code: "650-0010", name: "WATER", amountSen: -4_000 }, { code: "650-0020", name: "ELECTRICITY", amountSen: 800 }, { code: "900-P006", name: "PENALTY", amountSen: -700 }] }, false);
    expect(forUs[2]).toBe("RM 7.00 that owners paid for us (O2) is on the accounts it is for: 900-P006.");
    expect(forUs[5]).toBe("Owner charges of RM 8.00 and credits of RM 40.00 (O2) on the units' own accounts are on no line here: 650-0010, 650-0020.");
    expect(recordsNotes(SPLIT, true)[3]).toContain("In no column, in the month with the most of them: ");
    expect(recordsNotes({ ...SPLIT, leftOut: { own: 0, none: 0 }, cleaning: { internalSen: 1, cleans: 1, noCost: 0 }, paidBack: [], o2Left: { chargesSen: 0, creditsSen: 0 } }, false)).toHaveLength(2);
  });

  it("prints as the page shows: each figure's % of its own column's income, a dash where a contract type can have no figure, nothing below", () => {
    const t = statementSheet(splitColumns("Nov 2026"), ["split:blk:owners", "split:owners:back", "net:operator", "tot:expenses"].map((id) => row(id)));
    expect(t.columns.map((c) => c.label)).toEqual(["PS", "%", "LT", "%", "LM", "%", "R2R", "%", "Total rental", "%"]);
    expect(t.rows.map((r) => r.cells)).toEqual([
      [],
      ["–", "", -22_000, -7.3, "–", "", "–", "", -22_000, -1.4],
      [185_000, 18.5, -27_000, -9, 5_000, 10, 5_000, 2.8, 168_000, 11],
      ["", "", "", "", "", "", "", "", 21_500, 1.4],
    ]);
  });
});

describe("the records compared with the ledger", () => {
  const steps = (rows: MonthlyLine[]) => rows.filter((r) => r.depth === 1).reduce((n, r) => n + inTotal(r)!, 0);

  it("goes from the page's last profit to the ledger's, with nothing left over", () => {
    const rows = ledgerComparison(SPLIT, LEDGER);
    expect(rows.map((r) => [r.id, inTotal(r)])).toEqual([
      ["cmp:page", 199_500],
      ["cmp:income", -110_000], ["cmp:income:report", -1_530_000], ["cmp:income:ledger", 1_420_000],
      ["cmp:utilities", -5_000], ["cmp:utilities:report", 95_000], ["cmp:utilities:ledger", -100_000],
      ["cmp:owners", 91_000], ["cmp:owners:report", 1_091_000], ["cmp:owners:ledger", -1_000_000],
      ["cmp:cleaning", -1_500], ["cmp:cleans", 110_000], ["cmp:repairs", 12_000], ["cmp:jobs", 4_000],
      ["cmp:back", -17_500], ["cmp:back:report", -17_500], ["cmp:back:ledger", 0],
      ["cmp:ledger", 282_500],
    ]);
    expect(199_500 + steps(rows)).toBe(282_500);
  });

  it("adds up whatever the ledger has: nothing booked yet, or a tax", () => {
    const empty = ledgerComparison(SPLIT, EMPTY);
    expect(inTotal(empty[0]!)! + steps(empty)).toBe(0);
    expect(empty.map((r) => r.id)).not.toContain("cmp:cleaning");
    const taxed = [...LEDGER.slice(0, -1), fixed("net:pbt", "net", 282_500), fixed("blk:taxation", "block"), L("row", 1, "950-0001", 40_000), fixed("tot:taxation", "total", 40_000), fixed("net:net", "net", 242_500)];
    const rows = ledgerComparison(SPLIT, taxed);
    expect(inTotal(rows[0]!)).toBe(159_500);
    expect(159_500 + steps(rows)).toBe(242_500);
    // A rent's O2 is booked with the rent, on the 1st of the next month: that month has it in the ledger, and not here.
    const next = ledgerComparison({ ...SPLIT, paidBack: [], booked: [{ code: "650-0120", name: "UPKEEP", amountSen: 9_000 }] }, LEDGER);
    expect(next.filter((r) => r.id.startsWith("cmp:back")).map(inTotal)).toEqual([9_000, 0, 9_000]);
    expect(inTotal(next[0]!)! + steps(next)).toBe(282_500);
  });

  it("prints beside the statement as amounts alone", () => {
    const t = sideSheet("Compared with the ledger", [COMPARISON_COLUMN], ledgerComparison(SPLIT, LEDGER));
    expect(t).toMatchObject({ side: true, title: "Compared with the ledger", columns: [{ label: "Total rental", kind: "amount" }] });
    expect(t.rows[0]).toMatchObject({ kind: "net", label: "Net profit after add-backs, on this page", cells: [199_500] });
  });
});

describe("Rental from the ledger, by contract type", () => {
  const account = (code: string, amountSen: number) => ({ kind: "account" as const, id: `acc:${code}`, code, label: `${code} · X`, amountSen, pct: null, children: [] });
  const pnl = (incomeSen: number, costSen: number): Parameters<typeof pnlLines>[0] => ({
    layout: { baseSen: incomeSen || null, tradingIncome: incomeSen ? [account("550-0010", incomeSen)] : [], costOfSales: costSen ? [account("651-0000", costSen)] : [], otherIncome: [], expenses: [], taxation: [] },
    totals: { tradingIncomeSen: incomeSen, costOfSalesSen: costSen, grossProfitSen: incomeSen - costSen, otherIncomeSen: 0, expensesSen: 0, netProfitSen: incomeSen - costSen },
  });
  const none = { incomeSen: 0, costSen: 0 };
  const BY_TYPE: RentalLedger = { columns: { ps: pnl(200_000, 150_000), lt: pnl(0, 90_000), lm: pnl(0, 0), r2r: pnl(40_000, 30_000) }, left: { noUnit: none, own: none, none } };

  it("gives each contract type its own statement, each % of its own income", () => {
    const cols = typeLines(BY_TYPE);
    expect(cols.map((c) => c.key)).toEqual(["ps", "lt", "lm", "r2r"]);
    expect(cols.map((c) => c.lines.find((l) => l.id === "net:net")).map((l) => [l!.amountSen, l!.pct])).toEqual([[50_000, 25], [-90_000, null], [0, null], [10_000, 25]]);
    expect(splitColumns("Nov 2026", "2026-11").at(-1)!.key).toBe("2026-11");
  });

  it("says what is in Total rental alone, and only then", () => {
    expect(typeNotes(BY_TYPE)).toEqual(["Each line is in the column of the contract its unit had in the line's month."]);
    expect(typeNotes({ ...BY_TYPE, left: { noUnit: { incomeSen: 40_000, costSen: 712_550 }, own: { incomeSen: 0, costSen: 120_000 }, none: { incomeSen: 5_000, costSen: 0 } } })[1])
      .toBe("In Total rental alone: income of RM 400.00 and costs of RM 7,125.50 with no unit; costs of RM 1,200.00 on units kept for the company's own use; income of RM 50.00 on units with no contract that month.");
  });
});
