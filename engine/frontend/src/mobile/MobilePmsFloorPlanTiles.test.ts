import { describe, expect, test } from "vitest";

import { floorPlanTileVisible, type FloorPlanTileGate, type FloorPlanTileKey } from "./MobilePmsFloorPlanTiles";

const ALL: FloorPlanTileKey[] = ["Display", "3D Design", "2D Design", "Unfilled", "Filled"];
const visible = (gate: FloorPlanTileGate): FloorPlanTileKey[] => ALL.filter((k) => floorPlanTileVisible(k, gate));

describe("floorPlanTileVisible", () => {
  test("crew (driver / helper / storekeeper) see ONLY the Display tile — owner 2026-09-15", () => {
    expect(visible({ crewPlanView: true })).toEqual(["Display"]);
  });

  test("the crew rule holds even when the ops gate is also raised", () => {
    expect(visible({ crewPlanView: true, hidePlanTiles: true })).toEqual(["Display"]);
  });

  test("ops/office + purchaser lose only the Unfilled / Filled plan tiles — owner 2026-07-23", () => {
    expect(visible({ hidePlanTiles: true })).toEqual(["Display", "3D Design", "2D Design"]);
  });

  test("sales / management / BD see all five", () => {
    expect(visible({})).toEqual(ALL);
  });
});
