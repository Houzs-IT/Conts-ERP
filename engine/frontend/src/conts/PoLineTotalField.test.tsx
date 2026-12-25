// The Total box on a PO line, typed into as a person would, in the PO editor's line card wired as PurchaseOrderDetail
// wires it: every change of the card goes through withTotal (chew, 17 Dec 2026: "我可以填 Qty 和 Total Amount，然后你算
// per unit 的价钱").
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The card's only data hook. Stubbed so the test needs no QueryClientProvider.
vi.mock("../vendor/scm/lib/mfg-products-queries", () => ({
  useModelAllowedOptionsByCode: () => ({ data: null }),
}));

import { PoLineCard, emptyPoLine, type PoLineDraft } from "../vendor/scm/components/PoLineCard";
import { PoLineTotalField } from "./PoLineTotalField";
import { withTotal } from "./poLineTotal";

afterEach(cleanup);

function Editor({ withTotalBox = true }: { withTotalBox?: boolean }) {
  const [line, setLine] = useState<PoLineDraft>({ ...emptyPoLine(), itemCode: "WALL PANEL 0008", materialName: "Wall panel" });
  const price = (patch: Partial<PoLineDraft>) => setLine((l) => ({ ...l, ...withTotal(l, patch) }));
  return (
    <PoLineCard
      index={0} line={line} currency="MYR" supplierId="" bindings={[]} allSkus={[]} warehouses={[]} maint={null} fabrics={[]}
      specialsPools={{ bedframe: [], sofa: [] }} onChange={price} onPickBinding={() => {}} onSetVariant={() => {}}
      onPendingItemPick={() => {}} onRemove={() => {}} showRemarks
      totalBox={withTotalBox ? <PoLineTotalField lineNumber={1} line={line} currency="MYR" onTotal={(totalSen) => price({ totalSen })} /> : null}
    />
  );
}

const box = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const qty = () => box("Qty");
const price = () => box("Unit Price (MYR)");
const discount = () => box("Discount — type an amount or a percentage");
const total = () => box("Total of line 1");
/* Type over a box and leave it, as a person does: the money boxes take what was typed when the focus goes. It leaves
   for the page rather than by Tab: user-event moves the focus from one box to the next inside one act(), so the box
   entered would not yet see what the box left changed, while a browser lets that change land in between. */
const typeOver = async (input: HTMLInputElement, text: string) => {
  await userEvent.clear(input);
  await userEvent.type(input, text);
  await userEvent.click(document.body);
};

describe("the Total box of a PO line", () => {
  it("works the unit price out from the qty and the total: 25 for RM 420.00 is RM 16.80 each", async () => {
    render(<Editor />);
    await typeOver(qty(), "25");
    await typeOver(total(), "420");
    expect([qty().value, price().value, discount().value, total().value]).toEqual(["25", "16.80", "", "420.00"]);
  });

  it("gives the sen over back as discount when the total does not divide, and says so", async () => {
    render(<Editor />);
    await typeOver(qty(), "3");
    await typeOver(total(), "100");
    expect([price().value, discount().value, total().value]).toEqual(["33.34", "0.02", "100.00"]);
    expect(screen.getByText("Rounding RM 0.02 in discount")).toBeTruthy();

    /* A new qty keeps the total typed and works the price out again. */
    await typeOver(qty(), "4");
    expect([price().value, total().value]).toEqual(["25.00", "100.00"]);
    expect(discount().value).not.toBe("0.02");
    expect(screen.queryByText(/rounding/)).toBeNull();
  });

  it("takes a total typed first, then the qty", async () => {
    render(<Editor />);
    await typeOver(total(), "288");
    expect([qty().value, price().value]).toEqual(["1", "288.00"]);
    await typeOver(qty(), "24");
    expect([price().value, total().value]).toEqual(["12.00", "288.00"]);
  });

  it("keeps a total typed that is the line's own: 1 for RM 420.00 that is 25 pieces", async () => {
    render(<Editor />);
    await typeOver(price(), "420");
    expect(total().value).toBe("420.00");
    await typeOver(total(), "420");
    await typeOver(qty(), "25");
    expect([qty().value, price().value, total().value]).toEqual(["25", "16.80", "420.00"]);
  });

  it("lets the price lead again once it is typed: the total follows the qty, as before", async () => {
    render(<Editor />);
    await typeOver(qty(), "3");
    await typeOver(total(), "100");
    await typeOver(price(), "30");
    expect([price().value, total().value]).toEqual(["30.00", "90.00"]);
    await typeOver(qty(), "4");
    expect([price().value, total().value]).toEqual(["30.00", "120.00"]);
  });

  it("is not on a card whose page does not price lines from it", () => {
    render(<Editor withTotalBox={false} />);
    expect(screen.queryByLabelText("Total of line 1")).toBeNull();
  });
});
