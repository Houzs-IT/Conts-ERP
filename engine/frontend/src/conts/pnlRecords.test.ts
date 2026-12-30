import { describe, expect, it } from "vitest";
import type { FlatLine } from "../vendor/scm/lib/report-monthly";
import {
  CLEANS_LABEL, JOBS_LABEL, REPAIRS_LABEL, checkLines, cleaningRecords, maintenanceRecords, recordsSideOf, withRecordsIncome,
  type CleaningCharge, type MaintenanceCharge,
} from "./pnlRecords";
import { PNL_VIEWS } from "./profitAndLossData";

// Profit and loss from the records (chew, 22 Dec 2026): a team's income is what its work earns inside the company, worked
// out from the records and never booked: Cleaning's cleans for Rental at their internal cost, Maintenance's jobs at their
// department charge and the repairs owners are charged for.
const line = (id: string, kind: FlatLine["kind"], depth: number, amountSen: number, code?: string): FlatLine =>
  ({ id, label: id, kind, depth, amountSen, pct: null, ...(code ? { code } : {}) });
const LEDGER: FlatLine[] = [
  line("blk:tradingIncome", "block", 0, 0),
  line("a:570-0000", "row", 1, 20_000, "570-0000"),
  line("tot:tradingIncome", "total", 0, 20_000),
  line("blk:costOfSales", "block", 0, 0),
  line("tot:costOfSales", "total", 0, 0),
  line("net:gross", "net", 0, 20_000),
  line("blk:otherIncome", "block", 0, 0),
  line("tot:otherIncome", "total", 0, 0),
  line("blk:expenses", "block", 0, 0),
  line("a:670-0020", "row", 1, 50_000, "670-0020"),
  line("tot:expenses", "total", 0, 50_000),
  line("net:net", "net", 0, -30_000),
];
const cleans = (chargeSen: number, kinds: CleaningCharge["kinds"] = [], over: Partial<CleaningCharge> = {}): CleaningCharge =>
  ({ from: "2026-11-01", to: "2026-11-30", chargeSen, cleans: kinds.reduce((n, k) => n + k.cleans, 0), kinds, noCost: 0, ownerStay: 0, ...over });
const jobs = (over: Partial<MaintenanceCharge> = {}): MaintenanceCharge =>
  ({ from: "2026-11-01", to: "2026-11-30", chargeSen: 0, jobs: { jobs: 0, chargeSen: 0, kinds: [] }, repairs: { repairs: 0, chargeSen: 0 }, noKind: 0, noPrice: 0, ...over });

