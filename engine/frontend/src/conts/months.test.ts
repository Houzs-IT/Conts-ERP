import { describe, expect, it } from "vitest";
import { monthName, shiftMonth } from "./months";

describe("a month", () => {
  it("moves across the year, and is written in words", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-03", -14)).toBe("2025-01");
    expect(monthName("2026-11")).toBe("November 2026");
  });
});
