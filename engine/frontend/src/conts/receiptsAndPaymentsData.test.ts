import { describe, expect, it } from "vitest";
import { periodColumns, type PnlView } from "./profitAndLossData";
import { linesVisible } from "../vendor/scm/lib/report-layout";
import type { MonthlyLine } from "../vendor/scm/lib/report-monthly";
import { accountRows, closingOf, ledgerOf, moneyColumns, moneyLines, moneySheet, moneyTypeNotes, openRows, partRows, sidesOf, totalsOf, type MoneyEntry, type MoneyFigure, type MoneyInOut } from "./receiptsAndPaymentsData";
import { MONEY, RENTAL_MONEY } from "./receiptsAndPayments.fixture";

/* Two months together, then each. */
const both = periodColumns("2026-11", 2);
const whole = both[0]!;
/* A month alone, with each line's share beside it. */
const alone = (d: MoneyInOut, view: PnlView, month = "2026-11") => moneyColumns(d, view, periodColumns(month, 1));
const nov = periodColumns("2026-11", 1)[0]!;
const amounts = (l: MonthlyLine, keys: readonly string[]): Array<number | null> => keys.map((k) => l.cells[k]?.amountSen ?? null);
const printed = (lines: MonthlyLine[], columns: ReadonlyArray<{ key: string }> = both) => lines.map((l) => [l.label, ...amounts(l, columns.map((c) => c.key))]);
const plus = (...figures: MoneyFigure[]): MoneyInOut => ({ ...MONEY, figures: [...MONEY.figures, ...figures] });

