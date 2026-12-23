import { describe, expect, it } from "vitest";
import type { FlatLine } from "../vendor/scm/lib/report-monthly";
import { CHARGE_LABEL, recordsNotes, withCleaningCharge, type CleaningCharge } from "./cleaningRecords";

// Profit and loss · Cleaning from the records (chew, 22 Dec 2026): the team's income is what Rental pays it for each
// clean, at the clean's internal cost, worked out from the records and never booked.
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
const charge = (chargeSen: number, kinds: CleaningCharge["kinds"] = [], over: Partial<CleaningCharge> = {}): CleaningCharge =>
  ({ from: "2026-11-01", to: "2026-11-30", chargeSen, cleans: kinds.reduce((n, k) => n + k.cleans, 0), kinds, noCost: 0, ownerStay: 0, ...over });

describe("Cleaning from the records", () => {
  it("adds the cleans for Rental to the income, by type of clean, just before Total income; the profits move with it", () => {
    const out = withCleaningCharge(LEDGER, charge(100_000, [
      { kind: "turnover", label: "Basic clean", cleans: 10, chargeSen: 70_000 },
      { kind: "deep_clean", label: "Deep clean", cleans: 2, chargeSen: 30_000 },
    ]));
    expect(out.map((l) => l.id).slice(0, 5)).toEqual(["blk:tradingIncome", "a:570-0000", "rec:cleans", "rec:cleans:turnover", "rec:cleans:deep_clean"]);
    const at = (id: string) => out.find((l) => l.id === id)!;
    expect(at("rec:cleans")).toMatchObject({ label: CHARGE_LABEL, kind: "category", depth: 1, amountSen: 100_000 });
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

  it("a period with no cleans still shows the line, at nothing", () => {
    const out = withCleaningCharge(LEDGER, charge(0));
    expect(out.filter((l) => l.id.startsWith("rec:"))).toHaveLength(1);
    expect(out.find((l) => l.id === "net:net")!.amountSen).toBe(-30_000);
  });

  it("moves profit before tax too, when there is one", () => {
    const taxed = [...LEDGER.slice(0, -1), line("net:pbt", "net", 0, -30_000), line("blk:taxation", "block", 0, 0), line("tot:taxation", "total", 0, 0), line("net:net", "net", 0, -30_000)];
    const out = withCleaningCharge(taxed, charge(40_000));
    expect(out.find((l) => l.id === "net:pbt")!.amountSen).toBe(10_000);
    expect(out.find((l) => l.id === "net:net")!.amountSen).toBe(10_000);
  });

  it("says what is left out", () => {
    expect(recordsNotes(charge(0))).toHaveLength(1);
    expect(recordsNotes(charge(0, [], { noCost: 2, ownerStay: 1 })).slice(1)).toEqual([
      "2 finished cleans on units have no internal cost, so they are not counted.",
      "1 clean after an owner's own stay is not counted: the owner pays for it, not Rental.",
    ]);
  });
});
