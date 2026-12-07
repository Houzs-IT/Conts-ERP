import { describe, expect, test, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useSoPrintLayout } from "./soPrintPreview";

const catalogRequests = vi.hoisted(() => ({ enabledFlags: [] as boolean[] }));

vi.mock("../projects/renovation/customerPropertyApi", () => ({
  useSoInfoLists: () => ({ data: { ready: true } }),
  useSoRooms: () => ({ data: { roomSections: [{ key: "living", label: "Living" }], itemRooms: {}, project: null } }),
}));
vi.mock("../projects/renovation/customerPropertyModel", () => ({ projectDatesText: () => null }));
vi.mock("../../vendor/scm/lib/renovation-catalog-queries", () => ({ useRenovationCatalog: () => ({ groups: [], all: [] }) }));
vi.mock("../../vendor/scm/lib/mfg-products-queries", () => ({
  useMfgProducts: ({ enabled }: { enabled: boolean }) => {
    catalogRequests.enabledFlags.push(enabled);
    return { data: undefined };
  },
}));

const lastCatalogFlag = (): boolean | undefined => catalogRequests.enabledFlags.at(-1);

describe("SO print layout: product catalogue", () => {
  beforeEach(() => { catalogRequests.enabledFlags.length = 0; });

  test("does not load the catalogue for an order with rooms until By category is in use", () => {
    const { result } = renderHook(() => useSoPrintLayout("TC-SO-1", []));
    expect(lastCatalogFlag()).toBe(false);
    act(() => result.current.setPrintLayout("category"));
    expect(lastCatalogFlag()).toBe(true);
  });

  test("loads the catalogue when the page itself shows lines by category", () => {
    renderHook(() => useSoPrintLayout("TC-SO-1", [], true));
    expect(lastCatalogFlag()).toBe(true);
  });
});
