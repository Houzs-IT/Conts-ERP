import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/mfg-products-queries", () => ({
  useModelAllowedOptionsByCode: () => ({ data: null }),
}));

import { PoLineCard, emptyPoLine, type PoLineDraft } from "./PoLineCard";

afterEach(cleanup);

const line = (over: Partial<PoLineDraft> = {}): PoLineDraft => ({
  ...emptyPoLine(),
  itemCode: "PC151-01",
  materialName: "Bedframe",
  ...over,
});

const props = (
  draft: PoLineDraft,
  onChange: (patch: Partial<PoLineDraft>) => void,
  showRemarks?: boolean,
) => ({
  index: 0,
  line: draft,
  currency: "MYR",
  supplierId: "",
  bindings: [],
  allSkus: [],
  warehouses: [],
  maint: null,
  fabrics: [],
  specialsPools: { bedframe: [], sofa: [] },
  onChange,
  onPickBinding: () => {},
  onSetVariant: () => {},
  onPendingItemPick: () => {},
  onRemove: () => {},
  showRemarks,
});

describe("the PO line card's Remarks box", () => {
  it("shows the stored note and reports what was typed as `notes`", async () => {
    const onChange = vi.fn();
    render(
      <PoLineCard
        {...props(line({ notes: "col:PC-151-03/m.gap:12inch/divan:8inch+2inchleg" }), onChange, true)}
      />,
    );

    const box = screen.getByPlaceholderText("Type remarks…") as HTMLInputElement;
    expect(box.value).toBe("col:PC-151-03/m.gap:12inch/divan:8inch+2inchleg");

    await userEvent.type(box, "!");
    expect(onChange).toHaveBeenCalledWith({
      notes: "col:PC-151-03/m.gap:12inch/divan:8inch+2inchleg!",
    });
  });

  it("renders NO box at all unless the parent opted in", () => {
    render(<PoLineCard {...props(line({ notes: "book wording" }), () => {})} />);
    expect(screen.queryByPlaceholderText("Type remarks…")).toBeNull();
    expect(screen.queryByText("Remarks")).toBeNull();
  });
});
