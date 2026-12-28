// Conts only (not part of Houzs's code): Profit and loss · Rental by contract type (finance, 18 Dec 2026: the P&L design).
// chew, 22 Dec 2026: "这样可以分成两个报表吗？ 一个是根据unit report的， 一个是根据总账的". Each has a column for every kind of
// contract (PS, LT, LM, R2R) and one for the whole of Rental:
//   · Records (recordsLines): the Unit report's own figures down to Operator income. chew: "rental 的income 应该就是operator
//     的income / 但我其实还是希望有上面是有这些income ， cost ，只是到最后他的operator income就是等于我实际的operator income".
//     Below it, in Total rental alone, what the department itself earns and spends, from the ledger ("还有就是rental部门的开销
//     没在unit report 的"), less what owners paid back of it ("o2 拿回的应该和我的付款抵消"). After Net profit, what the company
//     keeps of the units' deductions ("可以显示在net profit过后");
//   · Ledger (typeLines): the accounts, a unit's line in the column of its contract type in the line's month.
// ledgerComparison goes from the first's profit to the second's by figures the two pages show, so no step is a guess.
import { fmtSenPlain } from "../vendor/shared/format";
import { pnlLines, type FlatLine, type MonthColumn, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import { lessLines, pctOf, type SideColumn, type Tiles } from "./profitAndLossData";

const COLUMNS = ["ps", "lt", "lm", "r2r"] as const;
export type RentalColumn = (typeof COLUMNS)[number];

/** The five columns. `cumulative` marks Total rental, banded as the months-together column is; `totalKey`, its cells' key. */
export const splitColumns = (periodName: string, totalKey = "total"): Array<MonthColumn & { sub: string }> => [
  { key: "ps", label: "PS", sub: "Profit sharing · Pkg A, B, D", from: "", to: "", cumulative: false },
  { key: "lt", label: "LT", sub: "Long term · Pkg C", from: "", to: "", cumulative: false },
  { key: "lm", label: "LM", sub: "Listing management", from: "", to: "", cumulative: false },
  { key: "r2r", label: "R2R", sub: "Rent to rent", from: "", to: "", cumulative: false },
  { key: totalKey, label: "Total rental", sub: periodName, from: "", to: "", cumulative: true },
];

/* ── What the records answer (GET /accounting/reports/rental-split) ─────── */

const FIGURES = ["income", "cleaning", "utilities", "additional", "misc", "ownerBase", "topUp", "rentBack", "late"] as const;
/** A contract type's month on the Unit report, in sen: its own columns. `rentBack`: a long-term unit's rent taken back from
    an owner (O2); `late`: late changes to earlier months, what they leave the company. */
export type ColumnFigures = Record<(typeof FIGURES)[number], number>;
export type PaidBack = { code: string; name: string; amountSen: number };
/** A month, or a period (addSplits). Money in sen. */
export type RentalSplit = {
  columns: Record<RentalColumn, ColumnFigures>;
  /** Units in no column: the company's own use, and with no contract that month. */
  leftOut: { own: number; none: number };
  /** The columns' cleans at their internal cost, and how many have none. */
  cleaning: { internalSen: number; cleans: number; noCost: number };
  /** Of the additional deductions, contractors' repairs; the technicians' jobs at their department charge. Both are Maintenance's income. */
  repairsSen: number;
  jobsSen: number;
  /** The payments owners paid back (O2), by the account they were booked on, below zero what they paid for us; what the
      ledger's own entries for them have on those accounts already, signed the same; and the charges and credits for no
      payment of Rental's. */
  paidBack: PaidBack[];
  booked: PaidBack[];
  o2Left: { chargesSen: number; creditsSen: number };
};

const sumOf = (list: readonly ColumnFigures[]): ColumnFigures =>
  Object.fromEntries(FIGURES.map((f) => [f, list.reduce((n, x) => n + x[f], 0)])) as ColumnFigures;

/** One entry for each account, in order. */
function byAccount(list: readonly PaidBack[]): PaidBack[] {
  const of = new Map<string, PaidBack>();
  for (const x of list) of.set(x.code, { ...x, amountSen: x.amountSen + (of.get(x.code)?.amountSen ?? 0) });
  return [...of.values()].sort((a, b) => a.code.localeCompare(b.code));
}
const sumBack = (list: readonly PaidBack[]): number => list.reduce((n, x) => n + x.amountSen, 0);

/** Months added together. A unit left out in several months is one unit: the most of any month. */
export function addSplits(list: readonly RentalSplit[]): RentalSplit {
  const add = (of: (s: RentalSplit) => number): number => list.reduce((n, s) => n + of(s), 0);
  const most = (of: (s: RentalSplit) => number): number => Math.max(0, ...list.map(of));
  return {
    columns: Object.fromEntries(COLUMNS.map((k) => [k, sumOf(list.map((s) => s.columns[k]))])) as RentalSplit["columns"],
    leftOut: { own: most((s) => s.leftOut.own), none: most((s) => s.leftOut.none) },
    cleaning: { internalSen: add((s) => s.cleaning.internalSen), cleans: add((s) => s.cleaning.cleans), noCost: add((s) => s.cleaning.noCost) },
    repairsSen: add((s) => s.repairsSen),
    jobsSen: add((s) => s.jobsSen),
    paidBack: byAccount(list.flatMap((s) => s.paidBack)),
    booked: byAccount(list.flatMap((s) => s.booked)),
    o2Left: { chargesSen: add((s) => s.o2Left.chargesSen), creditsSen: add((s) => s.o2Left.creditsSen) },
  };
}

const netIncomeOf = (f: ColumnFigures): number => f.income - f.cleaning - f.utilities - f.additional - f.misc;
const ownersOf = (f: ColumnFigures): number => f.ownerBase + f.topUp - f.rentBack;
/** The Unit report's Operator share / Rent Income. */
const operatorOf = (f: ColumnFigures): number => netIncomeOf(f) - ownersOf(f) + f.late;
const allOf = (s: RentalSplit): ColumnFigures => sumOf(COLUMNS.map((k) => s.columns[k]));

/* ── The department's own lines, from the ledger ────────────────────────── */

/* The accounts the Unit report has the figures of: the stays, the rents and the fees; the units' utilities; their
   cleaning; what owners are paid. Every other account of Rental's is the department's own. */
const UNIT_INCOME = new Set(["550-0000", "550-0010", "550-0020", "550-0030", "550-0040", "550-0050", "550-0060", "550-0070", "550-0100"]);
const UTILITIES = new Set(["650-0010", "650-0020", "650-0030", "650-0130"]);
const CLEANING = new Set(["650-0040", "670-0000"]);
const OWNERS = new Set(["651-0000", "652-0000"]);
const UNIT_COSTS = new Set([...UTILITIES, ...CLEANING, ...OWNERS]);

const INCOME_BLOCKS = ["tradingIncome", "otherIncome"];
const COST_BLOCKS = ["costOfSales", "expenses", "taxation"];
/** The ledger's lines in these blocks, headings and accounts, without the blocks' own titles and totals. */
const inBlocks = (ledger: readonly FlatLine[], blocks: readonly string[]): FlatLine[] => blocks.flatMap((b) => {
  const [from, to] = [`blk:${b}`, `tot:${b}`].map((id) => ledger.findIndex((l) => l.id === id));
  /* A heading's id is its own in one block alone. */
  return from! < 0 || to! < 0 ? [] : ledger.slice(from! + 1, to).map((l) => ({ ...l, id: `${b}:${l.kind}:${l.id}` }));
});
const sumRows = (lines: readonly FlatLine[], codes?: ReadonlySet<string>): number =>
  lines.reduce((n, l) => (l.kind === "row" && (!codes || codes.has(l.code ?? "")) ? n + l.amountSen : n), 0);

/** Headings and accounts with other amounts: an account `amountOf` has none for goes, and so does a heading left with
    nothing under it; a heading is the sum of what is under it. */
function recut(lines: readonly FlatLine[], amountOf: (account: FlatLine) => number | null): FlatLine[] {
  const out: FlatLine[] = [];
  /* Backwards, so a heading is met after what is under it: under[d] is the sum of the lines at depth d since the last heading above them. */
  const under: number[] = [];
  for (const l of [...lines].reverse()) {
    const holds = (out[out.length - 1]?.depth ?? 0) > l.depth;
    const amountSen = l.kind === "row" ? amountOf(l) : holds ? under[l.depth + 1] ?? 0 : null;
    if (l.kind !== "row") under[l.depth + 1] = 0;
    if (amountSen === null) continue;
    out.push({ ...l, amountSen });
    under[l.depth] = (under[l.depth] ?? 0) + amountSen;
  }
  return out.reverse();
}

/** What Rental earns and spends of its own. What owners paid back comes off the account of the payment, and what they paid
    for us goes onto its own: a line of its own when the period has none for it. The ledger's entries for the same (`booked`,
    written when a month is made final) are put back first, so the page says the same before that and after. One on an
    account of the units' is on neither side of the page: the Unit report's figure has not the payment. */
function departmentLines(split: RentalSplit, ledger: readonly FlatLine[]): { income: FlatLine[]; expenses: FlatLine[]; back: PaidBack[]; booked: PaidBack[] } {
  const [back, booked] = [split.paidBack, split.booked].map((list) => list.filter((x) => !UNIT_COSTS.has(x.code))) as [PaidBack[], PaidBack[]];
  const left = new Map([...booked, ...back].map((x) => [x.code, x.name]));
  const shown = (code: string, ledgerSen: number): number | null => {
    left.delete(code);
    const paidSen = ledgerSen + (booked.find((x) => x.code === code)?.amountSen ?? 0);
    const off = back.find((x) => x.code === code);
    return paidSen === 0 && !off ? null : paidSen - (off?.amountSen ?? 0);
  };
  const expenses = recut(inBlocks(ledger, COST_BLOCKS), (l) => (UNIT_COSTS.has(l.code ?? "") ? null : shown(l.code ?? "", l.amountSen)));
  for (const [code, name] of [...left]) {
    const amountSen = shown(code, 0);
    if (amountSen !== null) expenses.push({ id: `back:${code}`, label: `${code} · ${name}`, kind: "row", depth: 1, amountSen, pct: null, code });
  }
  return {
    income: recut(inBlocks(ledger, INCOME_BLOCKS), (l) => (UNIT_INCOME.has(l.code ?? "") || l.amountSen === 0 ? null : l.amountSen)),
    expenses, back, booked,
  };
}

/* ── The statement from the records ─────────────────────────────────────── */

type Cells = MonthlyLine["cells"];
const line = (id: string, label: string, kind: MonthlyLine["kind"], depth: number, cells: Cells = {}): MonthlyLine => ({ id, label, kind, depth, cells });
const inTotal = (amountSen: number, incomeSen?: number): Cells => ({ total: { amountSen, pct: incomeSen === undefined ? null : pctOf(amountSen, incomeSen) } });

/** What the units are charged, less the part that is a team's income: the rest is Rental's to keep. */
const keptLines = (id: string, label: string, chargedSen: number, teamSen: number, team: string): MonthlyLine[] => (teamSen === 0 ? [line(id, label, "row", 1, inTotal(chargedSen))] : [
  line(id, label, "category", 1, inTotal(chargedSen - teamSen)),
  line(`${id}:charged`, "Charged to the units", "row", 2, inTotal(chargedSen)),
  line(`${id}:team`, team, "row", 2, inTotal(0 - teamSen)),
]);

/** The statement, as lines with a cell per column. `ledger`: the Rental P&L's lines for the same period (Rental less its
    two teams). A `split:` line a contract type has no figure on has no cell there: the page prints a dash. */
export function recordsLines(split: RentalSplit, ledger: readonly FlatLine[]): MonthlyLine[] {
  const all = allOf(split);
  const figures = [...COLUMNS.map((k) => [k, split.columns[k]] as const), ["total", all] as const];
  const each = (of: (f: ColumnFigures) => number): Cells => Object.fromEntries(figures.map(([k, f]) => [k, { amountSen: of(f), pct: null }]));
  const own = departmentLines(split, ledger);
  const [incomeSen, expensesSen] = [sumRows(own.income), sumRows(own.expenses)];
  const netSen = operatorOf(all) + incomeSen - expensesSen;
  const keptSen = all.cleaning - split.cleaning.internalSen + all.misc + all.additional - split.repairsSen - split.jobsSen;
  const listed = (lines: readonly FlatLine[]): MonthlyLine[] => lines.map(({ amountSen, pct: _pct, ...l }) => ({ ...l, cells: inTotal(amountSen) }));
  return [
    line("split:income", "Income", "total", 0, each((f) => f.income)),
    line("split:blk:deductions", "Deductions", "block", 0),
    line("split:cleaning", "Cleaning", "row", 1, each((f) => f.cleaning)),
    line("split:utilities", "Utilities", "row", 1, each((f) => f.utilities)),
    line("split:additional", "Additional deductions", "row", 1, each((f) => f.additional)),
    line("split:misc", "Misc", "row", 1, each((f) => f.misc)),
    line("split:net", "Net income", "total", 0, each(netIncomeOf)),
    line("split:blk:owners", "Owners' part", "block", 0),
    line("split:owners:base", "Share or rent (O1, LT / GRR)", "row", 1, each((f) => f.ownerBase)),
    line("split:owners:topup", "Yearly GRR top-up", "row", 1, each((f) => f.topUp)),
    ...(all.rentBack ? [line("split:owners:back", "Rent taken back from an owner (O2)", "row", 1, { lt: { amountSen: 0 - all.rentBack, pct: null }, ...inTotal(0 - all.rentBack) })] : []),
    line("split:owners", "Total owners' part", "total", 0, each(ownersOf)),
    ...(figures.some(([, f]) => f.late !== 0) ? [line("split:late", "Late changes to earlier months", "row", 0, each((f) => f.late))] : []),
    line("net:operator", "Operator income", "net", 0, Object.fromEntries(figures.map(([k, f]) => [k, { amountSen: operatorOf(f), pct: pctOf(operatorOf(f), f.income) }]))),
    line("blk:otherIncome", "Other income", "block", 0),
    ...listed(own.income),
    line("tot:otherIncome", "Total other income", "total", 0, inTotal(incomeSen)),
    line("blk:expenses", "Expenses", "block", 0),
    ...listed(own.expenses),
    line("tot:expenses", "Total expenses", "total", 0, inTotal(expensesSen)),
    line("net:net", "Net profit", "net", 0, inTotal(netSen, all.income)),
    line("blk:kept", "Added back: what Rental keeps of the deductions", "block", 0),
    ...keptLines("kept:cleaning", "Cleaning", all.cleaning, split.cleaning.internalSen, "Less the cleans' internal cost, which is Cleaning's income"),
    line("kept:misc", "Misc", "row", 1, inTotal(all.misc)),
    ...keptLines("kept:additional", "Additional deductions", all.additional, split.repairsSen, "Less contractors' repairs, which are Maintenance's income"),
    ...(split.jobsSen ? [line("kept:jobs", "Less Maintenance's jobs, at the department charge", "row", 1, inTotal(0 - split.jobsSen))] : []),
    line("net:after", "Net profit after add-backs", "net", 0, inTotal(netSen + keptSen, all.income)),
  ];
}

/** The four figures on top: Operator income, the income, and all that comes off it, late changes included. */
export function splitTilesOf(split: RentalSplit): Tiles {
  const all = allOf(split);
  const profitSen = operatorOf(all);
  return { profitSen, incomeSen: all.income, costSen: all.income - profitSen, marginPct: pctOf(profitSen, all.income) };
}

const rm = (sen: number): string => `RM ${fmtSenPlain(sen)}`;
const units = (n: number): string => `${n} ${n === 1 ? "unit" : "units"}`;
/** Owner charges and credits in words, without the one there is none of; empty when there is neither. */
const o2Words = (chargesSen: number, creditsSen: number): string =>
  [...(chargesSen ? [`charges of ${rm(chargesSen)}`] : []), ...(creditsSen ? [`credits of ${rm(creditsSen)}`] : [])].join(" and ");

/** How the page says its figures are worked out, and what it leaves out. `several`: the period is more than a month. */
export function recordsNotes(split: RentalSplit, several: boolean): string[] {
  const { leftOut, cleaning: { noCost }, o2Left } = split;
  const accounts = (ofUnits: boolean, forUs: boolean) => split.paidBack.filter((x) => UNIT_COSTS.has(x.code) === ofUnits && x.amountSen < 0 === forUs);
  const codes = (list: readonly PaidBack[]): string => list.map((x) => x.code).sort().join(", ");
  const [back, forUs, unitsBack, unitsForUs] = [accounts(false, false), accounts(false, true), accounts(true, false), accounts(true, true)];
  const out = [...(leftOut.own ? [`${units(leftOut.own)} kept for the company's own use`] : []), ...(leftOut.none ? [`${units(leftOut.none)} with no contract that month`] : [])];
  const o2 = o2Words(o2Left.chargesSen, o2Left.creditsSen);
  return [
    "Down to Operator income: the Unit report's figures, each unit in the column of its contract that month. Operator income is the report's Operator share / Rent Income, before the agent's cut.",
    "Below it, in Total rental alone: Rental's own accounts in the ledger, the ones the Unit report has no figure for.",
    ...(back.length ? [`${rm(sumBack(back))} that owners paid back (O2) is off the accounts the payments were booked on: ${codes(back)}.`] : []),
    ...(forUs.length ? [`${rm(0 - sumBack(forUs))} that owners paid for us (O2) is on the accounts it is for: ${codes(forUs)}.`] : []),
    ...(out.length ? [`In no column${several ? ", in the month with the most of them" : ""}: ${out.join(" and ")}.`] : []),
    ...(noCost ? [`${noCost} finished ${noCost === 1 ? "clean has" : "cleans have"} no internal cost, so nothing is taken off for ${noCost === 1 ? "it" : "them"}.`] : []),
    ...(unitsBack.length + unitsForUs.length ? [`Owner ${o2Words(sumBack(unitsBack), 0 - sumBack(unitsForUs))} (O2) on the units' own accounts are on no line here: ${codes([...unitsBack, ...unitsForUs])}.`] : []),
    ...(o2 ? [`Other owner ${o2} (O2) take back no payment of Rental's, so they are on no line here.`] : []),
  ];
}

/* ── The records and the ledger compared (finance, 21 Dec 2026) ──────────── */

export const COMPARISON_COLUMN: SideColumn = { key: "total", label: "Total rental" };

/** From this page's last profit to Rental's in the ledger (its line on Overall): what each step adds, a minus in brackets.
    Income, utilities, owners and what owners paid back are in both, at two amounts; the rest is on one side alone.
    `ledger`: as recordsLines'. */
export function ledgerComparison(split: RentalSplit, ledger: readonly FlatLine[]): MonthlyLine[] {
  const all = allOf(split);
  const costs = inBlocks(ledger, COST_BLOCKS);
  const cleaningSen = sumRows(costs, CLEANING);
  const { back, booked } = departmentLines(split, ledger);
  const step = (id: string, label: string, kind: MonthlyLine["kind"], depth: number, amountSen: number): MonthlyLine => line(`cmp:${id}`, label, kind, depth, inTotal(amountSen));
  /* The Unit report's amount goes out and the ledger's comes in; a cost the other way round. */
  const both = (id: string, label: string, reportSen: number, ledgerSen: number): MonthlyLine[] => [
    step(id, label, "category", 1, ledgerSen + reportSen),
    step(`${id}:report`, "On the Unit report", "row", 2, reportSen), step(`${id}:ledger`, "In the ledger", "row", 2, ledgerSen),
  ];
  const last = recordsLines(split, ledger).find((l) => l.id === "net:after")!.cells.total!.amountSen;
  return [
    step("page", "Net profit after add-backs, on this page", "net", 0, last),
    ...both("income", "Income", 0 - all.income, sumRows(inBlocks(ledger, INCOME_BLOCKS), UNIT_INCOME)),
    ...both("utilities", "Utilities", all.utilities, 0 - sumRows(costs, UTILITIES)),
    ...both("owners", "Owners' part, with late changes", ownersOf(all) - all.late, 0 - sumRows(costs, OWNERS)),
    ...(cleaningSen ? [step("cleaning", "Cleaning booked under Rental", "row", 1, 0 - cleaningSen)] : []),
    step("cleans", "The cleans' internal cost, which is not booked", "row", 1, split.cleaning.internalSen),
    step("repairs", "Contractors' repairs, on the Maintenance page", "row", 1, split.repairsSen),
    ...(split.jobsSen ? [step("jobs", "Maintenance's jobs, which are not booked", "row", 1, split.jobsSen)] : []),
    ...(back.length + booked.length ? both("back", "Payments owners paid back (O2)", 0 - sumBack(back), sumBack(booked)) : []),
    step("ledger", "Rental's net profit in the ledger, as on Overall", "net", 0, ledger.find((l) => l.id === "net:net")?.amountSen ?? 0),
  ];
}

/* ── The statement from the ledger (GET /accounting/reports/rental-ledger) ── */

type Side = { incomeSen: number; costSen: number };
/** A period's P&L for each contract type, and what is in Total rental alone: lines with no unit, on a unit kept for the
    company's own use, and on one with no contract that month. */
export type RentalLedger = { columns: Record<RentalColumn, Parameters<typeof pnlLines>[0]>; left: Record<"noUnit" | "own" | "none", Side> };

/** The four contract types' columns, to stand beside the period's own; each % is of its own income. */
export const typeLines = (r: RentalLedger): Array<{ key: string; lines: FlatLine[] }> => COLUMNS.map((k) => ({ key: k, lines: lessLines(pnlLines(r.columns[k]), []) }));

/** What the four columns do not have, in words. `called`: what the two sides are on the statement; on Receipts and payments
    they are receipts and payments. */
export function typeNotes({ left }: Pick<RentalLedger, "left">, called: Record<keyof Side, string> = { incomeSen: "income", costSen: "costs" }): string[] {
  const words = (what: string, { incomeSen, costSen }: Side): string[] => {
    const sides = [...(incomeSen ? [`${called.incomeSen} of ${rm(incomeSen)}`] : []), ...(costSen ? [`${called.costSen} of ${rm(costSen)}`] : [])];
    return sides.length ? [`${sides.join(" and ")} ${what}`] : [];
  };
  const parts = [...words("with no unit", left.noUnit), ...words("on units kept for the company's own use", left.own), ...words("on units with no contract that month", left.none)];
  return [
    "Each line is in the column of the contract its unit had in the line's month.",
    ...(parts.length ? [`In Total rental alone: ${parts.join("; ")}.`] : []),
  ];
}
