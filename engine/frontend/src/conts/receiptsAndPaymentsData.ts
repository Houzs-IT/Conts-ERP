// Conts only (not part of Houzs's code): Receipts and payments — the money that came in, less the money that went out
// (owner, 28 Dec 2026) — as the page prints it. The backend (conts/money-in-out.ts) answers the whole period once: the rows in
// print order, and what came to each by department, month and the names it goes by (a customer, a supplier, a unit, a
// project). A name, a building, a row, a running total, a department, a month and the period are added up here, so they always
// agree with one another. Money out is below zero. The views are Profit and loss's own (profitAndLossData.ts), a department
// each. Rental has an answer of its own, in the categories of its Profit and loss, with a column for each contract type
// (pnlRental.ts).
import { splitColumns, typeNotes, type RentalColumn } from "./pnlRental";
import { PNL_VIEWS, pctOf, periodColumns, type PnlView, type SideColumn } from "./profitAndLossData";
import type { StatementColumn, StatementLine } from "./statementParts";
import { ledgerHref } from "../vendor/scm/lib/report-layout";
import type { MonthColumn, MonthlyCell, MonthlyLine } from "../vendor/scm/lib/report-monthly";
import type { SheetRow, SheetTable, SheetValue } from "../vendor/scm/lib/report-sheet";
import { fmtDate } from "../vendor/shared/format";

/* ── What the backend answers ──────────────────────────────────────────── */

export type MoneyPart = Exclude<PnlView, "overall">;
/** `depth` 0 is a running total, 1 a group, and `parent` the heading a row is under. A heading's figure is its rows', a running
    total's that of every group above it. */
export type MoneyRow = { id: string; parent: string | null; depth: number; kind: "category" | "row" | "total"; label: string };
/** Money in no contract type's column: with no unit, for a unit of the company's own use, for one with no contract that month. */
const UNPLACED = ["noUnit", "own", "none"] as const;
/** What came to a row in a month (YYYY-MM) under one name, or under one name and what is under that: in sen, money out below
    zero. `side`: whether it was on a receipt or a payment. `type`: on Rental's own answer, its unit's contract type that month. */
export type MoneyFigure = { part: MoneyPart; month: string; side: "in" | "out"; row: string; names: string[]; sen: number; type?: RentalColumn | (typeof UNPLACED)[number] };
type MoneyMonth = { openingSen: number; inSen: number; outSen: number; betweenSen: number; closingSen: number };
/** What a bank or cash account held, and what came in, went out and moved between the company's own, in each month. */
export type MoneyAccount = { code: string; name: string; months: Partial<Record<string, MoneyMonth>> };
export type MoneyInOut = {
  from: string; to: string;
  /** Every month asked for (YYYY-MM), oldest first. */
  months: string[];
  /** The departments there are: a team only when the ledger has it. */
  parts: MoneyPart[];
  rows: MoneyRow[];
  figures: MoneyFigure[];
  /** The building each unit and project there may be among the names is in, by its name. */
  buildings: Partial<Record<string, string>>;
  /** Some of the rows, by their ids: the group the others are a share of, the loans' two, the total before them and the last. */
  revenue: string; loans: string[]; beforeLoans: string; net: string;
  accounts: MoneyAccount[];
  cardSen: number;
  /** The months with payments AutoCount made, which do not name their bills. */
  autocount: string[];
  /** On Rental's own answer, why its figures have no contract type; else null. */
  untyped: string | null;
};
/** One line of an account. `names`: what it goes by under its row; `who`: whom it came from or went to, unless its names say
    so; `place`: the unit or project it was for; `bank`: the bank or cash account it moved; `amountSen`: money out below zero. */
export type MoneyEntry = {
  jeNo: string; entryDate: string; sourceType: string | null; sourceDocNo: string | null; reference: string | null;
  names: string[]; who: string | null; place: string | null; note: string | null; bank: string; amountSen: number;
};

/* ── Adding up ─────────────────────────────────────────────────────────── */

/** A column of the statement. `type`: a contract type's, on Rental's. */
export type MoneyColumn = StatementColumn & { type?: RentalColumn };

