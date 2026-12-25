import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { DataTable, type Column } from "./DataTable";

type Row = { id: number; code: string };
const pageOneRows: Row[] = [{ id: 1, code: "A" }, { id: 2, code: "B" }];
const pageTwoRows: Row[] = [{ id: 3, code: "C" }, { id: 4, code: "D" }];
const columns: Column<Row>[] = [{ key: "code", label: "Code", render: (row) => row.code, getValue: (row) => row.code }];
const LOADED_TABLE_HEIGHT_PX = 640;

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })),
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(LOADED_TABLE_HEIGHT_PX);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const renderTable = (rows: Row[], isLoading: boolean) => (
  <DataTable tableId="loading-height" columns={columns} rows={rows} loading={isLoading} getRowKey={(row) => row.id} />
);

const tableRootOf = (container: HTMLElement): HTMLElement => {
  const tableRoot = container.firstElementChild;
  if (!(tableRoot instanceof HTMLElement)) throw new Error("DataTable rendered no root element");
  return tableRoot;
};

describe("DataTable height while a new page loads", () => {
  it("keeps the loaded height while the skeleton shows, so the page does not scroll back to the top", () => {
    const { container, rerender } = render(renderTable(pageOneRows, false));
    const tableRoot = tableRootOf(container);
    expect(tableRoot.style.minHeight).toBe("");

    rerender(renderTable(pageOneRows, true));
    expect(tableRoot.style.minHeight).toBe(`${LOADED_TABLE_HEIGHT_PX}px`);

    rerender(renderTable(pageTwoRows, false));
    expect(tableRoot.style.minHeight).toBe("");
  });

  it("holds no height on the first load, before any rows were shown", () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(0);
    const { container } = render(renderTable([], true));
    expect(tableRootOf(container).style.minHeight).toBe("");
  });
});
