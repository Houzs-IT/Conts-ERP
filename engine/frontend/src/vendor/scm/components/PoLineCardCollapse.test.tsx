import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/mfg-products-queries", () => ({
  useModelAllowedOptionsByCode: () => ({ data: null }),
}));

import { PoLineCard, emptyPoLine } from "./PoLineCard";

afterEach(cleanup);

const plateLine = {
  ...emptyPoLine(),
  itemCode: "AIB-0032",
  materialName: "PLATE 25CM",
  qty: 6,
  unitPriceSen: 350,
  category: "airbnb",
};

const renderPlateCard = () =>
  render(
    <PoLineCard
      index={0}
      line={plateLine}
      currency="MYR"
      supplierId=""
      bindings={[]}
      allSkus={[]}
      warehouses={[]}
      maint={null}
      fabrics={[]}
      specialsPools={{ bedframe: [], sofa: [] }}
      onChange={() => {}}
      onPickBinding={() => {}}
      onSetVariant={() => {}}
      onPendingItemPick={() => {}}
      onRemove={() => {}}
      showRemarks
    />,
  );

describe("PO line card collapse", () => {
  it("opens expanded with every field and no inline summary", () => {
    renderPlateCard();
    expect(screen.getByPlaceholderText("Type remarks…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Collapse line 1" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByText(/6 ×/)).toBeNull();
  });

  it("collapses to one header row naming the item, description and qty times unit price", async () => {
    renderPlateCard();
    await userEvent.click(screen.getByRole("button", { name: "Collapse line 1" }));

    expect(screen.queryByPlaceholderText("Type remarks…")).toBeNull();
    expect(screen.getByText("AIB-0032")).toBeTruthy();
    expect(screen.getByText("PLATE 25CM")).toBeTruthy();
    expect(screen.getByText(/6 × .*3\.50/)).toBeTruthy();
    expect(screen.getByText("AIRBNB")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: /Expand to edit/ }));
    expect(screen.getByPlaceholderText("Type remarks…")).toBeTruthy();
  });
});
