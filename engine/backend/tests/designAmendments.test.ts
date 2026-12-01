import { describe, expect, test } from "vitest";
import { amendmentNeedsApproval, cleanAmendmentDays, cleanReason, cleanRemark, designKindOf, remarkFileName } from "../src/services/renovation/designAmendments";
import { designSteps, type StageInputs } from "../src/services/renovation/stageRules";
import { LEGACY_WORK_TYPES } from "../src/services/renovation/workTypes";

const pdf = (size: number, name = "plan.pdf") => ({ name, type: "application/pdf", size });

describe("amendment approval rule", () => {
  test("a stage with no open amendment and fewer than 3 opens one directly", () => {
    expect(amendmentNeedsApproval(0, 0)).toBe(false);
    expect(amendmentNeedsApproval(0, 2)).toBe(false);
  });
  test("an amendment still open needs approval for the next one", () => {
    expect(amendmentNeedsApproval(1, 1)).toBe(true);
  });
  test("the 4th amendment needs approval even when none is open", () => {
    expect(amendmentNeedsApproval(0, 3)).toBe(true);
  });
});

describe("days given when an amendment is added", () => {
  test("no days keeps the 3-day default; whole days 1 to 60 are taken", () => {
    expect(cleanAmendmentDays(undefined)).toEqual({ ok: true, value: null });
    expect(cleanAmendmentDays(5)).toEqual({ ok: true, value: 5 });
    expect(cleanAmendmentDays(0)).toMatchObject({ ok: false, error: "days_invalid" });
    expect(cleanAmendmentDays(2.5)).toMatchObject({ ok: false, error: "days_invalid" });
    expect(cleanAmendmentDays(61)).toMatchObject({ ok: false, error: "days_invalid" });
  });
});

describe("reason and remark input", () => {
  test("a reason is required and trimmed", () => {
    expect(cleanReason("  ")).toMatchObject({ ok: false, error: "reason_required" });
    expect(cleanReason(" client signed on site ")).toEqual({ ok: true, value: "client signed on site" });
    expect(cleanReason("x".repeat(501))).toMatchObject({ ok: false, error: "reason_too_long" });
  });
  test("a remark needs text or a PDF, and a PDF-only remark names its files", () => {
    expect(cleanRemark("", [])).toMatchObject({ ok: false, error: "remark_required" });
    expect(cleanRemark("", [pdf(10, "v2.pdf")])).toEqual({ ok: true, value: { body: "Attached v2.pdf" } });
    expect(cleanRemark(" move the TV wall ", [])).toEqual({ ok: true, value: { body: "move the TV wall" } });
  });
  test("only PDFs up to 20 MB are taken", () => {
    expect(cleanRemark("x", [{ name: "a.png", type: "image/png", size: 10 }])).toMatchObject({ ok: false, error: "unsupported_type" });
    expect(cleanRemark("x", [pdf(20 * 1024 * 1024)])).toMatchObject({ ok: true });
    expect(cleanRemark("x", [pdf(20 * 1024 * 1024 + 1)])).toMatchObject({ ok: false, error: "too_large" });
  });
  test("file names lose path and quote characters", () => {
    expect(remarkFileName('a/b:"c".pdf')).toBe("a b c .pdf");
    expect(remarkFileName("   ")).toBe("remark.pdf");
  });
  test("only 3d and 2d are design kinds", () => {
    expect(designKindOf("3D")).toBe("3d");
    expect(designKindOf("other")).toBeNull();
  });
});

describe("a skipped stage reads as done in the Design steps", () => {
  const base: StageInputs = {
    hasSo: true, payment: null, workTypes: LEGACY_WORK_TYPES, measuredOn: null, appointments: [], works: [], files: [], notes: [], reviews: [],
    variants: { lines: 0, missing: 0 }, voCount: 0, categories: [], lines: [],
  };
  test("3D skipped with no file is done on the skip day; 2D stays not started", () => {
    const steps = designSteps({ ...base, skipped: { "3d": "2026-12-01", "2d": null } }, "2026-12-02");
    expect(steps.find((s) => s.code === "w3d")).toMatchObject({ done: true, date: "2026-12-01", state: "Skipped" });
    expect(steps.find((s) => s.code === "w2d")).toMatchObject({ done: false, state: "Not started" });
  });
});
