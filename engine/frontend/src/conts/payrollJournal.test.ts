// The month-end salary journal from HR's payroll summary (payrollJournal.ts).
import { describe, expect, test } from "vitest";
import { journalSaveProblems, rmToSen, type DraftLine } from "../pages/scm/JournalEntryCards";
import { DREAM_CRAFTER, payrollGrid, payrollRow, THE_CONTS } from "./payroll.fixture";
import { payrollOfGrid, type Payroll } from "./payrollFile";
import { payrollDraft, payrollMonths, placeOf } from "./payrollJournal";
import type { FixedKey, SubDepartment } from "./subDepartmentQueries";

const team = (id: string, department: SubDepartment["department"], fixedKey: FixedKey | null, name = id): SubDepartment =>
  ({ id, department, name, fixedKey, staffDepartmentId: null, active: true, sort: 1, renoReview: false });
const TEAMS = [
  team("general", "rental", "rental_general"), team("cleaning", "rental", null, "Cleaning"), team("maintenance", "rental", null, "Maintenance"),
  team("dc", "supply", "dreamcrafter"), team("inhouse", "supply", "theconts"), team("company", "shared", "company"),
];
const file = (title: string, name: string, months: Parameters<typeof payrollGrid>[1]) => payrollOfGrid(payrollGrid(title, months), "Sheet 1", name) as Payroll;
const conts = file(THE_CONTS, "conts.xlsx", [
  ["October 2026", [payrollRow("SALES - SALES", 1_000)]],
  ["November 2026", [
    payrollRow("PROPERTY MANAGEMENT - ADMIN", 1_000), payrollRow("PROPERTY MANAGEMENT - CUSTOMER SERVICE", 2_000), payrollRow("PROPERTY MANAGEMENT - CUSTOMER SERVICE PT", 500, { bare: true }),
    payrollRow("MANAGEMENT - MANAGEMENT", 4_000, { pcb: 100 }), payrollRow("HR - HR", 700), payrollRow("MAINTENANCE - MAINTENANCE", 3_000), payrollRow("SALES - SALES", 600),
    payrollRow("RENOVATION - RENOVATION WORKERS", 800, { ded: -50, cp38: 5 }),
    payrollRow("CLEANING - CLEANING MANAGEMENT", 1_000), payrollRow("CLEANING - CLEANING SUPERVISOR", 900), payrollRow("CLEANING - CLEANING WORKERS", 5_000, { bare: true }),
  ]],
]);
const crafter = file(DREAM_CRAFTER, "dc.xlsx", [["November 2026", [payrollRow("PROJECT MANAGEMENT DEPARTMENT", 2_500, { hrdf: 0 }), payrollRow("RENOVATION DEPARTMENT", 1_500, { hrdf: 0 })]]]);

const words = (l: DraftLine) => `${l.accountCode || "-"} ${l.subDepartmentId ?? "-"} ${l.debit || "0"} ${l.credit || "0"} ${l.notes}`;
const totals = (lines: DraftLine[]) => ({ dr: lines.reduce((t, l) => t + rmToSen(l.debit)!, 0), cr: lines.reduce((t, l) => t + rmToSen(l.credit)!, 0), bad: false });

