export type FloorPlanTileKey = "Display" | "3D Design" | "2D Design" | "Unfilled" | "Filled";

export interface FloorPlanTileGate {
  crewPlanView?: boolean;
  hidePlanTiles?: boolean;
}

export const floorPlanTileVisible = (key: FloorPlanTileKey, gate: FloorPlanTileGate): boolean => {
  if (gate.crewPlanView) return key === "Display";
  if (gate.hidePlanTiles) return key !== "Unfilled" && key !== "Filled";
  return true;
};
