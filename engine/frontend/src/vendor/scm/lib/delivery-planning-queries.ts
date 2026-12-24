import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { invalidateSoLists } from './sales-order-queries';
import { serviceNotify } from './dialog-service';
import { afterOnsiteConfirm } from './onsite-twin-queries';
import { idempotentInit, newIdempotencyKey } from '../../../lib/idempotency';

export const DELIVERY_STATES = [
  'PENDING_DELIVERY', 'PENDING_SCHEDULE', 'OVERDUE', 'DELIVERED',
] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

export const DELIVERY_STATE_LABEL: Record<DeliveryState, string> = {
  PENDING_DELIVERY: 'Pending Delivery',
  PENDING_SCHEDULE: 'Pending Schedule',
  OVERDUE: 'Overdue',
  DELIVERED: 'Delivered',
};

export const MESSAGE_STATUSES = [
  'To Send Delivery Date', 'Pending Customer Reply (D)', 'Pending Reschedule (D)',
  'Done Scheduling', 'Not Sent (D)', 'Pending Reschedule (A)', 'Not Sent (A)',
  'Invalid Data', '3 Days Reminder Sent (Time)', '1 Day Reminder Sent (Driver)',
  '7 Days Balance Reminder Sent', 'To Send Delivery Time', 'Done Delivery Time',
  'To Send Driver Info', 'Done Driver Information', 'To Send Collect Balance',
  'Done Balance Collection', 'To Send Postpone Reason', 'Done Postpone Reason',
  'To Remind Customer Reply (1)', 'To Remind Customer Reply (2)',
  'To Remind Customer Reply (3)', 'Done Remind',
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const AMEND_REASONS = [
  'Unexpected transport scheduling issues',
  'Unforeseen medical leave for our assigned driver',
  'Sudden mechanical breakdown of our delivery vehicle',
  'Unavoidable technical issues with our transport arrangement',
  'Our strict quality control checks',
  'Materials being temporarily out of stock',
  'Unforeseen production constraints',
] as const;

export type RegionCode = string;
export type RegionKey = 'ALL' | RegionCode;

export type PlanningRowType = 'so' | 'assr' | 'dp' | 'project';
export type AssrJobKind = 'customer_pickup' | 'delivery' | 'inspection';

export type PlanningOrder = {
  row_type: PlanningRowType;
  dp_job_type?: string | null;
  dp_no?: string | null;
  assr_id: number | null;
  ref: string | null;
  job_kind: AssrJobKind | null;
  so_doc_no: string;
  debtor_code: string | null;
  debtor_name: string | null;
  phone: string | null;
  agent?: string | null;
  salesperson_id?: string | null;
  venue?: string | null;
  branding: string | null;
  status: string;
  delivery_state: DeliveryState;
  delivery_state_override: string | null;
  delivery_message_status: string | null;
  disposal_request: string | null;
  dp_remark: string | null;
  balance_sen: number;
  /* Live balance (= local_total − Σpayments, from the SO-list payment-totals
     view); null when the view has no row → fall back to balance_sen. */
  balance_sen_live: number | null;
  local_total_sen: number;
  so_date: string | null;
  customer_delivery_date: string | null;
  amend_date_from_customer: string | null;
  amended_delivery_date: string | null;
  amend_reason: string | null;
  effective_delivery_date: string | null;
  processing_date: string | null;
  po_locked: boolean | null;
  days_left: number | null;
  address: string | null;
  postcode: string | null;
  building_type: string | null;
  possession_date: string | null;
  house_type: string | null;
  replacement_disposal: string | null;
  referral: string | null;
  so_ref?: string | null;
  po_nos?: string[];
  time_range: string | null;
  time_confirmed: boolean | null;
  arrival_at: string | null;
  departure_at: string | null;
  shipout_date: string | null;
  customer_delivered_date: string | null;
  eta_arriving_port: string | null;
  delivery_substatus: string | null;
  arrives_em_warehouse_date: string | null;
  em_delivery_status: string | null;
  consignment_no: string | null;
  vessel_voyage: string | null;
  etd_port_klang: string | null;
  bs_delivery_date: string | null;
  esb_remarks: string | null;
  bs_remarks: string | null;
  ctn: string | null;
  em_delivered_date: string | null;
  do_date: string | null;
  has_pod?: boolean;
  delivered_at?: string | null;
  pod_r2_key?: string | null;
  pod_lat?: number | null;
  stock_status: string;
  stock_remark: string;
  is_main_ready: boolean;
  is_ship_ready: boolean;
  company_code?: string | null;
  region: RegionCode;
  regions: RegionCode[];
  warehouse_id: string | null;
  warehouse_code: string | null;
  warehouse_name: string | null;
  customer_state: string | null;
  delivered_qty: number;
  remaining_qty: number;
  crew: {
    driver: string | null; helper: string | null; lorry: string | null;
    driver_1_name: string | null; driver_1_ic: string | null; driver_1_contact: string | null;
    driver_2_name: string | null;
    helper_1_name: string | null; helper_2_name: string | null;
    lorry_plate: string | null;
  } | null;
  delivery_orders: Array<{ id: string; do_number: string; status: string }>;
  arrangement_stage?: ArrangementStage | null;
  trip_id?: string | null;
  trip_no?: string | null;
  trip_date?: string | null;
  trip_stop_no?: number | null;
  trip_eta_offset_s?: number | null;
};

export type ArrangementStage = 'PENDING_DATE' | 'PENDING_TIME' | 'TIME_ARRANGED';

export const ARRANGEMENT_STAGE_LABEL: Record<ArrangementStage, string> = {
  PENDING_DATE: 'Pending Date Arrangement',
  PENDING_TIME: 'Pending Time Arrangement',
  TIME_ARRANGED: 'Time arranged',
};

export type DateArrangement = 'PENDING_DATE' | 'DATE_ARRANGED';
export const DATE_ARRANGEMENT_LABEL: Record<DateArrangement, string> = {
  PENDING_DATE: 'Pending Date Arrangement',
  DATE_ARRANGED: 'Date arranged',
};

export function dateArrangementOf(o: Pick<PlanningOrder, 'arrangement_stage'>): DateArrangement | null {
  const stage = o.arrangement_stage;
  if (stage === undefined) return 'PENDING_DATE';
  if (stage === null) return null;
  return stage === 'PENDING_DATE' ? 'PENDING_DATE' : 'DATE_ARRANGED';
}

export type TimeArrangement = 'PENDING_TIME' | 'TIME_ARRANGED';
export function timeArrangementOf(o: Pick<PlanningOrder, 'arrangement_stage'>): TimeArrangement | null {
  const stage = o.arrangement_stage;
  if (stage === undefined) return 'PENDING_TIME';
  if (stage === 'PENDING_TIME' || stage === 'TIME_ARRANGED') return stage;
  return null;
}

export function arrangementStageLabel(o: Pick<PlanningOrder, 'arrangement_stage'>): string {
  const stage = o.arrangement_stage;
  if (stage == null) return '';
  return ARRANGEMENT_STAGE_LABEL[stage] ?? '';
}

export type PlanningCounts = Record<'ALL' | DeliveryState, number>;

export type PlanningResponse = {
  orders: PlanningOrder[];
  counts: PlanningCounts;
  regions: Array<{ key: RegionKey; label: string }>;
};

export function useDeliveryPlanning(opts: { region?: string; state?: string }) {
  const region = opts.region ?? 'ALL';
  const state = opts.state ?? 'ALL';
  return useQuery({
    queryKey: ['delivery-planning', region, state],
    queryFn: () => {
      const params = new URLSearchParams();
      if (region !== 'ALL') params.set('region', region);
      if (state !== 'ALL') params.set('state', state);
      const qs = params.toString();
      return authedFetch<PlanningResponse>(`/delivery-planning${qs ? `?${qs}` : ''}`);
    },
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
}

export type PlanningLineItem = {
  id: string;
  doc_no: string | null;
  item_group: string | null;
  item_code: string | null;
  description: string | null;
  description2: string | null;
  uom: string | null;
  qty: number | null;
  unit_price_sen: number | null;
  discount_sen: number | null;
  total_sen: number | null;
  variants: Record<string, unknown> | null;
  stock_status: string | null;
  cancelled: boolean | null;
};

/* Expand-row lines for one SO on the SHARED cross-company board. Uses the
   dedicated /delivery-planning/:docNo/lines endpoint (scoped to the caller's
   ALLOWED companies) instead of the PER-COMPANY SO detail — so expanding a
   cross-company (e.g. 2990) row while browsing as Houzs no longer 404s. Lazy
   (enabled only when a docNo is set) + cached by docNo. */
export function useDeliveryPlanningLines(docNo: string | null | undefined) {
  return useQuery({
    queryKey: ['delivery-planning', 'lines', docNo],
    enabled: !!docNo,
    queryFn: () =>
      authedFetch<{ items: PlanningLineItem[] }>(
        `/delivery-planning/${encodeURIComponent(docNo!)}/lines`,
      ).then((r) => r.items),
    staleTime: 30_000,
  });
}

export const HC_SUBSTATUS_VALUES = [
  'Pending Pickup', 'Done Shipout', 'Arrives EM Warehouse',
  'Done Delivered', 'Confirm', 'House Not Ready', 'Request Hold',
] as const;
export type HcSubstatus = (typeof HC_SUBSTATUS_VALUES)[number];

export type HcFieldsPatch = {
  possessionDate?: string | null;
  houseType?: string | null;
  replacementDisposal?: string | null;
  referral?: string | null;
  deliveryMessageStatus?: string | null;
  disposalRequest?: string | null;
  dpRemark?: string | null;
  amendReason?: string | null;
  timeRange?: string | null;
  timeConfirmed?: boolean | null;
  arrivalAt?: string | null;
  departureAt?: string | null;
  shipoutDate?: string | null;
  customerDeliveredDate?: string | null;
  etaArrivingPort?: string | null;
  deliverySubstatus?: string | null;
  emDeliveryStatus?: string | null;
  consignmentNo?: string | null;
  vesselVoyage?: string | null;
  etdPortKlang?: string | null;
  bsDeliveryDate?: string | null;
  esbRemarks?: string | null;
  bsRemarks?: string | null;
  ctn?: string | null;
  emDeliveredDate?: string | null;
};

export type HcFieldsResult = {
  ok: true;
  written: { so: boolean; do: boolean };
  do_id: string | null;
  so_doc_no: string | null;
  no_do_hint: string | null;
};

export function useUpdateDeliveryFields() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ type, id, ...body }: { type: 'so' | 'do'; id: string } & HcFieldsPatch) =>
      authedFetch<HcFieldsResult>(`/delivery-planning/${type}/${id}/fields`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['delivery-planning'] }),
  });
}