const sum = (sens: readonly number[]): number => sens.reduce((s, n) => s + n, 0);
const inView = (f: MoneyFigure, view: PnlView): boolean => view === "overall" || f.part === view;
/** The months of a column, oldest first. More may have been asked for: the month beside a month alone. */
const monthsIn = (d: MoneyInOut, c: MonthColumn): string[] => d.months.filter((m) => m >= c.from.slice(0, 7) && m <= c.to.slice(0, 7));
/** The figures a column counts. */
function countedIn(d: MoneyInOut, view: PnlView, c: MoneyColumn): MoneyFigure[] {
  const months = monthsIn(d, c);
  return d.figures.filter((f) => inView(f, view) && months.includes(f.month) && (!c.type || f.type === c.type));
}
/** What the bank and cash accounts held together at the start or the end of a month. */
const heldAt = (d: MoneyInOut, month: string | undefined, at: "openingSen" | "closingSen"): number =>
  sum(d.accounts.map((a) => a.months[month ?? ""]?.[at] ?? 0));

/** The lines a figure counts on: its row's, then its names', each under the one before. */
const lineIds = (f: MoneyFigure): string[] => f.names.reduce((ids, name) => [...ids, `${ids.at(-1)!}/${name}`], [f.row]);

/** Each row's and each name's figure, out of those a column counts: a heading's is its rows' together, a running total's the
    groups' above it. None where nothing was booked, but on a running total. */
function figuresOf(d: MoneyInOut, counted: readonly MoneyFigure[]): Map<string, number> {
  const out = new Map<string, number>();
  const add = (id: string, sen: number) => out.set(id, (out.get(id) ?? 0) + sen);
  for (const f of counted) for (const id of lineIds(f)) add(id, f.sen);
  /* A row prints after its heading, so from the last row up each one is whole before it is added to the one above it. */
  for (const r of [...d.rows].reverse()) {
    const sen = out.get(r.id);
    if (r.parent !== null && sen !== undefined) add(r.parent, sen);
  }
  let running = 0;
  for (const r of d.rows) {
    if (r.kind === "total") out.set(r.id, running);
    else if (r.parent === null) running += out.get(r.id) ?? 0;
  }
  return out;
}

/** What came in and what went out, each above zero, what is left, and what is left of it before the loans. */
export type MoneyTotals = { inSen: number; outSen: number; netSen: number; beforeLoansSen: number };
const sidesIn = (counted: readonly MoneyFigure[]): Pick<MoneyTotals, "inSen" | "outSen"> => {
  const side = (which: MoneyFigure["side"]): number => sum(counted.filter((f) => f.side === which).map((f) => f.sen));
  return { inSen: side("in"), outSen: 0 - side("out") };
};
const totalsIn = (d: MoneyInOut, counted: readonly MoneyFigure[], figures = figuresOf(d, counted)): MoneyTotals =>
  ({ ...sidesIn(counted), netSen: figures.get(d.net) ?? 0, beforeLoansSen: figures.get(d.beforeLoans) ?? 0 });
/** A period's totals. */
export const totalsOf = (d: MoneyInOut, view: PnlView, period: MonthColumn): MoneyTotals => totalsIn(d, countedIn(d, view, period));
/** What the bank and cash accounts held together at the end of a period. */
export const closingOf = (d: MoneyInOut, period: MonthColumn): number => heldAt(d, monthsIn(d, period).at(-1), "closingSen");

/* ── The statement ─────────────────────────────────────────────────────── */

const cell = (amountSen: number): MonthlyCell => ({ amountSen, pct: null });

/** The month beside a month alone: the one before it, once the books (from the day `start`) have one. */
export const monthBeside = (columns: readonly MonthColumn[], start: string | null): MonthColumn | undefined =>
  (columns.length > 1 ? undefined : periodColumns(columns[0]!.key, 2, start)[2]);

/** The statement's columns. A month alone has the one before it beside it, what changed, and each line's share of the revenue
    (owner, 28 Dec 2026); no share where there is hardly any, as with a team that only spends. Rental's period is in its Profit
    and loss's columns, the contract types and then the whole of it, which leave a share no room. */
export function moneyColumns(d: MoneyInOut, view: PnlView, columns: readonly MonthColumn[], before: MonthColumn | undefined): MoneyColumn[] {
  const now = columns[0]!;
  const typed = view === "rental" && d.untyped === null;
  const period: MoneyColumn[] = typed
    ? splitColumns(now.label.replace(/^Total /, ""), now.key).map((c) => ({ ...c, from: now.from, to: now.to, ...(c.cumulative ? {} : { type: c.key as RentalColumn }) }))
    : [now];
  if (columns.length > 1) return [...period, ...columns.slice(1)];
  const beside: MoneyColumn[] = before ? [{ ...before, beside: "before" }, { ...now, key: "change", label: "+/-", beside: "change" }] : [];
  const counted = countedIn(d, view, now);
  const revenueSen = figuresOf(d, counted).get(d.revenue) ?? 0;
  const share = !typed && revenueSen > 0 && revenueSen * 10 >= sidesIn(counted).outSen;
  return [...period, ...beside, ...(share ? [{ ...now, key: "share", label: view === "rental" ? "% of income" : "% of revenue", beside: "share" as const }] : [])];
}

