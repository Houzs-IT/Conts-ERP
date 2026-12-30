// Conts only (not part of Houzs's code): Profit and loss · Renovation by the orders (owner, 29 Dec 2026: "reno 我要有performance
// （当月的sales） 和 actual 的reno PNL"). The page's switch has both, and opens on the first:
//   · Performance: the renovation orders signed in the period, less what they are expected to cost, whatever was billed for
//     them or spent on them so far (GET /accounting/reports/reno-performance; which orders count and at what share is in the
//     backend's acc/reno-performance.ts);
//   · Actual: the department in the ledger, as every other view's, by brand too (owner, 29 Dec 2026).
// Below the orders and their expected cost, Performance has the ledger's own lines: salaries, every other cost, the
// expenses. So it differs from Actual by the income and the cost of the projects alone, and actualComparison goes from one
// net profit to the other by those. A brand is a column, in the period and in each of its months (owner, 30 Dec 2026): a The
// Conts order is a package at one price, a Dream Crafter order goes by kind of work.
import { pctLabel } from "../pages/renovation/shared";
import { fmtDate } from "../vendor/shared/format";
import { mergeColumns, type FlatLine, type MonthColumn, type MonthlyLine } from "../vendor/scm/lib/report-monthly";
import type { SheetTable } from "../vendor/scm/lib/report-sheet";
import { count } from "./pnlRecords";
import { inBlocks, lessLines, periodWords, recut, sideSheet, sumRows, withPcts, type SideColumn } from "./profitAndLossData";
import type { StatementColumn } from "./statementParts";

/* ── What the backend answers ───────────────────────────────────────────── */

export const RENO_KINDS = ["package", "fixture", "carpentry", "furniture", "setup", "fee"] as const;
export type RenoKind = (typeof RENO_KINDS)[number];
export type RenoBrand = "theconts" | "dreamcrafter";
/** The expected cost of each kind, in basis points of its price. */
export type CostShares = Record<RenoKind, number>;
/** The shares from a month on, until the next set. */
export type CostShareSet = CostShares & { fromMonth: string; setBy: string | null; setAt: string | null };
export type RenoOrder = {
  docNo: string; name: string;
  /** Null on an ordinary order: whose it is shows once it is a contract. */
  brand: RenoBrand | null;
  orderDate: string; signedOn: string | null; salesSen: number;
  /** Why it is not counted; null when it is. */
  why: null | "autocount" | "other_month" | "not_contract";
};
/** What the orders signed in a period come to. */
export type SignedOrders = {
  /** The kinds that have orders. `ratesBp`: the shares the period's months were worked out at. */
  kinds: Array<{ kind: RenoKind; salesSen: number; costSen: number; ratesBp: number[] }>;
  /** Dream Crafter's discounts, below zero: they lower the sales and not the cost. */
  discountSen: number;
};
export type RenoPerformanceAnswer = SignedOrders & {
  /** The first month that has shares; null when none are set. Nothing before it is counted or listed. */
  startMonth: string | null;
  /** Each month (YYYY-MM) that has orders counted. */
  months: Array<SignedOrders & { month: string }>;
  orders: RenoOrder[];
  /** Products no income account says the kind of: their price is with the fee and others. */
  unsorted: string[];
  rates: CostShareSet[];
};

export const KIND_LABEL: Record<RenoKind, string> = {
  package: "Packages", fixture: "Fixture", carpentry: "Carpentry", furniture: "Furniture and fittings", setup: "Unit set-up", fee: "Project management fee and others",
};
export const BRAND_LABEL: Record<RenoBrand, string> = { theconts: "The Conts", dreamcrafter: "Dream Crafter" };
const BRANDS = ["theconts", "dreamcrafter"] as const;
/** Each brand's kinds: The Conts sells one package, a Dream Crafter order is every other kind. */
export const KINDS_OF: Record<RenoBrand, RenoKind[]> = { theconts: ["package"], dreamcrafter: RENO_KINDS.filter((k) => k !== "package") };

