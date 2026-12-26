/* The project list's Step column, the stage strip and the site card read one word per step (experience walk W2-3):
 * the strip said "Sales order" while the list said "Signed" for the same projects, the label migration 0083 stored.
 * The first step's word is decided in code, so no stored label reaches the screen for it. */
import { describe, expect, it } from "vitest";
import { flowStepWord } from "./renovationBetaModel";

describe("flowStepWord", () => {
  it("reads the first step as Sales order, whatever label the company's step list stored", () => {
    expect(flowStepWord("signed", "Signed")).toBe("Sales order");
    expect(flowStepWord("signed", null)).toBe("Sales order");
  });

  it("reads every other step as its stored label", () => {
    expect(flowStepWord("design", "Design")).toBe("Design");
    expect(flowStepWord("renovation", "Site works")).toBe("Site works");
    expect(flowStepWord("handover", null)).toBeNull();
    expect(flowStepWord(null, "Design")).toBe("Design");
  });
});