/** How Rental's contract types are told, and what is in none of their columns. */
export function moneyTypeNotes(d: MoneyInOut, period: MonthColumn): string[] {
  const counted = countedIn(d, "rental", period);
  const left = Object.fromEntries(UNPLACED.map((type) => {
    const { inSen, outSen } = sidesIn(counted.filter((f) => f.type === type));
    return [type, { incomeSen: inSen, costSen: outSen }];
  })) as Parameters<typeof typeNotes>[0]["left"];
  return typeNotes({ left }, { incomeSen: "receipts", costSen: "payments" });
}

/** A line of the statement. `name`: under an account, the row it is under and the names down to it, none on a building. */
export type MoneyLine = StatementLine & { name?: { row: MoneyRow; path: string[] } };

/** The statement's lines: revenue, what was paid and the other money, with the running totals between them, down to receipts
    less payments and the two it is made of; on Overall, the bank and cash accounts at the start and the end. Under each account
    are the names its money goes by, the largest first, a building's units and projects together (owner, 28 Dec 2026), and under
    a name the ones below it when there are several. A row the department has nothing on is left out, and a running total with
    nothing new above it; a month a row has nothing in is blank. */
export function moneyLines(d: MoneyInOut, view: PnlView, columns: readonly MoneyColumn[]): MoneyLine[] {
  const per = columns.filter((c) => !c.beside || c.beside === "before").map((c) => {
    const counted = countedIn(d, view, c);
    const figures = figuresOf(d, counted);
    return { ...c, months: monthsIn(d, c), figures, totals: totalsIn(d, counted, figures) };
  });
  type Column = (typeof per)[number];
  /* The period's own, and the month beside it. */
  const now = per.find((c) => !c.type)!;
  const before = per.find((c) => c.beside === "before");
  const has = (beside: StatementColumn["beside"]): boolean => columns.some((c) => c.beside === beside);
  const line = (id: string, label: string, kind: MonthlyLine["kind"], depth: number, sen: (c: Column) => number | undefined): MoneyLine => {
    const cells: MonthlyLine["cells"] = {};
    for (const c of per) { const n = sen(c); if (n !== undefined) cells[c.key] = cell(n); }
    if (before && has("change") && Object.keys(cells).length > 0) cells.change = cell((sen(now) ?? 0) - (sen(before) ?? 0));
    return { id, label, kind, depth, cells };
  };
  const withShare = (l: MoneyLine): MoneyLine => {
    const own = l.cells[now.key];
    return own && has("share") ? { ...l, cells: { ...l.cells, share: { ...own, pct: pctOf(own.amountSen, now.figures.get(d.revenue)!) } } } : l;
  };
  /* The names right under each row and each name. */
  const under = new Map<string, Map<string, string[]>>();
  for (const f of d.figures) if (inView(f, view)) {
    const ids = lineIds(f);
    f.names.forEach((_, i) => under.set(ids[i]!, (under.get(ids[i]!) ?? new Map<string, string[]>()).set(ids[i + 1]!, f.names.slice(0, i + 1))));
  }
  /* By the period's own column; what it has nothing of, by the next one that has. */
  const bySize = (a: MoneyLine, b: MoneyLine): number => {
    const size = (l: MoneyLine, c: Column): number => Math.abs(l.cells[c.key]?.amountSen ?? 0);
    return [now, ...per].reduce((order, c) => order || size(b, c) - size(a, c), 0) || a.label.localeCompare(b.label);
  };
  /* A unit or a project under its building: without the building's name, where its own begins with it. */
  const within = (building: string, name: string): string =>
    (name.toUpperCase().startsWith(`${building.toUpperCase()} `) ? name.slice(building.length).trim() : name);
  const names = (row: MoneyRow, above: string, depth: number): MoneyLine[] => {
    const own = [...(under.get(above) ?? [])].map(([id, path]): MoneyLine => ({ ...line(id, path.at(-1)!, "row", depth, (c) => c.figures.get(id)), name: { row, path } })).sort(bySize);
    const buildings = new Map<string | undefined, MoneyLine[]>();
    for (const l of own) { const at = d.buildings[l.label]; buildings.set(at, [...(buildings.get(at) ?? []), l]); }
    const withNames = (l: MoneyLine): MoneyLine[] => [l, ...((under.get(l.id)?.size ?? 0) > 1 ? names(row, l.id, l.depth + 1) : [])];
    return [...buildings].flatMap(([building, units]): MoneyLine[][] => {
      /* A building with one unit here, or the only one there is, would say nothing more: its units go by their full names. */
      if (building === undefined || units.length === 1 || units.length === own.length) return units.map(withNames);
      const together = (c: Column): number | undefined => {
        const sens = units.map((l) => c.figures.get(l.id)).filter((n) => n !== undefined);
        return sens.length > 0 ? sum(sens) : undefined;
      };
      return [[
        { ...line(`${above}//${building}`, building, "category", depth, together), hint: `${units.length} units`, name: { row, path: [] } },
        ...units.flatMap((l) => withNames({ ...l, label: within(building, l.label), depth: depth + 1 })),
      ]];
    }).sort((a, b) => bySize(a[0]!, b[0]!)).flat();
  };
  /* A running total says something when a group since the one before it does; the last one always, and the one before the loans
     whenever there are loans. */
  const booked = (id: string): boolean => per.some((c) => c.figures.has(id));
  let more = false;
  const rows = d.rows.filter((r) => {
    if (r.kind !== "total") { const own = booked(r.id); more ||= own; return own; }
    const says = r.id === d.net || (r.id === d.beforeLoans ? d.loans.some(booked) : more);
    more = false;
    return says;
  });
  return [
    ...rows.flatMap((r) => [withShare(line(r.id, r.label, r.kind === "total" ? "net" : r.kind, r.depth, (c) => c.figures.get(r.id))), ...names(r, r.id, r.depth + 1)]),
    line("net:in", "Receipts", "row", 1, (c) => c.totals.inSen),
    line("net:out", "Payments", "row", 1, (c) => 0 - c.totals.outSen),
    ...(view === "overall" ? [
      line("bal:start", "Bank and cash at the start", "total", 0, (c) => heldAt(d, c.months[0], "openingSen")),
      line("bal:end", "Bank and cash at the end", "net", 0, (c) => heldAt(d, c.months.at(-1), "closingSen")),
    ] : []),
  ];
}

