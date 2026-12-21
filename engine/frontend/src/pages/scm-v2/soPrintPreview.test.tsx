import { describe, expect, test, vi } from "vitest";
import type { Dispatch, SetStateAction } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SoPrintPreview } from "./soPrintPreview";
import { ALL_SO_PDF_COLUMNS, type SoPdfColumns } from "../../vendor/scm/lib/sales-order-pdf";

function renderPreview(
  columns: SoPdfColumns,
  setColumns = vi.fn(),
  picked: { lines?: { id: string; item_code: string; description?: string | null }[]; pricedLineIds?: string[]; setPricedLineIds?: Dispatch<SetStateAction<string[]>> } = {},
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SoPrintPreview
        open
        onClose={vi.fn()}
        docNo="TC-SO-3"
        rows={[]}
        layout={{
          printRooms: undefined, printLayout: "area", setPrintLayout: vi.fn(), columns, setColumns,
          lines: picked.lines ?? [], pricedLineIds: picked.pricedLineIds ?? [], setPricedLineIds: picked.setPricedLineIds ?? vi.fn(),
        }}
        onViewPdf={vi.fn()}
        onPrint={vi.fn()}
        onDownload={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return setColumns;
}

describe("SO print preview: column ticks", () => {
  test("offers Qty, Unit, Price, Discount, Amount and Subtotal, all ticked, even when the order has no rooms", () => {
    renderPreview(ALL_SO_PDF_COLUMNS);
    expect(screen.getByRole("group", { name: "Columns" })).toBeTruthy();
    for (const name of ["Qty", "Unit", "Price", "Discount", "Amount", "Subtotal"]) {
      expect((screen.getByRole("checkbox", { name }) as HTMLInputElement).checked).toBe(true);
    }
    expect(screen.queryByRole("group", { name: "Show lines" })).toBeNull();
  });

  test("unticking Amount asks for every other column with Amount off", () => {
    const setColumns = renderPreview(ALL_SO_PDF_COLUMNS);
    fireEvent.click(screen.getByRole("checkbox", { name: "Amount" }));
    expect(setColumns).toHaveBeenCalledWith({ ...ALL_SO_PDF_COLUMNS, amount: false });
  });

  test("shows Price unticked when the price is hidden", () => {
    renderPreview({ ...ALL_SO_PDF_COLUMNS, price: false });
    expect((screen.getByRole("checkbox", { name: "Price" }) as HTMLInputElement).checked).toBe(false);
  });

  test("offers an Original total tick, off by default (CONTS-0129)", () => {
    const setColumns = renderPreview(ALL_SO_PDF_COLUMNS);
    expect((screen.getByRole("checkbox", { name: "Original total" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Original total" }));
    expect(setColumns).toHaveBeenCalledWith({ ...ALL_SO_PDF_COLUMNS, original: true });
  });

  test("with Price unticked, a Price on list picks one line at a time (CONTS-0130)", () => {
    const setPricedLineIds = vi.fn();
    renderPreview({ ...ALL_SO_PDF_COLUMNS, price: false }, vi.fn(), {
      lines: [{ id: "sofa", item_code: "SOFA-A", description: "Three-seater sofa" }, { id: "quote-discount", item_code: "RENO-DISCOUNT", description: "Discount" }],
      pricedLineIds: [],
      setPricedLineIds,
    });
    expect(screen.getByRole("group", { name: "Price on" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("group", { name: "Price on" })).getByRole("checkbox", { name: "Discount" }));
    expect(setPricedLineIds).toHaveBeenCalledWith(["quote-discount"]);
  });

  test("the Price on list is hidden while the Price tick is on", () => {
    renderPreview(ALL_SO_PDF_COLUMNS, vi.fn(), { lines: [{ id: "sofa", item_code: "SOFA-A" }] });
    expect(screen.queryByRole("group", { name: "Price on" })).toBeNull();
  });
});