describe("a team's ledger lines with its income from the records", () => {
  it("adds the cleans for Rental to Cleaning's income, by type of clean, just before Total income; the profits move with it", () => {
    const out = withRecordsIncome(LEDGER, cleaningRecords(cleans(100_000, [
      { kind: "turnover", label: "Basic clean", cleans: 10, chargeSen: 70_000 },
      { kind: "deep_clean", label: "Deep clean", cleans: 2, chargeSen: 30_000 },
    ])).income);
    expect(out.map((l) => l.id).slice(0, 5)).toEqual(["blk:tradingIncome", "a:570-0000", "rec:cleans", "rec:cleans:turnover", "rec:cleans:deep_clean"]);
    const at = (id: string) => out.find((l) => l.id === id)!;
    expect(at("rec:cleans")).toMatchObject({ label: CLEANS_LABEL, kind: "category", depth: 1, amountSen: 100_000 });
    expect(at("rec:cleans:turnover")).toMatchObject({ label: "Basic clean", kind: "row", depth: 2, amountSen: 70_000 });
    expect(at("tot:tradingIncome").amountSen).toBe(120_000);
    expect(at("net:gross").amountSen).toBe(120_000);
    expect(at("net:net").amountSen).toBe(70_000);
    // The costs stay as the ledger has them; every % is of the new income.
    expect(at("tot:expenses").amountSen).toBe(50_000);
    expect(at("net:net").pct).toBe(58.3);
    expect(at("blk:expenses").pct).toBeNull();
    expect(LEDGER.find((l) => l.id === "net:net")!.amountSen).toBe(-30_000);
  });

  it("adds Maintenance's jobs by their name, and the repairs on a line of their own", () => {
    const out = withRecordsIncome(LEDGER, maintenanceRecords(jobs({
      chargeSen: 65_000,
      jobs: { jobs: 5, chargeSen: 15_000, kinds: [{ kind: "Big item", jobs: 1, chargeSen: 9_000 }, { kind: "Small item", jobs: 4, chargeSen: 6_000 }] },
      repairs: { repairs: 3, chargeSen: 50_000 },
    })).income);
    expect(out.slice(2, 7).map((l) => [l.label, l.kind, l.depth, l.amountSen])).toEqual([
      [JOBS_LABEL, "category", 1, 15_000],
      ["Big item", "row", 2, 9_000],
      ["Small item", "row", 2, 6_000],
      [REPAIRS_LABEL, "category", 1, 50_000],
      ["tot:tradingIncome", "total", 0, 85_000],
    ]);
    expect(out.find((l) => l.id === "net:net")!.amountSen).toBe(35_000);
  });

  it("a period with nothing done still shows each line, at nothing", () => {
    const out = withRecordsIncome(LEDGER, cleaningRecords(cleans(0)).income);
    expect(out.filter((l) => l.id.startsWith("rec:"))).toHaveLength(1);
    expect(out.find((l) => l.id === "net:net")!.amountSen).toBe(-30_000);
    expect(withRecordsIncome(LEDGER, maintenanceRecords(jobs()).income).filter((l) => l.id.startsWith("rec:")).map((l) => l.amountSen)).toEqual([0, 0]);
  });

  it("moves profit before tax too, when there is one", () => {
    const taxed = [...LEDGER.slice(0, -1), line("net:pbt", "net", 0, -30_000), line("blk:taxation", "block", 0, 0), line("tot:taxation", "total", 0, 0), line("net:net", "net", 0, -30_000)];
    const out = withRecordsIncome(taxed, cleaningRecords(cleans(40_000)).income);
    expect(out.find((l) => l.id === "net:pbt")!.amountSen).toBe(10_000);
    expect(out.find((l) => l.id === "net:net")!.amountSen).toBe(10_000);
  });
});

describe("what is left out, and what to check", () => {
  it("cleans with no internal cost are a check; cleans after owners' own stays are only said", () => {
    expect(cleaningRecords(cleans(0))).toMatchObject({ checks: [], notes: [] });
    const some = cleaningRecords(cleans(0, [], { noCost: 2, ownerStay: 1 }));
    expect(some.checks).toEqual(["2 finished cleans on units have no internal cost: not counted."]);
    expect(some.notes).toEqual(["1 clean after an owner's own stay is not counted: the owner pays for it, not Rental."]);
  });

  it("finished jobs with no job picked, or no department charge that day", () => {
    expect(maintenanceRecords(jobs()).checks).toEqual([]);
    expect(maintenanceRecords(jobs({ noKind: 1, noPrice: 7 })).checks).toEqual([
      "1 finished job has no job picked from the Job list: not counted. Open the job and pick what it was.",
      "7 finished jobs have no department charge on the Job list for their day: not counted.",
    ]);
  });

  it("Cleaning's own checks, and nothing when all is in order", () => {
    const line1 = { jeNo: "JE-4", date: "2026-11-21", source: "PV PV-4", accountCode: "670-0010", accountName: "CLEANING PURCHASE", amountSen: 3000, notes: null };
    expect(checkLines({ from: "", to: "", noPrice: 2, notCharged: { cleans: 1, amountSen: 8000 }, elsewhere: { amountSen: 3000, lines: [line1] } })).toEqual([
      "2 finished cleans have no price, so nobody can be charged for them.",
      "1 clean is not charged to the owner yet: RM 80.00 at the price list.",
      "Cleaning costs saved under Rental (general), not counted here: RM 30.00. Tag them to Cleaning on the voucher to count them.",
    ]);
    expect(checkLines({ from: "", to: "", noPrice: 0, notCharged: { cleans: 0, amountSen: 0 }, elsewhere: { amountSen: 0, lines: [] } })).toEqual([]);
  });
});

describe("the switch", () => {
  it("is Records and Ledger on Rental, Cleaning and Maintenance, Performance and Actual on Renovation, and nowhere else", () => {
    expect(PNL_VIEWS.flatMap((v) => { const side = recordsSideOf(v.id); return side ? [[v.id, side.labels.records, side.labels.ledger]] : []; })).toEqual([
      ["rental", "Records", "Ledger"], ["cleaning", "Records", "Ledger"], ["maintenance", "Records", "Ledger"], ["renovation", "Performance", "Actual"],
    ]);
  });
});
