import { describe, expect, it } from "vitest";
import { keptTotalSen, lineAmountSen, priceForTotal, roundingOf, withTotal, type PricedLine } from "./poLineTotal";

/* A line as the boxes leave it after each change, in order. */
const after = (line: PricedLine, ...patches: Array<Partial<PricedLine>>): PricedLine =>
  patches.reduce<PricedLine>((l, p) => ({ ...l, ...withTotal(l, p) }), line);
const fresh: PricedLine = { qty: 1, unitPriceSen: 0 };

describe("a PO line priced from its total (chew, 17 Dec 2026)", () => {
  it("works the unit price out from the qty: 25 wall panels for RM 420.00 are RM 16.80 each (TC-PO-2612-094)", () => {
    const l = after(fresh, { qty: 25 }, { totalSen: 420_00 });
    expect([l.qty, l.unitPriceSen, l.discountSen, lineAmountSen(l)]).toEqual([25, 16_80, 0, 420_00]);
    expect(roundingOf(l)).toBe(0);
  });

  it("rounds a price that does not divide up to the sen and gives the sen over back as discount", () => {
    const l = after(fresh, { qty: 3 }, { totalSen: 100_00 });
    expect([l.unitPriceSen, l.discountSen, lineAmountSen(l), roundingOf(l)]).toEqual([33_34, 2, 100_00, 2]);
    expect(priceForTotal(7, 100_00)).toEqual({ unitPriceSen: 14_29, discountSen: 3, roundingSen: 3 });
  });

  it("keeps the total when the qty is typed after it, through the moment the Qty box is empty", () => {
    const l = after(fresh, { totalSen: 288_00 });
    expect([l.qty, l.unitPriceSen, lineAmountSen(l)]).toEqual([1, 288_00, 288_00]);
    const emptied = after(l, { qty: 0 });
    expect(keptTotalSen(emptied)).toBe(288_00);
    const typed = after(emptied, { qty: 2 }, { qty: 24 });
    expect([typed.qty, typed.unitPriceSen, typed.discountSen, lineAmountSen(typed)]).toEqual([24, 12_00, 0, 288_00]);
    const uneven = after(typed, { qty: 7 });
    expect([uneven.unitPriceSen, uneven.discountSen, lineAmountSen(uneven)]).toEqual([41_15, 5, 288_00]);
    expect(after(uneven, { qty: 8 })).toMatchObject({ unitPriceSen: 36_00, discountSen: 0 });
  });

  it("keeps a discount typed before the total, and adds the sen over to it", () => {
    const l = after({ qty: 3, unitPriceSen: 40_00 }, { discountSen: 10_00 }, { totalSen: 100_00 });
    expect([l.unitPriceSen, l.discountSen, lineAmountSen(l), roundingOf(l)]).toEqual([36_67, 10_01, 100_00, 1]);
    expect(after(l, { qty: 2 })).toMatchObject({ unitPriceSen: 55_00, discountSen: 10_00, roundingSen: 0 });
  });

  it("goes back to the price leading once a price or a discount is typed", () => {
    const l = after(fresh, { qty: 3 }, { totalSen: 100_00 }, { unitPriceSen: 30_00 });
    expect([l.unitPriceSen, l.discountSen, l.totalSen, lineAmountSen(l)]).toEqual([30_00, 0, null, 90_00]);
    expect(lineAmountSen(after(l, { qty: 4 }))).toBe(120_00);

    const d = after(fresh, { qty: 3 }, { totalSen: 100_00 }, { discountSen: 50 });
    expect([d.unitPriceSen, d.discountSen, d.totalSen, lineAmountSen(d)]).toEqual([33_34, 50, null, 99_52]);
  });

  it("lets go of the total once the price moves some other way, as when an item brings its own", () => {
    const l = after(fresh, { qty: 3 }, { totalSen: 100_00 });
    const picked = { ...l, unitPriceSen: 25_00, priceTouched: false };
    expect(keptTotalSen(picked)).toBeNull();
    expect(after(picked, { qty: 4 })).toMatchObject({ qty: 4, unitPriceSen: 25_00, totalSen: null });
  });

  it("marks the price as typed, so the supplier's price list does not overwrite it", () => {
    expect(after({ qty: 2, unitPriceSen: 5_00, priceTouched: false }, { totalSen: 30_00 }).priceTouched).toBe(true);
  });

  it("leaves any other change alone", () => {
    const l = { qty: 3, unitPriceSen: 33_34, discountSen: 2, totalSen: 100_00, roundingSen: 2 };
    expect(withTotal<PricedLine & { notes?: string }>(l, { notes: "back wall" })).toEqual({ notes: "back wall" });
  });
});