describe("a month's journal", () => {
  test("each team bears its pay and the employer's part; what is not paid yet is owed", () => {
    const { seed, notices, figures } = payrollDraft([conts], "2026-11", TEAMS);
    expect(notices).toEqual([]);
    expect(seed).toMatchObject({ narration: "Salaries, November 2026: The Conts", payroll: { entryDate: "2026-11-30" } });
    expect(seed.lines.map(words)).toEqual([
      "901-S001 general 3000.00 0 Gross pay: ADMIN, CUSTOMER SERVICE", "902-S001 general 500.00 0 Gross pay: CUSTOMER SERVICE PT",
      "904-S001 general 390.00 0 Employer's EPF", "905-S001 general 60.00 0 Employer's SOCSO", "906-S001 general 6.00 0 Employer's EIS", "911-S001 general 30.00 0 HRDF",
      "901-M002 company 4000.00 0 Gross pay: MANAGEMENT", "901-S001 company 700.00 0 Gross pay: HR",
      "902-M002 company 520.00 0 Employer's EPF", "903-M002 company 80.00 0 Employer's SOCSO", "904-M002 company 8.00 0 Employer's EIS",
      "904-S001 company 91.00 0 Employer's EPF", "905-S001 company 14.00 0 Employer's SOCSO", "906-S001 company 1.40 0 Employer's EIS", "911-S001 company 47.00 0 HRDF",
      "901-S001 maintenance 3000.00 0 Gross pay: MAINTENANCE", "904-S001 maintenance 390.00 0 Employer's EPF", "905-S001 maintenance 60.00 0 Employer's SOCSO", "906-S001 maintenance 6.00 0 Employer's EIS", "911-S001 maintenance 30.00 0 HRDF",
      "606-0010 inhouse 800.00 0 Gross pay: RENOVATION WORKERS", "606-0010 inhouse 0 50.00 Deductions: RENOVATION WORKERS",
      "606-0010 inhouse 104.00 0 Employer's EPF", "606-0010 inhouse 16.00 0 Employer's SOCSO", "606-0010 inhouse 1.60 0 Employer's EIS", "606-0010 inhouse 8.00 0 HRDF",
      "913-S001 inhouse 600.00 0 Gross pay: SALES", "913-S001 inhouse 78.00 0 Employer's EPF", "913-S001 inhouse 12.00 0 Employer's SOCSO", "913-S001 inhouse 1.20 0 Employer's EIS", "913-S001 inhouse 6.00 0 HRDF",
      "670-0030 cleaning 5900.00 0 Gross pay: CLEANING SUPERVISOR, CLEANING WORKERS",
      "670-0030 cleaning 117.00 0 Employer's EPF", "670-0030 cleaning 18.00 0 Employer's SOCSO", "670-0030 cleaning 1.80 0 Employer's EIS", "670-0030 cleaning 9.00 0 HRDF",
      "915-S001 cleaning 1000.00 0 Gross pay: CLEANING MANAGEMENT",
      "915-S001 cleaning 130.00 0 Employer's EPF", "915-S001 cleaning 20.00 0 Employer's SOCSO", "915-S001 cleaning 2.00 0 Employer's EIS", "915-S001 cleaning 10.00 0 HRDF",
      "410-0010 company 0 17567.00 Net pay owed, The Conts", "410-0020 company 0 3360.00 EPF owed, The Conts", "410-0030 company 0 420.00 SOCSO owed, The Conts",
      "410-0040 company 0 56.00 EIS owed, The Conts", "410-0050 company 0 105.00 PCB owed, The Conts", "410-0080 company 0 70.00 SKBBK owed, The Conts", "410-0090 company 0 140.00 HRDF owed, The Conts",
    ]);
    expect(journalSaveProblems(seed.lines, totals(seed.lines))).toEqual([]);
    expect(figures).toEqual(["The Conts: NettWgs 17,567.00, TTL CTC 21,768.00"]);
  });

  test("renovation's by brand and Cleaning's: the work in cost of sales, who runs it in expenses", () => {
    const at = (company: "theconts" | "dreamcrafter", ...names: string[]) => names.map((name) => placeOf(company, name).accounts?.wages);
    expect(at("theconts", "RENOVATION - OPERATION", "RENOVATION - RENOVATION WORKERS")).toEqual(["606-0010", "606-0010"]);
    expect(at("theconts", "RENOVATION - PROJECT MANAGEMENT", "SALES - SALES")).toEqual(["913-S001", "913-S001"]);
    expect(at("dreamcrafter", "RENOVATION DEPARTMENT", "INTERIOR DESIGNER DEPARTMENT")).toEqual(["606-0020", "606-0020"]);
    expect(at("dreamcrafter", "PROJECT MANAGEMENT DEPARTMENT", "SALES DEPARTMENT")).toEqual(["914-S001", "914-S001"]);
    expect(at("theconts", "CLEANING - CLEANING WORKERS", "CLEANING - CLEANING SUPERVISOR", "CLEANING - CLEANING MANAGEMENT")).toEqual(["670-0030", "670-0030", "915-S001"]);
  });

  test("both companies in one journal, each with what it owes; Dream Crafter's file is one team's", () => {
    const { seed, figures } = payrollDraft([conts, crafter], "2026-11", TEAMS);
    expect(seed.narration).toBe("Salaries, November 2026: The Conts, Dream Crafter");
    expect(seed.lines.filter((l) => l.subDepartmentId === "dc").map(words)).toEqual([
      "606-0020 dc 1500.00 0 Gross pay: RENOVATION", "606-0020 dc 195.00 0 Employer's EPF", "606-0020 dc 30.00 0 Employer's SOCSO", "606-0020 dc 3.00 0 Employer's EIS",
      "914-S001 dc 2500.00 0 Gross pay: PROJECT MANAGEMENT", "914-S001 dc 325.00 0 Employer's EPF", "914-S001 dc 50.00 0 Employer's SOCSO", "914-S001 dc 5.00 0 Employer's EIS",
      "410-0010 dc 0 3492.00 Net pay owed, Dream Crafter", "410-0020 dc 0 960.00 EPF owed, Dream Crafter", "410-0030 dc 0 120.00 SOCSO owed, Dream Crafter",
      "410-0040 dc 0 16.00 EIS owed, Dream Crafter", "410-0080 dc 0 20.00 SKBBK owed, Dream Crafter",
    ]);
    expect(journalSaveProblems(seed.lines, totals(seed.lines))).toEqual([]);
    expect(figures).toHaveLength(2);
  });

  test("the months there are, the newest first; a file without the month is said", () => {
    expect(payrollMonths([crafter, conts])).toEqual(["2026-11", "2026-10"]);
    const { seed, notices } = payrollDraft([conts, crafter], "2026-10", TEAMS);
    expect(seed).toMatchObject({ narration: "Salaries, October 2026: The Conts", payroll: { entryDate: "2026-10-31" } });
    expect(notices).toEqual(["dc.xlsx has no October 2026: Dream Crafter is not in this journal."]);
  });
});

