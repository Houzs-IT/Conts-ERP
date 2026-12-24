import type { PlanningOrder } from './delivery-planning-queries';
import type { DeliveryGeoPoint } from './delivery-geo-queries';
import type { AnonymousRun } from './anonymous-runs';
import { estWindowOf } from './anonymous-runs';
import { FLEET_ROUTE_COLORS } from './fleet-colors';
import { etaLabel } from './fleet-day-model';

export type MapLatLng = { lat: number; lng: number };

export type MapPin = {
  ref: string;
  lat: number;
  lng: number;
  color: string;
  card: {
    soDocNo: string;
    customer: string | null;
    sets: number;
    revenueSen: number;
    address: string | null;
    zone: string | null;
  };
};

export type MapRouteStop = {
  ref: string;
  lat: number;
  lng: number;
  order: number;
  label: string;
  windowLabel: string | null;
};

export type MapRoute = {
  id: string;
  color: string;
  title: string;
  crewLabel: string | null;
  depot: MapLatLng | null;
  stops: MapRouteStop[];
  allRefs: string[];
};

export type MapFocus = { routeId: string; refs: string[] };

const ZONE_COLOR_INDEX: Record<string, number> = {
  KL: 0, PJ: 1, KLANG: 2, KAJANG: 3, RAWANG: 4, PUCHONG: 5,
  NS: 6, MELAKA: 7, JOHOR: 8, PENANG: 9, KEDAH: 0, PERAK: 3,
  PAHANG: 6, EAST: 8,
};
const FALLBACK_PIN_COLOR = '#64748b';

export function zoneColorFor(zone: string | null | undefined, region?: string | null): string {
  const key = (zone ?? '').trim().toUpperCase() || (region ?? '').trim().toUpperCase();
  if (!key) return FALLBACK_PIN_COLOR;
  const idx = ZONE_COLOR_INDEX[key];
  if (idx != null) return FLEET_ROUTE_COLORS[idx % FLEET_ROUTE_COLORS.length];
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return FLEET_ROUTE_COLORS[h % FLEET_ROUTE_COLORS.length];
}

export function pinsFromGeoPoints(points: readonly DeliveryGeoPoint[]): MapPin[] {
  return points.map((p) => ({
    ref: p.ref,
    lat: p.lat,
    lng: p.lng,
    color: zoneColorFor(p.zone, p.region),
    card: {
      soDocNo: p.so_doc_no,
      customer: p.customer,
      sets: p.sets,
      revenueSen: p.revenueSen,
      address: p.address ?? null,
      zone: p.zone,
    },
  }));
}

export function geoTotals(points: readonly DeliveryGeoPoint[]): { orders: number; sets: number; revenueSen: number } {
  let sets = 0;
  let revenueSen = 0;
  for (const p of points) { sets += p.sets; revenueSen += p.revenueSen; }
  return { orders: points.length, sets, revenueSen };
}

export function routesFromRuns(
  runs: readonly AnonymousRun[],
  date: string,
  pointByRef: ReadonlyMap<string, MapLatLng>,
  depot: MapLatLng | null,
): MapRoute[] {
  const out: MapRoute[] = [];
  for (const run of runs) {
    if (run.date !== date) continue;
    const stops: MapRouteStop[] = [];
    for (const s of run.stops) {
      const pt = pointByRef.get(s.ref);
      if (!pt) continue;
      stops.push({
        ref: s.ref,
        lat: pt.lat,
        lng: pt.lng,
        order: s.order,
        label: s.debtorName ?? s.ref,
        windowLabel: estWindowOf(s),
      });
    }
    stops.sort((a, b) => a.order - b.order);
    out.push({
      id: run.key,
      color: FLEET_ROUTE_COLORS[(run.runNo - 1) % FLEET_ROUTE_COLORS.length],
      title: `Trip ${run.runNo}`,
      crewLabel: null,
      depot,
      stops,
      allRefs: run.stops.map((s) => s.ref),
    });
  }
  return out;
}

