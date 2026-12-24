import { useQuery } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';

export type FleetDayWarehouse = {
  id: string;
  name: string;
  code: string | null;
};

export type FleetDayStop = {
  id: string;
  stop_no: number;
  stop_type: string;
  customer_name: string | null;
  address: string | null;
  phone: string | null;
  house_type: string | null;
  earliest_time: string | null;
  latest_time: string | null;
  access_note: string | null;
  eta_offset_s: number | null;
  leg_distance_m: number | null;
  revenue_sen: number;
  lat: number | null;
  lng: number | null;
  geocoded: boolean;
};

export type FleetDayTrip = {
  id: string;
  trip_no: string | null;
  trip_date: string | null;
  status: string;
  is_outsourced: boolean;
  total_distance_km: number | null;
  lorry: { id: string; plate: string } | null;
  driver: { id: string; name: string } | null;
  helpers: Array<{ id: string; name: string }>;
  warehouse: FleetDayWarehouse | null;
  depot: { lat: number; lng: number } | null;
  total_revenue_sen: number;
  total_drops: number;
  total_delivered: number;
  total_with_pod: number;
  stops: FleetDayStop[];
};

export type FleetDayResponse = {
  date: string;
  configured: boolean;
  warehouses: FleetDayWarehouse[];
  trips: FleetDayTrip[];
};

export function useFleetDay(opts: { date: string | null; warehouseId?: string | null }) {
  const { date, warehouseId } = opts;
  return useQuery({
    queryKey: ['fleet-day', date ?? '', warehouseId ?? ''],
    queryFn: () => {
      const p = new URLSearchParams();
      if (date) p.set('date', date);
      if (warehouseId) p.set('warehouseId', warehouseId);
      return authedFetch<FleetDayResponse>(`/trips/day?${p.toString()}`);
    },
    enabled: !!date,
    staleTime: 30_000,
  });
}