export const DP_JOB_TYPES = [
  'DELIVERY', 'PICKUP', 'SERVICE', 'SETUP', 'DISMANTLE', 'SUPPLIER_PICKUP', 'INSPECTION',
  'TRANSFER', 'LORRY_SERVICE',
] as const;
export type DpJobType = (typeof DP_JOB_TYPES)[number];

export const DP_JOB_TYPE_LABEL: Record<DpJobType, string> = {
  DELIVERY: 'Delivery',
  PICKUP: 'Pickup',
  SERVICE: 'Service',
  SETUP: 'Setup',
  DISMANTLE: 'Dismantle',
  SUPPLIER_PICKUP: 'Supplier Pickup',
  INSPECTION: 'Inspection',
  TRANSFER: 'Transfer Item',
  LORRY_SERVICE: 'Lorry Service',
};

export type DpEntry =
  | { key: string; label: string; mode: 'create'; jobType: DpJobType }
  | { key: string; label: string; mode: 'schedule'; scheduleType: 'so' }
  | { key: string; label: string; mode: 'schedule'; scheduleType: 'assr'; jobKind: AssrJobKind };

export const DP_ENTRY_MENU: readonly DpEntry[] = [
  { key: 'SETUP',           label: 'Setup',            mode: 'create', jobType: 'SETUP' },
  { key: 'DISMANTLE',       label: 'Dismantle',        mode: 'create', jobType: 'DISMANTLE' },
  { key: 'SUPPLIER_PICKUP', label: 'Supplier',         mode: 'create', jobType: 'SUPPLIER_PICKUP' },
  { key: 'TRANSFER',        label: 'Transfer item',    mode: 'create', jobType: 'TRANSFER' },
  { key: 'LORRY_SERVICE',   label: 'Lorry service',    mode: 'create', jobType: 'LORRY_SERVICE' },
  { key: 'ASSR_INSPECTION', label: 'ASSR - Inspection', mode: 'schedule', scheduleType: 'assr', jobKind: 'inspection' },
  { key: 'ASSR_PICKUP',     label: 'ASSR - Pickup',    mode: 'schedule', scheduleType: 'assr', jobKind: 'customer_pickup' },
  { key: 'ASSR_SERVICE',    label: 'ASSR - Service',   mode: 'schedule', scheduleType: 'assr', jobKind: 'delivery' },
  { key: 'DELIVERY_ORDER',  label: 'Delivery order',   mode: 'schedule', scheduleType: 'so' },
] as const;