export function stagedRoutesFromRows(
  rows: readonly PlanningOrder[],
  date: string,
  pointByRef: ReadonlyMap<string, MapLatLng>,
  depot: MapLatLng | null,
): MapRoute[] {
  const byTrip = new Map<string, { tripNo: string | null; rows: PlanningOrder[] }>();
  for (const o of rows) {
    if (o.row_type !== 'so' || !o.trip_id) continue;
    if (String(o.trip_date ?? '').slice(0, 10) !== date) continue;
    const cur = byTrip.get(o.trip_id) ?? { tripNo: o.trip_no ?? null, rows: [] };
    cur.rows.push(o);
    if (cur.tripNo == null && o.trip_no) cur.tripNo = o.trip_no;
    byTrip.set(o.trip_id, cur);
  }
  const ordered = [...byTrip.entries()].sort((a, b) =>
    String(a[1].tripNo ?? '').localeCompare(String(b[1].tripNo ?? '')) || a[0].localeCompare(b[0]));
  return ordered.map(([tripId, t], i) => {
    const sortedRows = [...t.rows].sort((a, b) =>
      (a.trip_stop_no ?? Number.MAX_SAFE_INTEGER) - (b.trip_stop_no ?? Number.MAX_SAFE_INTEGER)
      || a.so_doc_no.localeCompare(b.so_doc_no));
    const stops: MapRouteStop[] = [];
    let order = 0;
    for (const o of sortedRows) {
      const pt = pointByRef.get(o.so_doc_no);
      order += 1;
      if (!pt) continue;
      stops.push({
        ref: o.so_doc_no,
        lat: pt.lat,
        lng: pt.lng,
        order,
        label: o.debtor_name ?? o.so_doc_no,
        windowLabel: o.trip_eta_offset_s != null ? etaLabel(o.trip_eta_offset_s) : null,
      });
    }
    return {
      id: tripId,
      color: FLEET_ROUTE_COLORS[i % FLEET_ROUTE_COLORS.length],
      title: `Trip ${i + 1}`,
      crewLabel: null,
      depot,
      stops,
      allRefs: sortedRows.map((o) => o.so_doc_no),
    };
  });
}

export function focusFilterRows<T extends Pick<PlanningOrder, 'row_type' | 'so_doc_no'>>(
  rows: readonly T[],
  focus: MapFocus | null,
): T[] {
  if (!focus) return [...rows];
  const wanted = new Set(focus.refs);
  return rows.filter((o) => o.row_type === 'so' && wanted.has(o.so_doc_no));
}

export function toggleFocus(current: MapFocus | null, next: MapFocus): MapFocus | null {
  return current && current.routeId === next.routeId ? null : next;
}

export type MapCluster = {
  key: string;
  lat: number;
  lng: number;
  count: number;
  color: string;
  refs: string[];
};

const CLUSTER_GRID_PX = 64;
export const CLUSTER_OFF_ZOOM = 15;

export function clusterPins(
  pins: readonly MapPin[],
  zoom: number,
): { clusters: MapCluster[]; singles: MapPin[] } {
  const z = Math.floor(Number.isFinite(zoom) ? zoom : 0);
  if (z >= CLUSTER_OFF_ZOOM) return { clusters: [], singles: [...pins] };
  const cellDeg = (CLUSTER_GRID_PX * 360) / (256 * 2 ** Math.max(0, z));
  const cells = new Map<string, MapPin[]>();
  for (const p of pins) {
    const key = `${Math.floor(p.lat / cellDeg)}:${Math.floor(p.lng / cellDeg)}`;
    const arr = cells.get(key) ?? [];
    arr.push(p);
    cells.set(key, arr);
  }
  const clusters: MapCluster[] = [];
  const singles: MapPin[] = [];
  for (const [key, members] of cells) {
    if (members.length < 2) { singles.push(members[0]); continue; }
    let lat = 0; let lng = 0;
    const colorCount = new Map<string, number>();
    for (const m of members) {
      lat += m.lat; lng += m.lng;
      colorCount.set(m.color, (colorCount.get(m.color) ?? 0) + 1);
    }
    let color = members[0].color; let best = 0;
    for (const m of members) {
      const n = colorCount.get(m.color) ?? 0;
      if (n > best) { best = n; color = m.color; }
    }
    clusters.push({
      key: `cluster:${key}`,
      lat: lat / members.length,
      lng: lng / members.length,
      count: members.length,
      color,
      refs: members.map((m) => m.ref),
    });
  }
  clusters.sort((a, b) => a.key.localeCompare(b.key));
  singles.sort((a, b) => a.ref.localeCompare(b.ref));
  return { clusters, singles };
}

export type MapBounds = { north: number; south: number; east: number; west: number };
export type MapViewport =
  | { kind: 'bounds'; bounds: MapBounds }
  | { kind: 'center'; center: MapLatLng; zoom: number };

export const SINGLE_PIN_ZOOM = 14;
export const FIT_MAX_ZOOM = 15;

const REGION_EXTENTS: Record<string, MapBounds> = {
  KL:         { north: 3.9,  south: 2.55, east: 102.05, west: 100.75 },
  NORTHERN:   { north: 6.75, south: 3.7,  east: 101.9,  west: 99.6 },
  SOUTHERN:   { north: 3.3,  south: 1.2,  east: 104.45, west: 101.75 },
  EAST_COAST: { north: 6.35, south: 2.45, east: 103.65, west: 101.3 },
  EM:         { north: 7.5,  south: 0.8,  east: 119.3,  west: 109.5 },
  SG:         { north: 1.48, south: 1.2,  east: 104.1,  west: 103.6 },
};
const MALAYSIA_EXTENT: MapBounds = { north: 7.5, south: 0.8, east: 119.3, west: 99.6 };

