import { describe, expect, it } from "vitest";
import { toHinlimStockRow } from "./hinlim-api";

const MAYA_COFFEE_TABLE = {
  Id: "133064",
  Name: "MAYA COFFEE TABLE 109",
  Assembly: "KD (KNOCK DOWN)",
  Color: ["109 COCOA"],
  Size: "L1100 W700 H380 T15",
  Material: "MALAYSIAN OAK+MDF+VENEER",
  Category: "NUHOOM - BASIC",
  Group: "LIVING",
  Subgroup: "OCCASIONAL",
  Style: "MAYA",
  RRPRM: 120,
  RRPUSD: 30,
  Qty: 0,
  POQty: 0,
  POETA: null,
  Description: "Maya coffee table in Cocoa colour",
  Variants: ["133065"],
  mod: "2026-10-01 00:00:00",
  Assets: [{ type: "p", file: "133064.jpg" }],
};

describe("toHinlimStockRow", () => {
  it("maps a real Hinlim /product item to the page row", () => {
    expect(toHinlimStockRow(MAYA_COFFEE_TABLE)).toEqual({
      hinlimId: "133064",
      name: "MAYA COFFEE TABLE 109",
      description: "Maya coffee table in Cocoa colour",
      style: "MAYA",
      group: "LIVING",
      subgroup: "OCCASIONAL",
      category: "NUHOOM - BASIC",
      colour: "109 COCOA",
      size: "L1100 W700 H380 T15",
      material: "MALAYSIAN OAK+MDF+VENEER",
      qty: 0,
      poQty: 0,
      poEta: null,
      rrpRm: 120,
      lastModified: "2026-10-01",
    });
  });

  it("keeps only the date of the PO ETA", () => {
    expect(toHinlimStockRow({ ...MAYA_COFFEE_TABLE, POETA: "2026-12-15 00:00:00.000" })?.poEta).toBe("2026-12-15");
  });

  it("joins several colours and drops an item without a name", () => {
    expect(toHinlimStockRow({ ...MAYA_COFFEE_TABLE, Color: ["109 COCOA", "113 WHITE"] })?.colour).toBe("109 COCOA, 113 WHITE");
    expect(toHinlimStockRow({ Id: "1" })).toBeNull();
  });
});
