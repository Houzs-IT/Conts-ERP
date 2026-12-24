import { useQuery } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';

export type DeliveryGeoPoint = {
  ref: string;
  so_doc_no: string;
  lat: number;
  lng: number;
  zone: string | null;
  region: string;
  state: string | null;
  postcode: string | null;
  sets: number;
  revenueSen: number;
  customer: string | null;
  address: string;
};

export type DeliveryGeoDepot = {
  warehouseId: string;
  name: string;
  code: string | null;
  lat: number;
  lng: number;
};

export type DeliveryGeoResponse = {
  date: string;
  region: string;
  configured: boolean;
  points: DeliveryGeoPoint[];
  depot: DeliveryGeoDepot | null;
  depotReason?: string | null;
  ungeocoded: Array<{ ref: string; reason: string }>;
};

export function useDeliveryGeo(opts: { date: string | null; region?: string; enabled?: boolean }) {
  const { date, region = 'ALL', enabled = true } = opts;
  return useQuery({
    queryKey: ['delivery-planning', 'geo', date ?? '', region],
    enabled: enabled && !!date,
    queryFn: () => {
      const p = new URLSearchParams();
      p.set('date', date!);
      if (region !== 'ALL') p.set('region', region);
      return authedFetch<DeliveryGeoResponse>(`/delivery-planning/geo?${p.toString()}`);
    },
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
}
