import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { idempotentInit } from '../../../lib/idempotency';
import { serviceNotify } from './dialog-service';
import { afterOnsiteConfirm } from './onsite-twin-queries';
import { invalidateSoLists } from './sales-order-queries';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import { useDocByRef, type DocRefSpec } from '../../../lib/docRef';

export { useMfgSalesOrderDetail, useSalesOrderPayments } from './sales-order-queries';

export type DeliverableSoLine = {
  soItemId: string;
  docNo: string;
  debtorCode: string | null;
  debtorName: string | null;
  itemCode: string;
  itemGroup: string | null;
  description: string | null;
  description2: string | null;
  uom: string | null;
  qty: number;
  unitPriceSen: number;
  unitCostSen: number;
  discountSen: number;
  variants: unknown;
  delivered: number;
  returned: number;
  remaining: number;
  soRef?: string | null;
  soCustomerSoNo?: string | null;
  notReady: { status: 'PARTIAL' | 'PENDING'; reason: string } | null;
};

export const useDoCustomerNames = () => useQuery({
  queryKey: ['mfg-delivery-orders', 'customer-names'],
  queryFn: () => authedFetch<{ names: string[] }>(`/delivery-orders-mfg/customer-names`).then((r) => r.names),
  staleTime: 5 * 60_000,
  retry: retryUnlessClientError,
});

export const useDeliverableSoLines = () => useQuery({
  queryKey: ['mfg-delivery-orders', 'deliverable-so-lines'],
  queryFn: () => authedFetch<{ lines: DeliverableSoLine[] }>(
    `/delivery-orders-mfg/deliverable-so-lines`,
  ).then((r) => r.lines),
  staleTime: 30_000,
  retry: retryUnlessClientError,
});

export type DeliverableSoPage = { lines: DeliverableSoLine[]; nextCursor: string | null; pageSize: number };

export const DELIVERABLE_SO_PAGE_SIZE = 100;

export function deliverableSoPageUrl(q: string, cursor: string | null, limit = DELIVERABLE_SO_PAGE_SIZE): string {
  const p = new URLSearchParams({ limit: String(limit) });
  if (cursor) p.set('cursor', cursor);
  if (q.trim()) p.set('q', q.trim());
  return `/delivery-orders-mfg/deliverable-so-lines?${p.toString()}`;
}

export const useDeliverableSoLinesPaged = (q: string, opts: { enabled?: boolean } = {}) => useInfiniteQuery({
  queryKey: ['mfg-delivery-orders', 'deliverable-so-lines', 'paged', q],
  enabled: opts.enabled ?? true,
  initialPageParam: null as string | null,
  queryFn: ({ pageParam, signal }) => authedFetch<DeliverableSoPage>(deliverableSoPageUrl(q, pageParam), { signal }),
  getNextPageParam: (last) => last.nextCursor,
  placeholderData: (prev) => prev,
  staleTime: 30_000,
  retry: false,
});

export const useDeliverableSoLinesForDocs = (docNos: readonly string[]) => useQuery({
  queryKey: ['mfg-delivery-orders', 'deliverable-so-lines', 'docs', [...docNos].sort().join(',')],
  enabled: docNos.length > 0,
  queryFn: () => authedFetch<{ lines: DeliverableSoLine[] }>(
    `/delivery-orders-mfg/deliverable-so-lines?docNos=${encodeURIComponent(docNos.join(','))}`,
  ).then((r) => r.lines),
  staleTime: 30_000,
  retry: retryUnlessClientError,
});

/* SO customer/delivery header for the New-DO form's PREFILL. Reads the dedicated
   company-UNSCOPED backend endpoint (GET /delivery-orders-mfg/so-convert-header)
   rather than the full, company+sales-scoped /mfg-sales-orders/:docNo detail: a
   2990-mirrored SO (company 2) is routinely converted while browsing as Houzs,
   and the scoped detail 404s for that cross-company doc — which used to leave
   the desktop DO form's customer name/phone/email/address/salesperson blank even
   though the line items carried over. This mirrors what POST /from-sos already
   reads server-side, so the reviewable form prefills the SAME customer the
   server-side conversion would stamp. */