describe("receipts and payments", () => {
  it("prints the period, then each month, every department together, down to the bank and cash", () => {
    expect(both.map((c) => c.label)).toEqual(["Total Oct–Nov 2026", "Nov 2026", "Oct 2026"]);
    // Several months have no share beside them.
    expect(moneyColumns(MONEY, "overall", both)).toEqual(both);
    expect(printed(moneyLines(MONEY, "overall", both))).toEqual([
      ["Revenue", 230_000, 150_000, 80_000],
      ["Airbnb income", 180_000, 100_000, 80_000],
      ["550-0010 · AIRBNB", 180_000, 100_000, 80_000],
      // A building's units are together under it, by their own numbers; the period's largest first.
      ["TOWER", 165_000, 90_000, 75_000],
      ["A-2", 85_000, 60_000, 25_000],
      ["A-1", 80_000, 30_000, 50_000],
      ["GARDEN 1-2", 15_000, 10_000, 5_000],
      ["Renovation income", 50_000, 50_000, null],
      ["300-0001 · CUSTOMERS", 50_000, 50_000, null],
      // One project under a customer says nothing more, so it is not printed.
      ["MR ONE", 50_000, 50_000, null],
      // What was paid is below zero, so a running total is every group above it added together.
      ["Less: Cost of sales", -107_000, -47_000, -60_000],
      ["Renovation cost", -95_000, -35_000, -60_000],
      ["Fixture", -35_000, -35_000, null],
      ["601-0010 · TILES", -30_000, -30_000, null],
      ["HOUSE SEVEN", -30_000, -30_000, null],
      ["601-0020 · PAINT", -5_000, -5_000, null],
      ["HOUSE EIGHT", -5_000, -5_000, null],
      ["400-0000 · TRADE CREDITORS", -60_000, null, -60_000],
      ["SUPPLIER ONE", -50_000, null, -50_000],
      ["HOUSE SEVEN", -30_000, null, -30_000],
      ["HOUSE EIGHT", -20_000, null, -20_000],
      ["SUPPLIER TWO", -10_000, null, -10_000],
      ["Cleaning cost", -12_000, -12_000, null],
      ["670-0010 · CLEANING COSTS", -12_000, -12_000, null],
      ["MR THREE", -12_000, -12_000, null],
      ["Gross profit", 123_000, 103_000, 20_000],
      ["Less: Fixed salary", -8_000, -8_000, null],
      ["901-S001 · STAFF SALARIES", -8_000, -8_000, null],
      ["MR THREE", -8_000, -8_000, null],
      // The two running totals after it would only repeat it; the one before the loans is there because there are loans.
      ["Profit after staff cost", 115_000, 95_000, 20_000],
      ["Net cash change before loans", 115_000, 95_000, 20_000],
      ["Add: Loans and related parties", 200_000, null, 200_000],
      ["460-0001 · BANK LOAN", 200_000, null, 200_000],
      ["BANK TWO", 200_000, null, 200_000],
      ["Receipts less payments", 315_000, 95_000, 220_000],
      ["Receipts", 430_000, 150_000, 280_000],
      ["Payments", -115_000, -55_000, -60_000],
      ["Bank and cash at the start", 10_000, 230_000, 10_000],
      ["Bank and cash at the end", 325_000, 325_000, 230_000],
    ]);
    expect([closingOf(MONEY, whole), closingOf(MONEY, nov)]).toEqual([325_000, 325_000]);
  });

  it("has a month alone, compared with no other, and each line's share of its revenue", () => {
    const columns = alone(MONEY, "overall");
    expect(columns.map((c) => [c.label, c.share])).toEqual([["Nov 2026", undefined], ["% of revenue", true]]);
    const lines = moneyLines(MONEY, "overall", columns);
    const at = (label: string) => { const l = lines.find((x) => x.label === label)!; return [...amounts(l, ["2026-11"]), l.cells.share?.pct ?? null]; };
    expect(at("Airbnb income")).toEqual([100_000, 66.7]);
    expect(at("550-0010 · AIRBNB")).toEqual([100_000, 66.7]);
    // Of a building or a unit, no share is said.
    expect(at("TOWER")).toEqual([90_000, null]);
    expect(at("A-1")).toEqual([30_000, null]);
    expect(at("Less: Cost of sales")).toEqual([-47_000, -31.3]);
    expect(at("Gross profit")).toEqual([103_000, 68.7]);
    expect(at("Payments")).toEqual([-55_000, null]);
    expect(at("Bank and cash at the end")).toEqual([325_000, null]);
    // What another month alone has is not here.
    expect(lines.some((l) => l.label === "460-0001 · BANK LOAN")).toBe(false);
  });

  it("has no share where there is hardly any revenue", () => {
    expect(alone(MONEY, "cleaning").map((c) => c.label)).toEqual(["Nov 2026"]);
    // A loan is no revenue.
    expect(alone(MONEY, "company", "2026-10").map((c) => c.label)).toEqual(["Oct 2026"]);
    const earning = (sen: number) => plus({ part: "cleaning", month: "2026-11", side: "in", row: "revenue/airbnb/550-0010", names: ["TOWER A-1"], sen });
    expect([alone(earning(1_999), "cleaning").length, alone(earning(2_000), "cleaning").length]).toEqual([1, 2]);
  });

  it("shows a department its own rows alone, with no bank balance of its own", () => {
    expect(printed(moneyLines(MONEY, "cleaning", both))).toEqual([
      ["Less: Cost of sales", -12_000, -12_000, null], ["Cleaning cost", -12_000, -12_000, null],
      ["670-0010 · CLEANING COSTS", -12_000, -12_000, null], ["MR THREE", -12_000, -12_000, null],
      ["Gross profit", -12_000, -12_000, 0],
      ["Less: Fixed salary", -8_000, -8_000, null], ["901-S001 · STAFF SALARIES", -8_000, -8_000, null], ["MR THREE", -8_000, -8_000, null],
      ["Profit after staff cost", -20_000, -20_000, 0],
      ["Receipts less payments", -20_000, -20_000, 0],
      ["Receipts", 0, 0, 0], ["Payments", -20_000, -20_000, 0],
    ]);
    expect(totalsOf(MONEY, "company", whole)).toEqual({ inSen: 200_000, outSen: 0, netSen: 200_000, beforeLoansSen: 0 });
    expect(totalsOf(MONEY, "company", nov).inSen).toBe(0);
  });

  it("counts what was taken off a payment as less paid, not as a receipt", () => {
    const less = plus({ part: "cleaning", month: "2026-11", side: "out", row: "cost/cleaning/670-0010", names: ["MR THREE"], sen: 500 });
    expect(totalsOf(less, "cleaning", nov)).toEqual({ inSen: 0, outSen: 19_500, netSen: -19_500, beforeLoansSen: -19_500 });
  });

  it("gives a building a line where it says something: several units, and not all there is", () => {
    const paid = (place: string, sen: number): MoneyFigure => ({ part: "rental", month: "2026-11", side: "out", row: "cost/renovation/400-0000", names: ["SUPPLIER FOUR", place], sen: -sen });
    const under = (...figures: MoneyFigure[]) => {
      const lines = moneyLines({ ...plus(...figures), buildings: { ...MONEY.buildings, "tower B-1 MS FIVE": "TOWER", "THE OLD TOWER B-2": "TOWER" } }, "rental", periodColumns("2026-11", 1));
      return lines.slice(lines.findIndex((l) => l.label === "SUPPLIER FOUR"), lines.findIndex((l) => l.id === "sum:gross")).map((l) => [l.depth, l.label, l.hint ?? null, l.cells["2026-11"]!.amountSen]);
    };
    // All of them in one building: their full names, straight under the supplier.
    expect(under(paid("TOWER A-1", 4_000), paid("TOWER A-2", 6_000))).toEqual([[4, "SUPPLIER FOUR", null, -10_000], [5, "TOWER A-2", null, -6_000], [5, "TOWER A-1", null, -4_000]]);
    // A building between others is as large as its units together.
    expect(under(paid("TOWER A-1", 4_000), paid("TOWER A-2", 6_000), paid("HOUSE SEVEN", 8_000), paid("GARDEN 1-2", 7_000))).toEqual([
      [4, "SUPPLIER FOUR", null, -25_000],
      [5, "TOWER", "2 units", -10_000], [6, "A-2", null, -6_000], [6, "A-1", null, -4_000],
      [5, "HOUSE SEVEN", null, -8_000], [5, "GARDEN 1-2", null, -7_000],
    ]);
    // A project is in its building beside the units, by its own name where that does not begin with the building's.
    expect(under(paid("TOWER A-1", 4_000), paid("tower B-1 MS FIVE", 3_000), paid("THE OLD TOWER B-2", 2_000), paid("HOUSE SEVEN", 1_000)).slice(1)).toEqual([
      [5, "TOWER", "3 units", -9_000], [6, "A-1", null, -4_000], [6, "B-1 MS FIVE", null, -3_000], [6, "THE OLD TOWER B-2", null, -2_000], [5, "HOUSE SEVEN", null, -1_000],
    ]);
  });

  const lines = moneyLines(MONEY, "renovation", both);
  const labels = (level: number, every = false, clicked: Record<string, boolean> = {}) => linesVisible(lines, level, openRows(lines, every, clicked)).map((l) => l.label);
  const outside = ["Revenue", "Less: Cost of sales", "Gross profit", "Receipts less payments", "Receipts", "Payments"];

  it("folds to a level: a group, then its headings, then the accounts, their names closed", () => {
    expect(labels(1)).toEqual(outside);
    expect([labels(2).includes("Renovation cost"), labels(2).includes("Fixture")]).toEqual([true, false]);
    expect([labels(3).includes("Fixture"), labels(3).includes("601-0010 · TILES")]).toEqual([true, false]);
    expect(labels(4)).toContain("601-0010 · TILES");
    for (const level of [1, 2, 3, 4, 5]) expect(labels(level).filter((l) => /^(MR|HOUSE|SUPPLIER) /.test(l))).toEqual([]);
  });

  it("opens and closes what is clicked, a name with others under it too, and every one together", () => {
    const account = { "cost/renovation/400-0000": true };
    expect(labels(5, false, account).slice(-7, -2)).toEqual(["400-0000 · TRADE CREDITORS", "SUPPLIER ONE", "SUPPLIER TWO", "Gross profit", "Receipts less payments"]);
    expect(labels(5, false, { ...account, "cost/renovation/400-0000/SUPPLIER ONE": true })).toEqual(expect.arrayContaining(["HOUSE SEVEN", "HOUSE EIGHT"]));
    expect(labels(5, true)).toEqual(lines.map((l) => l.label));
    // A heading that is closed hides what is open under it.
    expect(labels(5, true, { revenue: false, cost: false })).toEqual(outside);
    // A building's units are closed until it is clicked.
    const rental = moneyLines(MONEY, "rental", both);
    const shown = (clicked: Record<string, boolean>) => linesVisible(rental, 5, openRows(rental, false, { "revenue/airbnb/550-0010": true, ...clicked })).map((l) => l.label);
    expect(shown({})).not.toContain("A-1");
    expect(shown({ "revenue/airbnb/550-0010//TOWER": true })).toEqual(expect.arrayContaining(["TOWER", "A-1", "A-2", "GARDEN 1-2"]));
  });

  it("lists the departments there are, adding up to the company, for the page's own months", () => {
    const of = (period: typeof whole) => { const { columns, rows } = partRows(MONEY, period); return rows.map((r) => [r.label, r.view, ...amounts(r, columns.map((h) => h.key))]); };
    expect(of(whole)).toEqual([
      ["Rental", "rental", 180_000, 0, 180_000, 180_000],
      ["Cleaning", "cleaning", 0, 20_000, -20_000, -20_000],
      ["Renovation", "renovation", 50_000, 95_000, -45_000, -45_000],
      ["Company", "company", 200_000, 0, 200_000, 0],
      ["Overall", undefined, 430_000, 115_000, 315_000, 115_000],
    ]);
    expect(of(nov).at(-1)).toEqual(["Overall", undefined, 150_000, 55_000, 95_000, 95_000]);
  });

  it("lists the bank and cash accounts, adding up to the statement's balances", () => {
    const of = (period: typeof whole) => { const { columns, rows } = accountRows(MONEY, period); return { to: rows.map((r) => r.to), rows: rows.map((r) => [r.label, ...amounts(r, columns.map((h) => h.key))]) }; };
    const all = of(whole);
    expect(all.rows).toEqual([
      ["310-0010 · BANK ONE", 9_500, 430_000, 95_000, -29_500, 315_000],
      ["315-0000 · PETTY CASH", 0, 0, 20_000, 30_000, 10_000],
      ["316-0000 · OLD CASH", 500, 0, 0, -500, 0],
      ["All accounts", 10_000, 430_000, 115_000, 0, 325_000],
    ]);
    // An account opens in the General ledger, all of them together nowhere.
    const ledger = (code: string, from: string) => `/scm/accounting?tab=gl&accounts=${code}&from=${from}&to=2026-11-30`;
    expect(all.to).toEqual([ledger("310-0010", "2026-10-01"), ledger("315-0000", "2026-10-01"), ledger("316-0000", "2026-10-01"), undefined]);
    // A month alone: from its own start, without the account that has nothing in it.
    const one = of(nov);
    expect(one.rows).toEqual([
      ["310-0010 · BANK ONE", 220_000, 150_000, 35_000, -20_000, 315_000],
      ["315-0000 · PETTY CASH", 10_000, 0, 20_000, 20_000, 10_000],
      ["All accounts", 230_000, 150_000, 55_000, 0, 325_000],
    ]);
    expect(one.to[0]).toBe(ledger("310-0010", "2026-11-01"));
  });
});

