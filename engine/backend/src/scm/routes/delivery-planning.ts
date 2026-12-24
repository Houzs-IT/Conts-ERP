import { pickStopPerKey } from '../shared/trip-stop-pick';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { HC_SUBSTATUS_VALUES, HC_MESSAGE_STATUS_VALUES, fieldsSchema, SO_FIELD_COLS, DO_FIELD_COLS, type DeliveryOrderExecRow, type DoExecOut } from './delivery-planning-fields';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { todayMyt } from '../lib/my-time';
import { attachLineCategories } from '../lib/so-readiness-category';
import { deriveBranding } from '../lib/so-display-branding';
import { paginateAll, chunkIn } from '../lib/paginate-all';
import { mintMonthlyDocNo, insertWithDocNoRetry } from '../lib/doc-no';
import { summariseReadiness, normCategory, type ReadinessLine } from '../lib/so-readiness';
import { effectiveSoDelivery } from '../shared';
import { readinessRowFields, NO_STOCK_ROW } from '../lib/so-readiness-row';
import { boardDeliverableByDoc } from '../lib/board-deliverable';
import { readFailure, noteDegradedRead } from '../lib/read-failure';
import { soProcessingLocked } from './mfg-sales-orders';
import { soPoLocked, soPoLockedMany } from '../lib/so-po-lock';
import { activeCompanyId, scopeToCompany, scopeToAllowedCompanies, companyCodeMap } from '../lib/companyScope';
/* Service-Case rows on this board are company-scoped (owner ruling 2026-08-21).
   Both statements live in ONE module, with the reasoning, so the predicate is
   assertable and cannot be re-derived by hand here. */
import { assrBoardUnionSql, assrOpenCaseGuardSql, ASSR_BOARD_LEGS } from '../lib/assr-board-scope';
import { recordSoAudit, type FieldChange } from '../lib/so-audit';
import { advanceSoGeneration } from '../lib/so-generation';
import { computeReleaseGate } from '../../services/agents/release-gate';
import { mintDpNoForLorry } from '../lib/dp-no-mint';
import { resolveDeliveryScope, scopeMatchesAssignment, type DeliveryScope, type CrewAssignment } from '../lib/deliveryScope';
import { fetchDoCrewAssignment, doPodContextHandler, ownServiceAndProjectRowKeys } from './delivery-pod-context';
import { deriveArrangementStage } from '../lib/arrangement-stage';
import { MAP_COLS as ZONE_MAP_COLS, toPrefixMap, type MapRow as ZoneMapRow } from './delivery-zones';
import { zoneForAddress } from '../lib/zone-classify';
import { deriveSetCount, type SetLine } from '../lib/set-count';
import { composeAddress, geocodeAddressCached, normalizeAddress } from '../lib/geocode';
import { dateOrNull } from '../lib/date-coerce';
import { echoTripCrew } from '../lib/trip-crew-echo';
import { latestLiveDoIdForSo, applyScheduleCrew, assignSoCrew, setAssrLegCrew, staleRunOfSo, hasSeatPatch } from '../lib/trip-crew-sync';
import { pgrestIn } from '../lib/pgrest-in-list';
import { planningPoNosByDoc } from '../lib/planning-po-nos';

export const deliveryPlanning = new Hono<{ Bindings: Env; Variables: Variables }>();
deliveryPlanning.use('*', supabaseAuth);


export type Region = string;

const FALLBACK_DEFAULT_REGION = 'KL';
const FALLBACK_REGIONS: Array<{ key: Region; label: string }> = [
  { key: 'KL', label: 'KL/SEL' }, { key: 'NORTHERN', label: 'Northern' },
  { key: 'SOUTHERN', label: 'Southern' }, { key: 'EAST_COAST', label: 'East Coast' },
  { key: 'EM', label: 'East Malaysia' },
];

