import { useMemo } from "react";
import { useActiveTripLocations, type TripLocation } from "./trip-locations-queries";

export type VehiclePosition = {
  key: string;
  lorryId: string | null;
  tripId: string;
  label: string;
  lat: number;
  lng: number;
  recordedAt: string;
  source: "phone" | "gps";
};

type RunOfLorry = { id: string; lorry: { id: string; plate: string } | null; driver?: { name: string } | null };

export function vehiclePositionsFrom(locations: TripLocation[], runs: RunOfLorry[]): VehiclePosition[] {
  const runById = new Map(runs.map((r) => [r.id, r]));
  const newest = new Map<string, TripLocation>();
  for (const l of locations) {
    if (!runById.has(l.tripId)) continue;
    const cur = newest.get(l.tripId);
    if (!cur || l.recordedAt > cur.recordedAt) newest.set(l.tripId, l);
  }
  return [...newest.values()].map((l) => {
    const run = runById.get(l.tripId)!;
    return {
      key: run.lorry?.id ?? l.tripId,
      lorryId: run.lorry?.id ?? null,
      tripId: l.tripId,
      label: run.lorry?.plate ?? run.driver?.name ?? "Lorry",
      lat: l.lat,
      lng: l.lng,
      recordedAt: l.recordedAt,
      source: "phone",
    };
  });
}

export function useVehiclePositions(runs: RunOfLorry[], enabled: boolean): VehiclePosition[] {
  const q = useActiveTripLocations(enabled);
  return useMemo(() => vehiclePositionsFrom(q.data?.locations ?? [], runs), [q.data, runs]);
}
