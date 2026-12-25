import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Instalment, TermTemplate } from "../../lib/renovation/api";
import { useStartingTerms } from "../../lib/renovation/paymentTerms";
import { PaymentTermPicker } from "./renovationSoInstalments";

/* The payment terms of a new renovation order (owner, 21 Dec 2026). The terms are kept per brand with no default for
   every brand, as finance set them: the page used to show no terms at all then, and orders were saved without any. */
const term = (id: string, name: string, brandId: number | null, isDefault: boolean, ...bps: number[]): TermTemplate => ({
  id, kind: "CUSTOMER", name, brandId, isDefault, active: true,
  lines: bps.map((pctBp, i) => ({ seq: i + 1, label: `Stage ${i + 1}`, pctBp, description: "", stageCode: null, trigger: "stage_start", payableOn: null })),
});
const templates = [term("every", "Halves", null, false, 5000, 5000), term("one", "Brand one", 1, true, 2000, 8000), term("two", "Brand two", 2, true, 1000, 9000)];
vi.mock("../../lib/renovation/api", async (original) => ({ ...await original<object>(), useTerms: () => ({ data: { templates } }) }));

function Order({ brandId, canCustomise = true, onRows }: { brandId: number | null; canCustomise?: boolean; onRows?: (rows: Instalment[]) => void }) {
  const [rows, setRows] = useState<Instalment[]>([]);
  useStartingTerms(true, brandId, setRows);
  onRows?.(rows);
  return <PaymentTermPicker rows={rows} onChange={setRows} canCustomise={canCustomise} totalSen={100_000} brandId={brandId} />;
}
const choice = () => screen.getByLabelText<HTMLSelectElement>("Payment schedule");
const names = () => [...choice().options].map((o) => o.textContent);

describe("payment terms of a new renovation order", () => {
  it("are left to choose while the project, and so the brand, is not known", () => {
    render(<Order brandId={null} />);
    expect(choice().selectedOptions.item(0)?.textContent).toBe("Choose...");
    expect(names()).toEqual(["Choose...", "Halves", "Brand one", "Brand two", "Custom"]);
  });
  it("start on the brand's default and offer no other brand's", () => {
    render(<Order brandId={1} />);
    expect(choice().value).toBe("one");
    expect(names()).toEqual(["Halves", "Brand one", "Custom"]);
  });
  it("follow the project to its brand, until somebody chose others", () => {
    const { rerender } = render(<Order brandId={1} />);
    rerender(<Order brandId={2} />);
    expect(choice().value).toBe("two");
    fireEvent.change(choice(), { target: { value: "every" } });
    rerender(<Order brandId={1} />);
    expect(choice().value).toBe("every");
  });
  it("Custom starts one instalment of 100%, for those who may set a split", () => {
    let rows: Instalment[] = [];
    const { unmount } = render(<Order brandId={null} onRows={(r) => { rows = r; }} />);
    fireEvent.change(choice(), { target: { value: "custom" } });
    expect(rows.map((r) => r.pctBp)).toEqual([10_000]);
    unmount();
    render(<Order brandId={null} canCustomise={false} />);
    expect(names()).toEqual(["Choose...", "Halves", "Brand one", "Brand two"]);
  });
});