export type SoConvertHeader = {
  doc_no: string;
  debtor_code: string | null;
  debtor_name: string | null;
  agent: string | null;
  salesperson_id: string | null;
  address1: string | null;
  address2: string | null;
  address3: string | null;
  address4: string | null;
  city: string | null;
  customer_state: string | null;
  postcode: string | null;
  phone: string | null;
  email: string | null;
  customer_type: string | null;
  building_type: string | null;
  venue: string | null;
  venue_id: string | null;
  ref: string | null;
  po_doc_no: string | null;
  customer_so_no: string | null;
  sales_location: string | null;
  customer_delivery_date: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  emergency_contact_relationship: string | null;
};

export const useSoConvertHeader = (docNo: string | null) => useQuery({
  queryKey: ['mfg-delivery-orders', 'so-convert-header', docNo],
  enabled: !!docNo,
  queryFn: () => authedFetch<{ header: SoConvertHeader }>(
    `/delivery-orders-mfg/so-convert-header/${encodeURIComponent(docNo!)}`,
  ).then((r) => r.header),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export const useDeliverableSoLinesForDoc = (docNo: string | null) => useQuery({
  queryKey: ['mfg-delivery-orders', 'deliverable-so-lines', docNo],
  enabled: !!docNo,
  queryFn: () => authedFetch<{ lines: DeliverableSoLine[] }>(
    `/delivery-orders-mfg/deliverable-so-lines?docNos=${encodeURIComponent(docNo!)}`,
  ).then((r) => r.lines),
  staleTime: 30_000,
  retry: retryUnlessClientError,
});

export type SoConversionSource = {
  soDocNo: string | null;
  companyId: number | null;
  debtorCode: string | null;
  customerName: string | null;
  customerSoRef: string | null;
  phone: string | null;
  email: string | null;
  customerType: string | null;
  salesperson: string | null;
  salespersonId: string | null;
  agent: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  customerState: string | null;
  postcode: string | null;
  customerCountry: string | null;
  salesLocation: string | null;
  buildingType: string | null;
  branding: string | null;
  venue: string | null;
  venueId: string | null;
  customerDeliveryDate: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelationship: string | null;
  currency: string;
};

export const useSoConversionSource = (docNo: string | null) => useQuery({
  queryKey: ['mfg-delivery-orders', 'so-source', docNo],
  enabled: !!docNo,
  queryFn: () => authedFetch<{ source: SoConversionSource; missing: string[] }>(
    `/delivery-orders-mfg/so-source/${encodeURIComponent(docNo!)}`,
  ),
  staleTime: 30_000,
  retry: 1,
});

const releaseSoSideQueries = (qc: ReturnType<typeof useQueryClient>) => {
  invalidateSoLists(qc);
  qc.invalidateQueries({ queryKey: ['mfg-sales-order-detail'] });
  qc.invalidateQueries({ queryKey: ['mfg-delivery-orders', 'deliverable-so-lines'], refetchType: 'all' });
  void qc.invalidateQueries({ queryKey: ['inventory'] });
};

export const useMfgDeliveryOrders = (status?: string) => useQuery({
  queryKey: ['mfg-delivery-orders', status ?? 'all'],
  queryFn: () => authedFetch<{ deliveryOrders: any[] }>(`/delivery-orders-mfg${status ? `?status=${status}` : ''}`),
  staleTime: 30_000,
  retry: retryUnlessClientError,
  retryDelay: 800,
});

export function doListSearchParams(f: { from?: string; to?: string; status?: string; type?: string; q?: string; sort?: string; debtorNames?: string[]; currencies?: string[] }): URLSearchParams {
  const usp = new URLSearchParams();
  if (f.status) usp.set('status', f.status);
  if (f.type) usp.set('type', f.type);
  if (f.from) usp.set('from', f.from);
  if (f.to) usp.set('to', f.to);
  if (f.q && f.q.trim()) usp.set('q', f.q.trim());
  if (f.sort) usp.set('sort', f.sort);
  if (f.debtorNames && f.debtorNames.length) usp.set('debtorNames', JSON.stringify(f.debtorNames));
  if (f.currencies && f.currencies.length) usp.set('currencies', JSON.stringify(f.currencies));
  return usp;
}

export function useMfgDeliveryOrdersPaged(params: { from?: string; to?: string; enabled: boolean; page: number; pageSize: number; status?: string; type?: string; q?: string; sort?: string; debtorNames?: string[]; currencies?: string[] }) {
  const { enabled, page, pageSize, status, type, q, sort, debtorNames, currencies, from, to } = params;
  const usp = doListSearchParams({ status, type, q, sort, debtorNames, currencies, from, to });
  usp.set('page', String(page));
  usp.set('pageSize', String(pageSize));
  return useQuery({
    enabled,
    queryKey: ['mfg-delivery-orders-paged', page, pageSize, status ?? '', type ?? '', q ?? '', sort ?? '', JSON.stringify(debtorNames ?? []), JSON.stringify(currencies ?? []), from ?? '', to ?? ''],
    queryFn: ({ signal }) => authedFetch<{ deliveryOrders: any[]; total: number; page: number; pageSize: number; statusCounts: { all: number; open: number; in_transit: number; delivered: number; cancelled: number }; typeCounts?: Record<string, number>; ownOnly?: boolean }>(`/delivery-orders-mfg?${usp.toString()}`, { signal }),
    placeholderData: (prev: any) => prev,
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
}

type DeliveryOrderDetail = { deliveryOrder: any; items: any[] };
export const DELIVERY_ORDER_REF: DocRefSpec<DeliveryOrderDetail> = {
  detailKey: (recordId) => ['mfg-delivery-order-detail', recordId],
  refKey: (docNumber) => ['mfg-delivery-order-ref', docNumber],
  fetchDetail: (ref) => authedFetch<DeliveryOrderDetail>(`/delivery-orders-mfg/${encodeURIComponent(ref)}`),
  recordIdOf: (detail) => String(detail.deliveryOrder.id),
  docNumberOf: (detail) => detail.deliveryOrder.do_number ?? null,
  pagePath: (ref) => `/scm/delivery-orders/${encodeURIComponent(ref)}`,
};
export const useMfgDeliveryOrderDetail = (ref: string | null) => useDocByRef(DELIVERY_ORDER_REF, ref);

/* `idempotencyKey` is OPTIONAL and must be destructured OUT of the body — the
   rest-spread would otherwise post it as a DO field. Pass one per DO intent (see
   lib/idempotency.ts): the middleware then replays the first response — the SAME
   doNumber — instead of raising a second DO that ships the goods twice.
   Omitting it is exactly today's behaviour (the middleware no-ops).

   A duplicate DO is not just a duplicate row: it decrements stock again and
   carries into SI. */
export const useCreateMfgDeliveryOrder = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ idempotencyKey, ...body }: { idempotencyKey?: string } & Record<string, unknown>) =>
      authedFetch<{ id: string; doNumber: string }>(
        `/delivery-orders-mfg`,
        idempotentInit(idempotencyKey, { method: 'POST', body: JSON.stringify(body) }),
      ),
    onSuccess: (made, vars) => {
      qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] });
      releaseSoSideQueries(qc);
      if (vars.asDraft !== true) afterOnsiteConfirm('do', made.id, () => { void qc.invalidateQueries({ queryKey: ['grns'] }); });
    },
  });
};

