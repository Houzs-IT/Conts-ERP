import { describe, expect, it } from "vitest";
import { lineProjectOf, projectFromLines, projectShares, projectsOfReceipt, withPoProject } from "./poProject";

// The project a New PO takes from its lines (chew, 16 Dec 2026). Pinned: the form says what the server will save
// (backend scm/routes/mfg-purchase-orders.ts), so nobody chooses a project that the lines then overrule.
const blossom = { id: 7, label: "BLOSSOM A-12-3 · RN-2612-007" };
const cedar = { id: 8, label: "CEDAR B-8-2 · RN-2612-008" };

describe("projectFromLines", () => {
  it("lines typed by hand bring none, so the form asks", () => {
    expect(projectFromLines([])).toBeNull();
    expect(projectFromLines([{ project: null }, { soItemId: null, productionMaterialId: null }])).toBeNull();
  });
  it("a line from a sales order brings that order's project, also beside hand-typed lines", () => {
    expect(projectFromLines([{}, { soItemId: "so-1", project: blossom }, { soItemId: "so-2", project: cedar }])).toEqual({ project: blossom, from: "sales order" });
  });
  it("a sales order with no project leaves the choice open", () => {
    expect(projectFromLines([{ soItemId: "so-1", project: null }])).toBeNull();
  });
  it("production order materials bring a project only when they are all for the same one", () => {
    const of = (project: typeof blossom | null) => ({ productionMaterialId: "m", project });
    expect(projectFromLines([of(blossom), of(blossom)])).toEqual({ project: blossom, from: "production order" });
    expect(projectFromLines([of(blossom), of(cedar)])).toBeNull();
    expect(projectFromLines([of(blossom), of(null)])).toBeNull();
  });
});

it("a PO raised from a receipt is for the receipt's one project; when its lines differ each keeps its own", () => {
  expect(projectsOfReceipt([{ projectId: 7 }, { projectId: 7 }])).toEqual({ po: 7, perLine: false });
  expect(projectsOfReceipt([{ projectId: 7 }, { projectId: 8 }])).toEqual({ po: null, perLine: true });
  expect(projectsOfReceipt([{ projectId: 7 }, {}])).toEqual({ po: null, perLine: true });
  expect(projectsOfReceipt([{}, { projectId: null }])).toEqual({ po: null, perLine: false });
  expect(projectsOfReceipt([])).toEqual({ po: null, perLine: false });
});

it("a saved PO's lines add up by project, in the order the projects appear", () => {
  const [a, b] = [{ id: 7, code: "RN-2612-007", name: "BLOSSOM" }, { id: 8, code: "RN-2612-008", name: "CEDAR" }];
  const line = (project: typeof a | null, sen: number) => ({ itemId: "i", project, from: null, sen });
  expect(projectShares([line(b, 23_570), line(null, 100), line(a, 5_650), line(b, 15_110)])).toEqual([
    { project: b, lines: 2, sen: 38_680 }, { project: null, lines: 1, sen: 100 }, { project: a, lines: 1, sen: 5_650 },
  ]);
});

it("a picked line is labelled by its project's name and code", () => {
  expect(lineProjectOf({ projectId: 7, projectCode: "RN-2612-007", projectName: " BLOSSOM A-12-3 " })).toEqual(blossom);
  expect(lineProjectOf({ projectId: 7, projectCode: null, projectName: null })).toEqual({ id: 7, label: "Project 7" });
  expect(lineProjectOf({ projectId: null, projectCode: "RN-1", projectName: "X" })).toBeNull();
});

it("a saved project shows at once, and keeps what else the page read of the PO", () => {
  const read = { ready: true, info: { projectId: null, projectCode: null, projectName: null, building: "", unitNo: "", soDocNos: ["TC-SO-1"], poNumbers: [], categoryGroup: "SOFT" }, lines: {} };
  expect(withPoProject(read, { id: 7, code: "RN-2612-007", name: "BLOSSOM A-12-3" }).info).toMatchObject({ projectId: 7, projectCode: "RN-2612-007", soDocNos: ["TC-SO-1"], categoryGroup: "SOFT" });
  expect(withPoProject(null, null).info).toMatchObject({ projectId: null, soDocNos: [] });
});
