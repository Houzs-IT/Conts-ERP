import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch, API_URL, humanApiError } from './authed-fetch';
import { readAuthToken } from '../../../lib/authToken';
import { companyHeader } from '../../../lib/activeCompany';
import { prepareImageForUpload } from '../../../lib/imagePipeline';
import {
  consumeCorrelated,
  correlateError,
  correlatedFetch,
  requestIdFromResponse,
} from '../../../lib/requestCorrelation';
import { writeFailed } from './mutation-error';

export const LORRY_TYPES = [
  'LORRY_10FT', 'LORRY_14FT', 'LORRY_17FT', 'LORRY_21FT', 'VAN', 'OUTSOURCE', 'OTHER',
] as const;
export type LorryType = (typeof LORRY_TYPES)[number];

export const LORRY_TYPE_LABEL: Record<LorryType, string> = {
  LORRY_10FT: '10ft Lorry',
  LORRY_14FT: '14ft Lorry',
  LORRY_17FT: '17ft Lorry',
  LORRY_21FT: '21ft Lorry',
  VAN: 'Van',
  OUTSOURCE: 'Outsource',
  OTHER: 'Other',
};

export type LorryRow = {
  id: string;
  plate: string;
  type: LorryType;
  is_internal?: boolean;
  isInternal?: boolean;
  warehouse_id?: string | null;
  warehouseId?: string | null;
  capacity_m3?: number | string | null;
  capacityM3?: number | string | null;
  capacity_kg?: number | string | null;
  capacityKg?: number | string | null;
  active: boolean;
  notes: string | null;
  created_at: string;
  model?: string | null;
  purchase_date?: string | null;
  purchase_price_sen?: number | null;
  purchase_invoice_key?: string | null;
  purchase_invoice_name?: string | null;
  purchase_invoice_mime?: string | null;
  purchase_invoice_size?: number | null;
  road_tax_expiry?: string | null;
  insurance_expiry?: string | null;
  puspakom_expiry?: string | null;
  max_sets?: number | null;
  max_revenue_sen?: number | null;
  capacity_layer?: CapacityLayer | null;
  length_ft?: number | string | null;
  width_ft?: number | string | null;
  height_ft?: number | string | null;
  threepl_company_id?: string | null;
  threeplCompanyId?: string | null;
};

export const CAPACITY_LAYERS = ['SETS', 'REVENUE', 'BOTH'] as const;
export type CapacityLayer = (typeof CAPACITY_LAYERS)[number];
export const CAPACITY_LAYER_LABEL: Record<CapacityLayer, string> = {
  SETS: 'Sets only',
  REVENUE: 'Revenue only',
  BOTH: 'Sets + Revenue',
};

export type NewLorry = {
  plate: string;
  type: LorryType;
  isInternal?: boolean;
  warehouseId?: string | null;
  capacityM3?: number | null;
  capacityKg?: number | null;
  notes?: string;
  active?: boolean;
  model?: string | null;
  purchaseDate?: string | null;
  manufactureDate?: string | null;
  registrationDate?: string | null;
  inServiceDate?: string | null;
  purchasePriceSen?: number | null;
  roadTaxExpiry?: string | null;
  insuranceExpiry?: string | null;
  puspakomExpiry?: string | null;
  maxSets?: number | null;
  maxRevenueSen?: number | null;
  capacityLayer?: CapacityLayer;
  lengthFt?: number | null;
  widthFt?: number | null;
  heightFt?: number | null;
  threeplCompanyId?: string | null;
};

export type FleetFilter = 'all' | 'internal' | 'outsourced';

