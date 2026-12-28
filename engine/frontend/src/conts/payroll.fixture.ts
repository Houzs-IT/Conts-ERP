// HR's payroll summary as the tests make it: chew's format, made-up figures that agree with each other.
import { utils, writeXLSX } from "../lib/xlsx-runtime";

export const HEADINGS = [
  "Department - Division", "Tot. Sal", "OT Amt", "Shift", "Rest/PH Amount", "Allowance Add", "No Pay", "Bonus", "Gross", "Ded", "EPF Emplyr", "EPF Emp", "EPF Total",
  "SOCSO Emplyr", "SOCSO Emp", "SOCSO Total", "EIS Emplyr", "EIS Emp", "EIS Total", "SKBBK", "HRDF", "Zakat", "PCB", "CP38 Amount", "NettWgs", "TTL CTC",
];
type Extra = Partial<Record<"ded" | "zakat" | "pcb" | "cp38" | "hrdf", number>> & { bare?: boolean };

/** A department's row: EPF 13% and 11%, SOCSO 2% and 1%, EIS 0.2% each side, SKBBK 0.5% and HRDF 1% of its gross. `bare`: no
    statutory at all, as foreign workers have none. */
export function payrollRow(name: string, gross: number, { ded = 0, zakat = 0, pcb = 0, cp38 = 0, hrdf, bare = false }: Extra = {}): (string | number)[] {
  const of = (pct: number) => (bare ? 0 : Math.round(gross * pct) / 100);
  const [er, ee, ser, see, eis, skbbk] = [of(13), of(11), of(2), of(1), of(0.2), of(0.5)];
  const levy = hrdf ?? of(1);
  const net = gross + ded - ee - see - eis - skbbk - zakat - pcb - cp38;
  const cost = gross + er + ser + eis + levy;
  const rm = (n: number) => Math.round(n * 100) / 100;
  return [name, gross, 0, 0, 0, 0, 0, 0, gross, ded, er, ee, rm(er + ee), ser, see, rm(ser + see), eis, eis, rm(eis * 2), skbbk, levy, zakat, pcb, cp38, rm(net), rm(cost)];
}
const total = (rows: (string | number)[][]) => ["Grand Total", ...HEADINGS.slice(1).map((_, i) => Math.round(rows.reduce((t, r) => t + Number(r[i + 1]) * 100, 0)) / 100)];

/** One company's sheet: its title, then each month with its rows and their Grand Total. */
export const payrollGrid = (title: string, months: ReadonlyArray<[string | number, (string | number)[][]]>): unknown[][] =>
  [[title], ["Source: made up for a test"], [], ...months.flatMap(([month, rows]) => [[month], HEADINGS, ...rows, total(rows), []])];

export const THE_CONTS = "The Conts — Monthly Payroll Summary by Department";
export const DREAM_CRAFTER = "Dream Crafter — Monthly Payroll Summary by Department";

export function excelFile(fileName: string, ...sheets: unknown[][][]): File {
  const book = utils.book_new();
  sheets.forEach((rows, i) => utils.book_append_sheet(book, utils.aoa_to_sheet(rows), `Sheet ${i + 1}`));
  const bytes = writeXLSX(book, { type: "array" }) as ArrayBuffer;
  // jsdom's File has no arrayBuffer(); the browser's does.
  return Object.assign(new File([bytes], fileName), { arrayBuffer: async () => bytes });
}
