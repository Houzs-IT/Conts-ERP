import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SkuCompositionPage } from "./SkuCompositionPage";

const added = vi.hoisted(() => vi.fn());
const RAW_SKUS = vi.hoisted(() => [{ code: "PLC-KNK-001", name: "Plaster Board", uom: "PCS" }, { code: "PTN-KNK-001", name: "Gypsum", uom: "PCS" }, { code: "PTN-KNK-002", name: "Primer", uom: "PCS" }]);
const ROWS = [
  { id: "r1", sku_code: "RN-PLASTER_CEILING", sku_name: "Works - Plaster ceiling", material_code: "PLC-KNK-001", material_name: "Plaster Board", uom: "PCS", qty: 2, notes: null },
  { id: "r2", sku_code: "RN-FEATURE_WALL", sku_name: "Works - Feature wall", material_code: "PTN-KNK-002", material_name: "Primer", uom: "PCS", qty: 4, notes: null },
];

vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("../../vendor/scm/lib/mfg-products-queries", () => ({ useCreateMfgProduct: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("../../vendor/scm/lib/production-order-queries", () => ({
  useSkuCompositions: () => ({ data: ROWS, isLoading: false, error: null }),
  useCompositionSkus: () => ({ data: [{ code: "RN-PLASTER_CEILING", name: "Works - Plaster ceiling", uom: "JOB" }, { code: "RN-PAINTING", name: "Works - Painting", uom: "JOB" }] }),
  useRawSkus: () => ({ data: { skus: RAW_SKUS, total: 3, more: false }, isFetching: false }),
  useRawSkusByCode: () => ({ data: RAW_SKUS }),
  useAddComposition: () => ({ mutateAsync: added, isPending: false }),
  useUpdateComposition: () => ({ mutate: vi.fn() }),
  useDeleteComposition: () => ({ mutate: vi.fn() }),
}));
vi.mock("../../components/DataTable", () => ({
  DataTable: ({ rows, onRowClick }: { rows: Array<{ code: string }>; onRowClick: (r: unknown) => void }) => (
    <div>{rows.map((r) => <button key={r.code} type="button" onClick={() => onRowClick(r)}>{`Open ${r.code}`}</button>)}</div>
  ),
}));
vi.mock("../../components/FilterPills", () => ({
  FilterPills: ({ options }: { options: Array<{ label: string; count?: number }> }) => <div>{options.map((o) => <span key={o.label}>{`${o.label} ${o.count}`}</span>)}</div>,
}));
vi.mock("../../components/StatCard", () => ({ StatCard: ({ label }: { label: string }) => <div>{label}</div> }));
vi.mock("../../components/ResizableDetailDrawer", () => ({
  ResizableDetailDrawer: ({ open, children }: { open: boolean; children: React.ReactNode }) => (open ? <div>{children}</div> : null),
}));
vi.mock("../../components/Layout", () => ({
  PageHeader: ({ title, primaryAction }: { title: string; primaryAction?: React.ReactNode }) => <div><h1>{title}</h1>{primaryAction}</div>,
}));
vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn() }));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../hooks/useToast", () => ({ useToast: () => ({ success: vi.fn() }) }));
vi.mock("../../vendor/scm/components/SearchableSelect", () => ({
  SearchableSelect: ({ value, onChange, options, ariaLabel }: { value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }>; ariaLabel: string }) => (
    <select aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="" />{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  ),
}));

describe("SKU Composition", () => {
  it("opens a bound SKU in the drawer and offers only the materials it does not have yet", () => {
    render(<SkuCompositionPage />);
    fireEvent.click(screen.getByRole("button", { name: "Open RN-PLASTER_CEILING" }));
    expect(screen.getByLabelText("Quantity of PLC-KNK-001")).toBeTruthy();
    expect(screen.queryByLabelText("PLC-KNK-001 · Plaster Board")).toBeNull();
    expect(screen.getByLabelText("PTN-KNK-001 · Gypsum")).toBeTruthy();
  });

  it("lists the SKUs with a composition, and counts those without", () => {
    render(<SkuCompositionPage />);
    expect(screen.getByRole("button", { name: "Open RN-FEATURE_WALL" })).toBeTruthy();
    expect(screen.getByText("With composition 2")).toBeTruthy();
  });

  it("copies another SKU's materials with their quantities, before saving", async () => {
    added.mockClear();
    render(<SkuCompositionPage />);
    fireEvent.click(screen.getByRole("button", { name: "Open RN-PLASTER_CEILING" }));
    fireEvent.change(screen.getByLabelText("Copy from another SKU"), { target: { value: "RN-FEATURE_WALL" } });
    await waitFor(() => expect((screen.getByLabelText("New quantity of PTN-KNK-002") as HTMLInputElement).value).toBe("4"));
    expect(added).not.toHaveBeenCalled();
  });

  it("adds every ticked material with its quantity", async () => {
    added.mockClear();
    render(<SkuCompositionPage />);
    fireEvent.click(screen.getByRole("button", { name: "Open RN-PLASTER_CEILING" }));
    fireEvent.click(screen.getByLabelText("PTN-KNK-001 · Gypsum"));
    fireEvent.click(screen.getByRole("button", { name: "Add raw material" }));
    await waitFor(() => expect(added).toHaveBeenCalledWith({ skuCode: "RN-PLASTER_CEILING", materialCode: "PTN-KNK-001", qty: 1 }));
  });
});