function normState(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[._\-,/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type RegionConfig = {
  regions: Array<{ key: Region; label: string }>;
  validCodes: Set<Region>;
  byState: Map<string, Region[]>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadRegionConfig(sb: any): Promise<RegionConfig> {
  const codeById = new Map<string, Region>();
  let regions: Array<{ key: Region; label: string }> = [];
  const validCodes = new Set<Region>();
  try {
    const { data: regRows } = await paginateAll<{
      id: string; code: string | null; name: string | null;
      sort_order?: number | null; sortOrder?: number | null; active?: boolean | null;
    }>((from, to) =>
      sb.from('delivery_planning_regions')
        .select('id, code, name, sort_order, active')
        .order('sort_order', { ascending: true })
        .order('code', { ascending: true })
        .range(from, to),
    );
    for (const r of (regRows ?? [])) {
      const code = (r.code ?? '').toUpperCase();
      if (!code) continue;
      codeById.set(r.id, code);
      if ((r.active ?? true) !== false) {
        if (!validCodes.has(code)) {
          regions.push({ key: code, label: r.name ?? code });
          validCodes.add(code);
        }
      }
    }
  } catch { /* fall through to fallback below */ }

  const byState = new Map<string, Region[]>();
  if (codeById.size > 0) {
    try {
      const { data: mapRows } = await paginateAll<{
        state_key?: string | null; stateKey?: string | null; region_id?: string | null; regionId?: string | null;
      }>((from, to) =>
        sb.from('state_delivery_regions').select('state_key, country, region_id').range(from, to),
      );
      for (const row of (mapRows ?? [])) {
        const stateKey = row.stateKey ?? row.state_key ?? '';
        const code = codeById.get(row.regionId ?? row.region_id ?? '');
        if (!stateKey || !code) continue;
        const k = normState(stateKey);
        const arr = byState.get(k) ?? [];
        if (!arr.includes(code)) arr.push(code);
        byState.set(k, arr);
      }
    } catch { /* mapping stays empty → fallback default applies per-order */ }
  }

  if (regions.length === 0) {
    regions = [...FALLBACK_REGIONS];
    for (const r of FALLBACK_REGIONS) validCodes.add(r.key);
  }
  return { regions, validCodes, byState };
}

function stateToRegionsFromConfig(
  cfg: RegionConfig,
  state: string | null | undefined,
  country?: string | null | undefined,
): Region[] {
  const sKey = normState(state);
  const cKey = normState(country);
  const hit = (sKey && cfg.byState.get(sKey)) || (cKey && cfg.byState.get(cKey)) || null;
  if (hit && hit.length > 0) return hit;
  const fallback = cfg.validCodes.has(FALLBACK_DEFAULT_REGION)
    ? FALLBACK_DEFAULT_REGION
    : (cfg.regions[0]?.key ?? FALLBACK_DEFAULT_REGION);
  return [fallback];
}

export type DeliveryState = 'PENDING_DELIVERY' | 'PENDING_SCHEDULE' | 'OVERDUE' | 'DELIVERED';
const DELIVERY_STATES: DeliveryState[] = ['PENDING_DELIVERY', 'PENDING_SCHEDULE', 'OVERDUE', 'DELIVERED'];

function daysBetween(fromISO: string, toISO: string | null | undefined): number | null {
  if (!toISO) return null;
  const a = new Date(`${fromISO}T00:00:00Z`).getTime();
  const b = new Date(`${String(toISO).slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export function derivePlanningState(input: {
  storedOverride: string | null | undefined;
  status: string | null | undefined;
  readiness: { isShipReady: boolean };
  delivered: number;
  remaining: number;
  effectiveDD: string | null | undefined;
  today: string;
}): DeliveryState {
  const { storedOverride, status, readiness, delivered, remaining, effectiveDD, today } = input;
  const stored = storedOverride ?? null;
  if (stored && (DELIVERY_STATES as string[]).includes(stored)) return stored as DeliveryState;

  const st = String(status ?? '').toUpperCase();
  if (st === 'DELIVERED' || (delivered > 0 && remaining <= 0)) return 'DELIVERED';

  if (readiness.isShipReady) return 'PENDING_SCHEDULE';

  const daysLeft = daysBetween(today, effectiveDD ?? null);
  return daysLeft != null && daysLeft <= 3 ? 'OVERDUE' : 'PENDING_DELIVERY';
}

async function applyDeliveryRowScope<T extends { row_type: string; so_doc_no: string }>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  scope: DeliveryScope,
  rows: T[],
  maps: {
    doByDoc: Map<string, Array<{ id: string; doNumber: string; status: string }>>;
    doDriverById: Map<string, string | null>;
    crewIdsByDo: Map<string, { driverIds: string[]; helperIds: string[] }>;
    dpTripIdByKey: Map<string, string | null>;
  },
): Promise<T[]> {
  if (scope.mode === 'all') return rows;

  const tripCrewById = new Map<string, CrewAssignment>();
  const tripIds = [...new Set([...maps.dpTripIdByKey.values()].filter((x): x is string => !!x))];
  if (tripIds.length > 0) {
    const { data: tripRows } = await chunkIn<Record<string, unknown>>(tripIds, (batch, from, to) => sb.from('trips')
      .select('id, driver_id, helper_1_id, helper_2_id')
      .in('id', batch).order('id').range(from, to));
    for (const t of tripRows) {
      const id = String(t.id ?? '');
      if (!id) continue;
      tripCrewById.set(id, {
        driverIds: [(t.driverId ?? t.driver_id) as string | null],
        helperIds: [(t.helper1Id ?? t.helper_1_id) as string | null, (t.helper2Id ?? t.helper_2_id) as string | null],
      });
    }
  }

  const EMPTY: CrewAssignment = { driverIds: [], helperIds: [] };
  const assignmentFor = (row: T): CrewAssignment => {
    if (row.row_type === 'so') {
      const dos = maps.doByDoc.get(row.so_doc_no) ?? [];
      if (dos.length === 0) return EMPTY;
      const latestDoId = dos[dos.length - 1]!.id;
      const crew = maps.crewIdsByDo.get(latestDoId) ?? { driverIds: [], helperIds: [] };
      return {
        driverIds: [...crew.driverIds, maps.doDriverById.get(latestDoId) ?? null],
        helperIds: crew.helperIds,
      };
    }
    if (row.row_type === 'dp') {
      const tripId = maps.dpTripIdByKey.get(row.so_doc_no);
      return (tripId && tripCrewById.get(tripId)) || EMPTY;
    }
    return EMPTY;
  };

  return rows.filter((row) => scopeMatchesAssignment(scope, assignmentFor(row)));
}

const NOT_YOUR_JOB = "You can only update a delivery job assigned to you.";

export const deliveryPlanningBoardHandler = async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const sb = c.get('supabase');
  const today = todayMyt();

  /* Per-assignee ROW SCOPE (owner rule): a Driver/Helper sees ONLY the jobs
     assigned to their own name; every dispatcher / ops / management caller keeps
     the whole board. resolveDeliveryScope narrows ONLY a policy-restricted caller
     with a resolvable fleet identity — see lib/deliveryScope.ts. `all` (the
     common case) leaves the entire assembly below untouched. */
  const scope = await resolveDeliveryScope(sb, c.get('houzsUser'));

  const regionParam = (c.req.query('region') ?? 'ALL').trim().toUpperCase();
  const stateParam = (c.req.query('state') ?? 'ALL').trim().toUpperCase();

  const regionCfg = await loadRegionConfig(sb);

  const { data: whRows, error: whErr } = await sb
    .from('warehouses')
    .select('id, code, name');
  if (whErr) return c.json(readFailure('warehouses', whErr), 500);
  const whCode = new Map<string, string>();
  const whName = new Map<string, string>();
  for (const w of (whRows ?? []) as Array<{ id: string; code: string | null; name: string | null }>) {
    const code = (w.code ?? '').trim();
    whCode.set(w.id, code);
    whName.set(w.id, w.name ?? code);
  }

  type SoHeaderRow = {
    doc_no: string | null; debtor_code: string | null; debtor_name: string | null;
    company_id: number | null;
    phone: string | null; branding: string | null; status: string | null; delivery_state: string | null;
    agent: string | null; salesperson_id: string | null; salespersonId?: string | null; venue: string | null;
    customer_state: string | null; customer_country: string | null;
    customer_delivery_date: string | null; processing_date: string | null;
    so_date: string | null; address1: string | null; address2: string | null;
    postcode: string | null; building_type: string | null;
    local_total_sen: number | null; balance_sen: number | null;
    amend_date_from_customer: string | null; amended_delivery_date: string | null;
    amendDateFromCustomer?: string | null; amendedDeliveryDate?: string | null;
    amend_reason: string | null; amendReason?: string | null;
    possession_date: string | null; house_type: string | null;
    replacement_disposal: string | null; referral: string | null; ref: string | null; customer_so_no: string | null;
    possessionDate?: string | null; houseType?: string | null; replacementDisposal?: string | null;
    delivery_message_status: string | null; deliveryMessageStatus?: string | null;
    disposal_request: string | null; disposalRequest?: string | null;
    dp_remark: string | null; dpRemark?: string | null;
  };
  const { data: soRowsRaw, error: soErr } = await paginateAll<SoHeaderRow>((from, to) =>
    scopeToAllowedCompanies(
      sb.from('mfg_sales_orders')
        .select('doc_no, company_id, debtor_code, debtor_name, phone, branding, status, delivery_state, agent, salesperson_id, venue, customer_state, customer_country, customer_delivery_date, amend_date_from_customer, amended_delivery_date, amend_reason, processing_date, so_date, address1, address2, postcode, building_type, local_total_sen, balance_sen, possession_date, house_type, replacement_disposal, referral, ref, customer_so_no, delivery_message_status, disposal_request, dp_remark')
        .neq('status', 'DRAFT')
        .neq('status', 'CANCELLED')
        .order('customer_delivery_date', { ascending: true, nullsFirst: false }),
      c,
    ).range(from, to),
  );
  if (soErr) return c.json(readFailure('sales_orders', soErr), 500);
  const soRows = (soRowsRaw ?? []).filter(
    (r) => r.customer_delivery_date != null || r.processing_date != null,
  );
  const docNos = soRows.map((r) => String(r.doc_no ?? '')).filter(Boolean);

  if (docNos.length === 0) {
    return c.json({ orders: [], counts: emptyCounts(), regions: regionCfg.regions });
  }

  const liveBalanceByDoc = new Map<string, number>();
  {
    const { data: balRows, error: balErr } = await chunkIn<{ doc_no: string | null; balance_sen_live: number | null }>(docNos, (batch, from, to) =>
      sb.from('mfg_sales_orders_with_payment_totals')
        .select('doc_no, balance_sen_live')
        .in('doc_no', batch).order('doc_no').range(from, to),
    );
    noteDegradedRead('live_balance', balErr);
    for (const b of (balRows ?? [])) {
      if (b.doc_no != null && b.balance_sen_live != null) {
        liveBalanceByDoc.set(String(b.doc_no), Number(b.balance_sen_live));
      }
    }
  }

  const { data: itemRowsRaw, error: itemErr } = await chunkIn<{
    doc_no: string; item_group: string | null; item_code: string | null;
    stock_status: string | null; cancelled: boolean | null; warehouse_id: string | null;
    branding: string | null; created_at: string | null;
  }>(docNos, (batch, from, to) =>
    sb.from('mfg_sales_order_items')
      .select('doc_no, item_group, item_code, stock_status, cancelled, warehouse_id, branding, created_at')
      .in('doc_no', batch)
      .eq('cancelled', false)
      .order('doc_no')
      .order('line_no', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .range(from, to),
  );
  noteDegradedRead('so_lines', itemErr);
  const linesByDoc = new Map<string, ReadinessLine[]>();
  const warehousesByDoc = new Map<string, Set<string>>();
  const firstCat = new Map<string, string>();
  const firstBranding = new Map<string, string | null>();
  const firstItemCode = new Map<string, string | null>();
  const allCodes = new Set<string>();
  for (const it of itemRowsRaw) {
    const dn = it.doc_no;
    if (!dn) continue;
    const arr = linesByDoc.get(dn) ?? [];
    arr.push({ item_group: it.item_group, item_code: it.item_code, stock_status: (it.stock_status ?? 'PENDING') as ReadinessLine['stock_status'], cancelled: it.cancelled });
    linesByDoc.set(dn, arr);
    if (it.warehouse_id) {
      const ws = warehousesByDoc.get(dn) ?? new Set<string>();
      ws.add(it.warehouse_id);
      warehousesByDoc.set(dn, ws);
    }
    if (it.item_code) allCodes.add(it.item_code);
    if (!firstCat.has(dn)) {
      firstCat.set(dn, normCategory(it.item_group ?? ''));
      firstBranding.set(dn, it.branding ?? null);
      firstItemCode.set(dn, it.item_code ?? null);
    }
  }

  const productCategory = new Map<string, string>();
  const productBranding = new Map<string, string>();
  {
    const codeList = [...allCodes];
    for (let i = 0; i < codeList.length; i += 300) {
      const chunk = codeList.slice(i, i + 300);
      if (chunk.length === 0) continue;
      const { data: prodRows } = await paginateAll<{ code: string; category: string | null; branding: string | null }>((from, to) =>
        scopeToCompany(
          pgrestIn(sb.from('mfg_products')
            .select('code, category, branding'), 'code', chunk),
          c,
        ).range(from, to),
      );
      for (const p of (prodRows ?? [])) {
        if (p.category) productCategory.set(p.code, normCategory(p.category));
        if (p.branding && p.branding.trim()) productBranding.set(p.code, p.branding);
      }
    }
  }
  const resolveLineCat = (code: string | null, group: string): string =>
    (code ? productCategory.get(code) : undefined) ?? normCategory(group);
  attachLineCategories(linesByDoc.values(), productCategory);
  const MAIN_CATS = new Set(['SOFA', 'BEDFRAME', 'MATTRESS']);
  const repCat = new Map<string, string>();
  const repBranding = new Map<string, string | null>();
  const repCode = new Map<string, string | null>();
  for (const it of itemRowsRaw) {
    const dn = it.doc_no;
    if (!dn || repCat.has(dn)) continue;
    const cat = resolveLineCat(it.item_code, it.item_group ?? '');
    if (MAIN_CATS.has(cat)) {
      repCat.set(dn, cat);
      repBranding.set(dn, it.branding ?? null);
      repCode.set(dn, it.item_code ?? null);
    }
  }

  let deliveredByDoc: Map<string, number>;
  let remainingByDoc: Map<string, number>;
  try {
    ({ deliveredByDoc, remainingByDoc } = await boardDeliverableByDoc(sb, docNos));
  } catch (e) {
    return c.json(readFailure('delivered_sum', e), 500);
  }

  const { data: doRowsRaw, error: doErr } = await chunkIn<DeliveryOrderExecRow>(docNos, (batch, from, to) =>
    sb.from('delivery_orders')
      .select('id, do_number, so_doc_no, status, driver_id, delivery_state, customer_delivery_date, do_date, delivered_at, pod_r2_key, pod_lat, time_range, time_confirmed, arrival_at, departure_at, shipout_date, customer_delivered_date, eta_arriving_port, delivery_substatus, arrives_em_warehouse_date, em_delivery_status, consignment_no, vessel_voyage, etd_port_klang, bs_delivery_date, esb_remarks, bs_remarks, ctn, em_delivered_date')
      .in('so_doc_no', batch).order('id').range(from, to),
  );
  noteDegradedRead('do_headers', doErr);
  const doByDoc = new Map<string, Array<{ id: string; doNumber: string; status: string }>>();
  const doDriverById = new Map<string, string | null>();
  const doExecByDoc = new Map<string, DoExecOut>();
  const doIds: string[] = [];
  for (const d of doRowsRaw) {
    const st = (d.status ?? '').toUpperCase();
    if (st === 'DRAFT' || st === 'CANCELLED') continue;
    const dn = d.so_doc_no ?? '';
    if (!dn) continue;
    const arr = doByDoc.get(dn) ?? [];
    arr.push({ id: d.id, doNumber: d.do_number ?? '—', status: st });
    doByDoc.set(dn, arr);
    doIds.push(d.id);
    doDriverById.set(d.id, d.driverId ?? d.driver_id ?? null);
    doExecByDoc.set(dn, {
      time_range: d.timeRange ?? d.time_range ?? null,
      time_confirmed: d.timeConfirmed ?? d.time_confirmed ?? null,
      arrival_at: d.arrivalAt ?? d.arrival_at ?? null,
      departure_at: d.departureAt ?? d.departure_at ?? null,
      shipout_date: d.shipoutDate ?? d.shipout_date ?? null,
      customer_delivered_date: d.customerDeliveredDate ?? d.customer_delivered_date ?? null,
      eta_arriving_port: d.etaArrivingPort ?? d.eta_arriving_port ?? null,
      delivery_substatus: d.deliverySubstatus ?? d.delivery_substatus ?? null,
      arrives_em_warehouse_date: d.arrivesEmWarehouseDate ?? d.arrives_em_warehouse_date ?? null,
      em_delivery_status: d.emDeliveryStatus ?? d.em_delivery_status ?? null,
      consignment_no: d.consignmentNo ?? d.consignment_no ?? null,
      vessel_voyage: d.vesselVoyage ?? d.vessel_voyage ?? null,
      etd_port_klang: d.etdPortKlang ?? d.etd_port_klang ?? null,
      bs_delivery_date: d.bsDeliveryDate ?? d.bs_delivery_date ?? null,
      esb_remarks: d.esbRemarks ?? d.esb_remarks ?? null,
      bs_remarks: d.bsRemarks ?? d.bs_remarks ?? null,
      ctn: d.ctn ?? null,
      em_delivered_date: d.emDeliveredDate ?? d.em_delivered_date ?? null,
      do_date: d.doDate ?? d.do_date ?? null,
      delivered_at: d.deliveredAt ?? d.delivered_at ?? null,
      pod_r2_key: d.podR2Key ?? d.pod_r2_key ?? null,
      pod_lat: d.podLat ?? d.pod_lat ?? null,
      has_pod: (d.podR2Key ?? d.pod_r2_key) != null || (d.podLat ?? d.pod_lat) != null,
    });
  }

  const dpNoByDoc = new Map<string, string>();
  const tripByDoc = new Map<string, { id: string; trip_no: string | null; trip_date: string | null; stop_no: number | null; eta_offset_s: number | null }>();
  {
    const docByDoId = new Map<string, string>();
    for (const [dn, arr] of doByDoc) for (const d of arr) docByDoId.set(d.id, dn);

    type StopRow = { dp_no?: string | null; do_id?: string | null; trip_id?: string | null; tripId?: string | null; stop_no?: number | null; stopNo?: number | null; eta_offset_s?: number | null; etaOffsetS?: number | null; created_at?: string | null; createdAt?: string | null };
    const tripStatusById = new Map<string, unknown>();
    const stopCreated = (s: StopRow) => (s.createdAt ?? s.created_at ?? null) as string | null;
    const stopTrip = (s: StopRow) => (s.tripId ?? s.trip_id ?? null) as string | null;
    const take = (rows: StopRow[] | null | undefined) => {
      const chosen = pickStopPerKey(rows ?? [], (s) => s.do_id ?? null, (s) => tripStatusById.get(String(stopTrip(s))), stopCreated);
      for (const [doId, s] of chosen) {
        const no = s.dp_no;
        if (!no) continue;
        const dn = docByDoId.get(doId) ?? null;
        if (dn) dpNoByDoc.set(dn, no);
      }
    };
    try {
      if (doIds.length) {
        const { data: stopRows } = await chunkIn<StopRow>(doIds, (batch, from, to) => sb.from('trip_stops')
          .select('dp_no, do_id, trip_id, stop_no, eta_offset_s, created_at').in('do_id', batch)
          .order('do_id').range(from, to));

        const tripIds = [...new Set(stopRows
          .map((s) => (s.tripId ?? s.trip_id) as string | null)
          .filter((x): x is string => !!x))];
        if (tripIds.length) {
          const { data: tripRowsRaw } = await chunkIn<Record<string, unknown>>(tripIds, (batch, from, to) => sb.from('trips')
            .select('id, trip_no, trip_date, status').in('id', batch).order('id').range(from, to));
          const liveTripById = new Map<string, { id: string; trip_no: string | null; trip_date: string | null }>();
          for (const t of tripRowsRaw as Array<{
            id: string; trip_no?: string | null; tripNo?: string | null;
            trip_date?: string | null; tripDate?: string | null; status?: string | null;
          }>) {
            tripStatusById.set(String(t.id), t.status);
            if (String(t.status ?? '').toUpperCase() === 'CANCELLED') continue;
            liveTripById.set(String(t.id), {
              id: String(t.id),
              trip_no: (t.tripNo ?? t.trip_no ?? null) as string | null,
              trip_date: (t.tripDate ?? t.trip_date ?? null) as string | null,
            });
          }
          const chosen = pickStopPerKey(stopRows.filter((s) => liveTripById.has(String(stopTrip(s)))), (s) => s.do_id ?? null, (s) => tripStatusById.get(String(stopTrip(s))), stopCreated);
          for (const [doId, s] of chosen) {
            const tripId = stopTrip(s);
            const trip = tripId ? liveTripById.get(tripId) : undefined;
            const dn = docByDoId.get(doId) ?? null;
            if (dn && trip) tripByDoc.set(dn, {
              ...trip,
              stop_no: (s.stopNo ?? s.stop_no ?? null) as number | null,
              eta_offset_s: (s.etaOffsetS ?? s.eta_offset_s ?? null) as number | null,
            });
          }
        }
        take(stopRows.filter((s) => s.dp_no != null));
      }
    } catch { /* leave the maps empty — rows render dp_no / trip null */ }
  }

  type CrewOut = {
    driver: string | null; helper: string | null; lorry: string | null;
    driver_1_name: string | null; driver_1_ic: string | null; driver_1_contact: string | null;
    driver_2_name: string | null;
    helper_1_name: string | null; helper_2_name: string | null;
    lorry_plate: string | null;
  };
  const crewByDo = new Map<string, CrewOut>();
  const crewIdsByDo = new Map<string, { driverIds: string[]; helperIds: string[] }>();
  if (doIds.length > 0) {
    const { data: crewRows } = await chunkIn<{
      do_id: string;
      driver_1_id: string | null; driver_2_id: string | null;
      helper_1_id: string | null; helper_2_id: string | null;
      driver_1_name: string | null; driver_1_ic: string | null; driver_1_contact: string | null;
      driver_2_name: string | null;
      helper_1_name: string | null; helper_2_name: string | null; lorry_plate: string | null;
      driver1Id?: string | null; driver2Id?: string | null; helper1Id?: string | null; helper2Id?: string | null;
    }>(doIds, (batch, from, to) =>
      sb.from('delivery_order_crew')
        .select('do_id, driver_1_id, driver_2_id, helper_1_id, helper_2_id, driver_1_name, driver_1_ic, driver_1_contact, driver_2_name, helper_1_name, helper_2_name, lorry_plate')
        .in('do_id', batch).order('do_id').range(from, to),
    );
    for (const cr of crewRows) {
      crewIdsByDo.set(cr.do_id, {
        driverIds: [cr.driver1Id ?? cr.driver_1_id, cr.driver2Id ?? cr.driver_2_id].filter((x): x is string => !!x),
        helperIds: [cr.helper1Id ?? cr.helper_1_id, cr.helper2Id ?? cr.helper_2_id].filter((x): x is string => !!x),
      });
      crewByDo.set(cr.do_id, {
        driver: [cr.driver_1_name, cr.driver_2_name].filter(Boolean).join(' / ') || null,
        helper: [cr.helper_1_name, cr.helper_2_name].filter(Boolean).join(' / ') || null,
        lorry: cr.lorry_plate ?? null,
        driver_1_name: cr.driver_1_name ?? null,
        driver_1_ic: cr.driver_1_ic ?? null,
        driver_1_contact: cr.driver_1_contact ?? null,
        driver_2_name: cr.driver_2_name ?? null,
        helper_1_name: cr.helper_1_name ?? null,
        helper_2_name: cr.helper_2_name ?? null,
        lorry_plate: cr.lorry_plate ?? null,
      });
    }
  }

  const codeMap = companyCodeMap(c);
  const poLockedDocs = await soPoLockedMany(sb, docNos);
  const orders = soRows.map((r) => {
    const docNo = String(r.doc_no ?? '');
    const hasRep = repCat.has(docNo);
    const fCat = (hasRep ? repCat.get(docNo) : firstCat.get(docNo)) ?? null;
    let fBranding = (hasRep ? repBranding.get(docNo) : firstBranding.get(docNo)) ?? null;
    if (fCat === 'MATTRESS' && (!fBranding || !fBranding.trim())) {
      const code = hasRep ? repCode.get(docNo) : firstItemCode.get(docNo);
      fBranding = (code && productBranding.get(code)) || fBranding;
    }
    const branding = deriveBranding(fCat, fBranding, codeMap.get(Number(r.company_id)) ?? null);
    const readiness = summariseReadiness(linesByDoc.get(docNo) ?? []);
    const delivered = deliveredByDoc.get(docNo) ?? 0;
    const remaining = remainingByDoc.get(docNo) ?? 0;
    const status = String(r.status ?? '').toUpperCase();
    const customerDD = r.customer_delivery_date ?? null;
    const procDate = r.processing_date ?? null;
    const amendDateFromCustomer = r.amendDateFromCustomer ?? r.amend_date_from_customer ?? null;
    const amendedDD = r.amendedDeliveryDate ?? r.amended_delivery_date ?? null;
    const effectiveDD = effectiveSoDelivery(r);

    const readyToShip = readiness.isShipReady;

    const stored = r.delivery_state ?? null;
    const state: DeliveryState = derivePlanningState({
      storedOverride: stored, status, readiness, delivered, remaining, effectiveDD, today,
    });

    const stateRegions = stateToRegionsFromConfig(regionCfg, r.customer_state, r.customer_country);
    const primaryRegion = stateRegions[0] ?? FALLBACK_DEFAULT_REGION;
    const regionSet = new Set<Region>(stateRegions);

    const dos = doByDoc.get(docNo) ?? [];
    const crew = dos.length > 0 ? (crewByDo.get(dos[dos.length - 1]!.id) ?? null) : null;
    const warehouseIds = [...(warehousesByDoc.get(docNo) ?? new Set<string>())];
    const primaryWh = warehouseIds[0] ?? null;

    return {
      row_type: 'so' as 'so' | 'assr' | 'dp' | 'project',
      ref: null as string | null,
      so_ref: ((r.ref as string | null) || (r.customer_so_no as string | null)) ?? null,
      job_kind: null as 'customer_pickup' | 'delivery' | 'inspection' | null,
      dp_job_type: null as string | null,
      dp_no: dpNoByDoc.get(docNo) ?? null,
      assr_id: null as number | null,
      so_doc_no: docNo,
      debtor_code: r.debtor_code ?? null,
      debtor_name: r.debtor_name ?? null,
      phone: r.phone ?? null,
      agent: r.agent ?? null, salesperson_id: r.salespersonId ?? r.salesperson_id ?? null, venue: r.venue ?? null,
      branding: branding as string | null,
      status,
      delivery_state: state,
      delivery_state_override: stored && (DELIVERY_STATES as string[]).includes(stored) ? stored : null,
      balance_sen: liveBalanceByDoc.get(docNo) ?? Number(r.local_total_sen ?? 0),
      balance_sen_live: liveBalanceByDoc.has(docNo) ? liveBalanceByDoc.get(docNo)! : null,
      local_total_sen: Number(r.local_total_sen ?? 0),
      /* AR-005 delivery-release gate (docs/agents/operating-spec.md §7.10 —
         "provides payment gate to Fulfilment and Delivery"). ADVISORY + read-only:
         it reports RELEASE / RELEASE_WITH_COLLECTION (what POD must collect) / HOLD
         from the balance already computed above; it does NOT block the board or the
         DO path (that stays owner-gated). Default policy has a zero pre-dispatch
         floor, so a normal outstanding balance surfaces as a collection amount, not
         a hold. Live balance = GREEN; only the base-table fallback = AMBER. */
      release_gate: (() => {
        const total = Number(r.local_total_sen ?? 0);
        const live = liveBalanceByDoc.has(docNo) ? liveBalanceByDoc.get(docNo)! : null;
        const bal = live != null ? live : total;
        const g = computeReleaseGate({
          totalSen: total,
          paidSen: Math.max(0, total - bal),
          dataQuality: live != null ? 'GREEN' : 'AMBER',
        });
        return {
          decision: g.decision,
          remaining_sen: g.remainingSen,
          collect_on_delivery_sen: g.collectOnDeliverySen,
          reason: g.reason,
        };
      })(),
      so_date: r.so_date ?? null,
      customer_delivery_date: customerDD,
      amend_date_from_customer: amendDateFromCustomer,
      amended_delivery_date: amendedDD,
      amend_reason: r.amendReason ?? r.amend_reason ?? null,
      effective_delivery_date: effectiveDD,
      processing_date: procDate,
      po_locked: poLockedDocs.has(docNo),
      days_left: daysBetween(today, effectiveDD),
      address: [r.address1, r.address2].filter(Boolean).join(', ') || null,
      postcode: r.postcode ?? null,
      building_type: r.building_type ?? null,
      possession_date: r.possessionDate ?? r.possession_date ?? null,
      house_type: r.houseType ?? r.house_type ?? null,
      replacement_disposal: r.replacementDisposal ?? r.replacement_disposal ?? null,
      referral: r.referral ?? null,
      delivery_message_status: r.deliveryMessageStatus ?? r.delivery_message_status ?? null,
      disposal_request: r.disposalRequest ?? r.disposal_request ?? null,
      dp_remark: r.dpRemark ?? r.dp_remark ?? null,
      time_range: doExecByDoc.get(docNo)?.time_range ?? null,
      time_confirmed: doExecByDoc.get(docNo)?.time_confirmed ?? null,
      arrival_at: doExecByDoc.get(docNo)?.arrival_at ?? null,
      departure_at: doExecByDoc.get(docNo)?.departure_at ?? null,
      shipout_date: doExecByDoc.get(docNo)?.shipout_date ?? null,
      customer_delivered_date: doExecByDoc.get(docNo)?.customer_delivered_date ?? null,
      eta_arriving_port: doExecByDoc.get(docNo)?.eta_arriving_port ?? null,
      delivery_substatus: doExecByDoc.get(docNo)?.delivery_substatus ?? null,
      arrives_em_warehouse_date: doExecByDoc.get(docNo)?.arrives_em_warehouse_date ?? null,
      em_delivery_status: doExecByDoc.get(docNo)?.em_delivery_status ?? null,
      consignment_no: doExecByDoc.get(docNo)?.consignment_no ?? null,
      vessel_voyage: doExecByDoc.get(docNo)?.vessel_voyage ?? null,
      etd_port_klang: doExecByDoc.get(docNo)?.etd_port_klang ?? null,
      bs_delivery_date: doExecByDoc.get(docNo)?.bs_delivery_date ?? null,
      esb_remarks: doExecByDoc.get(docNo)?.esb_remarks ?? null,
      bs_remarks: doExecByDoc.get(docNo)?.bs_remarks ?? null,
      ctn: doExecByDoc.get(docNo)?.ctn ?? null,
      em_delivered_date: doExecByDoc.get(docNo)?.em_delivered_date ?? null,
      do_date: doExecByDoc.get(docNo)?.do_date ?? null,
      delivered_at: doExecByDoc.get(docNo)?.delivered_at ?? null,
      pod_r2_key: doExecByDoc.get(docNo)?.pod_r2_key ?? null,
      pod_lat: doExecByDoc.get(docNo)?.pod_lat ?? null,
      has_pod: doExecByDoc.get(docNo)?.has_pod ?? false,
      ...readinessRowFields(readiness),
      company_code: codeMap.get(Number(r.company_id)) ?? null,
      region: primaryRegion,
      regions: [...regionSet],
      warehouse_id: primaryWh as string | null,
      warehouse_code: primaryWh ? (whCode.get(primaryWh) ?? null) : null,
      warehouse_name: primaryWh ? (whName.get(primaryWh) ?? null) : null,
      customer_state: r.customer_state ?? null,
      delivered_qty: delivered,
      remaining_qty: remaining,
      crew,
      delivery_orders: dos.map((d) => ({ id: d.id, do_number: d.doNumber, status: d.status })),
      trip_id: tripByDoc.get(docNo)?.id ?? null,
      trip_no: tripByDoc.get(docNo)?.trip_no ?? null,
      trip_date: tripByDoc.get(docNo)?.trip_date ?? null,
      trip_stop_no: tripByDoc.get(docNo)?.stop_no ?? null,
      trip_eta_offset_s: tripByDoc.get(docNo)?.eta_offset_s ?? null,
      arrangement_stage: deriveArrangementStage({
        deliveryState: state,
        dateConfirmed: amendedDD != null,
        onActiveTrip: tripByDoc.has(docNo),
      }),
    };
  });

  type BoardRow = (typeof orders)[number];
  const assrOrders: BoardRow[] = [];
  try {
    const assrRows = await c.env.DB.prepare(assrBoardUnionSql(c)).all<{
      id: number | null; assr_no: string | null; company_id: number | null; status: string | null;
      customer_name: string | null; phone: string | null; location: string | null;
      customer_pickup_at: string | null; inspection_visit_at: string | null;
      inspection_by: string | null; do_date: string | null;
      addr1: string | null; addr2: string | null; addr3: string | null; addr4: string | null;
    }>();

    for (const a of (assrRows.results ?? [])) {
      const assrNo = String(a.assr_no ?? '').trim();
      if (!assrNo) continue;
      const stateRegions = stateToRegionsFromConfig(regionCfg, a.location, null);
      const primaryRegion = stateRegions[0] ?? FALLBACK_DEFAULT_REGION;
      const regionSet = new Set<Region>(stateRegions);
      const address = [a.addr1, a.addr2, a.addr3, a.addr4].filter(Boolean).join(', ') || null;

      const legs: Array<{ jobKind: 'customer_pickup' | 'delivery' | 'inspection'; date: string }> = [];
      if (a.customer_pickup_at) legs.push({ jobKind: 'customer_pickup', date: a.customer_pickup_at });
      if (a.inspection_visit_at && a.inspection_by === 'own') legs.push({ jobKind: 'inspection', date: a.inspection_visit_at });
      if (a.do_date)            legs.push({ jobKind: 'delivery',        date: a.do_date });

      for (const leg of legs) {
        const rowKey = `${assrNo}#${leg.jobKind}`;
        assrOrders.push({
          row_type: 'assr',
          ref: assrNo, so_ref: null,
          job_kind: leg.jobKind,
          dp_job_type: null,
          dp_no: null,
          assr_id: a.id != null ? Number(a.id) : null,
          so_doc_no: rowKey,
          debtor_code: null,
          debtor_name: a.customer_name ?? null,
          phone: a.phone ?? null, agent: null, salesperson_id: null, venue: null,
          branding: null,
          status: a.status ?? '',
          delivery_state: 'PENDING_DELIVERY',
          delivery_state_override: null,
          balance_sen: 0,
          balance_sen_live: null,
          local_total_sen: 0,
          release_gate: (() => {
            const g = computeReleaseGate({ totalSen: 0, paidSen: 0 });
            return {
              decision: g.decision,
              remaining_sen: g.remainingSen,
              collect_on_delivery_sen: g.collectOnDeliverySen,
              reason: 'service case — no order balance',
            };
          })(),
          so_date: null,
          customer_delivery_date: leg.date,
          amend_date_from_customer: null,
          amended_delivery_date: leg.date,
          amend_reason: null,
          effective_delivery_date: leg.date,
          processing_date: leg.date,
          po_locked: false,
          days_left: daysBetween(today, leg.date),
          address,
          postcode: null,
          building_type: null,
          possession_date: null,
          house_type: null,
          replacement_disposal: null,
          referral: null,
          delivery_message_status: null,
          disposal_request: null,
          dp_remark: null,
          time_range: null,
          time_confirmed: null,
          arrival_at: null,
          departure_at: null,
          shipout_date: null,
          customer_delivered_date: null,
          eta_arriving_port: null,
          delivery_substatus: null,
          arrives_em_warehouse_date: null,
          em_delivery_status: null, consignment_no: null, vessel_voyage: null,
          etd_port_klang: null, bs_delivery_date: null, esb_remarks: null,
          bs_remarks: null, ctn: null, em_delivered_date: null,
          do_date: leg.jobKind === 'delivery' ? leg.date : null,
          delivered_at: null, pod_r2_key: null, pod_lat: null, has_pod: false,
          ...NO_STOCK_ROW,
          company_code: a.company_id != null ? (codeMap.get(Number(a.company_id)) ?? null) : null,
          region: primaryRegion,
          regions: [...regionSet],
          warehouse_id: null,
          warehouse_code: null,
          warehouse_name: null,
          customer_state: a.location ?? null,
          delivered_qty: 0,
          remaining_qty: 0,
          crew: null,
          delivery_orders: [],
          trip_id: null,
          trip_no: null,
          trip_date: null,
          trip_stop_no: null,
          trip_eta_offset_s: null,
          arrangement_stage: null,
        });
      }
    }
  } catch (e) {
    console.warn(`[delivery-planning] ASSR union skipped: ${String((e as Error).message).slice(0, 120)}`);
  }

  try {
    const assrCaseIds = [...new Set(assrOrders.map((o) => o.assr_id).filter((x): x is number => x != null))];
    if (assrCaseIds.length) {
      const { data: stops } = await chunkIn<{ assr_case_id: number; stop_type: string; trip_id: string; created_at?: string | null }, number>(assrCaseIds, (batch, from, to) => sb.from('trip_stops')
        .select('assr_case_id, stop_type, trip_id, created_at').in('assr_case_id', batch).order('assr_case_id').range(from, to));
      if (stops.length) {
        const tripIds = [...new Set(stops.map((s) => s.trip_id).filter(Boolean))];
        const { data: trips } = await chunkIn<{ id: string; driver_id: string | null; lorry_id: string | null }>(tripIds,
          (batch, from, to) => sb.from('trips').select('id, driver_id, lorry_id, status').in('id', batch).order('id').range(from, to));
        const tripById = new Map(trips.map((t) => [String(t.id), t]));
        const driverIds = [...new Set(trips.map((t) => t.driver_id).filter((x): x is string => !!x))];
        const lorryIds = [...new Set(trips.map((t) => t.lorry_id).filter((x): x is string => !!x))];
        const { data: drvRaw } = driverIds.length ? await sb.from('drivers').select('id, name').in('id', driverIds) : { data: [] };
        const { data: lryRaw } = lorryIds.length ? await sb.from('lorries').select('id, plate').in('id', lorryIds) : { data: [] };
        const driverName = new Map(((drvRaw ?? []) as Array<{ id: string; name: string | null }>).map((d) => [String(d.id), d.name]));
        const lorryPlate = new Map(((lryRaw ?? []) as Array<{ id: string; plate: string | null }>).map((l) => [String(l.id), l.plate]));
        const stopByKey = new Map<string, { driver: string | null; lorry: string | null }>();
        const chosenLegStops = pickStopPerKey(stops, (s) => `${s.assr_case_id}#${s.stop_type}`, (s) => (tripById.get(String(s.trip_id)) as { status?: string | null } | undefined)?.status, (s) => s.created_at ?? null);
        for (const s of chosenLegStops.values()) {
          const t = tripById.get(String(s.trip_id));
          stopByKey.set(`${s.assr_case_id}#${s.stop_type}`, {
            driver: t?.driver_id ? (driverName.get(String(t.driver_id)) ?? null) : null,
            lorry: t?.lorry_id ? (lorryPlate.get(String(t.lorry_id)) ?? null) : null,
          });
        }
        for (const o of assrOrders) {
          const st = o.job_kind === 'customer_pickup' ? 'PICKUP' : o.job_kind === 'inspection' ? 'INSPECTION' : 'DELIVERY';
          const hit = stopByKey.get(`${o.assr_id}#${st}`);
          if (hit && (hit.driver || hit.lorry)) {
            o.crew = {
              driver: hit.driver, helper: null, lorry: hit.lorry,
              driver_1_name: hit.driver, driver_1_ic: null, driver_1_contact: null,
              driver_2_name: null, helper_1_name: null, helper_2_name: null,
              lorry_plate: hit.lorry,
            };
          }
        }
      }
    }
  } catch (e) {
    console.warn(`[delivery-planning] ASSR crew echo skipped: ${String((e as Error).message).slice(0, 120)}`);
  }

  const dpBoardRows: BoardRow[] = [];
  const dpTripIdByKey = new Map<string, string | null>();
  try {
    let dpQuery = sb.from('dp_orders')
      .select('id, dp_no, job_type, party_name, contact_phone, address1, address2, address3, address4, city, postcode, state, requested_date, status, trip_id')
      .is('so_doc_no', null).is('assr_case_id', null).is('do_id', null)
      .not('status', 'in', '("DELIVERED","CANCELLED")')
      .limit(1000);
    dpQuery = scopeToAllowedCompanies(dpQuery, c);
    const dpRes = await dpQuery;
    for (const d of (dpRes.data ?? []) as Array<Record<string, unknown>>) {
      const dpState = (d.state as string | null) ?? null;
      const stateRegions = stateToRegionsFromConfig(regionCfg, dpState, null);
      const primaryRegion = stateRegions[0] ?? FALLBACK_DEFAULT_REGION;
      const regionSet = new Set<Region>(stateRegions);
      const date = (d.requested_date as string | null) ?? null;
      const address = [d.address1, d.address2, d.address3, d.address4, d.city, d.postcode, d.state]
        .filter(Boolean).join(', ') || null;
      const scheduled = String(d.status ?? '') === 'SCHEDULED';
      dpTripIdByKey.set(`DP:${String(d.id)}`, ((d.trip_id ?? (d as { tripId?: string | null }).tripId) as string | null) ?? null);
      dpBoardRows.push({
        row_type: 'dp',
        ref: (d.dp_no as string | null) ?? null, so_ref: null,
        job_kind: null,
        dp_job_type: (d.job_type as string | null) ?? null,
        dp_no: (d.dp_no as string | null) ?? null,
        assr_id: null,
        so_doc_no: `DP:${String(d.id)}`,
        debtor_code: null,
        debtor_name: (d.party_name as string | null) ?? null,
        phone: (d.contact_phone as string | null) ?? null, agent: null, salesperson_id: null, venue: null,
        branding: null,
        status: String(d.status ?? ''),
        delivery_state: scheduled ? 'PENDING_DELIVERY' : 'PENDING_SCHEDULE',
        delivery_state_override: null,
        balance_sen: 0,
        balance_sen_live: null,
        local_total_sen: 0,
        release_gate: (() => {
          const g = computeReleaseGate({ totalSen: 0, paidSen: 0 });
          return { decision: g.decision, remaining_sen: g.remainingSen, collect_on_delivery_sen: g.collectOnDeliverySen, reason: 'DP job — no order balance' };
        })(),
        so_date: null,
        customer_delivery_date: date,
        amend_date_from_customer: null,
        amended_delivery_date: date,
        amend_reason: null,
        effective_delivery_date: date,
        processing_date: date,
        po_locked: false,
        days_left: date ? daysBetween(today, date) : null,
        address,
        postcode: (d.postcode as string | null) ?? null,
        building_type: null,
        possession_date: null,
        house_type: null,
        replacement_disposal: null,
        referral: null,
        delivery_message_status: null,
        disposal_request: null,
        dp_remark: null,
        time_range: null,
        time_confirmed: null,
        arrival_at: null,
        departure_at: null,
        shipout_date: null,
        customer_delivered_date: null,
        eta_arriving_port: null,
        delivery_substatus: null,
        arrives_em_warehouse_date: null,
        em_delivery_status: null, consignment_no: null, vessel_voyage: null,
        etd_port_klang: null, bs_delivery_date: null, esb_remarks: null,
        bs_remarks: null, ctn: null, em_delivered_date: null,
        do_date: null,
        delivered_at: null, pod_r2_key: null, pod_lat: null, has_pod: false,
        ...NO_STOCK_ROW,
        company_code: null,
        region: primaryRegion,
        regions: [...regionSet],
        warehouse_id: null,
        warehouse_code: null,
        warehouse_name: null,
        customer_state: dpState,
        delivered_qty: 0,
        remaining_qty: 0,
        crew: null,
        delivery_orders: [],
        trip_id: ((d.trip_id ?? (d as { tripId?: string | null }).tripId) as string | null) ?? null,
        trip_no: null,
        trip_date: null,
        trip_stop_no: null,
        trip_eta_offset_s: null,
        arrangement_stage: deriveArrangementStage({
          deliveryState: scheduled ? 'PENDING_DELIVERY' : 'PENDING_SCHEDULE',
          dateConfirmed: date != null,
          onActiveTrip: false,
        }),
      });
    }
  } catch (e) {
    console.warn(`[delivery-planning] DP-order union skipped: ${String((e as Error).message).slice(0, 120)}`);
  }
  await echoTripCrew(sb, dpBoardRows).catch((e: Error) => console.warn(`[delivery-planning] DP crew echo skipped: ${e.message.slice(0, 120)}`));

  const projectOrders: BoardRow[] = [];
  try {
    const projRows = await c.env.DB.prepare(
      `SELECT p.id AS id, p.code AS code, p.name AS name,
              p.venue AS venue, p.venue_address AS venue_address, p.state AS state,
              p.setup_start_at     AS setup_start_at,
              p.dismantle_start_at AS dismantle_start_at,
              sd.name  AS setup_driver_name,     sl.plate AS setup_lorry_plate,
              dd.name  AS dismantle_driver_name, dl.plate AS dismantle_lorry_plate
         FROM projects p
         LEFT JOIN users   sd ON sd.id = p.setup_driver_user_id
         LEFT JOIN lorries sl ON sl.id = p.setup_lorry_id
         LEFT JOIN users   dd ON dd.id = p.dismantle_driver_user_id
         LEFT JOIN lorries dl ON dl.id = p.dismantle_lorry_id
        WHERE p.archived_at IS NULL
          AND (p.setup_start_at IS NOT NULL OR p.dismantle_start_at IS NOT NULL)`,
    ).all<{
      id: number | null; code: string | null; name: string | null;
      venue: string | null; venue_address: string | null; state: string | null;
      setup_start_at: string | null; dismantle_start_at: string | null;
      setup_driver_name: string | null; setup_lorry_plate: string | null;
      dismantle_driver_name: string | null; dismantle_lorry_plate: string | null;
    }>();

    for (const p of (projRows.results ?? [])) {
      const stateRegions = stateToRegionsFromConfig(regionCfg, p.state, null);
      const primaryRegion = stateRegions[0] ?? FALLBACK_DEFAULT_REGION;
      const regionSet = new Set<Region>(stateRegions);
      const address = p.venue_address ?? p.venue ?? null;
      const partyName = p.venue ?? p.name ?? null;

      const legs: Array<{ jobType: 'SETUP' | 'DISMANTLE'; date: string; driver: string | null; lorry: string | null }> = [];
      if (p.setup_start_at)     legs.push({ jobType: 'SETUP',     date: String(p.setup_start_at).slice(0, 10),     driver: p.setup_driver_name,     lorry: p.setup_lorry_plate });
      if (p.dismantle_start_at) legs.push({ jobType: 'DISMANTLE', date: String(p.dismantle_start_at).slice(0, 10), driver: p.dismantle_driver_name, lorry: p.dismantle_lorry_plate });

      for (const leg of legs) {
        const rowKey = `PRJ:${String(p.id)}#${leg.jobType}`;
        projectOrders.push({
          row_type: 'project',
          ref: p.code ?? null, so_ref: null,
          job_kind: null,
          dp_job_type: leg.jobType,
          dp_no: null,
          assr_id: null,
          so_doc_no: rowKey,
          debtor_code: null,
          debtor_name: partyName,
          phone: null, agent: null, salesperson_id: null, venue: p.venue ?? null,
          branding: null,
          status: 'PROJECT',
          delivery_state: 'PENDING_DELIVERY',
          delivery_state_override: null,
          balance_sen: 0,
          balance_sen_live: null,
          local_total_sen: 0,
          release_gate: (() => {
            const g = computeReleaseGate({ totalSen: 0, paidSen: 0 });
            return { decision: g.decision, remaining_sen: g.remainingSen, collect_on_delivery_sen: g.collectOnDeliverySen, reason: 'PMS project — no order balance' };
          })(),
          so_date: null,
          customer_delivery_date: leg.date,
          amend_date_from_customer: null,
          amended_delivery_date: leg.date,
          amend_reason: null,
          effective_delivery_date: leg.date,
          processing_date: leg.date,
          po_locked: false,
          days_left: daysBetween(today, leg.date),
          address,
          postcode: null,
          building_type: null,
          possession_date: null,
          house_type: null,
          replacement_disposal: null,
          referral: null,
          delivery_message_status: null,
          disposal_request: null,
          dp_remark: null,
          time_range: null,
          time_confirmed: null,
          arrival_at: null,
          departure_at: null,
          shipout_date: null,
          customer_delivered_date: null,
          eta_arriving_port: null,
          delivery_substatus: null,
          arrives_em_warehouse_date: null,
          em_delivery_status: null, consignment_no: null, vessel_voyage: null,
          etd_port_klang: null, bs_delivery_date: null, esb_remarks: null,
          bs_remarks: null, ctn: null, em_delivered_date: null,
          do_date: null,
          delivered_at: null, pod_r2_key: null, pod_lat: null, has_pod: false,
          ...NO_STOCK_ROW,
          company_code: null,
          region: primaryRegion,
          regions: [...regionSet],
          warehouse_id: null,
          warehouse_code: null,
          warehouse_name: null,
          customer_state: p.state ?? null,
          delivered_qty: 0,
          remaining_qty: 0,
          crew: (leg.driver || leg.lorry) ? {
            driver: leg.driver, helper: null, lorry: leg.lorry,
            driver_1_name: leg.driver, driver_1_ic: null, driver_1_contact: null,
            driver_2_name: null, helper_1_name: null, helper_2_name: null,
            lorry_plate: leg.lorry,
          } : null,
          delivery_orders: [],
          trip_id: null,
          trip_no: null,
          trip_date: null,
          trip_stop_no: null,
          trip_eta_offset_s: null,
          arrangement_stage: null,
        });
      }
    }
  } catch (e) {
    console.warn(`[delivery-planning] project union skipped: ${String((e as Error).message).slice(0, 120)}`);
  }

  const poNosByDoc = await planningPoNosByDoc(sb, soRows);
  const allOrders = [...orders.map((o) => ({ ...o, po_nos: poNosByDoc.get(o.so_doc_no) ?? [] })), ...assrOrders, ...dpBoardRows, ...projectOrders];

  const scopedBase = new Set(await applyDeliveryRowScope(sb, scope, allOrders, {
    doByDoc, doDriverById, crewIdsByDo, dpTripIdByKey,
  }));
  const ownExtra = scope.mode === 'all' ? null
    : await ownServiceAndProjectRowKeys(sb, c.env, scope, Number(c.get('houzsUser')?.id), allOrders);
  const scopedOrders = allOrders.filter((o) => scopedBase.has(o) || !!ownExtra?.has(o.so_doc_no));

  const regionFiltered = scopedOrders.filter((o) => matchesRegion(o, regionParam, regionCfg.validCodes));
  const counts = emptyCounts();
  for (const o of regionFiltered) counts[o.delivery_state] += 1;
  counts.ALL = regionFiltered.length;

  const stateFiltered = stateParam === 'ALL'
    ? regionFiltered
    : regionFiltered.filter((o) => o.delivery_state === stateParam);

  return c.json({ orders: stateFiltered, counts, regions: regionCfg.regions });
};
deliveryPlanning.get('/', deliveryPlanningBoardHandler);

/* ──────────────────────────────────────────────────────────────────────────
   GET /delivery-planning/geo?date=YYYY-MM-DD&region=<ALL|code>

   The Option B side-map read (owner decision 2026-08-08): ONE point per SO
   whose EFFECTIVE delivery date (amended ?? customer — the same rule the board
   derives days_left from) falls on the picked day. Company-scoped to the
   caller's ALLOWED companies (the shared queue reads both — WIDEN, never
   isolate, same as /:docNo/lines) and region-filtered EXACTLY like the board
   (same loadRegionConfig classification + matchesRegion). Per-assignee row
   scope applies like everywhere else on this router: a self-scoped Driver /
   Helper gets only their own day-pins (the board's latest-DO assignment rule).

   lat/lng resolve through the EXISTING scm.geocode_cache (mig 0197):
   ONE BATCHED cache read first, then AT MOST one Google call per never-seen
   address (geocodeAddressCached writes it back, so a given address geocodes
   once EVER — the /trips/day cost pattern, never a per-request storm; with no
   GOOGLE_MAPS_API_KEY nothing bills and only cached addresses pin). An address
   that cannot be located is returned in `ungeocoded` with a reason — never
   silently dropped. The depot is the day's majority line-warehouse, geocoded
   the same way; `depotReason` says why when it is null.

   READ-ONLY, no polling — the frontend fetches once per (date, region) with
   react-query staleTime like its siblings.

   MUST stay registered BEFORE '/:docNo/lines' — 'geo' would otherwise parse
   as a docNo (the same ordering rule /trips/day documents).
   ─────────────────────────────────────────────────────────────────────────*/
deliveryPlanning.get('/geo', async (c) => {
  const sb = c.get('supabase');
  const date = (c.req.query('date') ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return c.json({ error: 'invalid_date', reason: 'date=YYYY-MM-DD is required' }, 400);
  }
  const regionParam = (c.req.query('region') ?? 'ALL').trim().toUpperCase();
  const configured = !!c.env.GOOGLE_MAPS_API_KEY;

  const regionCfg = await loadRegionConfig(sb);

  type GeoSoRow = {
    doc_no: string | null; docNo?: string | null;
    debtor_name: string | null; debtorName?: string | null;
    customer_state: string | null; customerState?: string | null;
    customer_country: string | null; customerCountry?: string | null;
    address1: string | null; address2: string | null;
    postcode: string | null;
    local_total_sen: number | null; localTotalSen?: number | null;
  };
  const { data: soRowsRaw, error: soErr } = await paginateAll<GeoSoRow>((from, to) =>
    scopeToAllowedCompanies(
      sb.from('mfg_sales_orders')
        .select('doc_no, debtor_name, customer_state, customer_country, address1, address2, postcode, local_total_sen')
        .neq('status', 'DRAFT')
        .neq('status', 'CANCELLED')
        .or(`amended_delivery_date.eq.${date},and(amended_delivery_date.is.null,customer_delivery_date.eq.${date})`)
        .order('doc_no'),
      c,
    ).range(from, to),
  );
  if (soErr) return c.json({ error: 'load_failed', reason: soErr.message }, 500);

  const regionsByDoc = new Map<string, Region[]>();
  const dayRows = (soRowsRaw ?? []).filter((r) => {
    const dn = String(r.docNo ?? r.doc_no ?? '');
    if (!dn) return false;
    const regions = stateToRegionsFromConfig(
      regionCfg,
      r.customerState ?? r.customer_state ?? null,
      r.customerCountry ?? r.customer_country ?? null,
    );
    regionsByDoc.set(dn, regions);
    return matchesRegion({ regions }, regionParam, regionCfg.validCodes);
  });
  let docNos = dayRows.map((r) => String(r.docNo ?? r.doc_no ?? '')).filter(Boolean);

  const scope = await resolveDeliveryScope(sb, c.get('houzsUser'));
  if (scope.mode !== 'all' && docNos.length > 0) {
    const { data: doRows } = await chunkIn<{
      id: string; so_doc_no: string | null; status: string | null;
      driver_id: string | null; driverId?: string | null;
    }>(docNos, (batch, from, to) =>
      sb.from('delivery_orders')
        .select('id, so_doc_no, status, driver_id')
        .in('so_doc_no', batch).order('id').range(from, to),
    );
    const latestDoByDoc = new Map<string, { id: string; driverId: string | null }>();
    const scopeDoIds: string[] = [];
    for (const d of doRows) {
      const st = (d.status ?? '').toUpperCase();
      if (st === 'DRAFT' || st === 'CANCELLED') continue;
      const dn = d.so_doc_no ?? '';
      if (!dn) continue;
      latestDoByDoc.set(dn, { id: d.id, driverId: d.driverId ?? d.driver_id ?? null });
      scopeDoIds.push(d.id);
    }
    const crewByDoId = new Map<string, { driverIds: Array<string | null>; helperIds: Array<string | null> }>();
    if (scopeDoIds.length > 0) {
      const { data: crewRows } = await chunkIn<Record<string, unknown>>(scopeDoIds, (batch, from, to) =>
        sb.from('delivery_order_crew')
          .select('do_id, driver_1_id, driver_2_id, helper_1_id, helper_2_id')
          .in('do_id', batch).order('do_id').range(from, to),
      );
      for (const cr of crewRows) {
        crewByDoId.set(String(cr.do_id ?? cr.doId ?? ''), {
          driverIds: [(cr.driver1Id ?? cr.driver_1_id) as string | null, (cr.driver2Id ?? cr.driver_2_id) as string | null],
          helperIds: [(cr.helper1Id ?? cr.helper_1_id) as string | null, (cr.helper2Id ?? cr.helper_2_id) as string | null],
        });
      }
    }
    docNos = docNos.filter((dn) => {
      const latest = latestDoByDoc.get(dn);
      if (!latest) return false;
      const crew = crewByDoId.get(latest.id) ?? { driverIds: [], helperIds: [] };
      return scopeMatchesAssignment(scope, {
        driverIds: [...crew.driverIds, latest.driverId],
        helperIds: crew.helperIds,
      });
    });
  }
  const docNoSet = new Set(docNos);
  const scopedRows = dayRows.filter((r) => docNoSet.has(String(r.docNo ?? r.doc_no ?? '')));

  if (scopedRows.length === 0) {
    return c.json({ date, region: regionParam, configured, points: [], depot: null, depotReason: 'no orders on this day', ungeocoded: [] });
  }

  const { data: zoneRows } = await paginateAll<ZoneMapRow>((from, to) =>
    scopeToCompany(sb.from('delivery_zone_postcodes').select(ZONE_MAP_COLS), c).range(from, to),
  );
  const { map: zoneMap } = toPrefixMap(zoneRows ?? []);

  const { data: itemRows } = await chunkIn<{
    doc_no: string; item_group: string | null; item_code: string | null;
    qty: number | null; cancelled: boolean | null;
    warehouse_id: string | null; warehouseId?: string | null;
  }>(docNos, (batch, from, to) =>
    scopeToAllowedCompanies(
      sb.from('mfg_sales_order_items')
        .select('doc_no, item_group, item_code, qty, cancelled, warehouse_id')
        .in('doc_no', batch)
        .eq('cancelled', false),
      c,
    ).order('doc_no').range(from, to),
  );
  const geoCodes = new Set<string>();
  for (const it of itemRows) if (it.item_code) geoCodes.add(it.item_code);
  const geoProductCategory = new Map<string, string>();
  {
    const codeList = [...geoCodes];
    for (let i = 0; i < codeList.length; i += 300) {
      const chunk = codeList.slice(i, i + 300);
      if (chunk.length === 0) continue;
      const { data: prodRows } = await paginateAll<{ code: string; category: string | null }>((from, to) =>
        scopeToCompany(pgrestIn(sb.from('mfg_products').select('code, category'), 'code', chunk), c).range(from, to),
      );
      for (const p of (prodRows ?? [])) if (p.category) geoProductCategory.set(p.code, normCategory(p.category));
    }
  }
  const setLinesByDoc = new Map<string, SetLine[]>();
  const primaryWhByDoc = new Map<string, string>();
  for (const it of itemRows) {
    const dn = String(it.doc_no ?? '');
    if (!dn) continue;
    const cat = (it.item_code ? geoProductCategory.get(it.item_code) : undefined) ?? normCategory(it.item_group ?? '');
    const arr = setLinesByDoc.get(dn) ?? [];
    arr.push({ category: cat, qty: it.qty, cancelled: it.cancelled });
    setLinesByDoc.set(dn, arr);
    const wh = it.warehouseId ?? it.warehouse_id;
    if (wh && !primaryWhByDoc.has(dn)) primaryWhByDoc.set(dn, String(wh));
  }

  let depot: { warehouseId: string; name: string; code: string | null; lat: number; lng: number } | null = null;
  let depotReason: string | null = null;
  {
    const votes = new Map<string, { count: number; seen: number }>();
    let seen = 0;
    for (const dn of docNos) {
      const wh = primaryWhByDoc.get(dn);
      if (!wh) continue;
      const cur = votes.get(wh);
      if (cur) cur.count += 1;
      else votes.set(wh, { count: 1, seen: seen++ });
    }
    let best: { id: string; count: number; seen: number } | null = null;
    for (const [id, v] of votes) {
      if (!best || v.count > best.count || (v.count === best.count && v.seen < best.seen)) best = { id, ...v };
    }
    if (!best) depotReason = "the day's orders carry no warehouse";
    else {
      const { data: whRow } = await sb.from('warehouses')
        .select('id, name, code, location, city, state, postcode')
        .eq('id', best.id)
        .maybeSingle();
      const w = (whRow ?? {}) as Record<string, unknown>;
      const whName = String(w.name ?? '');
      const whAddr = composeAddress({
        address1: (w.location ?? null) as string | null,
        address2: (w.city ?? null) as string | null,
        postcode: (w.postcode ?? null) as string | null,
        state: (w.state ?? null) as string | null,
      });
      const hit = whAddr ? await geocodeAddressCached(sb, c.env, whAddr) : null;
      if (hit) {
        depot = { warehouseId: best.id, name: whName, code: (w.code ?? null) as string | null, lat: hit.lat, lng: hit.lng };
      } else {
        depotReason = whName
          ? `depot warehouse "${whName}" could not be geocoded — fill in its address in the Warehouses master`
          : 'depot warehouse could not be geocoded';
      }
    }
  }

  const addrByDoc = new Map<string, string>();
  for (const r of scopedRows) {
    const dn = String(r.docNo ?? r.doc_no ?? '');
    const addr = composeAddress({
      address1: r.address1,
      address2: r.address2,
      postcode: r.postcode,
      state: r.customerState ?? r.customer_state ?? null,
      country: r.customerCountry ?? r.customer_country ?? null,
    });
    if (dn && addr) addrByDoc.set(dn, addr);
  }
  const cachedByKey = new Map<string, { lat: number; lng: number }>();
  {
    const keys = [...new Set([...addrByDoc.values()].map((a) => normalizeAddress(a)).filter((k) => k !== ''))];
    for (let i = 0; i < keys.length; i += 200) {
      const chunk = keys.slice(i, i + 200);
      if (chunk.length === 0) continue;
      const { data: hits } = await sb.from('geocode_cache')
        .select('normalized_address, lat, lng')
        .in('normalized_address', chunk);
      for (const h of ((hits ?? []) as Array<Record<string, unknown>>)) {
        const key = String(h.normalizedAddress ?? h.normalized_address ?? '');
        const lat = Number(h.lat);
        const lng = Number(h.lng);
        if (key && Number.isFinite(lat) && Number.isFinite(lng)) cachedByKey.set(key, { lat, lng });
      }
    }
  }

  const points: Array<{
    ref: string; so_doc_no: string; lat: number; lng: number;
    zone: string | null; region: Region; state: string | null; postcode: string | null;
    sets: number; revenueSen: number; customer: string | null; address: string;
  }> = [];
  const ungeocoded: Array<{ ref: string; reason: string }> = [];
  const missResolved = new Map<string, { lat: number; lng: number } | null>();
  for (const r of scopedRows) {
    const dn = String(r.docNo ?? r.doc_no ?? '');
    const addr = addrByDoc.get(dn);
    if (!addr) { ungeocoded.push({ ref: dn, reason: 'no address on the order' }); continue; }
    const key = normalizeAddress(addr);
    let hit = cachedByKey.get(key) ?? null;
    if (!hit) {
      if (missResolved.has(key)) {
        hit = missResolved.get(key) ?? null;
      } else if (configured) {
        const g = await geocodeAddressCached(sb, c.env, addr);
        hit = g ? { lat: g.lat, lng: g.lng } : null;
        missResolved.set(key, hit);
      } else {
        missResolved.set(key, null);
      }
    }
    if (!hit) {
      ungeocoded.push({
        ref: dn,
        reason: configured
          ? 'address could not be geocoded — check the address'
          : 'not in the geocode cache and GOOGLE_MAPS_API_KEY is not set',
      });
      continue;
    }
    const zr = zoneForAddress({ postcode: r.postcode, address1: r.address1, address2: r.address2 }, zoneMap);
    const sc = deriveSetCount(setLinesByDoc.get(dn) ?? []);
    points.push({
      ref: dn,
      so_doc_no: dn,
      lat: hit.lat,
      lng: hit.lng,
      zone: zr.zone,
      region: (regionsByDoc.get(dn) ?? [])[0] ?? FALLBACK_DEFAULT_REGION,
      state: r.customerState ?? r.customer_state ?? null,
      postcode: r.postcode ?? null,
      sets: sc.sets,
      revenueSen: Number(r.localTotalSen ?? r.local_total_sen ?? 0) || 0,
      customer: r.debtorName ?? r.debtor_name ?? null,
      address: addr,
    });
  }

  return c.json({ date, region: regionParam, configured, points, depot, depotReason, ungeocoded });
});

deliveryPlanning.get('/:docNo/lines', async (c) => {
  const sb = c.get('supabase');
  const docNo = c.req.param('docNo');
  const { data: items, error } = await scopeToAllowedCompanies(
    sb.from('mfg_sales_order_items')
      .select('id, doc_no, item_group, item_code, description, description2, uom, qty, unit_price_sen, discount_sen, total_sen, variants, stock_status, cancelled')
      .eq('doc_no', docNo),
    c,
  )
    .order('line_no', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ items: items ?? [] });
});

