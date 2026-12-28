import type { PlanningOrder } from './delivery-planning-queries';
import type { SequenceAssignResponse } from './delivery-zones-queries';
import { warehouseLabel } from './warehouse-label';

export type ConfirmedDateRow = Pick<
  PlanningOrder,
  | 'row_type'
  | 'so_doc_no'
  | 'amended_delivery_date'
  | 'trip_date'
  | 'effective_delivery_date'
  | 'customer_delivery_date'
>;

export function confirmedDateOf(o: ConfirmedDateRow): string | null {
  const d = o.amended_delivery_date ?? o.trip_date ?? o.effective_delivery_date ?? o.customer_delivery_date;
  if (d == null) return null;
  const day = String(d).slice(0, 10);
  return day || null;
}

export type ConfirmedDateGroup = { date: string; docNos: string[] };

export type DepotRow = Pick<PlanningOrder, 'row_type' | 'so_doc_no' | 'warehouse_id' | 'warehouse_name' | 'warehouse_code'>;

export type DepotPick = { warehouseId: string; label: string };

export function depotForDocNos(orders: DepotRow[], docNos: string[]): DepotPick | null {
  const wanted = new Set(docNos);
  const votes = new Map<string, { count: number; label: string; seen: number }>();
  let seen = 0;
  for (const o of orders) {
    if (o.row_type !== 'so' || !wanted.has(o.so_doc_no) || !o.warehouse_id) continue;
    const cur = votes.get(o.warehouse_id);
    if (cur) cur.count += 1;
    else votes.set(o.warehouse_id, {
      count: 1,
      label: warehouseLabel({ code: o.warehouse_code, name: o.warehouse_name }) ?? o.warehouse_id,
      seen: seen++,
    });
  }
  let best: { id: string; count: number; label: string; seen: number } | null = null;
  for (const [id, v] of votes) {
    if (!best || v.count > best.count || (v.count === best.count && v.seen < best.seen)) {
      best = { id, ...v };
    }
  }
  return best ? { warehouseId: best.id, label: best.label } : null;
}

export function groupByConfirmedDate(
  orders: ConfirmedDateRow[],
  selectedDocNos: string[],
): { groups: ConfirmedDateGroup[]; undated: string[] } {
  const byDoc = new Map<string, ConfirmedDateRow>();
  for (const o of orders) if (o.row_type === 'so') byDoc.set(o.so_doc_no, o);
  const byDate = new Map<string, string[]>();
  const undated: string[] = [];
  for (const docNo of selectedDocNos) {
    const row = byDoc.get(docNo);
    const date = row ? confirmedDateOf(row) : null;
    if (!date) { undated.push(docNo); continue; }
    const arr = byDate.get(date) ?? [];
    arr.push(docNo);
    byDate.set(date, arr);
  }
  const groups = [...byDate.entries()]
    .map(([date, docNos]) => ({ date, docNos }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { groups, undated };
}

export function pinAssignToDate(r: SequenceAssignResponse, date: string): SequenceAssignResponse {
  const trips = [];
  const spilled = [];
  for (const t of r.trips) {
    if (t.date === date) {
      trips.push({ ...t, key: `${date}|${t.key}` });
    } else {
      spilled.push({
        key: `${date}|spill|${t.key}`,
        date,
        group: t.group,
        orders: t.stops.map((s) => s.ref),
        sets: t.sets,
        revenueSen: t.revenueSen,
        reason: `own fleet full on ${date} — could not fit these on the confirmed date`,
      });
    }
  }
  return {
    ...r,
    startDate: date,
    trips,
    overflow: [
      ...r.overflow.map((o) => ({ ...o, key: `${date}|${o.key}`, date })),
      ...spilled,
    ],
    unassigned: r.unassigned.map((u) => ({ ...u, date })),
  };
}

export function mergeAssignResults(results: SequenceAssignResponse[]): SequenceAssignResponse | null {
  if (results.length === 0) return null;
  const first = results[0];
  const dedupeById = <T extends { id: string }>(lists: T[][]): T[] => {
    const seen = new Map<string, T>();
    for (const list of lists) for (const item of list) if (!seen.has(item.id)) seen.set(item.id, item);
    return [...seen.values()];
  };
  return {
    ...first,
    startDate: results.map((r) => r.startDate).sort()[0],
    configured: results.every((r) => r.configured),
    usingDefaultZoneMap: results.some((r) => r.usingDefaultZoneMap),
    trips: results.flatMap((r) => r.trips)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.group.localeCompare(b.group))),
    excludedLorries: dedupeById(results.map((r) => r.excludedLorries)),
    excludedDrivers: dedupeById(results.map((r) => r.excludedDrivers)),
    carriers: dedupeById(results.map((r) => r.carriers)),
    overflow: results.flatMap((r) => r.overflow),
    unassigned: results.flatMap((r) => r.unassigned),
  };
}