describe("Rental's own statement", () => {
  const month = alone(RENTAL_MONEY, "rental");
  const several = moneyColumns(RENTAL_MONEY, "rental", both);

  it("has a column for each contract type, then the whole of Rental, then each month when there are several", () => {
    expect(month.map((c) => [c.label, c.sub])).toEqual([
      ["PS", "Profit sharing · Pkg A, B, D"], ["LT", "Long term · Pkg C"], ["LM", "Listing management"], ["R2R", "Rent to rent"], ["Total rental", "Nov 2026"],
    ]);
    expect(several.map((c) => c.label)).toEqual(["PS", "LT", "LM", "R2R", "Total rental", "Nov 2026", "Oct 2026"]);
    expect(several[4]!.sub).toBe("Oct–Nov 2026");
  });

  it("counts each line under the type its unit was on, down every total; what has no type is in the whole alone", () => {
    const lines = moneyLines(RENTAL_MONEY, "rental", month);
    expect(printed(lines, month).map(([label, ps, lt, , , ...rest]) => [label, ps, lt, ...rest])).toEqual([
      ["Income", 50_000, null, 90_000],
      ["550-0010 · AIRBNB", 50_000, null, 90_000],
      // By the whole of Rental, not by the first column.
      ["TOWER", 50_000, null, 50_000],
      ["A-1", 30_000, null, 30_000],
      ["A-2", 20_000, null, 20_000],
      ["GARDEN 1-2", null, null, 40_000],
      ["Less: Deductions", -6_000, null, -6_000],
      ["Utilities", -6_000, null, -6_000],
      ["420-0010 · ELECTRICITY", -6_000, null, -6_000],
      ["TOWER A-2", -6_000, null, -6_000],
      ["Net income", 44_000, 0, 84_000],
      // The rent of October's contract, the other line under it, is not November's.
      ["Less: Owners' part", -35_000, null, -35_000],
      ["652-0000 · PROFIT SHARING", -35_000, null, -35_000],
      ["TOWER A-1", -35_000, null, -35_000],
      ["Operator income", 9_000, 0, 49_000],
      ["Less: Expenses", null, null, -4_000],
      ["Non-operating expense", null, null, -4_000],
      ["900-W002 · SOFTWARE", null, null, -4_000],
      ["SUPPLIER FIVE", null, null, -4_000],
      ["Net cash from operating", 9_000, 0, 45_000],
      ["Receipts less payments", 9_000, 0, 45_000],
      ["Receipts", 50_000, 0, 90_000],
      ["Payments", -41_000, 0, -45_000],
    ]);
    expect(totalsOf(RENTAL_MONEY, "rental", nov)).toEqual({ inSen: 90_000, outSen: 45_000, netSen: 45_000, beforeLoansSen: 45_000 });
  });

  it("has a unit under both its types over the months it changed", () => {
    const unit = moneyLines(RENTAL_MONEY, "rental", several).find((l) => l.id === "income/550-0010/TOWER A-1")!;
    expect(amounts(unit, several.map((c) => c.key))).toEqual([30_000, 50_000, null, null, 80_000, 30_000, 50_000]);
  });

  it("says what is in no type's column", () => {
    const [how, ...left] = moneyTypeNotes(RENTAL_MONEY, nov);
    expect(how).toBe("Each line is in the column of the contract its unit had in the line's month.");
    expect(left).toEqual(["In Total rental alone: payments of RM 40.00 with no unit; receipts of RM 400.00 on units with no contract that month."]);
    // October has nothing else.
    expect(moneyTypeNotes(RENTAL_MONEY, both[2]!)).toEqual([how]);
  });

  it("without the types reads as any other department's", () => {
    const untyped: MoneyInOut = { ...RENTAL_MONEY, untyped: "The Unit report could not be reached.", figures: RENTAL_MONEY.figures.map(({ type: _, ...f }) => f) };
    const columns = alone(untyped, "rental");
    expect(columns.map((c) => c.label)).toEqual(["Nov 2026", "% of income"]);
    const owners = moneyLines(untyped, "rental", columns).find((l) => l.id === "owners")!;
    expect([...amounts(owners, ["2026-11"]), owners.cells.share!.pct]).toEqual([-35_000, -38.9]);
  });
});

