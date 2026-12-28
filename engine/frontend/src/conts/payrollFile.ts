// Conts only (not part of Houzs's code): HR's payroll summary by department, read for the month-end salary journal (chew,
// 22 Dec 2026: "到时我希望是用upload的方式做jv"). The format is that of the two files chew gave on 28 Dec 2026, one for each
// company: the company in the title, then month by month its name, the headings, a row a department and the Grand Total.
// The file is read in the browser and is not sent or kept.
import { fmtLedger } from "../vendor/scm/lib/ledger-queries";
import { monthName } from "./months";

export type PayrollCompany = "theconts" | "dreamcrafter";
export const COMPANIES: ReadonlyArray<{ company: PayrollCompany; name: string; words: RegExp }> = [
  { company: "theconts", name: "The Conts", words: /\bthe[ _]?conts\b/i },
  { company: "dreamcrafter", name: "Dream Crafter", words: /\bdream[ _]?crafter\b/i },
];
export const companyName = (c: PayrollCompany): string => COMPANIES.find((x) => x.company === c)!.name;

/** The figures the journal takes, by their headings in the file. Deductions are below zero there. */
const HEADINGS = {
  gross: "Gross", deductions: "Ded", epfEmployer: "EPF Emplyr", epfEmployee: "EPF Emp", socsoEmployer: "SOCSO Emplyr",
  socsoEmployee: "SOCSO Emp", eisEmployer: "EIS Emplyr", eisEmployee: "EIS Emp", skbbk: "SKBBK", hrdf: "HRDF", zakat: "Zakat",
  pcb: "PCB", cp38: "CP38 Amount", net: "NettWgs", cost: "TTL CTC",
} as const;
export type Figure = keyof typeof HEADINGS;
const FIGURES = Object.keys(HEADINGS) as Figure[];

/** One department's month, in sen. `division` is the column of that name, which only Dream Crafter's file has. */
export type PayrollRow = Record<Figure, number> & { name: string; division: string };
export type PayrollMonth = {
  /** YYYY-MM. */
  month: string; rows: PayrollRow[]; total: PayrollRow | null;
  /** Cells that are not figures; each is read as nil. */
  unread: string[];
};
export type Payroll = { company: PayrollCompany; fileName: string; months: PayrollMonth[] };

const words = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").trim();
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "November 2026", or the date Excel makes of it when somebody types it; null for anything else. */
export const monthOfCell = (v: unknown): string | null => {
  if (typeof v === "number") return v > 40_000 && v < 80_000 ? new Date((Math.floor(v) - 25_569) * 86_400_000).toISOString().slice(0, 7) : null;
  const hit = /^([a-z]{3,9})[ -](\d{4})$/i.exec(words(v));
  const at = hit ? MONTHS.findIndex((m) => m.startsWith(hit[1]!.toLowerCase())) : -1;
  return hit && at >= 0 ? `${hit[2]}-${String(at + 1).padStart(2, "0")}` : null;
};