export const DP_CREATABLE_JOB_TYPES = DP_ENTRY_MENU
  .filter((e): e is Extract<DpEntry, { mode: 'create' }> => e.mode === 'create')
  .map((e) => e.jobType);

export const ASSR_JOB_KIND_LABEL: Record<AssrJobKind, string> = {
  customer_pickup: 'Pickup',
  inspection: 'Inspection',
  delivery: 'Service',
};
export const assrJobKindLabel = (kind: AssrJobKind | null | undefined): string =>
  ASSR_JOB_KIND_LABEL[(kind ?? 'delivery') as AssrJobKind] ?? 'Service';

export const dpJobTypeLabel = (value: string | null | undefined): string => {
  const key = (value ?? '').toUpperCase();
  if (key in DP_JOB_TYPE_LABEL) return DP_JOB_TYPE_LABEL[key as DpJobType];
  return (value ?? '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
};

export type DpOrderCreate = {
  jobType: DpJobType;
  soDocNo?: string;
  supplierId?: string;
  projectId?: number;
  assrCaseId?: number;
  lorryId?: string;
  workshopId?: string;
  stockTransferId?: string;
  warehouseId?: string;
  requestedDate?: string;
  remark?: string;
  overrides?: Record<string, string | null>;
};
export function useCreateDpOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: DpOrderCreate) =>
      authedFetch<{ dpOrder: unknown }>(`/dp-orders`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['delivery-planning'] }),
  });
}

