import { describe, expect, it } from "vitest";
import { periodColumns, type PnlView } from "./profitAndLossData";
import { linesVisible } from "../vendor/scm/lib/report-layout";
import type { MonthlyLine } from "../vendor/scm/lib/report-monthly";
import { accountRows, closingOf, ledgerOf, moneyColumns, moneyLines, moneySheet, monthBeside, openRows, partRows, sidesOf, totalsOf, type MoneyEntry, type MoneyFigure, type MoneyInOut } from "./receiptsAndPaymentsData";
import { MONEY } from "./receiptsAndPayments.fixture";

const START = "2026-10-01"; // the day the made-up company's books start
/* Two months together, then each. */
const both = periodColumns("2026-11", 2);
const whole = both[0]!;
/* A month alone, with what stands beside it. */
const alone = (d: MoneyInOut, view: PnlView, month = "2026-11") => { const own = periodColumns(month, 1); return moneyColumns(d, view, own, monthBeside(own, START)); };
const nov = periodColumns("2026-11", 1)[0]!;
const amounts = (l: MonthlyLine, keys: readonly string[]): Array<number | null> => keys.map((k) => l.cells[k]?.amountSen ?? null);
const printed = (lines: MonthlyLine[], columns: ReadonlyArray<{ key: string }> = both) => lines.map((l) => [l.label, ...amounts(l, columns.map((c) => c.key))]);
const plus = (...figures: MoneyFigure[]): MoneyInOut => ({ ...MONEY, figures: [...MONEY.figures, ...figures] });

