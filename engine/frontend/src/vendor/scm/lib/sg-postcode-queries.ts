import { useQuery } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';

export interface SgAddress {
  postcode: string;
  building: string;
  blockNo: string;
  road: string;
  address: string;
  lat: string;
  lng: string;
  planningArea: string;
}

export interface SgLookupResult {
  configured: boolean;
  results: SgAddress[];
  error?: 'invalid_postcode' | 'auth_failed' | 'lookup_failed';
}

export const isValidSgPostcode = (code: string): boolean => /^\d{6}$/.test(code.trim());

export const sgAddressLine1 = (a: SgAddress): string => {
  const blkRoad = [a.blockNo, a.road].filter(Boolean).join(' ').trim();
  return blkRoad || a.building || a.address;
};

export const resolveSgPlanningArea = (
  rows: { country: string; city: string; state: string }[],
  planningArea: string,
): { state: string; city: string } | null => {
  const want = planningArea.trim().toUpperCase();
  if (!want) return null;
  const hit = rows.find((r) => r.country === 'Singapore' && r.city.trim().toUpperCase() === want);
  return hit ? { state: hit.state, city: hit.city } : null;
};

export const useSgPostcodeLookup = (code: string) => {
  const trimmed = code.trim();
  return useQuery({
    queryKey: ['sg-postcode', trimmed],
    enabled: isValidSgPostcode(trimmed),
    staleTime: 24 * 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: (): Promise<SgLookupResult> => authedFetch<SgLookupResult>(`/sg-postcode/${trimmed}`),
  });
};
