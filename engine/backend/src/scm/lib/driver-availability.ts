const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function iso(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).slice(0, 10);
  return ISO_DATE.test(s) ? s : null;
}

export interface DriverLeaveRange {
  driverId: string;
  from: string;
  to: string;
  reason: string | null;
}

export interface ExcludedDriver {
  id: string;
  name: string | null;
  from: string;
  to: string;
  reason: string | null;
}

export function isDriverOnLeave(
  ranges: readonly DriverLeaveRange[],
  driverId: string,
  date: string,
): boolean {
  for (const r of ranges) {
    if (r.driverId !== driverId) continue;
    if (r.from <= date && date <= r.to) return true;
  }
  return false;
}

export function driversOnLeave(
  ranges: readonly DriverLeaveRange[],
  date: string,
): Set<string> {
  const s = new Set<string>();
  for (const r of ranges) {
    if (r.from <= date && date <= r.to) s.add(r.driverId);
  }
  return s;
}

export interface HelperLeaveRange {
  helperId: string;
  from: string;
  to: string;
  reason: string | null;
}

export interface ExcludedHelper {
  id: string;
  name: string | null;
  from: string;
  to: string;
  reason: string | null;
}

export function isHelperOnLeave(
  ranges: readonly HelperLeaveRange[],
  helperId: string,
  date: string,
): boolean {
  for (const r of ranges) {
    if (r.helperId !== helperId) continue;
    if (r.from <= date && date <= r.to) return true;
  }
  return false;
}

type Row = Record<string, unknown>;
function dual<T = unknown>(r: Row, camel: string, snake: string): T | undefined {
  return (r[camel] ?? r[snake]) as T | undefined;
}

export async function loadDriverLeave(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  opts: { from: string; to: string },
): Promise<{
  ranges: DriverLeaveRange[];
  excludedDrivers: ExcludedDriver[];
  helperRanges: HelperLeaveRange[];
  excludedHelpers: ExcludedHelper[];
}> {
  const { from, to } = opts;
  const EMPTY = { ranges: [], excludedDrivers: [], helperRanges: [], excludedHelpers: [] };
  let leaveRows: Row[] = [];
  try {
    const { data } = await sb.from('driver_leave')
      .select('driver_id, helper_id, start_date, end_date, reason')
      .lte('start_date', to)
      .gte('end_date', from);
    leaveRows = (data ?? []) as Row[];
  } catch {
    leaveRows = [];
  }
  if (leaveRows.length === 0) return EMPTY;

  const ranges: DriverLeaveRange[] = [];
  const helperRanges: HelperLeaveRange[] = [];
  for (const r of leaveRows) {
    const f = iso(dual(r, 'startDate', 'start_date'));
    const t = iso(dual(r, 'endDate', 'end_date'));
    if (!f || !t) continue;
    const reason = (dual(r, 'reason', 'reason') as string | null) ?? null;
    const driverId = String(dual(r, 'driverId', 'driver_id') ?? '');
    const helperId = String(dual(r, 'helperId', 'helper_id') ?? '');
    if (driverId) ranges.push({ driverId, from: f, to: t, reason });
    else if (helperId) helperRanges.push({ helperId, from: f, to: t, reason });
  }

  const resolveNames = async (table: string, ids: string[]): Promise<Map<string, string>> => {
    const m = new Map<string, string>();
    if (ids.length === 0) return m;
    try {
      const { data } = await sb.from(table).select('id, name').in('id', ids);
      for (const d of (data ?? []) as Row[]) m.set(String(d.id), String(d.name ?? ''));
    } catch { /* names are decoration */ }
    return m;
  };
  const driverNames = await resolveNames('drivers', [...new Set(ranges.map((r) => r.driverId))]);
  const helperNames = await resolveNames('helpers', [...new Set(helperRanges.map((r) => r.helperId))]);

  const excludedDrivers: ExcludedDriver[] = ranges.map((r) => ({
    id: r.driverId, name: driverNames.get(r.driverId) ?? null, from: r.from, to: r.to, reason: r.reason,
  }));
  const excludedHelpers: ExcludedHelper[] = helperRanges.map((r) => ({
    id: r.helperId, name: helperNames.get(r.helperId) ?? null, from: r.from, to: r.to, reason: r.reason,
  }));

  return { ranges, excludedDrivers, helperRanges, excludedHelpers };
}
