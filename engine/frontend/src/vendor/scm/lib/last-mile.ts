import type { PlanningOrder } from './delivery-planning-queries';

export type LastMileSide = 'TIME_ARRANGED' | 'DELIVERED';

export const LAST_MILE_SIDE_LABEL: Record<LastMileSide, string> = {
  TIME_ARRANGED: 'Time arranged',
  DELIVERED: 'Delivered',
};

type LastMileRow = Pick<PlanningOrder, 'row_type' | 'trip_date' | 'delivery_state' | 'arrangement_stage'>;

export function isLastMileRow(o: LastMileRow, date: string): boolean {
  return o.row_type === 'so' && o.trip_date != null && String(o.trip_date).slice(0, 10) === date;
}

export function lastMileSideOf(o: LastMileRow, date: string): LastMileSide | null {
  if (!isLastMileRow(o, date)) return null;
  return o.delivery_state === 'DELIVERED' ? 'DELIVERED' : 'TIME_ARRANGED';
}

export function proposeCrewDocNos(
  orders: Array<LastMileRow & Pick<PlanningOrder, 'so_doc_no'>>,
  date: string,
): string[] {
  return orders
    .filter((o) => lastMileSideOf(o, date) === 'TIME_ARRANGED')
    .map((o) => o.so_doc_no);
}

export type CrewSuggestion = {
  lorryId: string | null;
  driverId: string | null;
  driverName: string | null;
  helperId: string | null;
  helperName: string | null;
};

type EngineRun = {
  lorryId: string | null;
  driverId: string | null;
  driverName: string | null;
  helperId: string | null;
  helperName: string | null;
  stops: Array<{ ref: string }>;
};

export function matchCrewSuggestions(
  engineRuns: EngineRun[],
  tripIdByDocNo: Map<string, string>,
): Map<string, CrewSuggestion> {
  const out = new Map<string, CrewSuggestion>();
  for (const run of engineRuns) {
    const votes = new Map<string, number>();
    const order: string[] = [];
    for (const s of run.stops) {
      const tripId = tripIdByDocNo.get(s.ref);
      if (!tripId) continue;
      if (!votes.has(tripId)) order.push(tripId);
      votes.set(tripId, (votes.get(tripId) ?? 0) + 1);
    }
    let best: string | null = null;
    for (const tripId of order) {
      if (best == null || (votes.get(tripId) ?? 0) > (votes.get(best) ?? 0)) best = tripId;
    }
    if (best == null || out.has(best)) continue;
    out.set(best, {
      lorryId: run.lorryId,
      driverId: run.driverId,
      driverName: run.driverName,
      helperId: run.helperId,
      helperName: run.helperName,
    });
  }
  return out;
}
