import { describe, expect, it } from "vitest";
import { fabricUseColumnFor, retiredByCode } from "./fabric-colours";

describe("fabricUseColumnFor", () => {
  it("maps sofa and sofa accessory SKUs to the sofa tick", () => {
    expect(fabricUseColumnFor("SOFA", null)).toBe("is_for_sofa");
    expect(fabricUseColumnFor("ACCESSORY", null)).toBe("is_for_sofa");
  });

  it("maps renovation furniture by its sub-category", () => {
    expect(fabricUseColumnFor("FURNITURE", "BEDFRAME")).toBe("is_for_bedframe");
    expect(fabricUseColumnFor("FURNITURE", "SOFA")).toBe("is_for_sofa");
  });

  it("maps curtain / blinds soft goods to the curtain tick", () => {
    expect(fabricUseColumnFor("SOFT", "CURTAIN_BLINDS")).toBe("is_for_curtain");
  });

  it("does not filter products that pick no fabric", () => {
    expect(fabricUseColumnFor("MATTRESS", null)).toBeNull();
    expect(fabricUseColumnFor(null, null)).toBeNull();
  });
});

describe("fabric codes hidden for a use", () => {
  it("hides a code only when no active row of it is ticked for the use", () => {
    const hidden = retiredByCode([
      { fabric_code: "BF-01", is_for_curtain: false },
      { fabric_code: "AM275-02", is_for_curtain: true },
      { fabric_code: "HR805-90", is_for_curtain: false },
      { fabric_code: "HR805-90", is_for_curtain: true },
    ], "fabric_code", "is_for_curtain");
    expect([...hidden]).toEqual(["BF-01"]);
  });
});
