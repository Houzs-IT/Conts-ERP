import type { FlatLine } from "../vendor/scm/lib/report-monthly";
import { fmtSenPlain } from "../vendor/shared/format";
import type { PnlView } from "./profitAndLossData";

export type Basis = "records" | "ledger";
export type BasisView = Extract<PnlView, "rental" | "cleaning" | "maintenance">;
export type TeamView = Extract<PnlView, "cleaning" | "maintenance">;
export const BASIS_LABEL: Record<Basis, string> = { records: "Records", ledger: "Ledger" };

const RECORDS_SIDE: Record<BasisView, { title: string; description: string }> = {
  rental: {
    title: "From the Unit report, by contract type, with Rental's own income and expenses in the ledger below Operator income",
    description: "Split by contract type, from the Unit report: profit sharing, long term, listing management and rent to rent.",
  },
  cleaning: {
    title: "From the records: Rental's cleans at their internal cost, with the team's lines in the ledger",
    description: "Rental's cleans at their internal cost, from the cleaning records, with the Cleaning team's lines in the ledger.",
  },
  maintenance: {
    title: "From the records: the jobs done and the repairs charged to owners, with the team's lines in the ledger",
    description: "Jobs done at their department charge and repairs charged to owners, from the records, with the Maintenance team's lines in the ledger.",
  },
};
export const LEDGER_TITLE = "From the ledger alone, by account";
export const recordsSideOf = (view: PnlView): { title: string; description: string } | null => (view in RECORDS_SIDE ? RECORDS_SIDE[view as BasisView] : null);

export type RecordsIncome = { id: string; label: string; amountSen: number; parts: ReadonlyArray<{ id: string; label: string; amountSen: number }> };

const MOVES = new Set(["tot:tradingIncome", "net:gross", "net:pbt", "net:net"]);

export function withRecordsIncome(lines: readonly FlatLine[], income: readonly RecordsIncome[]): FlatLine[] {
  const at = lines.findIndex((l) => l.id === "tot:tradingIncome");
  if (at < 0) return [...lines];
  const added = income.flatMap((x): FlatLine[] => [
    { id: x.id, label: x.label, kind: "category", depth: 1, amountSen: x.amountSen, pct: null },
    ...x.parts.map((p): FlatLine => ({ id: `${x.id}:${p.id}`, label: p.label, kind: "row", depth: 2, amountSen: p.amountSen, pct: null })),
  ]);
  const addedSen = income.reduce((n, x) => n + x.amountSen, 0);
  const out = [...lines.slice(0, at), ...added, ...lines.slice(at)]
    .map((l) => (MOVES.has(l.id) ? { ...l, amountSen: l.amountSen + addedSen } : l));
  const base = out[at + added.length]!.amountSen;
  return out.map((l) => ({ ...l, pct: l.kind === "block" || base <= 0 ? null : Math.round((l.amountSen / base) * 1000) / 10 }));
}

export type CleaningCharge = {
  from: string; to: string;
  chargeSen: number; cleans: number;
  kinds: Array<{ kind: string; label: string; cleans: number; chargeSen: number }>;
  /** Cleans on a unit with no internal cost, and cleans after an owner's own stay: neither is counted. */
  noCost: number; ownerStay: number;
};
export type MaintenanceCharge = {
  from: string; to: string;
  chargeSen: number;
  jobs: { jobs: number; chargeSen: number; kinds: Array<{ kind: string; jobs: number; chargeSen: number }> };
  repairs: { repairs: number; chargeSen: number };
  /** Finished jobs with no job picked from the Job list, and those whose job has no department charge that day: neither is counted. */
  noKind: number; noPrice: number;
};

export type TeamRecords = { income: RecordsIncome[]; checks: string[]; notes: string[] };

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export const CLEANS_LABEL = "Cleans for Rental, at internal cost";
export const JOBS_LABEL = "Jobs done, at the department charge";
export const REPAIRS_LABEL = "Contractors' repairs charged to owners";

