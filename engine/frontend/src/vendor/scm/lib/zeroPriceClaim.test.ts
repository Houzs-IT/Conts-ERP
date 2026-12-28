import { describe, expect, it } from "vitest";
import { zeroPriceClaim } from "./zeroPriceClaim";

describe("zeroPriceClaim", () => {
  it("claims a typed zero", () => {
    expect(zeroPriceClaim(0, true)).toEqual({ zeroPriceIntended: true });
  });

  it("does NOT claim a zero the operator never authored", () => {
    expect(zeroPriceClaim(0, false)).toEqual({});
  });

  it("claims nothing at a non-zero price, authored or not", () => {
    expect(zeroPriceClaim(12345, true)).toEqual({});
    expect(zeroPriceClaim(12345, false)).toEqual({});
  });

  it("spreads into a body without inventing a key", () => {
    expect(Object.keys({ unitPriceSen: 0, ...zeroPriceClaim(0, false) })).toEqual(["unitPriceSen"]);
    expect(Object.keys({ unitPriceSen: 0, ...zeroPriceClaim(0, true) }))
      .toEqual(["unitPriceSen", "zeroPriceIntended"]);
  });
});
