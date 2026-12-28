export type CrewKind = 'driver' | 'helper';

export interface CrewLeaveRow {
  driverId: string | null;
  helperId: string | null;
  startDate: string;
  endDate: string;
  reason: string | null;
}

export interface CrewLeaveHit {
  from: string;
  to: string;
  reason: string | null;
}

export function findCrewLeave(
  rows: readonly CrewLeaveRow[] | undefined,
  kind: CrewKind,
  id: string | null | undefined,
  date: string | null | undefined,
): CrewLeaveHit | null {
  if (!rows || !id || !date) return null;
  for (const r of rows) {
    const owner = kind === 'driver' ? r.driverId : r.helperId;
    if (owner !== id) continue;
    if (r.startDate <= date && date <= r.endDate) {
      return { from: r.startDate, to: r.endDate, reason: r.reason };
    }
  }
  return null;
}

export function isCrewOnLeave(
  rows: readonly CrewLeaveRow[] | undefined,
  kind: CrewKind,
  id: string | null | undefined,
  date: string | null | undefined,
): boolean {
  return findCrewLeave(rows, kind, id, date) !== null;
}

export function crewLeaveLabel(hit: CrewLeaveHit | null): string {
  if (!hit) return '';
  return hit.reason ? `on leave — ${hit.reason}` : 'on leave';
}