describe("Renovation's own statement", () => {
  const month = alone(MONEY, "renovation");
  const several = moneyColumns(MONEY, "renovation", both);

  it("has a column for each brand, then the whole of Renovation, with each line's share beside a month alone", () => {
    expect(month.map((c) => [c.label, c.sub])).toEqual([["The Conts", "Whole packages"], ["Dream Crafter", "By kind of work"], ["Total renovation", "Nov 2026"], ["% of revenue", undefined]]);
    expect(several.map((c) => [c.label, c.sub])).toEqual([["The Conts", "Whole packages"], ["Dream Crafter", "By kind of work"], ["Total renovation", "Oct–Nov 2026"], ["Nov 2026", undefined], ["Oct 2026", undefined]]);
  });

  it("counts each line under its brand, down every total; the brands together are the whole", () => {
    const lines = moneyLines(MONEY, "renovation", month);
    expect(printed(lines, month.slice(0, 3))).toEqual([
      ["Revenue", null, 50_000, 50_000],
      ["Renovation income", null, 50_000, 50_000],
      ["300-0001 · CUSTOMERS", null, 50_000, 50_000],
      ["MR ONE", null, 50_000, 50_000],
      ["Less: Cost of sales", -5_000, -30_000, -35_000],
      ["Renovation cost", -5_000, -30_000, -35_000],
      ["Fixture", -5_000, -30_000, -35_000],
      ["601-0010 · TILES", null, -30_000, -30_000],
      ["HOUSE SEVEN", null, -30_000, -30_000],
      ["601-0020 · PAINT", -5_000, null, -5_000],
      ["HOUSE EIGHT", -5_000, null, -5_000],
      ["Gross profit", -5_000, 20_000, 15_000],
      ["Receipts less payments", -5_000, 20_000, 15_000],
      ["Receipts", 0, 50_000, 50_000],
      ["Payments", -5_000, -30_000, -35_000],
    ]);
    // The share is of the whole's revenue.
    expect(lines.find((l) => l.label === "Less: Cost of sales")!.cells.share!.pct).toBe(-70);
  });

  it("has the period by brand and then its months, a supplier of both brands under both", () => {
    const supplier = moneyLines(MONEY, "renovation", several).find((l) => l.label === "SUPPLIER ONE")!;
    expect(amounts(supplier, several.map((c) => c.key))).toEqual([-20_000, -30_000, -50_000, null, -50_000]);
  });
});