deliveryPlanning.get('/do/:doRef/pod', doPodContextHandler);

function matchesRegion(
  o: { regions: Region[] },
  regionParam: string,
  validCodes: Set<Region>,
): boolean {
  if (regionParam === 'ALL' || regionParam === '') return true;
  if (validCodes.has(regionParam)) {
    return o.regions.includes(regionParam);
  }
  return true;
}

function emptyCounts(): Record<'ALL' | DeliveryState, number> {
  return { ALL: 0, PENDING_DELIVERY: 0, PENDING_SCHEDULE: 0, OVERDUE: 0, DELIVERED: 0 };
}

deliveryPlanning.patch('/:type/:id/fields', async (c) => {
  const type = c.req.param('type').toLowerCase();
  const id = c.req.param('id');
  if (type !== 'so' && type !== 'do') return c.json({ error: 'bad_type', reason: 'type must be so | do' }, 400);
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = fieldsSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', reason: parsed.error.message }, 400);
  const p = parsed.data as Record<string, unknown>;

  if (p.deliverySubstatus != null && p.deliverySubstatus !== '' &&
      !(HC_SUBSTATUS_VALUES as readonly string[]).includes(String(p.deliverySubstatus))) {
    return c.json({ error: 'invalid_substatus', reason: `delivery_substatus must be one of: ${HC_SUBSTATUS_VALUES.join(', ')} (or blank).` }, 400);
  }

  if (p.deliveryMessageStatus != null && p.deliveryMessageStatus !== '' &&
      !(HC_MESSAGE_STATUS_VALUES as readonly string[]).includes(String(p.deliveryMessageStatus))) {
    return c.json({ error: 'invalid_message_status', reason: 'delivery_message_status is not one of the allowed workflow values.' }, 400);
  }

  const sb = c.get('supabase');

  const soUpdates: Record<string, unknown> = {};
  for (const [k, col] of Object.entries(SO_FIELD_COLS)) {
    if (p[k] !== undefined) soUpdates[col] = p[k] === '' ? null : p[k];
  }
  const doUpdates: Record<string, unknown> = {};
  for (const [k, col] of Object.entries(DO_FIELD_COLS)) {
    if (p[k] !== undefined) doUpdates[col] = p[k] === '' ? null : p[k];
  }
  if (Object.keys(soUpdates).length === 0 && Object.keys(doUpdates).length === 0) {
    return c.json({ error: 'no_changes' }, 400);
  }

  let soDocNo: string | null = null;
  let doId: string | null = null;
  /* COMPANY GATE for the whole handler: everything below keys off soDocNo /
     doId, both taken from the caller-supplied :id. Resolve the document ONCE,
     scoped, and refuse before any write. */
  if (type === 'so') {
    const { data: own, error: ownErr } = await scopeToCompany(
      sb.from('mfg_sales_orders').select('doc_no').eq('doc_no', id), c,
    ).maybeSingle();
    if (ownErr) return c.json({ error: 'lookup_failed', reason: ownErr.message }, 500);
    if (!own) return c.json({ error: 'not_found' }, 404);
  } else {
    const { data: own, error: ownErr } = await scopeToCompany(
      sb.from('delivery_orders').select('id').eq('id', id), c,
    ).maybeSingle();
    if (ownErr) return c.json({ error: 'lookup_failed', reason: ownErr.message }, 500);
    if (!own) return c.json({ error: 'not_found' }, 404);
  }

  if (type === 'so') {
    soDocNo = id;
    if (Object.keys(doUpdates).length > 0) {
      const { data: doRows, error: doRowsErr } = await scopeToCompany(sb.from('delivery_orders')
        .select('id, status').eq('so_doc_no', id), c);
      if (doRowsErr) return c.json({ error: 'lookup_failed', reason: doRowsErr.message }, 500);
      const live = ((doRows ?? []) as Array<{ id: string; status: string | null }>)
        .filter((d) => { const s = (d.status ?? '').toUpperCase(); return s !== 'DRAFT' && s !== 'CANCELLED'; });
      doId = live.length > 0 ? live[live.length - 1]!.id : null;
    }
  } else {
    doId = id;
    const { data: doRow } = await sb.from('delivery_orders')
      .select('so_doc_no').eq('id', id).maybeSingle();
    soDocNo = (doRow as { soDocNo?: string | null; so_doc_no?: string | null } | null)
      ? ((doRow as { soDocNo?: string | null; so_doc_no?: string | null }).soDocNo
         ?? (doRow as { so_doc_no?: string | null }).so_doc_no ?? null)
      : null;
  }

  /* WRITE OWNERSHIP (owner rule): a field-crew caller (Driver/Helper) may submit
     a step / POD update ONLY on a job assigned to them. Ops/dispatcher/management
     resolve to `all` and pass untouched. The job is identified by its DO's crew;
     a field-crew caller acting where no assigned DO can be found is denied (they
     have no job to act on here). This layers UNDER the area-guard's edit gate, so
     for a view-only Driver it is belt-and-braces; it becomes the load-bearing gate
     the moment a transportation-edit grant lets field crew reach this write. */
  {
    const scope = await resolveDeliveryScope(sb, c.get('houzsUser'));
    if (scope.mode === 'self') {
      let ownDoId = doId;
      if (type === 'so' && !ownDoId) {
        const { data: doRows } = await sb.from('delivery_orders')
          .select('id, status').eq('so_doc_no', id);
        const live = ((doRows ?? []) as Array<{ id: string; status: string | null }>)
          .filter((d) => { const s = (d.status ?? '').toUpperCase(); return s !== 'DRAFT' && s !== 'CANCELLED'; });
        ownDoId = live.length > 0 ? live[live.length - 1]!.id : null;
      }
      const assignment = ownDoId ? await fetchDoCrewAssignment(sb, ownDoId) : { driverIds: [], helperIds: [] };
      if (!scopeMatchesAssignment(scope, assignment)) return c.json({ error: NOT_YOUR_JOB }, 403);
    }
  }

  /* Two-lane phase 2 (owner 2026-07-27): replacement_disposal is a CONTROLLED
     SO field — on a processing-locked order it "appears in SO Amendment;
     Logistics reviews → approves" (owner's words), never a board direct-write.
     The drawer routes the change into an amendment client-side; this 409 is
     the control for anything that bypasses the drawer. The other SO-context
     fields here (possession/house type/referral/DP amend dates) stay FREE. */
  if (soUpdates['replacement_disposal'] !== undefined && soDocNo) {
    const { data: lockRow } = await sb.from('mfg_sales_orders')
      .select('processing_date, status')
      .eq('doc_no', soDocNo).maybeSingle();
    const before = await sb.from('mfg_sales_orders')
      .select('replacement_disposal').eq('doc_no', soDocNo).maybeSingle();
    const current = (before.data as { replacement_disposal?: string | null } | null)?.replacement_disposal ?? null;
    const requested = (soUpdates['replacement_disposal'] ?? null) as string | null;
    const genuineChange = String(current ?? '') !== String(requested ?? '');
    /* Owner 2026-08-12 — the PO lock (2990 only) is the same soft lock reached
       by the other road, so the board write must respect it identically or the
       drawer's amendment routing has a hole exactly where a supplier is already
       building. ONE 409 body for both: from this board the operator's next
       action is the same either way ("raise it as an amendment, Logistics
       approves"), and the error CODE is what the SCM client maps to a curated
       sentence — a second code here would need its own entry to avoid surfacing
       raw. */
    const dpLocked = genuineChange && (
      soProcessingLocked(lockRow as { processing_date?: string | null; status: string | null } | null)
      || await soPoLocked(sb, soDocNo)
    );
    if (dpLocked) {
      return c.json({
        error: 'so_locked_processing',
        reason: 'Replacement / disposal is locked on this order — request the change as a VO instead (it goes to Logistics for approval in VOs).',
      }, 409);
    }
  }

  const written: { so: boolean; do: boolean } = { so: false, do: false };
  let noDoHint: string | null = null;

  if (Object.keys(soUpdates).length > 0 && soDocNo) {
    let beforeRow: Record<string, unknown> = {};
    try {
      const { data: beforeData } = await sb.from('mfg_sales_orders')
        .select(`status, ${Object.values(SO_FIELD_COLS).join(', ')}`)
        .eq('doc_no', soDocNo).maybeSingle();
      beforeRow = (beforeData ?? {}) as unknown as Record<string, unknown>;
    } catch { /* best-effort */ }
    const generation = await advanceSoGeneration(sb, soDocNo, soUpdates);
    if (!generation.applied) {
      return c.json({ error: 'so_version_conflict', currentVersion: generation.currentVersion }, 409);
    }
    written.so = true;
    {
      const fieldChanges: FieldChange[] = [];
      for (const [camel, snake] of Object.entries(SO_FIELD_COLS)) {
        if (!(snake in soUpdates)) continue;
        const from = beforeRow[snake] ?? null;
        const to = soUpdates[snake] ?? null;
        if (String(from ?? '') !== String(to ?? '')) fieldChanges.push({ field: camel, from, to });
      }
      if (fieldChanges.length > 0) {
        const user = c.get('user');
        await recordSoAudit(sb, {
          docNo: soDocNo,
          action: 'UPDATE_DETAILS',
          actorId: user.id,
          actorName: (user.user_metadata as { name?: string } | undefined)?.name ?? null,
          fieldChanges,
          statusSnapshot: (beforeRow as { status?: string }).status ?? null,
          source: 'delivery-planning',
        });
      }
    }
  }

  if (Object.keys(doUpdates).length > 0) {
    if (doId) {
      doUpdates.updated_at = new Date().toISOString();
      /* The board is a CROSS-COMPANY view, so the predicate WIDENS to the
         caller's granted companies rather than pinning the active one — but it
         is still a predicate. Without it, this service-role write reaches a DO
         in a company the caller holds no grant for; nothing else re-checks.
         Scoped again HERE and not only at the gate above, because doId can come
         from the so_doc_no lookup and a scoped read never protects the write
         that follows it (MULTICOMPANY-MODULE-MAP rule 1).

         UNSETTLED, left visible: the gate at the top of this handler is
         scopeToCompany (ACTIVE company), NARROWER than this line, so the
         widening cannot admit a second company today. But
         MULTICOMPANY-MODULE-MAP.md rule 3 says Delivery Planning is one unified
         board across companies, which is what this line was written for.
         Whoever settles it should change the GATE, not this predicate. */
      const { error } = await scopeToAllowedCompanies(sb.from('delivery_orders').update(doUpdates).eq('id', doId), c);
      if (error) {
        /* DEAD BRANCH, here and at every other 42501 site in this file. 42501 is
           Postgres permission-denied (RLS), and RLS cannot fire here: mig 0061
           enabled it with NO policies and the SCM client is SERVICE-ROLE, which
           bypasses RLS. No scm function raises 42501 either. Not a permission
           check and not scoping — the only boundary is this route's predicate. */
        if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
        return c.json({ error: 'update_failed', reason: error.message }, 500);
      }
      written.do = true;
    } else {
      noDoHint = 'No delivery order exists yet for this order — DO-execution fields were not saved. Create a DO first.';
    }
  }

  return c.json({ ok: true, written, do_id: doId, so_doc_no: soDocNo, no_do_hint: noDoHint });
});

