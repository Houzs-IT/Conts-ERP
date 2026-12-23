// Conts only (not part of Houzs's code): Profit and loss · Cleaning from the records (chew, 22 Dec 2026). Each view has
// two sets of figures, chew's 照记录 (from the records) and 照总账 (from the ledger); Cleaning has them first. From the
// records, the team's income is what Rental pays it for each clean, at the clean's internal cost. chew, of the internal
// cost on the cleans: "那个是我们内部的收费啊，算是cleaning 部门的income啊，他的成本应该就是开销和staff cost". It is
// worked out from the cleaning records (GET /accounting/reports/cleaning-charge, backend acc/cleaning-charge.ts) and never
// booked; chew: "其实需要记账吗？" … "应该不需要吧，毕竟他的实际费用是cleaning department的薪水吧". So the ledger's figures
// have no such income, and the records' add it to the team's own lines in the ledger: its costs (laundry, supplies, the
// staff cost finance's payroll journal tags to the team) and the outside clients' cleans it invoices.
import type { FlatLine } from "../vendor/scm/lib/report-monthly";

/** What GET /accounting/reports/cleaning-charge answers for a period. Money in sen. */
export type CleaningCharge = {
  from: string; to: string;
  chargeSen: number; cleans: number;
  kinds: Array<{ kind: string; label: string; cleans: number; chargeSen: number }>;
  /** Cleans on a unit with no internal cost, and cleans after an owner's own stay: neither is counted. */
  noCost: number; ownerStay: number;
};

/** Where a view's figures come from. */
export type Basis = "records" | "ledger";
export const BASES: ReadonlyArray<{ id: Basis; label: string; title: string }> = [
  { id: "records", label: "Records", title: "From the records: Rental's cleans at their internal cost, with the team's lines in the ledger" },
  { id: "ledger", label: "Ledger", title: "From the ledger alone" },
];

export const RECORDS_DESCRIPTION = "Rental's cleans at their internal cost, from the cleaning records, with the Cleaning team's lines in the ledger.";
export const CHARGE_LINE = "rec:cleans";
export const CHARGE_LABEL = "Cleans for Rental, at internal cost";

/** The lines whose amount is the income's, or a profit after it: they move by what the cleans add. */
const MOVES = new Set(["tot:tradingIncome", "net:gross", "net:pbt", "net:net"]);

/** The team's ledger lines with its cleans for Rental added to its income: a heading over each type of clean, just
    before Total income; Total income and every profit after it move by the same amount. Each % is worked again, as % of
    the income (none when there is no income, or it is below zero). */
export function withCleaningCharge(lines: readonly FlatLine[], charge: CleaningCharge): FlatLine[] {
  const at = lines.findIndex((l) => l.id === "tot:tradingIncome");
  if (at < 0) return [...lines];
  const added: FlatLine[] = [
    { id: CHARGE_LINE, label: CHARGE_LABEL, kind: "category", depth: 1, amountSen: charge.chargeSen, pct: null },
    ...charge.kinds.map((k): FlatLine => ({ id: `${CHARGE_LINE}:${k.kind}`, label: k.label, kind: "row", depth: 2, amountSen: k.chargeSen, pct: null })),
  ];
  const out = [...lines.slice(0, at), ...added, ...lines.slice(at)]
    .map((l) => (MOVES.has(l.id) ? { ...l, amountSen: l.amountSen + charge.chargeSen } : l));
  const base = out[at + added.length]!.amountSen;
  return out.map((l) => ({ ...l, pct: l.kind === "block" || base <= 0 ? null : Math.round((l.amountSen / base) * 1000) / 10 }));
}

const counted = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What the page says under the statement, from the records: how the cleans are counted, and what is left out. */
export function recordsNotes(period: CleaningCharge | undefined): string[] {
  return [
    "Cleans for Rental: each finished clean on a unit, long-term units' too, at its internal cost (Cleaning setup's price list), in the month of the clean's own day. It is worked out from the cleaning records and is not booked in the ledger. The other lines are the Cleaning team's own in the ledger.",
    ...(period?.noCost ? [`${counted(period.noCost, "finished clean on a unit has", "finished cleans on units have")} no internal cost, so ${period.noCost === 1 ? "it is" : "they are"} not counted.`] : []),
    ...(period?.ownerStay ? [`${counted(period.ownerStay, "clean after an owner's own stay is", "cleans after owners' own stays are")} not counted: the owner pays for ${period.ownerStay === 1 ? "it" : "them"}, not Rental.`] : []),
  ];
}

export const LEDGER_NOTE = "From the ledger: a voucher counts in the department and team it is tagged to. What Rental pays Cleaning for its cleans is not booked, so it is not here: Records shows it.";