const entry = (jeNo: string, names: string[], over: Partial<MoneyEntry> = {}): MoneyEntry =>
  ({ jeNo, entryDate: "2026-11-05", sourceType: "PV", sourceDocNo: `PV-${jeNo}`, reference: `PV-${jeNo}`, names, who: null, place: null, note: null, bank: "BANK ONE", amountSen: -10_000, ...over });

describe("a name's own entries", () => {
  const lines = moneyLines(MONEY, "overall", both);
  const line = (id: string) => lines.find((l) => l.id === id)!;
  const heads = (l: (typeof lines)[number], list: MoneyEntry[]) => ledgerOf(l, list).said.map((c) => c.head);

  it("are its own out of the account's, down to the last name", () => {
    const list = [entry("1", ["SUPPLIER ONE", "HOUSE SEVEN"]), entry("2", ["SUPPLIER ONE", "HOUSE EIGHT"]), entry("3", ["SUPPLIER TWO", "HOUSE SEVEN"])];
    const own = (id: string) => ledgerOf(line(id), list).own.map((e) => e.jeNo);
    expect(own("cost/renovation/400-0000/SUPPLIER ONE/HOUSE EIGHT")).toEqual(["2"]);
    // A supplier with one project is the last name itself.
    expect(own("cost/renovation/400-0000/SUPPLIER TWO")).toEqual(["3"]);
  });

  it("say what the lines above them do not", () => {
    const unit = line("revenue/airbnb/550-0010/TOWER A-2");
    const stay = entry("1", ["TOWER A-2"], { who: "AIRBNB", place: "TOWER A-2" });
    // The unit is the line itself, and whom it came from is in the account's own name.
    expect(heads(unit, [stay])).toEqual(["Date", "Bank or cash", "Ref"]);
    expect(heads(unit, [stay, { ...stay, note: "HM-ONE", who: "MR ONE" }])).toEqual(["Date", "Description", "Who", "Bank or cash", "Ref"]);
    expect(heads(line("cost/renovation/400-0000/SUPPLIER TWO"), [entry("3", ["SUPPLIER TWO", "HOUSE SEVEN"], { place: "HOUSE SEVEN" })])).toEqual(["Date", "Unit or project", "Bank or cash", "Ref"]);
    // A unit let under two listings: which of the two each entry was for.
    expect(heads(unit, [stay, { ...stay, place: "TOWER A-2 (2)" }])).toEqual(["Date", "Unit or project", "Bank or cash", "Ref"]);
    // A document people have no name for is known by its number, or by the entry's.
    const ref = (over: Partial<MoneyEntry>) => { const { said, own } = ledgerOf(unit, [{ ...stay, ...over }]); return said.at(-1)!.of(own[0]!); };
    expect([ref({}), ref({ reference: null }), ref({ reference: null, sourceDocNo: null })]).toEqual(["PV-1", "PV-1", "1"]);
  });

  it("say the brand where both are among them: one alone is the column its name's figure is in", () => {
    const [ours, theirs] = (["theconts", "dreamcrafter"] as const).map((brand) => entry(brand, ["SUPPLIER ONE", "HOUSE EIGHT"], { brand }));
    const supplier = line("cost/renovation/400-0000/SUPPLIER ONE/HOUSE EIGHT");
    expect(heads(supplier, [ours!, { ...ours!, jeNo: "3" }])).toEqual(["Date", "Bank or cash", "Ref"]);
    expect(heads(supplier, [ours!, theirs!])).toEqual(["Date", "Brand", "Bank or cash", "Ref"]);
    const { said, own } = ledgerOf(supplier, [ours!, theirs!]);
    expect(own.map((e) => said[1]!.of(e))).toEqual(["The Conts", "Dream Crafter"]);
  });

  it("are a debit when money went out and a credit when it came in", () => {
    expect([sidesOf(700), sidesOf(-50)]).toEqual([{ debitSen: 0, creditSen: 700 }, { debitSen: 50, creditSen: 0 }]);
  });
});

