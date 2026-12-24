// GET /delivery-planning/:type/:id/schedule: what an order, delivery order or service-case leg is scheduled as NOW.
//
// Conts, 25 Dec 2026: the AI connector offers PATCH /:type/:id/schedule, and had no record to read before it, so its
// card could not show the date, trip and crew being replaced. The keys are the ones the PATCH takes, each id with its
// name beside it. Reads only. Scoped to the caller's ALLOWED companies, as the board and GET /:docNo/lines are.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { activeCompanyId, scopeToAllowedCompanies } from '../lib/companyScope';
import { assrOpenCaseGuardSql } from '../lib/assr-board-scope';
import { latestLiveDoIdForSo, tripOfDo } from '../lib/trip-crew-sync';

type Row = Record<string, any>;
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

/** The trip's lorry, crew and number, ids with names. A trip the caller's companies do not own reads as none. */
async function tripFields(c: any, sb: any, tripId: string | null): Promise<Row> {
  const none = { tripId: null, tripNo: null, tripDate: null, tripStatus: null, lorryId: null, lorryPlate: null, driverId: null, driverName: null, helper1Id: null, helper1Name: null, helper2Id: null, helper2Name: null, warehouseId: null };
  if (!tripId) return none;
  const { data: t, error } = await scopeToAllowedCompanies(
    sb.from('trips').select('id, trip_no, trip_date, status, lorry_id, driver_id, helper_1_id, helper_2_id, warehouse_id').eq('id', tripId), c,
  ).maybeSingle();
  if (error) throw new Error(error.message);
  if (!t) return none;
  const nameOf = async (table: string, id: string | null, col: string): Promise<string | null> => {
    if (!id) return null;
    const r = await sb.from(table).select(`id, ${col}`).eq('id', id).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    return (r.data as Row | null)?.[col] ?? null;
  };
  const [lorryPlate, driverName, helper1Name, helper2Name] = await Promise.all([
    nameOf('lorries', t.lorry_id, 'plate'), nameOf('drivers', t.driver_id, 'name'),
    nameOf('helpers', t.helper_1_id, 'name'), nameOf('helpers', t.helper_2_id, 'name'),
  ]);
  return {
    tripId: t.id, tripNo: t.trip_no ?? null, tripDate: day(t.trip_date), tripStatus: t.status ?? null,
    lorryId: t.lorry_id ?? null, lorryPlate, driverId: t.driver_id ?? null, driverName,
    helper1Id: t.helper_1_id ?? null, helper1Name, helper2Id: t.helper_2_id ?? null, helper2Name, warehouseId: t.warehouse_id ?? null,
  };
}

export async function scheduleReadHandler(c: any) {
  const type = String(c.req.param('type')).toLowerCase();
  const id = c.req.param('id');
  const sb = c.get('supabase');
  try {
    if (type === 'assr') {
      const caseId = Number(id);
      if (!Number.isFinite(caseId)) return c.json({ error: 'bad_id', reason: 'assr id must be numeric' }, 400);
      // The same guard the write runs: a closed case, or one outside the caller's companies, is not found.
      if (!(await c.env.DB.prepare(assrOpenCaseGuardSql(c)).bind(caseId).first())) return c.json({ error: 'not_found' }, 404);
      const r = ((await c.env.DB.prepare('SELECT assr_no, customer_pickup_at, inspection_visit_at, do_date FROM assr_cases WHERE id = ?').bind(caseId).first()) ?? {}) as Row;
      /* A case has three dates, and which one a schedule writes is the jobKind it is sent with: all three are named. */
      const said = [['customer pickup', r.customer_pickup_at], ['inspection', r.inspection_visit_at], ['delivery', r.do_date]]
        .map(([k, v]) => `${k} ${day(v) ?? 'not set'}`).join(', ');
      return c.json({ type, id, number: r.assr_no ?? null, scheduleDate: said });
    }
    if (type === 'so') {
      const { data: so, error } = await scopeToAllowedCompanies(
        sb.from('mfg_sales_orders').select('doc_no, company_id, customer_delivery_date, amended_delivery_date, delivery_state, status').eq('doc_no', id), c,
      ).maybeSingle();
      if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
      if (!so) return c.json({ error: 'not_found' }, 404);
      const doId = await latestLiveDoIdForSo(sb, so.company_id ?? activeCompanyId(c) ?? null, id);
      return c.json({
        type, id, number: so.doc_no, status: so.status ?? null, scheduleDate: day(so.amended_delivery_date),
        customerDeliveryDate: day(so.customer_delivery_date), deliveryState: so.delivery_state ?? null,
        ...(await tripFields(c, sb, doId ? await tripOfDo(sb, doId) : null)),
      });
    }
    if (type === 'do') {
      const { data: d, error } = await scopeToAllowedCompanies(
        sb.from('delivery_orders').select('id, do_number, customer_delivery_date, delivery_state, status').eq('id', id), c,
      ).maybeSingle();
      if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
      if (!d) return c.json({ error: 'not_found' }, 404);
      const trip = await tripFields(c, sb, await tripOfDo(sb, id));
      // A delivery order has no date of its own to amend: its schedule is the date of the trip it is on.
      return c.json({ type, id, number: d.do_number ?? null, status: d.status ?? null, scheduleDate: trip.tripDate, customerDeliveryDate: day(d.customer_delivery_date), deliveryState: d.delivery_state ?? null, ...trip });
    }
    return c.json({ error: 'bad_type', reason: 'type must be so | do | assr' }, 400);
  } catch (e) {
    return c.json({ error: 'load_failed', reason: String((e as Error).message).slice(0, 200) }, 500);
  }
}
