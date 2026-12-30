/* Export PDF prints the document the order's own page prints: same generator, rooms and contract block, saved. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ calls: [] as unknown[][], order: [] as string[] }));
vi.mock("../../lib/printDocumentPdf", () => ({
  fetchPrintBundle: async (t: { docNo: string }) => { h.order.push(t.docNo); return { header: { doc_no: t.docNo }, items: [{ id: "i1" }], payments: [], pwpCodes: [] }; },
}));
vi.mock("../projects/renovation/customerPropertyApi", () => ({
  soInfoApi: { so: async () => ({ project: { startDate: "2026-11-01", endDate: null }, roomSections: ["Kitchen"], itemRooms: { i1: "Kitchen" } }) },
}));
vi.mock("../../lib/renovation/api", async (original) => ({
  ...await original<object>(),
  renoGet: async (path: string) => (path === "/brands"
    ? { brands: [{ brandId: 2, name: "Dream", logoR2Key: "k", companyLines: ["Co"], contactLine: "tel", bankLine: "bank", termsLines: [] }] }
    : { header: { brandId: 2 }, instalments: [{ label: "Deposit", pctBp: 5000, description: "" }],
        sections: [{ heading: "Kitchen", pageBreakBefore: true, lines: [] }, { heading: "Bath", pageBreakBefore: false, lines: [] }] }),
}));
vi.mock("../../vendor/scm/lib/sales-order-pdf", () => ({ generateSalesOrderPdf: async (...a: unknown[]) => { h.calls.push(a); } }));

import { downloadSoPdf, downloadSoPdfs } from "./soPdfDownload";

describe("downloadSoPdf: New page marks on the order's sections", () => {
  beforeEach(() => { h.calls.length = 0; h.order.length = 0; });
  it("starts a room marked New page on a new page of the saved PDF", async () => {
    await downloadSoPdfs([{ docNo: "TC-SO-1", renovation: true }]);
    expect(h.calls[0]![5]).toMatchObject({ rooms: { order: ["Kitchen"], breakBefore: ["Kitchen"] } });
  });
  it("prints the order's own areas with their New page marks", async () => {
    await downloadSoPdf("TC-SO-1", true, "save", { rooms: { order: ["Kitchen", "Bath"], byItem: { i1: "Kitchen" } }, roomsAreSections: true });
    expect(h.calls[0]![5]).toMatchObject({ rooms: { breakBefore: ["Kitchen"] } });
  });
  it("leaves a category layout unbroken: its names are not the order's sections", async () => {
    await downloadSoPdf("TC-SO-1", true, "save", { rooms: { order: ["Kitchen"], byItem: { i1: "Kitchen" } }, roomsAreSections: false });
    expect((h.calls[0]![5] as { rooms: object }).rooms).not.toHaveProperty("breakBefore");
  });
});

describe("downloadSoPdfs", () => {
  beforeEach(() => { h.calls.length = 0; h.order.length = 0; });
  it("saves the order with its rooms and contract block", async () => {
    await downloadSoPdfs([{ docNo: "TC-SO-1", renovation: true }]);
    const [header, , , action, , opts] = h.calls[0]!;
    expect(header).toEqual({ doc_no: "TC-SO-1" });
    expect(action).toBe("save");
    expect(opts).toMatchObject({ rooms: { order: ["Kitchen"], byItem: { i1: "Kitchen" } }, contract: { brandName: "Dream", instalments: [{ label: "Deposit", percent: "50%" }] } });
  });
  it("prints each payment's RM from the contract's billing, matched by its number", async () => {
    const { soPdfContract } = await import("./soPdfDownload");
    type Contract = Parameters<typeof soPdfContract>[0];
    type Brand = Parameters<typeof soPdfContract>[1];
    const instalment = { seq: 1, label: "Deposit", pctBp: 5000, description: "" };
    const contract = { instalments: [instalment, { ...instalment, seq: 2 }], billing: { instalments: [{ ...instalment, id: "a", amountSen: 1_800_000, bill: null }] } };
    expect(soPdfContract(contract as unknown as Contract, { name: "Dream", companyLines: [] } as unknown as Brand)?.instalments.map((i) => i.amount)).toEqual(["RM 18,000.00", undefined]);
  });
  it("prints the brand picked on an order that is not a contract", async () => {
    const { pickedSoBrand } = await import("./soPdfDownload");
    const brand = { brandId: 2, name: "Dream Crafter", logoR2Key: "dc", companyLines: ["DC Sdn Bhd"], contactLine: "tel", hasProfile: true } as never;
    expect(pickedSoBrand([brand], " dream crafter ")).toEqual({ brandName: "Dream Crafter", logoKey: "dc", letterhead: ["DC Sdn Bhd", "tel"] });
    expect(pickedSoBrand([{ ...(brand as object), hasProfile: false } as never], "Dream Crafter")).toBeUndefined();
    expect(pickedSoBrand([brand], null)).toBeUndefined();
  });
  it("gives each order its own file, one at a time", async () => {
    await downloadSoPdfs([{ docNo: "A" }, { docNo: "B" }]);
    expect(h.order).toEqual(["A", "B"]);
    expect(h.calls[0]![5]).toMatchObject({ contract: undefined });
  });
});