/** The shares a month's orders are worked out at: the newest set up to it; nothing before the first. */
export function sharesAt(rates: readonly CostShareSet[], month: string): CostShares {
  const set = rates.filter((r) => r.fromMonth <= month).sort((a, b) => a.fromMonth.localeCompare(b.fromMonth)).at(-1);
  return Object.fromEntries(RENO_KINDS.map((k) => [k, set?.[k] ?? 0])) as CostShares;
}

/* ── By brand ───────────────────────────────────────────────────────────── */

/** A column of a period's or a month's: one brand's (`split`), or the two together's. */
export type BrandColumn = StatementColumn & { split?: RenoBrand };
/** The key of a brand's cells; the two together have their period's own. */
const brandKey = (period: string, brand: RenoBrand): string => `${period}:${brand}`;

/** Three columns for each of the periods: the brands, then the two together, banded as the months-together column is
    (`cumulative`). A period alone says under them what each brand sells; several each have their name over their three. */
export const brandColumns = (periods: readonly MonthColumn[]): BrandColumn[] => periods.flatMap((p) => {
  const said = (sub: string) => (periods.length > 1 ? { headerGroup: p.label } : { sub });
  const brand = (split: RenoBrand, sub: string): BrandColumn => ({ ...p, key: brandKey(p.key, split), label: BRAND_LABEL[split], cumulative: false, split, ...said(sub) });
  return [brand("theconts", "Whole packages"), brand("dreamcrafter", "By kind of work"), { ...p, label: "Total renovation", cumulative: true, ...said(periodWords(p)) }];
});

/** The ledger's P&L for a column's months: the department's, and its The Conts team's. */
export type RenoLedger = { key: string; supply: FlatLine[]; theConts: FlatLine[] };

/** The department's P&L in the ledger, and each brand's: every line that is not The Conts' is Dream Crafter's, as in the
    ledger, those of no team too. An account the two brands cancel out on is no line of the department's: put back at nothing,
    so that each brand has its own. */
function byBrand({ supply, theConts }: RenoLedger): Record<RenoBrand | "total", FlatLine[]> {
  const total = mergeColumns([{ key: "supply", lines: supply }, { key: "theconts", lines: theConts }])
    .map(({ cells, ...l }): FlatLine => ({ ...l, amountSen: cells.supply?.amountSen ?? 0, pct: null }));
  return { total, theconts: theConts, dreamcrafter: lessLines(total, [theConts]) };
}

type ColumnLines = { key: string; lines: FlatLine[] };
/** A period's lines in its three columns, the whole first: it has every line the brands have. */
const inColumns = (period: string, linesOf: (brand: RenoBrand | "total") => FlatLine[]): ColumnLines[] =>
  [{ key: period, lines: withPcts(linesOf("total")) }, ...BRANDS.map((b) => ({ key: brandKey(period, b), lines: withPcts(linesOf(b)) }))];

/** Actual's lines for one of the periods, in its three columns. */
export function actualLines(ledger: RenoLedger): ColumnLines[] {
  const of = byBrand(ledger);
  return inColumns(ledger.key, (brand) => of[brand]);
}

/* ── Performance's statement ────────────────────────────────────────────── */

/* What the expected cost stands in for: the projects' own costs (601 to 604), an estimate of them (629), what suppliers
   took back or took off (690), and the stock (600, 699). */
const PROJECT_COSTS = /^(60[0-4]|629|690|699)-/;
const isProjectCost = (l: FlatLine): boolean => PROJECT_COSTS.test(l.code ?? "");

const sum = (list: ReadonlyArray<{ salesSen: number; costSen: number }>, of: "salesSen" | "costSen"): number => list.reduce((n, x) => n + x[of], 0);