describe("Excel and PDF", () => {
  it("have the lines as the page has them, a blank where a month has nothing", () => {
    const sheet = moneySheet(both, moneyLines(MONEY, "renovation", both));
    expect(sheet.columns).toEqual([{ label: "Total Oct–Nov 2026", kind: "amount", edge: true }, { label: "Nov 2026", kind: "amount", edge: false }, { label: "Oct 2026", kind: "amount", edge: false }]);
    expect(sheet.rows[0]).toEqual({ kind: "category", depth: 1, label: "Revenue", cells: [50_000, 50_000, ""] });
    expect(sheet.rows.find((r) => r.label === "Gross profit")).toEqual({ kind: "net", depth: 0, label: "Gross profit", cells: [-45_000, 15_000, -60_000] });
    expect(sheet.longNames).toBe(false);
  });

  it("have the share beside a month alone, and the entries that are open under a name", () => {
    const columns = alone(MONEY, "overall");
    const unit = "revenue/airbnb/550-0010/TOWER A-2";
    const sheet = moneySheet(columns, moneyLines(MONEY, "overall", columns), (l) => (l.id === unit ? [entry("1", ["TOWER A-2"], { note: "HM-ONE", amountSen: 60_000 }), entry("2", ["TOWER A-1"])] : []));
    expect(sheet.columns.map((c) => [c.label, c.kind])).toEqual([["Nov 2026", "amount"], ["% of revenue", "pct"]]);
    const at = sheet.rows.findIndex((r) => r.label === "TOWER (2 units)");
    expect(sheet.rows.slice(at - 1, at + 4).map((r) => [r.depth, r.label, ...r.cells])).toEqual([
      [3, "550-0010 · AIRBNB", 100_000, 66.7],
      [4, "TOWER (2 units)", 90_000, ""],
      [5, "A-2", 60_000, ""],
      [6, "05/11/2026 · HM-ONE · BANK ONE · PV-1", 60_000, ""],
      [5, "A-1", 30_000, ""],
    ]);
    // An entry says a sentence, so the names get more room.
    expect(sheet.longNames).toBe(true);
    // Months together: an entry counts in the period and in its own month.
    const several = moneySheet(both, moneyLines(MONEY, "rental", both), (l) => (l.id === unit ? [entry("1", ["TOWER A-2"], { entryDate: "2026-10-05", amountSen: 25_000 })] : []));
    expect(several.rows.find((r) => r.label.startsWith("05/10/2026"))!.cells).toEqual([25_000, "", 25_000]);
  });

  it("have an entry of Rental's under its unit's contract type, where the unit has had one alone", () => {
    const columns = moneyColumns(RENTAL_MONEY, "rental", both);
    const of = (unit: string, amountSen: number) => moneySheet(columns, moneyLines(RENTAL_MONEY, "rental", columns), (l) => (l.id === `income/550-0010/${unit}` ? [entry("1", [unit], { amountSen })] : []))
      .rows.find((r) => r.label.startsWith("05/11/2026"))!.cells;
    expect(of("TOWER A-2", 20_000)).toEqual([20_000, "", "", "", 20_000, 20_000, ""]);
    expect(of("TOWER A-1", 30_000)).toEqual(["", "", "", "", 30_000, 30_000, ""]);
  });

  it("have an entry of Renovation's under its own brand, though its name has both", () => {
    const columns = moneyColumns(MONEY, "renovation", both);
    const list = [entry("1", ["SUPPLIER ONE", "HOUSE EIGHT"], { brand: "theconts", entryDate: "2026-10-05", amountSen: -20_000 }), entry("2", ["SUPPLIER ONE", "HOUSE SEVEN"], { brand: "dreamcrafter", entryDate: "2026-10-06", amountSen: -30_000 })];
    const sheet = moneySheet(columns, moneyLines(MONEY, "renovation", columns), (l) => (l.id === "cost/renovation/400-0000/SUPPLIER ONE" ? list : []));
    expect(sheet.rows.filter((r) => /^0\d\/10\/2026/.test(r.label)).map((r) => [r.label, ...r.cells])).toEqual([
      ["05/10/2026 · The Conts · BANK ONE · PV-1", -20_000, "", -20_000, "", -20_000], ["06/10/2026 · Dream Crafter · BANK ONE · PV-2", "", -30_000, -30_000, "", -30_000],
    ]);
  });
});
