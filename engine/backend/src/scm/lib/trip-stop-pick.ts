import { pickStop } from '../shared/trip-stop-pick';

type StopRow = { trip_id?: string | null; tripId?: string | null; created_at?: string | null; createdAt?: string | null };

/** The trip id of the stop pickStop picks among `stops` (one DO's, or one ASSR leg's), reading the trips' status. Null
 *  when there is no stop. A trip read that fails falls back to the stop written last. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function preferredTripOfStops(sb: any, stops: readonly StopRow[]): Promise<string | null> {
  const tripOf = (s: StopRow) => (s.tripId ?? s.trip_id ?? null) as string | null;
  const rows = stops.filter((s) => tripOf(s));
  if (!rows.length) return null;
  if (rows.length === 1) return tripOf(rows[0]!);
  const ids = [...new Set(rows.map(tripOf))] as string[];
  const { data, error } = await sb.from('trips').select('id, status').in('id', ids);
  const status = new Map<string, unknown>(error ? [] : ((data ?? []) as Array<{ id: string; status?: string | null }>).map((t) => [String(t.id), t.status]));
  const pick = pickStop(rows, (s) => (error ? 'PLANNED' : status.get(String(tripOf(s)))), (s) => (s.createdAt ?? s.created_at ?? null) as string | null);
  return pick ? tripOf(pick) : null;
}
