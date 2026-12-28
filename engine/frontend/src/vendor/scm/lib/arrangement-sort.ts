import type { PlanningOrder } from './delivery-planning-queries';

export type ArrangementSortRow = Pick<
  PlanningOrder,
  | 'amended_delivery_date'
  | 'customer_delivery_date'
  | 'customer_state'
  | 'postcode'
> & {
  so_doc_no?: string | null;
  dp_no?: string | null;
  trip_eta_offset_s?: number | null;
  trip_stop_no?: number | null;
};

function dayOf(d: string | null | undefined): string | null {
  if (d == null) return null;
  const day = String(d).slice(0, 10);
  return day || null;
}

export function arrangementDateOf(o: ArrangementSortRow): string | null {
  return dayOf(o.amended_delivery_date);
}

function cmpBlankLast(a: string | null | undefined, b: string | null | undefined): number {
  const av = (a ?? '').trim().toLowerCase();
  const bv = (b ?? '').trim().toLowerCase();
  if (!av && !bv) return 0;
  if (!av) return 1;
  if (!bv) return -1;
  return av < bv ? -1 : av > bv ? 1 : 0;
}

function cmpNumBlankLast(a: number | null | undefined, b: number | null | undefined): number {
  const av = typeof a === 'number' ? a : null;
  const bv = typeof b === 'number' ? b : null;
  if (av == null && bv == null) return 0;
  if (av == null) return 1;
  if (bv == null) return -1;
  return av - bv;
}

export function arrangementQueueCompare(a: ArrangementSortRow, b: ArrangementSortRow): number {
  const newA = arrangementDateOf(a);
  const newB = arrangementDateOf(b);
  const byNew = cmpBlankLast(newA, newB);
  if (byNew !== 0) return byNew;
  if (newA == null && newB == null) {
    const byOld = cmpBlankLast(dayOf(a.customer_delivery_date), dayOf(b.customer_delivery_date));
    if (byOld !== 0) return byOld;
  }
  return (
    cmpBlankLast(a.customer_state, b.customer_state) ||
    cmpBlankLast(a.postcode, b.postcode) ||
    cmpNumBlankLast(a.trip_eta_offset_s, b.trip_eta_offset_s) ||
    cmpNumBlankLast(a.trip_stop_no, b.trip_stop_no) ||
    cmpBlankLast(dayOf(a.customer_delivery_date), dayOf(b.customer_delivery_date)) ||
    cmpBlankLast(a.so_doc_no ?? a.dp_no, b.so_doc_no ?? b.dp_no)
  );
}
