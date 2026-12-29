// Conts only (not part of Houzs's code): the month-end salary journal from HR's payroll summary (payrollFile.ts). chew, 22 Dec
// 2026: wages count in the month they are worked for ("算 10 月"), and are owed first and paid back by the payment ("先记欠账，
// 然后 payment 还钱"). So on the month's last day each team bears its gross pay, the employer's EPF, SOCSO and EIS, and HRDF, and
// the net pay and what goes to each body stand as owed on 410-00x0 until a voucher pays them. Dream Crafter pays its own staff
// and those bodies: what they come to is owed to it, on 360-0020, and the money sent to it every month pays that back (chew, 28
// Dec 2026: "是发薪水，就是dc reno 的薪水").
// A line for each team and account: on the accounts AutoCount's own salary journals use, but renovation's and Cleaning's on
// accounts of their own.
import { fmtLedger } from "../vendor/scm/lib/ledger-queries";
import { senToRm, type DraftLine, type DraftSeed } from "../pages/scm/JournalEntryCards";
import { monthName } from "./months";
import { companyName, payrollFaults, type Payroll, type PayrollCompany, type PayrollRow } from "./payrollFile";
import { teamOf } from "./profitAndLossData";
import type { FixedKey, SubDepartment } from "./subDepartmentQueries";

type Accounts = { wages: string; epf: string; socso: string; eis: string; hrdf: string };
const STAFF: Accounts = { wages: "901-S001", epf: "904-S001", socso: "905-S001", eis: "906-S001", hrdf: "911-S001" };
const CASUAL: Accounts = { ...STAFF, wages: "902-S001" };
const MANAGEMENT: Accounts = { ...STAFF, wages: "901-M002", epf: "902-M002", socso: "903-M002", eis: "904-M002" };
/** Renovation's, by brand, and Cleaning's: the people who do the work in cost of sales, those who run it in expenses (chew, 28
    Dec 2026: "renovation 的要份brand 然后要分成operation和management的。 management在expense， operation 在cogs", then "cleaning也是").
    An account has all its people cost. */
const BY_CLASS = {
  inhouse: { operation: "606-0010", management: "913-S001" },
  dreamcrafter: { operation: "606-0020", management: "914-S001" },
  cleaning: { operation: "670-0030", management: "915-S001" },
};
type ByClass = keyof typeof BY_CLASS;
/** Which of the two a department of theirs is, by how its name starts. */
const OPERATION = /^(OPERATION|RENOVATION|INTERIOR DESIGN|CLEANING (WORKER|SUPERVISOR))/, MANAGES = /^(PROJECT MANAGEMENT|SALES|TELEMARKETING|CLEANING MANAGEMENT)/;

/** Net pay not paid yet. */
export const NET_PAY = "410-0010";
/** What is between The Conts and Dream Crafter, and the accounts only Dream Crafter's pay is on. */
const DREAM_CRAFTER = "360-0020";
export const DREAM_CRAFTER_PAY: readonly string[] = Object.values(BY_CLASS.dreamcrafter);
/** What a month leaves owed: The Conts' a line each, which a voucher for the same body pays back; Dream Crafter's all in one. */
const OWED: ReadonlyArray<{ accountCode: string; label: string; of: (r: PayrollRow) => number }> = [
  { accountCode: NET_PAY, label: "Net pay", of: (r) => r.net },
  { accountCode: "410-0020", label: "EPF", of: (r) => r.epfEmployer + r.epfEmployee },
  { accountCode: "410-0030", label: "SOCSO", of: (r) => r.socsoEmployer + r.socsoEmployee },
  { accountCode: "410-0040", label: "EIS", of: (r) => r.eisEmployer + r.eisEmployee },
  { accountCode: "410-0050", label: "PCB", of: (r) => r.pcb + r.cp38 },
  { accountCode: "410-0080", label: "SKBBK", of: (r) => r.skbbk },
  { accountCode: "410-0090", label: "HRDF", of: (r) => r.hrdf },
  // No account for it, and none so far: the form asks for one.
  { accountCode: "", label: "Zakat", of: (r) => r.zakat },
];

type Team = "general" | "cleaning" | "maintenance" | "inhouse" | "dreamcrafter" | "company";
const FIXED: Record<Exclude<Team, "cleaning" | "maintenance">, FixedKey> = { general: "rental_general", inhouse: "theconts", dreamcrafter: "dreamcrafter", company: "company" };

const DASH = / [-–] /;
type Place = { team: Team; accounts: Accounts } | { team: ByClass; accounts: null } | { team: null; accounts: Accounts };
function byClass(team: ByClass, name: string): Place {
  const { operation, management } = BY_CLASS[team];
  const all = OPERATION.test(name) ? operation : MANAGES.test(name) ? management : null;
  return all === null ? { team, accounts: null } : { team, accounts: { wages: all, epf: all, socso: all, eis: all, hrdf: all } };
}
/** Whose cost a row is. The Conts' rows read "department - division"; Dream Crafter's file is one team's. A department this does
    not know has no team, one of renovation's or Cleaning's no accounts, and the form asks for them. */
