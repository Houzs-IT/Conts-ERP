import type { FleetDayTrip } from './fleet-day-queries';
import type { FleetMapRoute } from '../components/FleetDayMap';
import { routeColorFor } from './fleet-colors';

export function buildMapRoutes(trips: FleetDayTrip[], colors: Map<string, string>): FleetMapRoute[] {
  const routes: FleetMapRoute[] = [];
  for (const t of trips) {
    const points = t.stops
      .filter((s) => s.geocoded && s.lat != null && s.lng != null)
      .map((s, i) => ({
        ref: s.id,
        lat: s.lat as number,
        lng: s.lng as number,
        order: i + 1,
        label: s.customer_name ?? s.address ?? `Stop ${s.stop_no}`,
      }));
    if (points.length === 0 && !t.depot) continue;
    routes.push({ id: t.id, color: routeColorFor(colors, t.id), depot: t.depot, stops: points });
  }
  return routes;
}

export function etaLabel(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(Number(seconds))) return '—';
  const s = Math.max(0, Math.round(Number(seconds)));
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h > 0 ? `+${h}h ${m}m` : `+${m}m`;
}

export function windowLabel(earliest: string | null, latest: string | null): string {
  const e = (earliest ?? '').trim();
  const l = (latest ?? '').trim();
  if (e && l) return `${e}–${l}`;
  if (e) return `from ${e}`;
  if (l) return `by ${l}`;
  return '';
}

export function kmLabel(metres: number | null | undefined): string {
  if (metres == null || !Number.isFinite(Number(metres))) return '—';
  return `${(Number(metres) / 1000).toFixed(1)} km`;
}