export function regionExtent(regionKey: string | null | undefined): MapBounds {
  const key = (regionKey ?? '').trim().toUpperCase();
  return REGION_EXTENTS[key] ?? MALAYSIA_EXTENT;
}

export function viewportForPins(
  points: readonly MapLatLng[],
  regionKey: string | null | undefined,
): MapViewport {
  if (points.length === 0) return { kind: 'bounds', bounds: regionExtent(regionKey) };
  if (points.length === 1) {
    return { kind: 'center', center: { lat: points[0].lat, lng: points[0].lng }, zoom: SINGLE_PIN_ZOOM };
  }
  let north = -90; let south = 90; let east = -180; let west = 180;
  for (const p of points) {
    if (p.lat > north) north = p.lat;
    if (p.lat < south) south = p.lat;
    if (p.lng > east) east = p.lng;
    if (p.lng < west) west = p.lng;
  }
  return { kind: 'bounds', bounds: { north, south, east, west } };
}

export type ZoneSummaryEntry = { key: string; label: string; count: number };
export type ZoneSummary = {
  entries: ZoneSummaryEntry[];
  zeroCount: number;
};

export function zoneSummary(
  points: readonly Pick<DeliveryGeoPoint, 'region'>[],
  regions: readonly { key: string; label: string }[],
  activeRegion: string,
): ZoneSummary {
  const masters = regions.filter((r) => r.key !== 'ALL');
  const counts = new Map<string, number>();
  for (const p of points) counts.set(p.region, (counts.get(p.region) ?? 0) + 1);
  if (activeRegion !== 'ALL') {
    const master = masters.find((r) => r.key === activeRegion);
    return {
      entries: [{ key: activeRegion, label: master?.label ?? activeRegion, count: points.length }],
      zeroCount: 0,
    };
  }
  const entries: ZoneSummaryEntry[] = [];
  let zeroCount = 0;
  const seen = new Set<string>();
  for (const r of masters) {
    seen.add(r.key);
    const n = counts.get(r.key) ?? 0;
    if (n > 0) entries.push({ key: r.key, label: r.label, count: n });
    else zeroCount += 1;
  }
  for (const [region, n] of counts) {
    if (!seen.has(region)) entries.push({ key: region, label: region, count: n });
  }
  return { entries, zeroCount };
}

export type MapLegendStop = { ref: string; order: number; windowLabel: string | null };
export type MapLegendRow = {
  routeId: string;
  color: string;
  title: string;
  crewLabel: string | null;
  stopCount: number;
  timeRange: string | null;
  stops: MapLegendStop[];
};

const windowPieces = (label: string): { start: string; end: string } => {
  const parts = label.split('–');
  return { start: parts[0], end: parts[parts.length - 1] };
};

export function legendFromRoutes(routes: readonly MapRoute[]): MapLegendRow[] {
  return routes.map((r) => {
    const labelled = r.stops.filter((s) => s.windowLabel != null && s.windowLabel !== '');
    let timeRange: string | null = null;
    if (labelled.length > 0) {
      const start = windowPieces(labelled[0].windowLabel!).start;
      const end = windowPieces(labelled[labelled.length - 1].windowLabel!).end;
      timeRange = start === end ? start : `${start} → ${end}`;
    }
    return {
      routeId: r.id,
      color: r.color,
      title: r.title,
      crewLabel: r.crewLabel,
      stopCount: r.allRefs.length,
      timeRange,
      stops: r.stops.map((s) => ({ ref: s.ref, order: s.order, windowLabel: s.windowLabel })),
    };
  });
}

export type MapStyleRule = {
  featureType?: string;
  elementType?: string;
  stylers: Array<Record<string, string>>;
};

export function roadmapDeclutterStyles(labelsOn: boolean): MapStyleRule[] {
  const base: MapStyleRule[] = [
    { featureType: 'poi', stylers: [{ visibility: 'off' }] },
    { featureType: 'transit', stylers: [{ visibility: 'off' }] },
    { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  ];
  if (!labelsOn) base.push({ elementType: 'labels', stylers: [{ visibility: 'off' }] });
  return base;
}

export const MAP_ESSENTIAL_COLUMNS: readonly string[] = [
  'so_doc_no', 'debtor_name', 'region', 'postcode',
  'customer_delivery_date', 'amended_delivery_date',
];
export const MAP_ESSENTIAL_COLUMNS_TIME: readonly string[] = [
  ...MAP_ESSENTIAL_COLUMNS, 'trip_no', 'time_range',
];
export const MAP_ESSENTIAL_COLUMNS_LAST_MILE: readonly string[] = [
  ...MAP_ESSENTIAL_COLUMNS, 'trip_no',
];