export function placeOf(company: PayrollCompany, name: string): Place {
  const [department = "", division = ""] = name.toUpperCase().split(DASH);
  if (company === "dreamcrafter") return byClass("dreamcrafter", department);
  switch (department) {
    case "PROPERTY MANAGEMENT": return { team: "general", accounts: /\bPT\b|PART.?TIME/.test(division) ? CASUAL : STAFF };
    case "MAINTENANCE": return { team: "maintenance", accounts: STAFF };
    case "CLEANING": return byClass("cleaning", division);
    case "SALES": return byClass("inhouse", department);
    case "RENOVATION": return byClass("inhouse", division);
    case "MANAGEMENT": return { team: "company", accounts: MANAGEMENT };
    case "HR": return { team: "company", accounts: STAFF };
    default: return { team: null, accounts: STAFF };
  }
}

/** The months the files have, the newest first. */
export const payrollMonths = (payrolls: readonly Payroll[]): string[] =>
  [...new Set(payrolls.flatMap((p) => p.months.map((m) => m.month)))].sort().reverse();

export const lastDay = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** How a row is named on a line: its division, or its department where the division says no more. */
const shortName = (r: PayrollRow): string => r.division || (r.name.split(DASH)[1] ?? r.name.replace(/ DEPARTMENT$/i, ""));

/** `at`: its place among a department's costs. */
type Part = { accountCode: string; label: string; at: number; sen: number; names: string[] };

/** A month's journal, ready for the form, and what to look at before it is saved. */
export function payrollDraft(payrolls: readonly Payroll[], month: string, teams: readonly SubDepartment[]): { seed: DraftSeed; notices: string[]; figures: string[] } {
  const active = teams.filter((s) => s.active);
  const departmentOf = (team: Team | null): Pick<DraftLine, "department" | "subDepartmentId"> => {
    const s = team === null ? null
      : team === "cleaning" || team === "maintenance" ? teamOf(active, team)
      : active.find((x) => x.fixedKey === FIXED[team]) ?? null;
    return s ? { department: s.department, subDepartmentId: s.id } : { department: "" };
  };
  const lines: DraftLine[] = [];
  const notices: string[] = [];
  const figures: string[] = [];
  const used: string[] = [];
  for (const p of payrolls) {
    const company = companyName(p.company);
    const block = p.months.find((m) => m.month === month);
    if (!block) {
      notices.push(`${p.fileName} has no ${monthName(month)}: ${company} is not in this journal.`);
      continue;
    }
    used.push(company);
    notices.push(...payrollFaults(block).map((f) => `${company}, ${f}`));
    /* What each team bears, team by team as the file has them; a department without a team by itself. */
    const groups = new Map<string, { team: Team | null; parts: Part[] }>();
    for (const row of block.rows) {
      const { team, accounts } = placeOf(p.company, row.name);
      const group = groups.get(team ?? row.name) ?? { team, parts: [] };
      groups.set(team ?? row.name, group);
      const cost: Array<[string | undefined, string, number]> = [
        [accounts?.wages, "Gross pay", row.gross], [accounts?.wages, "Deductions", row.deductions],
        [accounts?.epf, "Employer's EPF", row.epfEmployer], [accounts?.socso, "Employer's SOCSO", row.socsoEmployer], [accounts?.eis, "Employer's EIS", row.eisEmployer],
        [accounts?.hrdf, "HRDF", row.hrdf],
      ];
      for (const [at, [accountCode = "", label, sen]] of cost.entries()) {
        if (sen === 0) continue;
        let part = group.parts.find((x) => x.accountCode === accountCode && x.label === label);
        if (!part) group.parts.push(part = { accountCode, label, at, sen: 0, names: [] });
        part.sen += sen;
        part.names.push(shortName(row));
      }
      if (team === null) notices.push(`${company}, ${row.name} is a new department: pick the team on its lines.`);
      else if (accounts === null) notices.push(`${company}, ${row.name} is a new department: pick the account on its lines, ${BY_CLASS[team].operation} for operation or ${BY_CLASS[team].management} for management.`);
    }
    for (const { team, parts } of groups.values()) {
      for (const x of parts.sort((a, b) => a.accountCode.localeCompare(b.accountCode) || a.at - b.at)) {
        if (x.sen === 0) continue;
        const named = team === null || x.accountCode === "" || x.label === "Gross pay" || x.label === "Deductions";
        lines.push({ accountCode: x.accountCode, debit: senToRm(x.sen), credit: senToRm(-x.sen), notes: named ? `${x.label}: ${x.names.join(", ")}` : x.label, ...departmentOf(team) });
      }
    }
    const owe = (accountCode: string, sen: number, notes: string, team: Team): void => {
      if (sen !== 0) lines.push({ accountCode, debit: senToRm(-sen), credit: senToRm(sen), notes, ...departmentOf(team) });
    };
    const owed = OWED.map(({ of, ...body }) => ({ ...body, sen: block.rows.reduce((t, r) => t + of(r), 0) }));
    if (p.company === "theconts") for (const { accountCode, label, sen } of owed) owe(accountCode, sen, `${label} owed, ${company}`, "company");
    else owe(DREAM_CRAFTER, owed.reduce((t, { sen }) => t + sen, 0), `Owed to ${company}, which pays its own staff`, "dreamcrafter");
    const sum = (f: "net" | "cost") => fmtLedger(block.rows.reduce((t, r) => t + r[f], 0));
    figures.push(`${company}: NettWgs ${sum("net")}, TTL CTC ${sum("cost")}`);
  }
  return { seed: { narration: `Salaries, ${monthName(month)}: ${used.join(", ")}`, lines, payroll: { entryDate: lastDay(month) } }, notices, figures };
}