export type DoDeliveryEvidence = {
  signatureData?: string;
  podKey?: string;
  podKeys?: string[];
  podLat?: number;
  podLng?: number;
  podAccuracyM?: number;
  podLocatedAt?: string;
  deliveredOn?: string;
};

export const useUpdateMfgDeliveryOrderStatus = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, evidence }: { id: string; status: string; evidence?: DoDeliveryEvidence }) =>
      authedFetch(`/delivery-orders-mfg/${id}/status`, {
        method: 'PATCH', body: JSON.stringify({ status, ...(evidence ?? {}) }),
      }),
    onSuccess: (_, vars) => {
      refreshAfterDoStatus(qc, vars.id);
      if (vars.status !== 'DRAFT' && vars.status !== 'CANCELLED') {
        afterOnsiteConfirm('do', vars.id, () => { void qc.invalidateQueries({ queryKey: ['onsite-twin', 'do', vars.id] }); void qc.invalidateQueries({ queryKey: ['grns'] }); });
      }
    },
    onError: (err) => {
      serviceNotify({ title: 'Status update failed', body: err instanceof Error ? err.message : 'Something went wrong.', tone: 'error' });
    },
  });
};

function refreshAfterDoStatus(qc: ReturnType<typeof useQueryClient>, id: string) {
  void qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] });
  void qc.invalidateQueries({ queryKey: ['mfg-delivery-order-detail', id] });
  void qc.invalidateQueries({ queryKey: ['inventory'] });
  releaseSoSideQueries(qc);
}