export function useCancelDpOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{
        stopRemoved?: { failed?: boolean; reason?: string };
        lorryUnblocked?: { removed?: boolean; failed?: boolean; reason?: string };
      }>(
        `/dp-orders/${id}/cancel`, { method: 'POST', body: JSON.stringify({}) },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['delivery-planning'] }),
  });
}

export type ScheduleDpOrderVars = { id: string; lorryId: string; tripDate: string; tripId?: string };
export type ScheduleDpOrderResult = {
  dpOrder: unknown;
  dp_no: string | null;
  tripStop: { id: string | null; failed: boolean; reason?: string };
  lorryBlocked?: { blocked: boolean; failed: boolean; reason?: string };
};
export function useScheduleDpOrder() {
  const qc = useQueryClient();
  return useMutation<ScheduleDpOrderResult, Error, ScheduleDpOrderVars>({
    mutationFn: ({ id, lorryId, tripDate, tripId }) =>
      authedFetch<ScheduleDpOrderResult>(`/dp-orders/${id}/schedule`, {
        method: 'POST',
        body: JSON.stringify({ lorryId, tripDate, ...(tripId ? { tripId } : {}) }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['delivery-planning'] });
      qc.invalidateQueries({ queryKey: ['scm-trips'] });
      qc.invalidateQueries({ queryKey: ['scm-trip'] });
    },
  });
}