export function cleaningRecords(c: CleaningCharge): TeamRecords {
  return {
    income: [{ id: "rec:cleans", label: CLEANS_LABEL, amountSen: c.chargeSen, parts: c.kinds.map((k) => ({ id: k.kind, label: k.label, amountSen: k.chargeSen })) }],
    checks: c.noCost ? [`${count(c.noCost, "finished clean on a unit has", "finished cleans on units have")} no internal cost: not counted.`] : [],
    notes: c.ownerStay ? [`${count(c.ownerStay, "clean after an owner's own stay is", "cleans after owners' own stays are")} not counted: the owner pays for ${c.ownerStay === 1 ? "it" : "them"}, not Rental.`] : [],
  };
}

export function maintenanceRecords(c: MaintenanceCharge): TeamRecords {
  return {
    income: [
      { id: "rec:jobs", label: JOBS_LABEL, amountSen: c.jobs.chargeSen, parts: c.jobs.kinds.map((k) => ({ id: k.kind, label: k.kind, amountSen: k.chargeSen })) },
      { id: "rec:repairs", label: REPAIRS_LABEL, amountSen: c.repairs.chargeSen, parts: [] },
    ],
    checks: [
      ...(c.noKind ? [`${count(c.noKind, "finished job has", "finished jobs have")} no job picked from the Job list: not counted. Open the job and pick what it was.`] : []),
      ...(c.noPrice ? [`${count(c.noPrice, "finished job has", "finished jobs have")} no department charge on the Job list for ${c.noPrice === 1 ? "its" : "their"} day: not counted.`] : []),
    ],
    notes: [],
  };
}

export const TEAM_RECORDS: Record<TeamView, { path: string; name: string; note: string; ledgerNote: string; read: (answer: unknown) => TeamRecords }> = {
  cleaning: {
    path: "/accounting/reports/cleaning-charge",
    name: "cleaning records",
    note: "Cleans for Rental: each finished clean on a unit, long-term units' too, at its internal cost (Cleaning setup's price list), in the month of the clean's own day. It is worked out from the cleaning records and is not booked in the ledger. The other lines are the Cleaning team's own in the ledger.",
    ledgerNote: "From the ledger: a voucher counts in the department and team it is tagged to. What Rental pays Cleaning for its cleans is not booked, so it is not here: Records shows it.",
    read: (a) => cleaningRecords(a as CleaningCharge),
  },
  maintenance: {
    path: "/accounting/reports/maintenance-charge",
    name: "maintenance records",
    note: "Jobs done: each job a technician finished, on the day it was finished, at its department charge on the Job list that day; the problems handed to the office at one unit on one day are one Check item. Repairs: what owners are charged for contractors' repairs (Additional Deduction), in the month it comes off the owner's month; a contractor's bill is a cost here when it is tagged to Maintenance. Both are worked out from the records and are not booked in the ledger. The other lines are the Maintenance team's own in the ledger.",
    ledgerNote: "From the ledger: a voucher counts in the department and team it is tagged to. What Maintenance earns for its jobs, and from the repairs owners are charged for, is not booked, so it is not here: Records shows it.",
    read: (a) => maintenanceRecords(a as MaintenanceCharge),
  },
};

export type CheckedLine = { jeNo: string; date: string; source: string; accountCode: string; accountName: string; amountSen: number; notes: string | null };
export type CleaningChecks = {
  from: string; to: string;
  noPrice: number;
  notCharged: { cleans: number; amountSen: number };
  elsewhere: { amountSen: number; lines: CheckedLine[] };
};
export const CHECKS_PATH = "/accounting/reports/cleaning-checks";

export function checkLines(c: CleaningChecks): string[] {
  return [
    ...(c.noPrice ? [`${count(c.noPrice, "finished clean has", "finished cleans have")} no price, so nobody can be charged for ${c.noPrice === 1 ? "it" : "them"}.`] : []),
    ...(c.notCharged.cleans ? [`${count(c.notCharged.cleans, "clean is", "cleans are")} not charged to the owner yet: RM ${fmtSenPlain(c.notCharged.amountSen)} at the price list.`] : []),
    ...(c.elsewhere.lines.length ? [`Cleaning costs saved under Rental (general), not counted here: RM ${fmtSenPlain(c.elsewhere.amountSen)}. Tag them to Cleaning on the voucher to count them.`] : []),
  ];
}
