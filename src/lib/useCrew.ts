import { useApi } from './useApi';

export interface CrewMember { id: string; name: string; busy: number }

export function useCrew(scope: 'housekeeping' | 'all' = 'housekeeping'): CrewMember[] {
  const { data } = useApi<{ data: CrewMember[] }>(`/housekeeping/crew?scope=${scope}`);
  return data?.data ?? [];
}