describe("receipts and payments", () => {
  it("prints the period, then each month, every department together, down to the bank and cash", () => {
    expect(both.map((c) => c.label)).toEqual(["Total Oct–Nov 2026", "Nov 2026", "Oct 2026"]);
    // Several months have nothing beside them.
    expect(moneyColumns(MONEY, "overall", both, monthBeside(both, START))).toEqual(both);
    expect(printed(moneyLines(MONEY, "overall", both))).toEqual([
      ["Receipts", null, null, null],
      ["Customers", 50_000, 50_000, null],
      ["300-0001 · CUSTOMERS", 50_000, 50_000, null],
      // One project under a customer says nothing more, so it is not printed.
      ["MR ONE", 50_000, 50_000, null],
      ["Trading income", 180_000, 100_000, 80_000],
      ["550-0010 · AIRBNB", 180_000, 100_000, 80_000],
      // A building's units are together under it, by their own numbers; the period's largest first.
      ["TOWER", 165_000, 90_000, 75_000],
      ["A-2", 85_000, 60_000, 25_000],
      ["A-1", 80_000, 30_000, 50_000],
      ["GARDEN 1-2", 15_000, 10_000, 5_000],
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
    expect([closingOf(MONEY, whole), closingOf(MONEY, nov)]).toEqual([325_000, 325_000]);
  });

  it("puts the month before beside a month alone, with what changed, and each line's share of the receipts", () => {
    const columns = alone(MONEY, "overall");
    expect(columns.map((c) => [c.label, c.beside])).toEqual([["Nov 2026", undefined], ["Oct 2026", "before"], ["+/-", "change"], ["% of receipts", "share"]]);
    const lines = moneyLines(MONEY, "overall", columns);
    const at = (label: string) => { const l = lines.find((x) => x.label === label)!; return [...amounts(l, columns.slice(0, 3).map((c) => c.key)), l.cells.share?.pct ?? null]; };
    expect(at("Trading income")).toEqual([100_000, 80_000, 20_000, 66.7]);
    expect(at("550-0010 · AIRBNB")).toEqual([100_000, 80_000, 20_000, 66.7]);
    // Of a building or a unit, no share is said.
    expect(at("TOWER")).toEqual([90_000, 75_000, 15_000, null]);
    expect(at("A-1")).toEqual([30_000, 50_000, -20_000, null]);
    // What one month has and the other has not is still a change.
    expect(at("460-0001 · BANK LOAN")).toEqual([null, 200_000, -200_000, null]);
    expect(at("Total payments")).toEqual([55_000, 60_000, -5_000, 36.7]);
    expect(at("Receipts")).toEqual([null, null, null, null]);
    expect(at("Bank and cash at the end")).toEqual([325_000, 230_000, 95_000, null]);
    // More paid is worse, more received is not.
    const spent = lines.filter((l) => l.spent).map((l) => l.label);
    expect([spent[0], spent.at(-1), spent.includes("MR THREE"), spent.includes("TOWER")]).toEqual(["Cost of sales", "Total payments", true, false]);
  });

  it("has no month before the books start, and no share where hardly anything came in", () => {
    expect(alone(MONEY, "overall", "2026-10").map((c) => c.label)).toEqual(["Oct 2026", "% of receipts"]);
    expect(alone(MONEY, "cleaning").map((c) => c.label)).toEqual(["Nov 2026", "Oct 2026", "+/-"]);
    const little = plus({ part: "cleaning", month: "2026-11", row: "in:tradingIncome/550-0010", names: ["TOWER A-1"], sen: 1_999 });
    expect(alone(little, "cleaning")).toHaveLength(3);
    const enough = plus({ part: "cleaning", month: "2026-11", row: "in:tradingIncome/550-0010", names: ["TOWER A-1"], sen: 2_000 });
    expect(alone(enough, "cleaning")).toHaveLength(4);
  });

  it("shows a department its own rows alone, with no bank balance of its own", () => {
    expect(printed(moneyLines(MONEY, "cleaning", both))).toEqual([
      ["Receipts", null, null, null], ["Total receipts", 0, 0, 0],
      ["Payments", null, null, null],
      ["Expenses", 20_000, 20_000, null], ["651-0001 · CLEANING COSTS", 20_000, 20_000, null], ["MR THREE", 20_000, 20_000, null],
      ["Total payments", 20_000, 20_000, 0],
      ["Receipts less payments", -20_000, -20_000, 0],
    ]);
    expect(totalsOf(MONEY, "company", whole)).toEqual({ inSen: 200_000, outSen: 0, netSen: 200_000, loansSen: 200_000, withoutLoansSen: 0 });
    expect(totalsOf(MONEY, "company", nov).inSen).toBe(0);
  });

  it("gives a building a line where it says something: several units, and not all there is", () => {
    const paid = (place: string, sen: number): MoneyFigure => ({ part: "rental", month: "2026-11", row: "out:suppliers/400-0000", names: ["SUPPLIER FOUR", place], sen });
    const under = (...figures: MoneyFigure[]) => {
      const lines = moneyLines({ ...plus(...figures), buildings: { ...MONEY.buildings, "tower B-1 MS FIVE": "TOWER", "THE OLD TOWER B-2": "TOWER" } }, "rental", periodColumns("2026-11", 1));
      return lines.slice(lines.findIndex((l) => l.label === "SUPPLIER FOUR"), lines.findIndex((l) => l.id === "tot:out")).map((l) => [l.depth, l.label, l.hint ?? null, l.cells["2026-11"]!.amountSen]);
    };
    // All of them in one building: their full names, straight under the supplier.
    expect(under(paid("TOWER A-1", 4_000), paid("TOWER A-2", 6_000))).toEqual([[3, "SUPPLIER FOUR", null, 10_000], [4, "TOWER A-2", null, 6_000], [4, "TOWER A-1", null, 4_000]]);
    // A building between others is as large as its units together.
    expect(under(paid("TOWER A-1", 4_000), paid("TOWER A-2", 6_000), paid("HOUSE SEVEN", 8_000), paid("GARDEN 1-2", 7_000))).toEqual([
      [3, "SUPPLIER FOUR", null, 25_000],
      [4, "TOWER", "2 units", 10_000], [5, "A-2", null, 6_000], [5, "A-1", null, 4_000],
      [4, "HOUSE SEVEN", null, 8_000], [4, "GARDEN 1-2", null, 7_000],
    ]);
    // A project is in its building beside the units, by its own name where that does not begin with the building's.
    expect(under(paid("TOWER A-1", 4_000), paid("tower B-1 MS FIVE", 3_000), paid("THE OLD TOWER B-2", 2_000), paid("HOUSE SEVEN", 1_000)).slice(1)).toEqual([
      [4, "TOWER", "3 units", 9_000], [5, "A-1", null, 4_000], [5, "B-1 MS FIVE", null, 3_000], [5, "THE OLD TOWER B-2", null, 2_000], [4, "HOUSE SEVEN", null, 1_000],
    ]);
  });

  const lines = moneyLines(MONEY, "renovation", both);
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
    // A building's units are closed until it is clicked.
    const rental = moneyLines(MONEY, "rental", both);
    const shown = (clicked: Record<string, boolean>) => linesVisible(rental, 5, openRows(rental, false, { "in:tradingIncome/550-0010": true, ...clicked })).map((l) => l.label);
    expect(shown({})).not.toContain("A-1");
    expect(shown({ "in:tradingIncome/550-0010//TOWER": true })).toEqual(expect.arrayContaining(["TOWER", "A-1", "A-2", "GARDEN 1-2"]));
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

const entry = (jeNo: string, names: string[], over: Partial<MoneyEntry> = {}): MoneyEntry =>
  ({ jeNo, entryDate: "2026-11-05", sourceType: "PV", sourceDocNo: `PV-${jeNo}`, reference: `PV-${jeNo}`, names, who: null, place: null, note: null, bank: "BANK ONE", amountSen: 10_000, ...over });

describe("a name's own entries", () => {
  const lines = moneyLines(MONEY, "overall", both);
  const line = (id: string) => lines.find((l) => l.id === id)!;
  const heads = (l: (typeof lines)[number], list: MoneyEntry[]) => ledgerOf(l, list).said.map((c) => c.head);

  it("are its own out of the account's, down to the last name", () => {
    const list = [entry("1", ["SUPPLIER ONE", "HOUSE SEVEN"]), entry("2", ["SUPPLIER ONE", "HOUSE EIGHT"]), entry("3", ["SUPPLIER TWO", "HOUSE SEVEN"])];
    const own = (id: string) => ledgerOf(line(id), list).own.map((e) => e.jeNo);
    expect(own("out:suppliers/400-0000/SUPPLIER ONE/HOUSE EIGHT")).toEqual(["2"]);
    // A supplier with one project is the last name itself.
    expect(own("out:suppliers/400-0000/SUPPLIER TWO")).toEqual(["3"]);
  });

  it("say what the lines above them do not", () => {
    const unit = line("in:tradingIncome/550-0010/TOWER A-2");
    const stay = entry("1", ["TOWER A-2"], { who: "AIRBNB", place: "TOWER A-2" });
    // The unit is the line itself, and whom it came from is in the account's own name.
    expect(heads(unit, [stay])).toEqual(["Date", "Bank or cash", "Ref"]);
    expect(heads(unit, [stay, { ...stay, note: "HM-ONE", who: "MR ONE" }])).toEqual(["Date", "Description", "Who", "Bank or cash", "Ref"]);
    expect(heads(line("out:suppliers/400-0000/SUPPLIER TWO"), [entry("3", ["SUPPLIER TWO", "HOUSE SEVEN"], { place: "HOUSE SEVEN" })])).toEqual(["Date", "Unit or project", "Bank or cash", "Ref"]);
    // A unit let under two listings: which of the two each entry was for.
    expect(heads(unit, [stay, { ...stay, place: "TOWER A-2 (2)" }])).toEqual(["Date", "Unit or project", "Bank or cash", "Ref"]);
    // A document people have no name for is known by its number, or by the entry's.
    const ref = (over: Partial<MoneyEntry>) => { const { said, own } = ledgerOf(unit, [{ ...stay, ...over }]); return said.at(-1)!.of(own[0]!); };
    expect([ref({}), ref({ reference: null }), ref({ reference: null, sourceDocNo: null })]).toEqual(["PV-1", "PV-1", "1"]);
  });

  it("are a debit when money went out and a credit when it came in, what goes against the line the other", () => {
    const [income, cost] = [line("in:tradingIncome/550-0010/TOWER A-2"), line("out:suppliers/400-0000/SUPPLIER TWO")];
    expect([sidesOf(income, 700), sidesOf(income, -50), sidesOf(cost, 700), sidesOf(cost, -50)]).toEqual([
      { debitSen: 0, creditSen: 700 }, { debitSen: 50, creditSen: 0 }, { debitSen: 700, creditSen: 0 }, { debitSen: 0, creditSen: 50 },
    ]);
  });
});

describe("Excel and PDF", () => {
  it("have the lines as the page has them, a blank where a month has nothing", () => {
    const sheet = moneySheet(both, moneyLines(MONEY, "renovation", both));
    expect(sheet.columns).toEqual([{ label: "Total Oct–Nov 2026", kind: "amount", edge: true }, { label: "Nov 2026", kind: "amount", edge: false }, { label: "Oct 2026", kind: "amount", edge: false }]);
    expect(sheet.rows.find((r) => r.label === "Customers")!.cells).toEqual([50_000, 50_000, ""]);
    expect(sheet.rows[0]).toEqual({ kind: "block", depth: 0, label: "Receipts", cells: [] });
    expect(sheet.longNames).toBe(false);
  });

  it("have what stands beside a month alone, and the entries that are open under a name", () => {
    const columns = alone(MONEY, "rental");
    const unit = "in:tradingIncome/550-0010/TOWER A-2";
    const sheet = moneySheet(columns, moneyLines(MONEY, "rental", columns), (l) => (l.id === unit ? [entry("1", ["TOWER A-2"], { note: "HM-ONE", amountSen: 60_000 }), entry("2", ["TOWER A-1"])] : []));
    expect(sheet.columns.map((c) => [c.label, c.kind])).toEqual([["Nov 2026", "amount"], ["Oct 2026", "amount"], ["+/-", "amount"], ["% of receipts", "pct"]]);
    const at = sheet.rows.findIndex((r) => r.label === "TOWER (2 units)");
    expect(sheet.rows.slice(at - 1, at + 4).map((r) => [r.depth, r.label, ...r.cells])).toEqual([
      [2, "550-0010 · AIRBNB", 100_000, 80_000, 20_000, 100],
      [3, "TOWER (2 units)", 90_000, 75_000, 15_000, ""],
      [4, "A-2", 60_000, 25_000, 35_000, ""],
      [5, "05/11/2026 · HM-ONE · BANK ONE · PV-1", 60_000, "", "", ""],
      [4, "A-1", 30_000, 50_000, -20_000, ""],
    ]);
    // An entry says a sentence, so the names get more room.
    expect(sheet.longNames).toBe(true);
    // Months together: an entry counts in the period and in its own month.
    const several = moneySheet(both, moneyLines(MONEY, "rental", both), (l) => (l.id === unit ? [entry("1", ["TOWER A-2"], { entryDate: "2026-10-05", amountSen: 25_000 })] : []));
    expect(several.rows.find((r) => r.label.startsWith("05/10/2026"))!.cells).toEqual([25_000, "", 25_000]);
  });
});
