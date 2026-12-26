/* The Hand over dialog says what is still open (walk W2-20), and never stops the handover (owner, 7 Nov 2026). */
import { describe, expect, test } from "vitest";
import { handoverStillOpen } from "./handoverStillOpen";
import type { HandoverCheck } from "./renovationBetaHandoverApi";

const check = (over: Partial<HandoverCheck> = {}): HandoverCheck => ({
  id: 1, templateName: "Condo handover", startedAt: "2026-12-20T02:00:00Z", startedByName: "Aina", completedAt: null, completedByName: null,
  progress: { total: 16, checked: 1, passed: 1, failed: 0, na: 0, open: 15 }, items: [], ...over,
});

describe("what the Hand over dialog lists as still open", () => {
  test("open defects, unmarked checklist items and the money still to collect, one sentence each", () => {
    expect(handoverStillOpen({ openDefects: 2, check: check(), checksShown: true, toCollectSen: 152_500 })).toEqual([
      "2 defects still open.",
      'Handover check "Condo handover": 15 of 16 items not marked yet.',
      "RM 1,525.00 still to collect.",
    ]);
  });

  test("one defect reads in the singular; a finished check and nothing owed say nothing", () => {
    expect(handoverStillOpen({ openDefects: 1, check: check({ completedAt: "2026-12-21T02:00:00Z" }), checksShown: true, toCollectSen: 0 })).toEqual(["1 defect still open."]);
  });

  test("no check started is said; before the checklist feature (or while it loads) nothing is said about it", () => {
    expect(handoverStillOpen({ openDefects: 0, check: null, checksShown: true, toCollectSen: null })).toEqual(["No handover check was done."]);
    expect(handoverStillOpen({ openDefects: 0, check: null, checksShown: false, toCollectSen: null })).toEqual([]);
  });

  test("money hidden from the person is left out, not shown as nothing owed", () => {
    expect(handoverStillOpen({ openDefects: 0, check: check({ completedAt: "x" }), checksShown: true, toCollectSen: null })).toEqual([]);
  });
});