/** What is open or closed whatever the level (report-layout's linesVisible): an account, a building, and a name with others
    under it, is closed until it is clicked or every one is opened together; then what was clicked. */
export const openRows = (lines: readonly MoneyLine[], every: boolean, clicked: Readonly<Record<string, boolean>>): Record<string, boolean> =>
  ({ ...Object.fromEntries(lines.flatMap((l) => (l.name ? [[l.name.row.id, every], [l.id, every]] : []))), ...clicked });

/* ── A name's own entries ──────────────────────────────────────────────── */

type Said = { head: string; of: (e: MoneyEntry) => string | null; spare?: true };
/** What is said of an entry before its amount. `spare`: left out where no entry has it, or the lines above it say so already. */
const SAID: readonly Said[] = [
  { head: "Date", of: (e) => fmtDate(e.entryDate) },
  { head: "Description", of: (e) => e.note, spare: true },
  { head: "Who", of: (e) => e.who, spare: true },
  { head: "Unit or project", of: (e) => e.place, spare: true },
  { head: "Bank or cash", of: (e) => e.bank },
  { head: "Ref", of: (e) => e.reference ?? e.sourceDocNo ?? e.jeNo },
];
/** A name's entries out of its account's, and what to say of them. */
export function ledgerOf(l: MoneyLine, entries: readonly MoneyEntry[]): { said: Said[]; own: MoneyEntry[] } {
  const path = l.name?.path ?? [];
  const own = entries.filter((e) => path.every((name, i) => e.names[i] === name));
  const above = [l.name?.row.label ?? "", ...path];
  const says = (c: Said): boolean => own.some((e) => { const text = c.of(e); return Boolean(text) && !above.some((name) => name.includes(text!)); });
  return { said: SAID.filter((c) => !c.spare || says(c)), own };
}
/** An amount as the account's own ledger has it: money out is a debit, money in a credit. */
export const sidesOf = (sen: number): { debitSen: number; creditSen: number } => ({ debitSen: Math.max(0 - sen, 0), creditSen: Math.max(sen, 0) });

/* ── The tables beside it ──────────────────────────────────────────────── */

