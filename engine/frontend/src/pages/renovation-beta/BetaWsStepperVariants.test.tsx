import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { BetaWsStepper } from "./BetaWsHeader";
import type { StageLayer } from "./betaStageLayers";

const bedframeLine = { itemCode: "BED-HKA-1013-(Q)", missing: ["Divan Height", "Fabrics"], id: "line-1", docNo: "TC-SO-2608-002", category: "BEDFRAME", variants: {} };
const designLayer: StageLayer = {
  rule: "",
  steps: [{
    key: "variants", label: "Variants", state: "current", sub: "43 of 44", rule: "",
    items: ["BED-HKA-1013-(Q) · pick Divan Height, Fabrics", "+1 more on the SO tab"],
    variantLines: [bedframeLine],
  }],
};
const stages = [{ key: "design", label: "Design", state: "current" as const, sub: "" }];

describe("Design > Variants open SKUs", () => {
  it("opens the picker for a pending SKU when the user can write", () => {
    const onPickVariant = vi.fn();
    render(<BetaWsStepper items={stages} hold={null} layers={{ design: designLayer }} onPickVariant={onPickVariant} />);
    fireEvent.click(screen.getByRole("button", { name: "Pick variants for BED-HKA-1013-(Q)" }));
    expect(onPickVariant).toHaveBeenCalledWith(bedframeLine);
    expect(screen.getByText("+1 more on the SO tab").closest("button")).toBeNull();
  });

  it("shows the SKU as plain text for a view-only user", () => {
    render(<BetaWsStepper items={stages} hold={null} layers={{ design: designLayer }} />);
    expect(screen.queryByRole("button", { name: /Pick variants for/ })).toBeNull();
    expect(screen.getByText("BED-HKA-1013-(Q) · pick Divan Height, Fabrics")).toBeTruthy();
  });
});