/** RM in a cell as sen: 1234.5, "1,234.50" and "(1,234.50)", which is below zero; blank and "-" are nil. Null: not a figure. */
const senOf = (v: unknown): number | null => {
  const s = words(v).replace(/,/g, "").replace(/^\((.+)\)$/, "-$1");
  const n = s === "" || s === "-" ? 0 : Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

/** One sheet of the file; null when it has no payroll table, a sentence when it has one that cannot be used. */
export function payrollOfGrid(grid: readonly unknown[][], sheetName: string, fileName: string): Payroll | { problem: string } | null {
  const months: PayrollMonth[] = [];
  const missing = new Set<string>();
  let block: PayrollMonth | null = null;
  let at: Record<Figure, number> | null = null;
  let divisionAt = -1;
  for (const cells of grid) {
    const month = monthOfCell(cells[0]);
    if (month) {
      block = { month, rows: [], total: null, unread: [] };
      months.push(block);
      at = null;
      continue;
    }
    const heads = cells.map((c) => words(c).toLowerCase());
    if (heads.includes("gross") && heads.includes("nettwgs")) {
      at = Object.fromEntries(FIGURES.map((f) => [f, heads.indexOf(HEADINGS[f].toLowerCase())])) as Record<Figure, number>;
      for (const f of FIGURES) if (at[f] < 0) missing.add(HEADINGS[f]);
      divisionAt = heads.indexOf("division");
      continue;
    }
    const name = words(cells[0]);
    if (!block || !at || !name) continue;
    const row = { name, division: divisionAt < 0 ? "" : words(cells[divisionAt]) } as PayrollRow;
    for (const f of FIGURES) {
      const sen = at[f] < 0 ? 0 : senOf(cells[at[f]]);
      if (sen == null) block.unread.push(`${name}: “${words(cells[at[f]])}” under ${HEADINGS[f]} is not a figure.`);
      row[f] = sen ?? 0;
    }
    if (/^grand total/i.test(name)) {
      block.total = row;
      block = null;
    } else if (FIGURES.some((f) => row[f] !== 0)) block.rows.push(row);
  }
  const used = months.filter((m) => m.rows.length > 0);
  if (used.length === 0) return null;
  if (missing.size > 0) return { problem: `${fileName} has no column ${[...missing].join(", ")}.` };
  const twice = used.find((m, i) => used.findIndex((x) => x.month === m.month) !== i);
  if (twice) return { problem: `${fileName} has ${monthName(twice.month)} twice.` };
  /* The title says whose it is; the sheet's and the file's names, when it does not. */
  const from = [words(grid[0]?.[0]), sheetName, fileName].flatMap((s) => COMPANIES.filter((c) => c.words.test(s.replace(/_/g, " "))));
  if (from.length === 0) return { problem: `${fileName} does not say whose payroll it is: its first line names neither The Conts nor Dream Crafter.` };
  return { company: from[0]!.company, fileName, months: used };
}

export async function readPayrollFile(file: File): Promise<Payroll | { problem: string }> {
  try {
    const XLSX = await import("../lib/xlsx-runtime");
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    for (const name of workbook.SheetNames) {
      const read = payrollOfGrid(XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name]!, { header: 1, raw: true, defval: null }), name, file.name);
      if (read) return read;
    }
  } catch {
    return { problem: `${file.name} could not be read. Check that it is an Excel file and choose it again.` };
  }
  return { problem: `${file.name} has no payroll table: a month's name, then the headings Department to TTL CTC, then a row for each department.` };
}

/** The files somebody chose: one payroll a company, The Conts first, and what could not be used. */
export type PayrollRead = { payrolls: Payroll[]; problems: string[] };
export async function readPayrollFiles(files: readonly File[]): Promise<PayrollRead> {
  const problems: string[] = [];
  const payrolls: Payroll[] = [];
  for (const read of await Promise.all(files.map(readPayrollFile))) {
    if ("problem" in read) problems.push(read.problem);
    else if (payrolls.some((p) => p.company === read.company)) problems.push(`${read.fileName} is for ${companyName(read.company)} too. Only the first file is used.`);
    else payrolls.push(read);
  }
  const order = COMPANIES.map((c) => c.company);
  return { payrolls: payrolls.sort((a, b) => order.indexOf(a.company) - order.indexOf(b.company)), problems };
}

const sumOf = (rows: readonly PayrollRow[], f: Figure): number => rows.reduce((t, r) => t + r[f], 0);

/** Where a month of the file does not agree with itself: a row's net pay and cost with its own figures, the rows with the
    Grand Total. The journal takes the figures, not these totals, so a difference here is a figure to look at in the file. */
export function payrollFaults({ rows, total, unread }: PayrollMonth): string[] {
  const faults = [...unread];
  for (const r of rows) {
    const net = r.gross + r.deductions - r.epfEmployee - r.socsoEmployee - r.eisEmployee - r.skbbk - r.zakat - r.pcb - r.cp38;
    // HR's file takes a deduction off TTL CTC in some months and not in others; both are right here.
    const cost = r.gross + r.epfEmployer + r.socsoEmployer + r.eisEmployer + r.hrdf;
    if (net !== r.net) faults.push(`${r.name}: NettWgs is ${fmtLedger(r.net)}, its other figures give ${fmtLedger(net)}.`);
    if (r.cost !== cost && r.cost !== cost + r.deductions) faults.push(`${r.name}: TTL CTC is ${fmtLedger(r.cost)}, its other figures give ${fmtLedger(cost)}.`);
  }
  if (!total) return [...faults, "There is no Grand Total row."];
  for (const f of FIGURES) {
    const sum = sumOf(rows, f);
    if (sum !== total[f]) faults.push(`${HEADINGS[f]}: the rows add up to ${fmtLedger(sum)}, the Grand Total is ${fmtLedger(total[f])}.`);
  }
  return faults;
}