const PART_COLUMNS: SideColumn[] = [
  { key: "in", label: "Receipts" }, { key: "out", label: "Payments" },
  { key: "net", label: "Receipts less payments", profit: true }, { key: "rest", label: "Before loans", profit: true },
];
/** Each department's totals for the period, then the company's. `view`: the page a department's name opens. */
export function partRows(d: MoneyInOut, period: MonthColumn): { columns: SideColumn[]; rows: Array<MonthlyLine & { view?: PnlView }> } {
  const row = (view: PnlView, label: string, kind: MonthlyLine["kind"]): MonthlyLine => {
    const t = totalsOf(d, view, period);
    return { id: `part:${view}`, label, kind, depth: 0, cells: { in: cell(t.inSen), out: cell(t.outSen), net: cell(t.netSen), rest: cell(t.beforeLoansSen) } };
  };
  return {
    columns: PART_COLUMNS,
    rows: [
      ...PNL_VIEWS.flatMap((v) => (v.id !== "overall" && d.parts.includes(v.id) ? [{ ...row(v.id, v.label, "row"), view: v.id }] : [])),
      row("overall", "Overall", "net"),
    ],
  };
}

const ACCOUNT_COLUMNS: SideColumn[] = [
  { key: "opening", label: "At the start" }, { key: "in", label: "Received" }, { key: "out", label: "Paid" },
  { key: "between", label: "Between own accounts" }, { key: "closing", label: "At the end", profit: true },
];
/** Every bank and cash account that held or moved anything in the period, then all of them together. `to`: the account in the
    General ledger. */
export function accountRows(d: MoneyInOut, period: MonthColumn): { columns: SideColumn[]; rows: Array<MonthlyLine & { to?: string }> } {
  const months = monthsIn(d, period);
  const row = (id: string, label: string, kind: MonthlyLine["kind"], list: readonly MoneyAccount[]): MonthlyLine => {
    const of = (key: keyof MoneyMonth, over: readonly string[]): MonthlyCell => cell(sum(list.flatMap((a) => over.map((m) => a.months[m]?.[key] ?? 0))));
    return { id, label, kind, depth: 0, cells: {
      opening: of("openingSen", months.slice(0, 1)), in: of("inSen", months), out: of("outSen", months), between: of("betweenSen", months), closing: of("closingSen", months.slice(-1)),
    } };
  };
  return {
    columns: ACCOUNT_COLUMNS,
    rows: [
      ...d.accounts.map((a) => ({ ...row(`acc:${a.code}`, `${a.code} · ${a.name}`, "row", [a]), to: ledgerHref([a.code], period.from, period.to) }))
        .filter((r) => Object.values(r.cells).some((c) => c?.amountSen !== 0)),
      row("acc:all", "All accounts", "net", d.accounts),
    ],
  };
}

/* ── Excel and PDF ─────────────────────────────────────────────────────── */

/** The statement as Excel and the PDF draw it: the page's own lines, columns and blanks, and under a name the entries that are
    open there (`openUnder`), each in its month and in its unit's contract type: the one its name has a figure in. */
export function moneySheet(columns: readonly MoneyColumn[], shown: readonly MoneyLine[], openUnder: (l: MoneyLine) => readonly MoneyEntry[] = () => []): SheetTable {
  const rows = shown.flatMap((l): SheetRow[] => {
    const { said, own } = ledgerOf(l, openUnder(l));
    const at = (c: MoneyColumn): SheetValue => { const figure = l.cells[c.key]; return (c.beside === "share" ? figure?.pct : figure?.amountSen) ?? ""; };
    const types = columns.filter((c) => c.type && l.cells[c.key]);
    const counts = (c: MoneyColumn, e: MoneyEntry): boolean => !c.beside && e.entryDate >= c.from && e.entryDate <= c.to && (!c.type || (types.length === 1 && types[0] === c));
    return [
      { kind: l.kind, depth: l.depth, label: l.hint ? `${l.label} (${l.hint})` : l.label, cells: columns.map(at) },
      ...own.map((e): SheetRow => ({
        kind: "row", depth: l.depth + 1, label: said.map((c) => c.of(e)).filter(Boolean).join(" · "),
        cells: columns.map((c) => (counts(c, e) ? e.amountSen : "")),
      })),
    ];
  });
  return {
    columns: columns.map((c) => ({ label: c.label, kind: c.beside === "share" ? "pct" : "amount", edge: c.cumulative })),
    rows, longNames: rows.length > shown.length,
  };
}