/** One column: its orders and their expected cost, then the ledger's other lines, with the profits moved by the difference. */
function columnLines(p: SignedOrders, brand: RenoBrand | "total", ledger: readonly FlatLine[]): FlatLine[] {
  const kinds = p.kinds.filter((k) => brand === "total" || KINDS_OF[brand].includes(k.kind));
  const discountSen = brand === "theconts" ? 0 : p.discountSen;
  const salesSen = sum(kinds, "salesSen") + discountSen;
  const expectedSen = sum(kinds, "costSen");
  const booked = recut(inBlocks(ledger, ["costOfSales"]), (l) => (isProjectCost(l) ? null : l.amountSen));
  const costSen = expectedSen + sumRows(booked);
  const fromGross = ledger.slice(ledger.findIndex((l) => l.id === "net:gross"));
  const movedSen = salesSen - costSen - fromGross[0]!.amountSen;
  const line = (id: string, label: string, kind: FlatLine["kind"], depth: number, amountSen = 0): FlatLine => ({ id, label, kind, depth, amountSen, pct: null });
  return [
    line("blk:tradingIncome", "Trading income", "block", 0),
    line("perf:sales", "Orders signed", "category", 1, salesSen),
    ...kinds.map((k) => line(`perf:sales:${k.kind}`, KIND_LABEL[k.kind], "row", 2, k.salesSen)),
    ...(discountSen ? [line("perf:sales:discount", "Discount", "row", 2, discountSen)] : []),
    line("tot:tradingIncome", "Total income", "total", 0, salesSen),
    line("blk:costOfSales", "Cost of sales", "block", 0),
    line("perf:cost", "Expected cost of these orders", "category", 1, expectedSen),
    ...kinds.map((k) => line(`perf:cost:${k.kind}`, `${KIND_LABEL[k.kind]}, at ${k.ratesBp.map(pctLabel).join(" and ")}`, "row", 2, k.costSen)),
    line("perf:booked", "Other cost of sales, as booked", "category", 1, sumRows(booked)),
    ...booked.map((l) => ({ ...l, depth: l.depth + 1 })),
    line("tot:costOfSales", "Total cost of sales", "total", 0, costSen),
    ...fromGross.map((l) => (l.kind === "net" ? { ...l, amountSen: l.amountSen + movedSen } : l)),
  ];
}

/** The statement: each of the periods in its three columns. `whole`: the first one's lines, the two brands together. */
export function renoStatement(periods: ReadonlyArray<RenoLedger & { signed: SignedOrders }>): { lines: MonthlyLine[]; whole: FlatLine[] } {
  const columns = periods.flatMap((p) => {
    const ledger = byBrand(p);
    return inColumns(p.key, (brand) => columnLines(p.signed, brand, ledger[brand]));
  });
  return { lines: mergeColumns(columns), whole: columns[0]!.lines };
}

/* ── Compared with Actual ───────────────────────────────────────────────── */

export const RENO_COLUMN: SideColumn = { key: "total", label: "Total renovation" };

/** From the net profit on this page to the one on Actual: what each step adds, a minus in brackets. `whole`: renoStatement's;
    `supply`: the ledger's for the same months. */
export function actualComparison(whole: readonly FlatLine[], supply: readonly FlatLine[]): MonthlyLine[] {
  const amountIn = (lines: readonly FlatLine[]) => (id: string): number => lines.find((l) => l.id === id)?.amountSen ?? 0;
  const [here, actual] = [amountIn(whole), amountIn(supply)];
  const step = (id: string, label: string, kind: MonthlyLine["kind"], depth: number, amountSen: number): MonthlyLine =>
    ({ id: `cmp:${id}`, label, kind, depth, cells: { total: { amountSen, pct: null } } });
  const spentSen = sumRows(inBlocks(supply, ["costOfSales"]).filter(isProjectCost));
  const [ordersSen, incomeSen, expectedSen] = [here("perf:sales"), actual("tot:tradingIncome"), here("perf:cost")];
  return [
    step("here", "Net profit on this page", "net", 0, here("net:net")),
    step("income", "Income", "category", 1, incomeSen - ordersSen),
    step("income:orders", "Orders signed", "row", 2, 0 - ordersSen),
    step("income:booked", "Invoiced, in the ledger", "row", 2, incomeSen),
    step("cost", "Cost of the projects", "category", 1, expectedSen - spentSen),
    step("cost:expected", "Expected, of the orders signed", "row", 2, expectedSen),
    step("cost:booked", "Booked, with stock and supplier discounts", "row", 2, 0 - spentSen),
    step("actual", "Net profit on Actual", "net", 0, actual("net:net")),
  ];
}