describe("what the person must settle before it saves", () => {
  test("a department it does not know, and a team the ledger does not have, wait for a department on their lines", () => {
    const odd = file(THE_CONTS, "conts.xlsx", [["November 2026", [payrollRow("WAREHOUSE - STORE", 1_000), payrollRow("MAINTENANCE - MAINTENANCE", 1_000)]]]);
    const { seed, notices } = payrollDraft([odd], "2026-11", TEAMS.filter((t) => t.id !== "maintenance"));
    expect(notices).toEqual(["The Conts, WAREHOUSE - STORE is a new department: pick the team on its lines."]);
    expect(seed.lines.slice(0, 6).map(words)).toEqual([
      "901-S001 - 1000.00 0 Gross pay: STORE", "904-S001 - 130.00 0 Employer's EPF: STORE", "905-S001 - 20.00 0 Employer's SOCSO: STORE", "906-S001 - 2.00 0 Employer's EIS: STORE", "911-S001 - 10.00 0 HRDF: STORE",
      "901-S001 - 1000.00 0 Gross pay: MAINTENANCE",
    ]);
    expect(journalSaveProblems(seed.lines, totals(seed.lines)).map((p) => p.message)).toEqual(["Pick a department on lines 1, 2, 3, 4, 5, 6, 7, 8, 9 and 10."]);
  });

  test("one of renovation's or Cleaning's it does not know waits for an account, operation's or management's", () => {
    const linen = file(THE_CONTS, "conts.xlsx", [["November 2026", [payrollRow("CLEANING - LINEN", 1_000)]]]);
    expect(payrollDraft([linen], "2026-11", TEAMS).notices).toEqual(["The Conts, CLEANING - LINEN is a new department: pick the account on its lines, 670-0030 for operation or 915-S001 for management."]);
    const odd = file(DREAM_CRAFTER, "dc.xlsx", [["November 2026", [payrollRow("STORE DEPARTMENT", 1_000, { hrdf: 0 })]]]);
    const { seed, notices } = payrollDraft([odd], "2026-11", TEAMS);
    expect(notices).toEqual(["Dream Crafter, STORE DEPARTMENT is a new department: pick the account on its lines, 606-0020 for operation or 914-S001 for management."]);
    expect(seed.lines.slice(0, 4).map(words)).toEqual(["- dc 1000.00 0 Gross pay: STORE", "- dc 130.00 0 Employer's EPF: STORE", "- dc 20.00 0 Employer's SOCSO: STORE", "- dc 2.00 0 Employer's EIS: STORE"]);
    expect(journalSaveProblems(seed.lines, totals(seed.lines)).map((p) => p.code)).toEqual(["account_required"]);
  });

  test("Zakat has no account; a figure that does not fit leaves the journal out of balance, and is named", () => {
    const zakat = file(THE_CONTS, "conts.xlsx", [["November 2026", [payrollRow("SALES - SALES", 1_000, { zakat: 10 })]]]);
    const draft = payrollDraft([zakat], "2026-11", TEAMS).seed;
    expect(words(draft.lines.at(-1)!)).toBe("- company 0 10.00 Zakat owed, The Conts");
    expect(journalSaveProblems(draft.lines, totals(draft.lines)).map((p) => p.code)).toEqual(["account_required"]);
    const g = payrollGrid(THE_CONTS, [["November 2026", [payrollRow("SALES - SALES", 1_000)]]]);
    g[5]![24] = 1;
    const off = payrollDraft([payrollOfGrid(g, "Sheet 1", "conts.xlsx") as Payroll], "2026-11", TEAMS);
    expect(off.notices).toEqual(["The Conts, SALES - SALES: NettWgs is 1.00, its other figures give 873.00.", "The Conts, NettWgs: the rows add up to 1.00, the Grand Total is 873.00."]);
    expect(journalSaveProblems(off.seed.lines, totals(off.seed.lines)).map((p) => p.code)).toEqual(["not_balanced"]);
  });
});