export type DpOrderRow = {
  id: string;
  dp_no: string | null;
  job_type: string;
  party_type: string;
  so_doc_no: string | null;
  do_id: string | null;
  assr_case_id: number | null;
  supplier_id: string | null;
  project_id: number | null;
  party_name: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  address1: string | null;
  address2: string | null;
  address3: string | null;
  address4: string | null;
  city: string | null;
  postcode: string | null;
  state: string | null;
  requested_date: string | null;
  trip_id: string | null;
  trip_stop_id: string | null;
  status: string;
  remark: string | null;
  created_at: string;
  updated_at: string;
  so_agent?: string | null;
  so_salesperson_id?: string | null;
  so_venue?: string | null;
  so_processing_date?: string | null;
  so_total_sen?: number | null;
  project_label?: string | null;
};
export function useDpOrders() {
  return useQuery({
    queryKey: ['delivery-planning', 'dp-orders'],
    queryFn: () => authedFetch<{ dpOrders: DpOrderRow[] }>(`/dp-orders`),
  });
}

export type SendDeliveryMessagesResult = {
  sent: Array<{ phone: string; docNos: string[]; httpCode: number }>;
  failed: Array<{ phone: string; docNos: string[]; error: string }>;
  skipped: Array<{ docNo: string; reason: string }>;
};
export function useSendDeliveryMessages() {
  const qc = useQueryClient();
  return useMutation<SendDeliveryMessagesResult, Error, { docNos: string[] }>({
    mutationFn: (body) =>
      authedFetch<SendDeliveryMessagesResult>(`/delivery-messages/send`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['delivery-messages'] }),
  });
}

export type DeliveryMessageStatus = { success: boolean; http_code: number | null; created_at: string };
export function useDeliveryMessageStatuses(docNos: string[]) {
  return useQuery({
    queryKey: ['delivery-messages', 'statuses', docNos.join(',')],
    enabled: docNos.length > 0,
    queryFn: () =>
      authedFetch<{ statuses: Record<string, DeliveryMessageStatus> }>(`/delivery-messages/statuses`, {
        method: 'POST', body: JSON.stringify({ docNos }),
      }).then((r) => r.statuses),
    staleTime: 30_000,
  });
}

export type ScheduleDeliveryVars = {
  type: 'so' | 'do' | 'assr';
  id: string;
  scheduleDate?: string | null;
  deliveryState?: DeliveryState | null;
  driverId?: string | null;
  lorryId?: string | null;
  helper1Id?: string | null;
  helper2Id?: string | null;
  jobKind?: AssrJobKind | null;
  warehouseId?: string | null;
  tripId?: string | null;
  tripDate?: string | null;
  stopNo?: number;
  etaOffsetS?: number | null;
  legDistanceM?: number | null;
  legDurationS?: number | null;
  threePlCostSen?: number | null;
  driverNameOptimistic?: string | null;
  lorryPlateOptimistic?: string | null;
};

export type ScheduleDeliveryResult = {
  ok: true;
  trip?: { id: string; trip_no: string } | null;
  tripWiring?: { failed: true; reason: string };
};