/* ── The orders ─────────────────────────────────────────────────────────── */

export const WHY: Record<NonNullable<RenoOrder["why"]>, string> = {
  autocount: "Already in AutoCount", other_month: "Signed outside the period", not_contract: "Not a contract yet",
};
/** The day an order counts on. */
export const dayOf = (o: RenoOrder): string => o.signedOn ?? o.orderDate;
export const countedOf = (p: RenoPerformanceAnswer): RenoOrder[] => p.orders.filter((o) => o.why === null);
export const notCountedOf = (p: RenoPerformanceAnswer): RenoOrder[] => p.orders.filter((o) => o.why !== null);
export const ordersWords = (n: number): string => count(n, "order", "orders");
/** What a brand's orders come to; every order's, with no brand. */
export const amountOf = (orders: readonly RenoOrder[], brand?: RenoBrand): number =>
  orders.reduce((n, o) => (!brand || o.brand === brand ? n + o.salesSen : n), 0);

/** The orders in Excel and the PDF: a name says the day, the number and the project; an amount is under its brand. */
export function ordersSheets(p: RenoPerformanceAnswer): SheetTable[] {
  const [counted, left] = [countedOf(p), notCountedOf(p)];
  const row = (id: string, label: string, kind: MonthlyLine["kind"], amounts: Record<string, number>): MonthlyLine =>
    ({ id, label, kind, depth: 0, cells: Object.fromEntries(Object.entries(amounts).map(([k, amountSen]) => [k, { amountSen, pct: null }])) });
  const name = (o: RenoOrder, ...more: string[]): string => [fmtDate(dayOf(o)), o.docNo, o.name, ...more].join(" · ");
  return [
    sideSheet("Orders signed", BRANDS.map((key) => ({ key, label: BRAND_LABEL[key] })), [
      ...counted.map((o) => row(o.docNo, name(o), "row", o.brand ? { [o.brand]: o.salesSen } : {})),
      row("total", ordersWords(counted.length), "total", { theconts: amountOf(counted, "theconts"), dreamcrafter: amountOf(counted, "dreamcrafter") }),
    ]),
    ...(left.length ? [sideSheet("Not counted", [{ key: "amount", label: "Amount" }], left.map((o) => row(o.docNo, name(o, WHY[o.why!]), "row", { amount: o.salesSen })))] : []),
  ];
}

/* ── What the page says ─────────────────────────────────────────────────── */

export const PERFORMANCE_NOTES: readonly string[] = [
  "Orders signed: the renovation contracts signed in the period, at today's price with their variation orders. One entered later than it was signed counts on the day it was signed.",
  "Their expected cost is a share of the price that finance sets for each kind of work (Cost %); a discount does not lower it. Neither figure is booked in the ledger.",
  "Every other line is the ledger's for the period, as on Actual, salaries among them. What was spent on the projects themselves is on Actual alone.",
];

/** What finance should check beside the orders; empty when there is nothing. */
export function performanceChecks(p: RenoPerformanceAnswer): string[] {
  const listed = (orders: readonly RenoOrder[]): string => orders.map((o) => o.docNo).join(", ");
  const ordinary = p.orders.filter((o) => o.why === "not_contract");
  const empty = countedOf(p).filter((o) => o.salesSen === 0);
  return [
    ...(ordinary.length ? [`${count(ordinary.length, "order on a project is", "orders on projects are")} not a renovation contract yet, so not counted: ${listed(ordinary)}.`] : []),
    ...(empty.length ? [`${count(empty.length, "order signed has", "orders signed have")} no amount: ${listed(empty)}.`] : []),
    ...(p.unsorted.length ? [`No income account says what kind of work these products are, so they are with the fee and others: ${p.unsorted.join(", ")}.`] : []),
  ];
}
