import type { AssignedTrip } from './delivery-zones-queries';

export type AnonymousRunStop = {
  ref: string;
  order: number;
  debtorName: string | null;
  buildingType: string | null;
  arrivalTime: string | null;
  finishTime: string | null;
  earliestTime: string | null;
  latestTime: string | null;
  windowViolated: boolean;
  etaOffsetS: number | null;
  legDistanceM: number | null;
  legDurationS: number | null;
};

export type AnonymousRun = {
  key: string;
  date: string;
  group: string;
  runNo: number;
  stops: AnonymousRunStop[];
  sets: number;
  revenueSen: number;
  overCapacity: boolean;
  windowViolations: number;
  returnTime: string | null;
  totalDistanceMetres: number | null;
  routeReason: string | null;
  ungeocoded: string[];
  vehicleSlotId: string;
};

export function foldToAnonymousRuns(trips: AssignedTrip[]): AnonymousRun[] {
  const ordered = [...trips].sort(
    (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.group.localeCompare(b.group) || a.key.localeCompare(b.key)),
  );
  const nextNoByDate = new Map<string, number>();
  return ordered.map((t) => {
    const runNo = (nextNoByDate.get(t.date) ?? 0) + 1;
    nextNoByDate.set(t.date, runNo);
    const seq = t.sequence;
    const stops: AnonymousRunStop[] = seq
      ? seq.sequence.map((s) => {
          const info = t.stops.find((st) => st.ref === s.ref);
          return {
            ref: s.ref, order: s.order,
            debtorName: info?.debtorName ?? null,
            buildingType: info?.buildingType ?? null,
            arrivalTime: s.arrivalTime, finishTime: s.finishTime,
            earliestTime: s.earliestTime, latestTime: s.latestTime,
            windowViolated: s.windowViolated,
            etaOffsetS: s.etaOffsetS, legDistanceM: s.legDistanceM, legDurationS: s.legDurationS,
          };
        })
      : t.stops.map((s, i) => ({
          ref: s.ref, order: i + 1,
          debtorName: s.debtorName, buildingType: s.buildingType,
          arrivalTime: null, finishTime: null,
          earliestTime: s.earliestTime, latestTime: s.latestTime,
          windowViolated: false,
          etaOffsetS: null, legDistanceM: null, legDurationS: null,
        }));
    return {
      key: t.key,
      date: t.date,
      group: t.group,
      runNo,
      stops,
      sets: t.sets,
      revenueSen: t.revenueSen,
      overCapacity: t.overCeiling,
      windowViolations: seq?.windowViolations ?? 0,
      returnTime: seq?.returnTime ?? null,
      totalDistanceMetres: seq?.totalDistanceMetres ?? null,
      routeReason: t.routeReason,
      ungeocoded: t.ungeocoded,
      vehicleSlotId: t.lorryId,
    };
  });
}

export const FORBIDDEN_IDENTITY_KEYS = [
  'plate', 'lorryId', 'driverId', 'driverName', 'helperId', 'helperName',
] as const;

export const DELIVERY_UNLOAD_BUFFER_MIN = 15;

export function addMinutesToClock(hhmm: string | null, minutes: number): string | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const total = ((Number(m[1]) * 60 + Number(m[2]) + minutes) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function estWindowOf(
  stop: Pick<AnonymousRunStop, 'arrivalTime' | 'finishTime'>,
  bufferMin: number = DELIVERY_UNLOAD_BUFFER_MIN,
): string | null {
  if (!stop.arrivalTime || !stop.finishTime) return null;
  const end = addMinutesToClock(stop.finishTime, bufferMin);
  return end ? `${stop.arrivalTime}–${end}` : null;
}