/* CANCEL a delivery order — the same status route, with the REASON the server
   now refuses a cancel without (400 `reason_required`, owner 2026-09-14:
   「DO cancel need pop out window for reason」; the guard is
   backend/src/scm/routes/document-cancel-routes.ts). Its own hook so `reason`
   is REQUIRED by the type rather than an optional field on the status hook a
   caller could forget. No onError: the one caller
   (pages/scm-v2/use-do-cancel-action.ts) reports the refusal itself, and a
   second notice here would say it twice. */
export const useCancelMfgDeliveryOrder = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      authedFetch<{ deliveryOrder: { id: string; status: string }; movementErrors?: string[] }>(`/delivery-orders-mfg/${id}/status`, {
        method: 'PATCH', body: JSON.stringify({ status: 'CANCELLED', reason }),
      }),
    onSuccess: (_, vars) => refreshAfterDoStatus(qc, vars.id),
  });
};

/* DO REVERT — the Ops-lead exception power (undo a wrong scan / accidental
   dispatch). POSTs to the dedicated revert route, NOT the status PATCH (which
   refuses a shipped→pre-ship move). The server enforces the capability, the legal
   transitions, the downstream lock and the inventory reversal; this hook just
   invalidates the same queries a status change does — a revert to DRAFT restores
   stock and releases the SO. */
export const useRevertMfgDeliveryOrder = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, toStatus, reason }: { id: string; toStatus: 'LOADED' | 'DRAFT'; reason: string }) =>
      authedFetch(`/delivery-orders-mfg/${id}/revert`, {
        method: 'POST', body: JSON.stringify({ toStatus, reason }),
      }),
    onSuccess: (_, vars) => {
      void qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] });
      void qc.invalidateQueries({ queryKey: ['mfg-delivery-order-detail', vars.id] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
      releaseSoSideQueries(qc);
    },
    onError: (err) => {
      void serviceNotify({ title: 'Revert failed', body: err instanceof Error ? err.message : 'Something went wrong.', tone: 'error' });
    },
  });
};

export const useUpdateMfgDeliveryOrderHeader = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
      authedFetch<{ ok: boolean }>(`/delivery-orders-mfg/${id}`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] });
      qc.invalidateQueries({ queryKey: ['mfg-delivery-order-detail', vars.id] });
    },
  });
};

export const useAddMfgDeliveryOrderItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...item }: { id: string } & Record<string, unknown>) =>
      authedFetch<{ item: unknown }>(`/delivery-orders-mfg/${id}/items`, {
        method: 'POST', body: JSON.stringify(item),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['mfg-delivery-order-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] });
      releaseSoSideQueries(qc);
    },
  });
};

export const useUpdateMfgDeliveryOrderItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, itemId, ...item }: { id: string; itemId: string } & Record<string, unknown>) =>
      authedFetch<{ ok: boolean }>(`/delivery-orders-mfg/${id}/items/${itemId}`, {
        method: 'PATCH', body: JSON.stringify(item),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['mfg-delivery-order-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] });
      releaseSoSideQueries(qc);
    },
  });
};

export const useDeleteMfgDeliveryOrderItem = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, itemId }: { id: string; itemId: string }) =>
      authedFetch<void>(`/delivery-orders-mfg/${id}/items/${itemId}`, { method: 'DELETE' }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['mfg-delivery-order-detail', vars.id] });
      qc.invalidateQueries({ queryKey: ['mfg-delivery-orders'] });
      releaseSoSideQueries(qc);
    },
  });
};
