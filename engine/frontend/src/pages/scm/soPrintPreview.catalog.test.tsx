import { describe, expect, test, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useSoPrintLayout } from "./soPrintPreview";

const catalogRequests = vi.hoisted(() => ({ enabledFlags: [] as boolean[] }));
const contract = vi.hoisted(() => ({ sections: [] as Array<{ heading: string; pageBreakBefore: boolean }>, soKind: "RENOVATION", asked: [] as (string | undefined)[] }));

vi.mock("../../lib/renovation/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/renovation/api")>()),
  useContract: (docNo?: string) => { contract.asked.push(docNo); return { data: docNo ? { sections: contract.sections } : undefined }; },
}));

vi.mock("../projects/renovation/customerPropertyApi", () => ({
  useSoInfoLists: () => ({ data: { ready: true } }),
  useSoRooms: () => ({ data: { soKind: contract.soKind, roomSections: [{ key: "living", label: "Living" }], itemRooms: {}, project: null } }),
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
  beforeEach(() => { catalogRequests.enabledFlags.length = 0; contract.sections = []; contract.soKind = "RENOVATION"; contract.asked = []; });

  test("the preview's PDF starts a room marked New page on a new page", () => {
    contract.sections = [{ heading: "Living", pageBreakBefore: true }];
    const { result } = renderHook(() => useSoPrintLayout("TC-SO-1", []));
    expect(result.current.pdfOpts.rooms).toMatchObject({ order: [{ key: "living", label: "Living" }], breakBefore: ["Living"] });
  });

  test("does not ask for the contract of an order that is not one yet", () => {
    contract.soKind = "STANDARD";
    renderHook(() => useSoPrintLayout("TC-SO-1", []));
    expect(contract.asked).toEqual([undefined]);
  });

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