export function useScheduleDelivery() {
  const qc = useQueryClient();
  return useMutation<ScheduleDeliveryResult, Error, ScheduleDeliveryVars, { snapshots: Array<[readonly unknown[], PlanningResponse]> }>({
    mutationFn: ({ type, id, scheduleDate, deliveryState, driverId, lorryId, helper1Id, helper2Id, jobKind, warehouseId, tripId, tripDate, stopNo, etaOffsetS, legDistanceM, legDurationS, threePlCostSen }) => {
      const body: Record<string, unknown> = {};
      if (scheduleDate !== undefined) body.scheduleDate = scheduleDate;
      if (deliveryState !== undefined) body.deliveryState = deliveryState;
      if (driverId !== undefined) body.driverId = driverId;
      if (lorryId !== undefined) body.lorryId = lorryId;
      if (helper1Id !== undefined) body.helper1Id = helper1Id;
      if (helper2Id !== undefined) body.helper2Id = helper2Id;
      if (jobKind !== undefined) body.jobKind = jobKind;
      if (warehouseId !== undefined) body.warehouseId = warehouseId;
      if (tripId !== undefined) body.tripId = tripId;
      if (tripDate !== undefined) body.tripDate = tripDate;
      if (stopNo !== undefined) body.stopNo = stopNo;
      if (etaOffsetS !== undefined) body.etaOffsetS = etaOffsetS;
      if (legDistanceM !== undefined) body.legDistanceM = legDistanceM;
      if (legDurationS !== undefined) body.legDurationS = legDurationS;
      if (threePlCostSen !== undefined) body.threePlCostSen = threePlCostSen;
      return authedFetch<ScheduleDeliveryResult>(`/delivery-planning/${type}/${id}/schedule`, {
        method: 'PATCH', body: JSON.stringify(body),
      });
    },
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ['delivery-planning'] });
      const entries = qc.getQueriesData<PlanningResponse>({ queryKey: ['delivery-planning'] });
      const snapshots: Array<[readonly unknown[], PlanningResponse]> = [];
      for (const [key, prev] of entries) {
        if (!prev || !Array.isArray(prev.orders)) continue;
        snapshots.push([key, prev]);
        qc.setQueryData<PlanningResponse>(key, {
          ...prev,
          orders: prev.orders.map((o) => {
            const matches = vars.type === 'assr'
              ? o.row_type === 'assr' && String(o.assr_id ?? '') === vars.id
              : o.so_doc_no === vars.id;
            if (!matches) return o;
            const next: PlanningOrder = { ...o };
            if (vars.deliveryState !== undefined && vars.deliveryState !== null) next.delivery_state = vars.deliveryState;
            if (vars.scheduleDate !== undefined) next.amended_delivery_date = vars.scheduleDate;
            if (vars.driverNameOptimistic !== undefined || vars.lorryPlateOptimistic !== undefined) {
              const crew = { ...(o.crew ?? { driver: null, helper: null, lorry: null, driver_1_name: null, driver_1_ic: null, driver_1_contact: null, driver_2_name: null, helper_1_name: null, helper_2_name: null, lorry_plate: null }) };
              if (vars.driverNameOptimistic !== undefined) crew.driver_1_name = vars.driverNameOptimistic;
              if (vars.lorryPlateOptimistic !== undefined) crew.lorry_plate = vars.lorryPlateOptimistic;
              next.crew = crew;
            }
            return next;
          }),
        });
      }
      return { snapshots };
    },
    onError: (err, _vars, ctx) => {
      for (const [key, prev] of ctx?.snapshots ?? []) qc.setQueryData(key, prev);
      serviceNotify({
        title: 'Schedule not saved',
        body: err instanceof Error ? err.message : 'Something went wrong.',
        tone: 'error',
      });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['delivery-planning'] });
      void qc.invalidateQueries({ queryKey: ['fleet-day'] });
      void qc.invalidateQueries({ queryKey: ['scm-trips'] });
    },
  });
}

export type DoCrewVars = {
  doId: string;
  driver1Id?: string | null;
  driver2Id?: string | null;
  helper1Id?: string | null;
  helper2Id?: string | null;
  lorryId?: string | null;
};
export function useAssignDoCrew() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ doId, ...body }: DoCrewVars) =>
      authedFetch<{ ok: true }>(`/delivery-orders-mfg/${doId}/crew`, {
        method: 'PUT', body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['delivery-planning'] });
      qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] });
      void qc.invalidateQueries({ queryKey: ['fleet-day'] });
      void qc.invalidateQueries({ queryKey: ['scm-trips'] });
    },
  });
}

type DeliverablePickLine = { soItemId: string; docNo: string; remaining: number };

export type ConvertSoResult = {
  converted: Array<{ docNo: string; doNumber: string; id: string }>;
  skipped: Array<{ docNo: string; reason: 'already_delivered' }>;
  failed: Array<{ docNo: string; message: string }>;
};

