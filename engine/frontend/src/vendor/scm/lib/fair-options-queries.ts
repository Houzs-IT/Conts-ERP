import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { writeFailedAs } from './mutation-error';
import { fmtDayMonthRange } from '../../shared/format';

export type FairOption = {
  key: string;
  venue: string;
  organizer: string;
  solo?: boolean;
  startDate: string;
  endDate: string | null;
  projectIds: number[];
};

export type VenueMasterRow = { id: string; name: string };

export type LinkedFair = Pick<FairOption, 'venue' | 'organizer' | 'solo' | 'startDate' | 'endDate'>;

export type FairOptionsResponse = {
  date: string;
  running: FairOption[];
  earlier: FairOption[];
  venues: VenueMasterRow[];
};

export function fairLabel(o: Pick<FairOption, 'venue' | 'organizer' | 'solo' | 'startDate' | 'endDate'>): string {
  return `${o.venue} — ${o.solo ? 'SOLO' : o.organizer} (${fmtDayMonthRange(o.startDate, o.endDate)})`;
}

export function useFairOptions(soDate: string | null | undefined) {
  const date = soDate && /^\d{4}-\d{2}-\d{2}/.test(soDate) ? soDate.slice(0, 10) : null;
  return useQuery({
    queryKey: ['fair-options', date ?? 'today'],
    queryFn: () =>
      authedFetch<FairOptionsResponse>(
        `/mfg-sales-orders/fair-options${date ? `?date=${date}` : ''}`,
      ),
    staleTime: 60_000,
  });
}

export type FairPendingRow = {
  doc_no: string;
  so_date: string | null;
  venue: string | null;
  branding: string | null;
  project_id: number | null;
  fair_match: 'PENDING' | 'AMBIGUOUS' | 'UNMATCHED' | null;
  status: string | null;
  local_total_sen: number | null;
  salesperson_id: string | null;
};

export function useFairPending(limit = 200) {
  return useQuery({
    queryKey: ['fair-pending', limit],
    queryFn: () =>
      authedFetch<{ rows: FairPendingRow[] }>(
        `/mfg-sales-orders/fair-pending?limit=${limit}`,
      ).then((r) => r.rows),
    staleTime: 30_000,
  });
}

export function useAssignFair() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ docNo, projectId }: { docNo: string; projectId: number | null }) =>
      authedFetch<{ ok: true }>(`/mfg-sales-orders/${encodeURIComponent(docNo)}/fair`, {
        method: 'POST',
        body: JSON.stringify({ projectId }),
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['fair-pending'] });
      await qc.invalidateQueries({ queryKey: ['mfg-sales-orders'] });
    },
    onError: writeFailedAs('Fair not assigned'),
  });
}
