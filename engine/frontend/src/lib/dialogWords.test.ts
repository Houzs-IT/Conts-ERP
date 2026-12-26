import { describe, expect, it } from "vitest";
import { leaveAloneLabel } from "./dialogWords";

describe("the button that leaves a question alone", () => {
  it("says Go back when the question is about cancelling", () => {
    expect(leaveAloneLabel("Cancel this order?")).toBe("Go back");
    expect(leaveAloneLabel("Delete this line?")).toBe("Cancel");
    expect(leaveAloneLabel(undefined)).toBe("Cancel");
  });
});