export function useConvertSosToDo() {
  const qc = useQueryClient();

  /* ONE IDEMPOTENCY KEY PER SALES ORDER, held across the whole mount.
     Cutting a DO is a stock write, so a double-fire is a double shipment — the
     shape of the SO-2606-019 double-ship already on record. Mobile's identical
     call carries a key; this one did not, and it is fired from BOTH a single-row
     action and a 4-at-a-time bulk bar.

     Keyed by DOC NO, not by mount, and that is not a variation on mobile's
     scheme — it is what mobile's own comment instructs. Its key is per-mount
     only because MobileDeliveryPlanning renders StopDetail behind an early
     return, so a mount is exactly one stop: "If that early return is ever
     replaced ... this key MUST move onto the order identity". This board is
     precisely that case — one mount converts many SOs — so the identity is the
     SO. A single per-mount key here would post SO #2 under SO #1's claim with a
     different payload and be answered `idempotency_key_reused`, converting the
     first order and failing the rest of the bulk selection.

     Minted lazily on first use and NEVER rotated for the life of the mount, per
     the module's rule that a key is retired by the INTENT ending, not by the
     write succeeding: the two halves of a double-click must find the same key,
     so the retry replays the first DO instead of cutting a second. A genuine
     later re-convert of the same SO (its DO was cancelled, restoring remaining)
     carries a different payload and is refused rather than silently replayed —
     the safe direction, and a board refresh mints fresh keys. */
  const keys = useRef(new Map<string, string>());
  const keyFor = (docNo: string): string => {
    const existing = keys.current.get(docNo);
    if (existing) return existing;
    const minted = newIdempotencyKey();
    keys.current.set(docNo, minted);
    return minted;
  };

  return useMutation<ConvertSoResult, Error, { docNos: string[] }>({
    mutationFn: async ({ docNos }) => {
      const wanted = [...new Set(docNos.filter(Boolean))];
      const out: ConvertSoResult = { converted: [], skipped: [], failed: [] };
      if (wanted.length === 0) return out;

      const qs = wanted.map((d) => encodeURIComponent(d)).join(',');
      const { lines } = await authedFetch<{ lines: DeliverablePickLine[] }>(
        `/delivery-orders-mfg/deliverable-so-lines?docNos=${qs}`,
      );
      const picksByDoc = new Map<string, Array<{ soItemId: string; qty: number }>>();
      for (const l of lines) {
        if (!l.soItemId || !(l.remaining > 0)) continue;
        const arr = picksByDoc.get(l.docNo) ?? [];
        arr.push({ soItemId: l.soItemId, qty: l.remaining });
        picksByDoc.set(l.docNo, arr);
      }

      for (const docNo of wanted) {
        if (!picksByDoc.has(docNo)) out.skipped.push({ docNo, reason: 'already_delivered' });
      }

      const jobs = [...picksByDoc.entries()];
      const LIMIT = 4;
      for (let i = 0; i < jobs.length; i += LIMIT) {
        const batch = jobs.slice(i, i + LIMIT);
        await Promise.all(batch.map(async ([docNo, picks]) => {
          try {
            const res = await authedFetch<{ id: string; doNumber: string }>(
              `/delivery-orders-mfg/from-sos`,
              idempotentInit(keyFor(docNo), { method: 'POST', body: JSON.stringify({ picks }) }),
            );
            out.converted.push({ docNo, doNumber: res.doNumber, id: res.id });
          } catch (e) {
            out.failed.push({ docNo, message: e instanceof Error ? e.message : 'Something went wrong.' });
          }
        }));
      }
      return out;
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['delivery-planning'] });
      for (const made of res.converted) afterOnsiteConfirm('do', made.id, () => { void qc.invalidateQueries({ queryKey: ['grns'] }); });
      qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] });
      qc.invalidateQueries({ queryKey: ['mfg-delivery-orders', 'deliverable-so-lines'], refetchType: 'all' });
      invalidateSoLists(qc);
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}