const scheduleSchema = z.object({
  scheduleDate: z.string().nullable().optional(),
  deliveryState: z.enum(['PENDING_DELIVERY', 'PENDING_SCHEDULE', 'OVERDUE', 'DELIVERED']).nullable().optional(),
  jobKind: z.enum(ASSR_BOARD_LEGS).nullable().optional(),
  tripId: z.string().uuid().nullable().optional(),
  lorryId: z.string().uuid().nullable().optional(),
  driverId: z.string().uuid().nullable().optional(),
  helper1Id: z.string().uuid().nullable().optional(),
  helper2Id: z.string().uuid().nullable().optional(),
  tripDate: z.string().nullable().optional(),
  warehouseId: z.string().uuid().nullable().optional(),
  stopNo: z.number().int().min(1).max(999).optional(),
  etaOffsetS: z.number().int().min(0).nullable().optional(),
  legDistanceM: z.number().int().min(0).nullable().optional(),
  legDurationS: z.number().int().min(0).nullable().optional(),
  threePlCostSen: z.number().int().min(0).nullable().optional(),
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deriveTripOutsourced(sb: any, lorryId: string | null): Promise<boolean> {
  if (!lorryId) return false;
  const { data } = await sb.from('lorries').select('is_internal').eq('id', lorryId).maybeSingle();
  if (!data) return false;
  return ((data as { isInternal?: boolean | null; is_internal?: boolean | null }).isInternal
    ?? (data as { is_internal?: boolean | null }).is_internal) === false;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function nextTripNo(sb: any): Promise<string> {
  const d = new Date();
  const yymm = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  return mintMonthlyDocNo(sb, 'trips', 'trip_no', `TRIP-${yymm}`);
}

/* NO resolveDeliveryScope HERE — DELIBERATE, NOT AN OVERSIGHT (owner ruling
   2026-07-22). Scheduling is a ONE-PERSON function: a single dispatcher assigns
   driver / lorry / trip for the WHOLE operation. Narrowing this handler to the
   caller's own assignments would lock that dispatcher out of every job they did
   not already own — i.e. out of essentially the entire board — which is the
   exact opposite of what the business needs. The handler is meant to serve the
   whole board, and the area guard's `edit` level on
   `scm.transportation.drivers` (index.ts:436) is the intended and complete gate.

   THE ASYMMETRY WITH `/fields` (:1553) IS THE POINT, NOT AN INCONSISTENCY TO
   RESTORE. `/fields` narrows because editing a job's OWN data (steps, POD,
   execution timestamps) is a per-owner act — the field crew touching their own
   job. Assignment is the opposite act: deciding WHOSE job it becomes. One is
   scoped by ownership; the other creates ownership, so it cannot be scoped by
   it. Adding the scope call here to make the two routes "match" would be a
   behaviour change against a standing ruling, not a consistency fix.

   WHAT WOULD JUSTIFY REVISITING: if scheduling ever stops being one person —
   per-region or per-depot dispatchers, each owning their own slice of the board
   — then resolveDeliveryScope is the mechanism to reach for, extended with a
   region/depot mode rather than the existing `self` (which keys on crew
   assignment and would still be the wrong axis). Until the operation actually
   splits, unscoped is correct. */
deliveryPlanning.patch('/:type/:id/schedule', async (c) => {
  const type = c.req.param('type').toLowerCase();
  const id = c.req.param('id');
  if (type !== 'so' && type !== 'do' && type !== 'assr') {
    return c.json({ error: 'bad_type', reason: 'type must be so | do | assr' }, 400);
  }
  let body: unknown;
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = scheduleSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'invalid_body', reason: parsed.error.message }, 400);
  const p = parsed.data;

  if (type === 'assr') {
    const assrWantsTrip = p.tripId != null || p.lorryId != null;
    const assrCrewOnly = !assrWantsTrip && hasSeatPatch(p);
    if (p.scheduleDate === undefined && !assrWantsTrip && !assrCrewOnly) return c.json({ error: 'no_changes' }, 400);
    const caseId = Number(id);
    if (!Number.isFinite(caseId)) return c.json({ error: 'bad_id', reason: 'assr id must be numeric' }, 400);
    const jobKind: 'customer_pickup' | 'delivery' | 'inspection' =
      p.jobKind === 'customer_pickup' ? 'customer_pickup'
      : p.jobKind === 'inspection' ? 'inspection'
      : 'delivery';
    const col = jobKind === 'customer_pickup' ? 'customer_pickup_at'
      : jobKind === 'inspection' ? 'inspection_visit_at'
      : 'do_date';
    /* The case must EXIST and be OPEN before ANYTHING is written. The date write
       below carries that guard in its own WHERE clause, but a crew-only edit (a
       lorry with no scheduleDate — now reachable because the board's Driver /
       Lorry cells are editable for ASSR) skips that write entirely. Without this
       check such a call would mint a trip, a trip_stop and a DP number for a
       closed / archived / non-existent case: fleet capacity consumed by work that
       is finished or was never there, and invisible on the board because the
       board has no row for it. Fails the same way the date path already does.
       It is ALSO the company gate for everything below: assrOpenCaseGuardSql
       carries the caller's granted-company predicate, so an out-of-scope case
       404s here (owner ruling 2026-08-21). */
    const openCase = (await c.env.DB.prepare(
      assrOpenCaseGuardSql(c),
    ).bind(caseId).first()) as { id: number } | null;
    if (!openCase) return c.json({ error: 'not_found' }, 404);

    if (assrWantsTrip) {
      const legRow = (await c.env.DB.prepare(`SELECT ${col} AS leg_date FROM assr_cases WHERE id = ?`).bind(caseId).first()) as { leg_date: string | null } | null;
      const locked = await tripMoveRefusal(c, c.get('supabase'), { type: 'assr', caseId, stopType: ASSR_STOP_TYPE[jobKind], legDate: legRow?.leg_date ?? null }, p);
      if (locked) return c.json({ error: 'on_trip_out', message: locked }, 409);
    }

    if (p.scheduleDate !== undefined) {
      try {
        const res = await c.env.DB.prepare(
          `UPDATE assr_cases SET ${col} = ?, updated_at = datetime('now')
            WHERE id = ? AND closed_at IS NULL AND archived_at IS NULL`,
        ).bind(p.scheduleDate, caseId).run();
        if (!res.meta.changes) return c.json({ error: 'not_found' }, 404);
      } catch (e) {
        return c.json({ error: 'update_failed', reason: String((e as Error).message).slice(0, 200) }, 500);
      }
    }
    const sb = c.get('supabase');
    if (assrCrewOnly) {
      const legTrip = await setAssrLegCrew(sb, caseId, jobKind, p).catch((e: Error) => ({ error: e.message }));
      if (legTrip && typeof legTrip === 'object') return c.json({ error: 'crew_save_failed', reason: legTrip.error }, 500);
      if (!legTrip && p.scheduleDate === undefined) return c.json({ error: 'no_trip', reason: 'Pick a lorry for this job first; the driver rides with the lorry run.' }, 409);
    }
    const wiring: TripWiring = assrWantsTrip
      ? await scheduleAssrOntoTrip(c, sb, caseId, jobKind, p)
      : { state: 'NOT_REQUESTED' };
    return c.json({ ok: true, assr: { id: caseId, job_kind: jobKind, [col]: p.scheduleDate ?? null }, ...tripFieldsFor(wiring) });
  }

  const wantsTrip = p.tripId != null || p.lorryId != null;

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (p.scheduleDate !== undefined && type === 'so') updates.amended_delivery_date = dateOrNull(p.scheduleDate);
  if (p.deliveryState !== undefined) updates.delivery_state = p.deliveryState;
  const coId = activeCompanyId(c) ?? null;
  const carry = type === 'so' && !wantsTrip && p.scheduleDate ? await staleRunOfSo(c.get('supabase'), coId, id, p.scheduleDate) : null;
  if (wantsTrip || carry) {
    const locked = await tripMoveRefusal(c, c.get('supabase'), { type, id }, { ...p, ...carry });
    if (locked) return c.json({ error: 'on_trip_out', message: locked }, 409);
  }
  const crew = type === 'so' && !wantsTrip && hasSeatPatch(p) && coId != null
    ? await assignSoCrew(c.get('supabase'), coId, id, p, (c.get('user') as { id?: string } | null)?.id ?? null).catch((e: Error) => ({ error: e.message })) : undefined;
  if (crew === null) return c.json({ error: 'no_delivery_order', reason: 'Create a delivery order first, then assign the crew.' }, 409);
  if (crew && 'error' in crew) return c.json({ error: 'crew_save_failed', reason: crew.error }, 500);
  if (Object.keys(updates).length === 1 && crew) return c.json({ ok: true, crew });
  if (Object.keys(updates).length === 1 && !wantsTrip) return c.json({ error: 'no_changes' }, 400);

  const sb = c.get('supabase');
  const table = type === 'so' ? 'mfg_sales_orders' : 'delivery_orders';
  const keyCol = type === 'so' ? 'doc_no' : 'id';
  const selectCols = type === 'so'
    ? 'doc_no, customer_delivery_date, amended_delivery_date, amend_date_from_customer, delivery_state, status'
    : 'id, do_number, customer_delivery_date, delivery_state, status';

  let data: Record<string, unknown> | null = null;
  if (Object.keys(updates).length > 1) {
    let scheduleBefore: Record<string, unknown> = {};
    if (type === 'so') {
      try {
        const { data: b } = await sb.from('mfg_sales_orders')
          .select('amended_delivery_date, delivery_state, status').eq('doc_no', id).maybeSingle();
        scheduleBefore = (b ?? {}) as Record<string, unknown>;
      } catch { /* best-effort */ }
    }
    const res = type === 'so'
      ? await (async () => {
          const generation = await advanceSoGeneration(sb, id, updates);
          if (!generation.applied) {
            return { data: null, error: { code: 'SO409', message: 'Sales Order changed while scheduling.' } };
          }
          return sb.from('mfg_sales_orders').select(selectCols).eq('doc_no', id).single();
        })()
      : await sb.from(table).update(updates).eq(keyCol, id).select(selectCols).single();
    if (res.error) {
      if (res.error.code === 'SO409') return c.json({ error: 'so_version_conflict', reason: res.error.message }, 409);
      if (res.error.code === '42501') return c.json({ error: 'forbidden', reason: res.error.message }, 403);
      return c.json({ error: 'update_failed', reason: res.error.message }, 500);
    }
    data = res.data as unknown as Record<string, unknown> | null;
    if (type === 'so') {
      const fieldChanges: FieldChange[] = [];
      for (const [camel, snake] of [
        ['amendedDeliveryDate', 'amended_delivery_date'],
        ['deliveryState',       'delivery_state'],
      ] as const) {
        if (!(snake in updates)) continue;
        const from = scheduleBefore[snake] ?? null;
        const to = updates[snake] ?? null;
        if (String(from ?? '') !== String(to ?? '')) fieldChanges.push({ field: camel, from, to });
      }
      if (fieldChanges.length > 0) {
        const user = c.get('user');
        await recordSoAudit(sb, {
          docNo: id,
          action: 'UPDATE_DETAILS',
          actorId: user.id,
          actorName: (user.user_metadata as { name?: string } | undefined)?.name ?? null,
          fieldChanges,
          statusSnapshot: (scheduleBefore as { status?: string }).status ?? null,
          source: 'delivery-planning',
          note: 'Delivery scheduled from the planning board',
        });
      }
    }
  } else {
    const res = await sb.from(table).select(selectCols).eq(keyCol, id).maybeSingle();
    data = res.data as unknown as Record<string, unknown> | null;
  }
  if (!data) return c.json({ error: 'not_found' }, 404);

  const wiring: TripWiring = wantsTrip || carry
    ? await scheduleOntoTrip(c, sb, type, id, { ...p, ...carry })
    : { state: 'NOT_REQUESTED' };

  return c.json({ ok: true, [type]: data, ...tripFieldsFor(wiring) });
});

export type TripWiring =
  | { state: 'WIRED'; trip: { id: string; trip_no: string }; stopCreated?: boolean; stopSkippedReason?: string }
  | { state: 'NOT_REQUESTED' }
  | { state: 'FAILED'; reason: string };

export function tripFieldsFor(wiring: TripWiring): {
  trip: { id: string; trip_no: string } | null;
  tripWiring?: { failed: true; reason: string };
} {
  switch (wiring.state) {
    case 'WIRED':
      return { trip: wiring.trip };
    case 'NOT_REQUESTED':
      return { trip: null };
    case 'FAILED':
      return { trip: null, tripWiring: { failed: true, reason: wiring.reason } };
  }
}

const SO_DO_STOP_TYPE = 'DELIVERY';

export type StaleStopSweep =
  | { state: 'SWEEP'; column: 'do_id' | 'so_id'; value: string; stopType: string }
  | { state: 'NO_KEY'; reason: string };

export function staleStopSweepFor(doId: string | null, soId: string | null): StaleStopSweep {
  if (doId) return { state: 'SWEEP', column: 'do_id', value: doId, stopType: SO_DO_STOP_TYPE };
  if (soId) return { state: 'SWEEP', column: 'so_id', value: soId, stopType: SO_DO_STOP_TYPE };
  return {
    state: 'NO_KEY',
    reason: 'the order has no do_id/so_id uuid, so no stop was written for it and none can be stranded',
  };
}

/* A STOP ON A TRIP THAT IS OUT IS NOT A STALE COPY (owner rule, 15 Dec 2026:
   nothing is ever deleted through the AI connector, and a re-schedule is one of
   its actions; review of #1768). Only a stop on a trip still PLANNED is moved off
   it. A stop on a trip that is out (IN_PROGRESS), or whose trip cannot be read,
   refuses the re-schedule (409, before anything is written). A stop on a trip
   that is done (COMPLETED) or CANCELLED is the record of what happened: it is left
   as it is and the new stop is added, which is how a redelivery after a completed
   run works. Pure, so it is tested without a database. */
export type OtherTripStops =
  | { state: 'MOVABLE'; stopIds: string[] }
  | { state: 'LOCKED'; tripIds: string[]; reason: string };

export function splitOtherTripStops(
  stops: ReadonlyArray<{ id: string; trip_id?: string | null; tripId?: string | null }>,
  trips: ReadonlyArray<{ id: string; status?: string | null }>,
): OtherTripStops {
  const statusOf = new Map(trips.map((t) => [String(t.id), String(t.status ?? '').toUpperCase()]));
  const movable: string[] = [];
  const locked = new Set<string>();
  for (const st of stops) {
    const tripId = String(st.tripId ?? st.trip_id ?? '');
    const status = statusOf.get(tripId);
    if (status === 'PLANNED') movable.push(String(st.id));
    else if (status === 'CANCELLED' || status === 'COMPLETED') continue;
    else locked.add(tripId);
  }
  if (locked.size) {
    return {
      state: 'LOCKED',
      tripIds: [...locked],
      reason: 'it is on a trip that is out on the road now, and that stop is the record of the delivery: finish or take it off that trip first (nothing was changed)',
    };
  }
  return { state: 'MOVABLE', stopIds: movable };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function otherTripStops(sb: any, column: string, value: string | number, stopType: string, keepTripId: string | null): Promise<OtherTripStops | { state: 'ERROR'; reason: string }> {
  const q = sb.from('trip_stops').select('id, trip_id').eq(column, value).eq('stop_type', stopType);
  const { data: stops, error } = await (keepTripId ? q.neq('trip_id', keepTripId) : q);
  if (error) return { state: 'ERROR', reason: `the stops on other trips could not be read: ${String((error as { message?: string }).message ?? error).slice(0, 120)}` };
  const rows = (stops ?? []) as Array<{ id: string; trip_id?: string | null; tripId?: string | null }>;
  if (!rows.length) return { state: 'MOVABLE', stopIds: [] };
  const tripIds = [...new Set(rows.map((r) => String(r.tripId ?? r.trip_id ?? '')))];
  const { data: trips, error: tErr } = await sb.from('trips').select('id, status').in('id', tripIds);
  if (tErr) return { state: 'ERROR', reason: `the trips the stops are on could not be read: ${String((tErr as { message?: string }).message ?? tErr).slice(0, 120)}` };
  return splitOtherTripStops(rows, (trips ?? []) as Array<{ id: string; status?: string | null }>);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function targetTripId(sb: any, p: z.infer<typeof scheduleSchema>, legDate: string | null): Promise<string | null> {
  if (p.tripId) return p.tripId;
  if (!p.lorryId) return null;
  const tripDate = dateOrNull(p.tripDate) ?? dateOrNull(p.scheduleDate) ?? dateOrNull(legDate) ?? todayMyt();
  const { data: found } = await sb.from('trips').select('id').eq('lorry_id', p.lorryId).eq('trip_date', tripDate).neq('status', 'CANCELLED').limit(1);
  return ((found ?? []) as Array<{ id: string }>)[0]?.id ?? null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function tripMoveRefusal(c: any, sb: any, who: { type: 'so' | 'do'; id: string } | { type: 'assr'; caseId: number; stopType: string; legDate: string | null }, p: z.infer<typeof scheduleSchema>): Promise<string | null> {
  if (who.type === 'assr') {
    const keep = await targetTripId(sb, p, who.legDate);
    const r = await otherTripStops(sb, 'assr_case_id', who.caseId, who.stopType, keep);
    return r.state === 'MOVABLE' ? null : `The leg was not scheduled: ${r.reason}`;
  }
  let doId: string | null = null;
  let legDate: string | null = null;
  if (who.type === 'do') doId = who.id;
  else {
    const { data: soRow } = await sb.from('mfg_sales_orders').select('amended_delivery_date, customer_delivery_date').eq('doc_no', who.id).maybeSingle();
    const r = (soRow ?? {}) as { amended_delivery_date?: string | null; customer_delivery_date?: string | null };
    legDate = dateOrNull(p.scheduleDate) ?? dateOrNull(r.amended_delivery_date ?? r.customer_delivery_date ?? null);
    doId = await latestLiveDoIdForSo(sb, activeCompanyId(c) ?? null, who.id);
  }
  const sweep = staleStopSweepFor(doId, null);
  if (sweep.state !== 'SWEEP') return null;
  const keep = await targetTripId(sb, p, legDate);
  const r = await otherTripStops(sb, sweep.column, sweep.value, sweep.stopType, keep);
  return r.state === 'MOVABLE' ? null : `The order was not scheduled: ${r.reason}`;
}

async function scheduleOntoTrip(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  c: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  type: 'so' | 'do',
  id: string,
  p: z.infer<typeof scheduleSchema>,
): Promise<TripWiring> {
  try {
    const user = c.get('user') as { id?: string } | null;

    let doId: string | null = null;
    let soId: string | null = null;
    let soDocNo: string | null = null;
    let revenueSen = 0;
    let customerName: string | null = null;
    let address: string | null = null;
    let tripWarehouseId: string | null = p.warehouseId ?? null;
    let orderDate: string | null = null;

    if (type === 'do') {
      doId = id;
      const { data: doRow } = await sb.from('delivery_orders')
        .select('local_total_sen, debtor_name, address1, address2, warehouse_id').eq('id', id).maybeSingle();
      if (doRow) {
        const r = doRow as Record<string, unknown>;
        revenueSen = Number((r.localTotalSen ?? r.local_total_sen) ?? 0);
        customerName = (r.debtorName ?? r.debtor_name ?? null) as string | null;
        address = [r.address1, r.address2].filter(Boolean).join(', ') || null;
        if (!tripWarehouseId) tripWarehouseId = (r.warehouseId ?? r.warehouse_id ?? null) as string | null;
      }
    } else {
      soDocNo = id;
      const { data: soRow } = await sb.from('mfg_sales_orders')
        .select('local_total_sen, debtor_name, address1, address2, amended_delivery_date, customer_delivery_date').eq('doc_no', id).maybeSingle();
      if (soRow) {
        const r = soRow as Record<string, unknown>;
        soId = null;
        doId = await latestLiveDoIdForSo(sb, activeCompanyId(c) ?? null, id);
        orderDate = dateOrNull((r.amended_delivery_date ?? r.customer_delivery_date ?? null) as string | null);
        revenueSen = Number((r.localTotalSen ?? r.local_total_sen) ?? 0);
        customerName = (r.debtorName ?? r.debtor_name ?? null) as string | null;
        address = [r.address1, r.address2].filter(Boolean).join(', ') || null;
      }
    }
    revenueSen = Math.max(0, Math.round(revenueSen) || 0);

    const tripDate = dateOrNull(p.tripDate) ?? dateOrNull(p.scheduleDate) ?? orderDate ?? todayMyt();
    let tripId = p.tripId ?? null;
    if (!tripId && p.lorryId) {
      const { data: found } = await sb.from('trips').select('id, trip_no')
        .eq('lorry_id', p.lorryId).eq('trip_date', tripDate).neq('status', 'CANCELLED').limit(1);
      const hit = ((found ?? []) as Array<{ id: string; trip_no?: string; tripNo?: string }>)[0];
      if (hit) tripId = hit.id;
    }
    if (!tripId) {
      if (!p.lorryId) return { state: 'NOT_REQUESTED' };
      const isOutsourced = await deriveTripOutsourced(sb, p.lorryId);
      const { data: created, error: tErr } = await insertWithDocNoRetry<{ id: string; trip_no: string }>(
        () => nextTripNo(sb),
        (tripNo) => sb.from('trips').insert({
        company_id:    activeCompanyId(c),
        trip_no:       tripNo,
        trip_date:     tripDate,
        lorry_id:      p.lorryId,
        driver_id:     p.driverId ?? null,
        helper_1_id:   p.helper1Id ?? null,
        helper_2_id:   p.helper2Id ?? null,
        warehouse_id:  tripWarehouseId,
        trip_type:     'DELIVERY',
        status:        'PLANNED',
        is_outsourced: isOutsourced,
        /* A3: the captured 3PL cost — only meaningful for an outsourced trip. Kept
           NULL for an own-fleet trip even if a value slipped through, so the seam
           column never carries a cost against internal capacity. */
        three_pl_cost_sen: isOutsourced ? (p.threePlCostSen ?? null) : null,
        created_by:    user?.id ?? null,
        }).select('id, trip_no').single(),
      );
      if (tErr || !created) {
        return {
          state: 'FAILED',
          reason: tErr
            ? `could not create the trip: ${String((tErr as { message?: string }).message ?? tErr).slice(0, 160)}`
            : 'could not create the trip: the insert returned no row',
        };
      }
      tripId = (created as { id: string }).id;
    }
    const tripIdStr = tripId as string;

    const sweep = staleStopSweepFor(doId, soId);
    let movableStopIds: string[] = [];
    if (sweep.state === 'SWEEP') {
      const others = await otherTripStops(sb, sweep.column, sweep.value, sweep.stopType, tripIdStr);
      if (others.state !== 'MOVABLE') return { state: 'FAILED', reason: `the order was not placed on the trip: ${others.reason}` };
      movableStopIds = others.stopIds;
    }

    const stopFilter = sb.from('trip_stops').select('id').eq('trip_id', tripIdStr);
    const { data: existingStops } = await (doId
      ? stopFilter.eq('do_id', doId)
      : stopFilter.eq('so_id', soId));
    const already = ((existingStops ?? []) as Array<{ id: string }>)[0];

    if (already && p.stopNo != null) {
      const routeUpdate: Record<string, unknown> = { stop_no: p.stopNo };
      if (p.etaOffsetS !== undefined) routeUpdate.eta_offset_s = p.etaOffsetS;
      if (p.legDistanceM !== undefined) routeUpdate.leg_distance_m = p.legDistanceM;
      if (p.legDurationS !== undefined) routeUpdate.leg_duration_s = p.legDurationS;
      if (p.etaOffsetS != null) routeUpdate.route_optimised_at = new Date().toISOString();
      await sb.from('trip_stops').update(routeUpdate).eq('id', already.id);
    }

    if (!already && (doId || soId)) {
      const { data: cntRows } = await sb.from('trip_stops').select('stop_no').eq('trip_id', tripIdStr);
      const appendStopNo = ((cntRows ?? []) as Array<{ stop_no?: number; stopNo?: number }>)
        .reduce((m, r) => Math.max(m, Number(r.stopNo ?? r.stop_no ?? 0)), 0) + 1;
      const nextStopNo = p.stopNo ?? appendStopNo;

      let dpNo: string | null = null;
      let lorryIdForNo = p.lorryId ?? null;
      if (!lorryIdForNo) {
        const { data: tRow } = await sb.from('trips').select('lorry_id').eq('id', tripIdStr).maybeSingle();
        const tr = tRow as { lorry_id?: string | null; lorryId?: string | null } | null;
        lorryIdForNo = (tr?.lorryId ?? tr?.lorry_id ?? null) as string | null;
      }
      dpNo = await mintDpNoForLorry(sb, { tripDate, lorryId: lorryIdForNo });

      await sb.from('trip_stops').insert({
        company_id:    activeCompanyId(c),
        trip_id:       tripIdStr,
        stop_no:       nextStopNo,
        stop_type:     SO_DO_STOP_TYPE,
        do_id:         doId,
        so_id:         soId,
        customer_name: customerName,
        address,
        revenue_sen: revenueSen,
        dp_no:         dpNo,
        eta_offset_s:       p.etaOffsetS ?? null,
        leg_distance_m:     p.legDistanceM ?? null,
        leg_duration_s:     p.legDurationS ?? null,
        route_optimised_at: p.stopNo != null && p.etaOffsetS != null ? new Date().toISOString() : null,
      });
    }

    if (sweep.state === 'SWEEP' && movableStopIds.length) {
      const { error: staleErr } = await sb.from('trip_stops').delete()
        .eq(sweep.column, sweep.value).eq('stop_type', sweep.stopType).neq('trip_id', tripIdStr).in('id', movableStopIds);
      if (staleErr) {
        return {
          state: 'FAILED',
          reason: `the order was placed on the new trip but the previous one could not be cleared — it may be counted twice: ${String((staleErr as { message?: string }).message ?? staleErr).slice(0, 120)}`,
        };
      }
    }

    await applyScheduleCrew(sb, tripIdStr, p, user?.id ?? null);

    const { data: tNo } = await sb.from('trips').select('id, trip_no').eq('id', tripIdStr).maybeSingle();
    const tr = tNo as { id?: string; trip_no?: string; tripNo?: string } | null;

    const stopCreated = Boolean(already) || Boolean(doId || soId);
    return {
      state: 'WIRED',
      trip: tr
        ? { id: tripIdStr, trip_no: (tr.tripNo ?? tr.trip_no ?? '') }
        : { id: tripIdStr, trip_no: '' },
      stopCreated,
      ...(stopCreated ? {} : {
        stopSkippedReason:
          'This Sales Order has no Delivery Order yet, so there is no stop to put on the lorry — the date is saved, but the job will not appear on a driver sheet until the DO exists.',
      }),
    };
  } catch (e) {
    return {
      state: 'FAILED',
      reason: `trip wiring failed: ${String((e as Error)?.message ?? e).slice(0, 160)}`,
    };
  }
}

const ASSR_STOP_TYPE: Record<'customer_pickup' | 'delivery' | 'inspection', string> = {
  customer_pickup: 'PICKUP',
  delivery:        'DELIVERY',
  inspection:      'INSPECTION',
};

async function scheduleAssrOntoTrip(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  c: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  caseId: number,
  jobKind: 'customer_pickup' | 'delivery' | 'inspection',
  p: z.infer<typeof scheduleSchema>,
): Promise<TripWiring> {
  try {
    const user = c.get('user') as { id?: string } | null;
    const stopType = ASSR_STOP_TYPE[jobKind];
    const dateCol = jobKind === 'customer_pickup' ? 'customer_pickup_at'
      : jobKind === 'inspection' ? 'inspection_visit_at'
      : 'do_date';

    /* Case snapshot (customer / address) + the leg's own date, from public.assr_cases
       via c.env.DB (same path the ASSR board union uses). The leg date is the trip's
       default date so a crew-only edit (no scheduleDate) still lands on the right day.
       company-scope: deliberately UNSCOPED, and safe — reachable only after the
       ASSR branch's assrOpenCaseGuardSql has 404'd any case outside the caller's
       granted companies. Same shape as routes/assr.ts (:2672, :1116). */
    const a = (await c.env.DB.prepare(
      `SELECT customer_name AS customer_name, ${dateCol} AS leg_date,
              addr1 AS addr1, addr2 AS addr2, addr3 AS addr3, addr4 AS addr4
         FROM assr_cases WHERE id = ?`,
    ).bind(caseId).first()) as {
      customer_name: string | null; leg_date: string | null;
      addr1: string | null; addr2: string | null; addr3: string | null; addr4: string | null;
    } | null;
    const customerName = a?.customer_name ?? null;
    const address = [a?.addr1, a?.addr2, a?.addr3, a?.addr4].filter(Boolean).join(', ') || null;

    const tripDate = dateOrNull(p.tripDate) ?? dateOrNull(p.scheduleDate) ?? dateOrNull(a?.leg_date) ?? todayMyt();
    let tripId = p.tripId ?? null;
    if (!tripId && p.lorryId) {
      const { data: found } = await sb.from('trips').select('id, trip_no')
        .eq('lorry_id', p.lorryId).eq('trip_date', tripDate).neq('status', 'CANCELLED').limit(1);
      const hit = ((found ?? []) as Array<{ id: string }>)[0];
      if (hit) tripId = hit.id;
    }
    if (!tripId) {
      if (!p.lorryId) return { state: 'NOT_REQUESTED' };
      const isOutsourced = await deriveTripOutsourced(sb, p.lorryId);
      const { data: created, error: tErr } = await insertWithDocNoRetry<{ id: string; trip_no: string }>(
        () => nextTripNo(sb),
        (tripNo) => sb.from('trips').insert({
          company_id:    activeCompanyId(c),
          trip_no:       tripNo,
          trip_date:     tripDate,
          lorry_id:      p.lorryId,
          driver_id:     p.driverId ?? null,
          warehouse_id:  p.warehouseId ?? null,
          trip_type:     'DELIVERY',
          status:        'PLANNED',
          is_outsourced: isOutsourced,
          created_by:    user?.id ?? null,
        }).select('id, trip_no').single(),
      );
      if (tErr || !created) {
        return {
          state: 'FAILED',
          reason: tErr
            ? `could not create the trip: ${String((tErr as { message?: string }).message ?? tErr).slice(0, 160)}`
            : 'could not create the trip: the insert returned no row',
        };
      }
      tripId = (created as { id: string }).id;
    }
    const tripIdStr = tripId as string;

    const others = await otherTripStops(sb, 'assr_case_id', caseId, stopType, tripIdStr);
    if (others.state !== 'MOVABLE') return { state: 'FAILED', reason: `the leg was not placed on the trip: ${others.reason}` };

    const { data: existing } = await sb.from('trip_stops').select('id')
      .eq('trip_id', tripIdStr).eq('assr_case_id', caseId).eq('stop_type', stopType).limit(1);
    const already = ((existing ?? []) as Array<{ id: string }>)[0];
    if (!already) {
      const { data: cntRows } = await sb.from('trip_stops').select('stop_no').eq('trip_id', tripIdStr);
      const nextStopNo = ((cntRows ?? []) as Array<{ stop_no?: number; stopNo?: number }>)
        .reduce((m, r) => Math.max(m, Number(r.stopNo ?? r.stop_no ?? 0)), 0) + 1;

      let lorryIdForNo = p.lorryId ?? null;
      if (!lorryIdForNo) {
        const { data: tRow } = await sb.from('trips').select('lorry_id').eq('id', tripIdStr).maybeSingle();
        const tr = tRow as { lorry_id?: string | null; lorryId?: string | null } | null;
        lorryIdForNo = (tr?.lorryId ?? tr?.lorry_id ?? null) as string | null;
      }
      const dpNo = await mintDpNoForLorry(sb, { tripDate, lorryId: lorryIdForNo });

      await sb.from('trip_stops').insert({
        company_id:    activeCompanyId(c),
        trip_id:       tripIdStr,
        stop_no:       nextStopNo,
        stop_type:     stopType,
        assr_case_id:  caseId,
        customer_name: customerName,
        address,
        revenue_sen: 0,
        dp_no:         dpNo,
      });
    }

    const { error: staleErr } = others.stopIds.length
      ? await sb.from('trip_stops').delete()
        .eq('assr_case_id', caseId).eq('stop_type', stopType).neq('trip_id', tripIdStr).in('id', others.stopIds)
      : { error: null };
    if (staleErr) {
      return {
        state: 'FAILED',
        reason: `the leg was placed on the new trip but the previous one could not be cleared — it may be counted twice: ${String((staleErr as { message?: string }).message ?? staleErr).slice(0, 120)}`,
      };
    }

    const { data: tNo } = await sb.from('trips').select('id, trip_no').eq('id', tripIdStr).maybeSingle();
    const tr = tNo as { trip_no?: string; tripNo?: string } | null;
    return { state: 'WIRED', trip: { id: tripIdStr, trip_no: (tr?.tripNo ?? tr?.trip_no ?? '') } };
  } catch (e) {
    return {
      state: 'FAILED',
      reason: `ASSR trip wiring failed: ${String((e as Error)?.message ?? e).slice(0, 160)}`,
    };
  }
}