export function useLorries(opts?: { includeInactive?: boolean; fleet?: FleetFilter }) {
  const fleet = opts?.fleet ?? 'all';
  return useQuery({
    queryKey: ['lorries', opts?.includeInactive ?? false, fleet],
    queryFn: () => {
      const params = new URLSearchParams();
      if (opts?.includeInactive) params.set('active', 'false');
      if (fleet !== 'all') params.set('fleet', fleet);
      const qs = params.toString();
      return authedFetch<{ lorries: LorryRow[] }>(
        `/lorries${qs ? `?${qs}` : ''}`,
      ).then((r) => r.lorries);
    },
    staleTime: 60_000,
  });
}

export function useCreateLorry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewLorry) =>
      authedFetch<{ lorry: LorryRow }>(`/lorries`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lorries'] }),
  });
}

export function useUpdateLorry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: Partial<NewLorry> & { id: string }) =>
      authedFetch<{ lorry: LorryRow }>(`/lorries/${id}`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lorries'] }),
  });
}

export type LorryServiceRecord = {
  id: string;
  lorry_id: string;
  service_date: string;
  description: string;
  workshop: string | null;
  cost_sen: number;
  odometer_km: number | null;
  invoice_key: string | null;
  invoice_name: string | null;
  invoice_mime: string | null;
  invoice_size: number | null;
  next_service_date: string | null;
  next_service_km: number | null;
  notes: string | null;
  created_at: string;
  created_by: number | null;
};

export type NewLorryServiceRecord = {
  lorryId: string;
  serviceDate: string;
  description: string;
  workshop?: string | null;
  costSen?: number | null;
  odometerKm?: number | null;
  nextServiceDate?: string | null;
  nextServiceKm?: number | null;
  notes?: string | null;
};

export function useLorryServiceRecords(lorryId: string | null) {
  return useQuery({
    queryKey: ['lorry-service-records', lorryId],
    enabled: !!lorryId,
    queryFn: () =>
      authedFetch<{ records: LorryServiceRecord[] }>(
        `/lorry-service-records?lorryId=${encodeURIComponent(lorryId!)}`,
      ).then((r) => r.records),
    staleTime: 60_000,
  });
}

export function useCreateLorryServiceRecord() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewLorryServiceRecord) =>
      authedFetch<{ record: LorryServiceRecord }>(`/lorry-service-records`, {
        method: 'POST', body: JSON.stringify(body),
      }),
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: ['lorry-service-records', v.lorryId] }),
  });
}

export function useUpdateLorryServiceRecord(lorryId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: Partial<Omit<NewLorryServiceRecord, 'lorryId'>> & { id: string }) =>
      authedFetch<{ record: LorryServiceRecord }>(`/lorry-service-records/${id}`, {
        method: 'PATCH', body: JSON.stringify(body),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lorry-service-records', lorryId] }),
    onError: writeFailed,
  });
}

export function useDeleteLorryServiceRecord(lorryId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authedFetch<{ ok: true }>(`/lorry-service-records/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lorry-service-records', lorryId] }),
  });
}

export async function fetchServiceInvoiceUrl(recordId: string): Promise<{ url: string; contentType: string }> {
  const token = readAuthToken();
  if (!token) throw new Error('Your session has expired — please sign in again.');
  const res = await correlatedFetch(`${API_URL}/lorry-service-records/${encodeURIComponent(recordId)}/invoice`, {
    headers: {
      authorization: `Bearer ${token}`,
      ...companyHeader(),
    },
  });
  if (!res.ok) throw correlateError(
    new Error(humanApiError(res.status, await res.text().catch(() => ''))),
    requestIdFromResponse(res),
  );
  const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
  return consumeCorrelated(res, async () => ({
    url: URL.createObjectURL(await res.blob()),
    contentType,
  }));
}

export function useUploadServiceInvoice(lorryId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, file }: { id: string; file: File }) => {
      const prepared = await prepareImageForUpload(file, { wantThumb: false });
      const fd = new FormData();
      fd.append('file', prepared.file);
      return authedFetch<{ record: LorryServiceRecord }>(
        `/lorry-service-records/${id}/invoice`, { method: 'PUT', body: fd },
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lorry-service-records', lorryId] }),
  });
}
