import { describe, expect, it } from "vitest";
import { customerTerms, findMatchingTerm, startingTerm } from "./paymentTerms";
import type { Instalment, TermTemplate } from "./api";

const term = (id: string, splits: Array<[string, number]>, over: Partial<TermTemplate> = {}): TermTemplate => ({
  id, kind: "CUSTOMER", name: id, brandId: null, isDefault: false, active: true,
  lines: splits.map(([label, pctBp], index) => ({ seq: index + 1, label, pctBp, description: "", stageCode: null, trigger: "stage_start", payableOn: null })),
  ...over,
});
const instalment = (label: string, pctBp: number, seq: number): Instalment => ({ seq, label, pctBp, description: "", stageCode: null, trigger: "stage_start" });
const HALVES: Array<[string, number]> = [["Deposit", 5000], ["Final", 5000]];

describe("findMatchingTerm", () => {
  const templates = [term("a", [["Deposit", 3000], ["Final", 7000]]), term("b", HALVES)];
  it("matches by percentages and labels, ignoring case and spaces", () => {
    const rows = [instalment(" deposit ", 5000, 1), instalment("FINAL", 5000, 2)];
    expect(findMatchingTerm(rows, templates)?.id).toBe("b");
  });
  it("is undefined when a percentage was edited", () => {
    expect(findMatchingTerm([instalment("Deposit", 3000, 1), instalment("Final", 6500, 2)], templates)).toBeUndefined();
  });
  it("is undefined when a label was edited or a row added", () => {
    expect(findMatchingTerm([instalment("Booking", 3000, 1), instalment("Final", 7000, 2)], templates)).toBeUndefined();
    expect(findMatchingTerm([instalment("Deposit", 3000, 1), instalment("Final", 7000, 2), instalment("Extra", 0, 3)], templates)).toBeUndefined();
  });
  it("is undefined for no rows", () => {
    expect(findMatchingTerm([], templates)).toBeUndefined();
  });
});

describe("the terms a brand offers and starts on", () => {
  /* As the live terms are kept: one default for each brand, and one for every brand that is nobody's default. */
  const every = term("every", HALVES);
  const one = term("one", HALVES, { brandId: 1, isDefault: true });
  const two = term("two", HALVES, { brandId: 2, isDefault: true });
  const off = term("off", HALVES, { brandId: 1, active: false });
  const po = term("po", HALVES, { kind: "PO", isDefault: true });
  const templates = [every, one, two, off, po];

  it("offers the brand's own and the ones for every brand", () => {
    expect(customerTerms(templates, 1).map((t) => t.id)).toEqual(["every", "one"]);
    expect(customerTerms(templates, null).map((t) => t.id)).toEqual(["every", "one", "two"]);
  });
  it("starts on the brand's default", () => {
    expect(startingTerm(templates, 2)?.id).toBe("two");
  });
  it("starts on the default for every brand when the brand has none", () => {
    expect(startingTerm([term("all", HALVES, { isDefault: true }), one], 3)?.id).toBe("all");
  });
  it("leaves the choice open while the brand is not known", () => {
    expect(startingTerm(templates, null)).toBeNull();
  });
});
