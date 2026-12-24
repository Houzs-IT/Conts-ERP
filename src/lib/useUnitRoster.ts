import { useApi } from './useApi';

export interface RosterUnit {
  id: string; unitNumber: string; propertyName: string; ownerId?: string; ownerName?: string;
  storedNumber?: string;
  unitCode?: string; propertyId?: string; bedrooms?: number; bathrooms?: number; layoutType?: string | null;
  purpose?: string;
}

export function useUnitRoster(): RosterUnit[] {
  const { data } = useApi<{ data: RosterUnit[] }>('/units');
  return data?.data ?? [];
}
