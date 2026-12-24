import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import type { ForecastAccount, ForecastGrid } from '../../shared/forecast-pnl';
import type { LayoutItem } from './report-layout';

export type ForecastResponse = {
  months: ForecastGrid;
  accounts: ForecastAccount[];
  layout: { stored: boolean; blocks: Record<string, LayoutItem[]> };
};

const KEY = 'forecast-pnl';

export const useForecast = () => useQuery({
  queryKey: [KEY],
  queryFn: () => authedFetch<ForecastResponse>('/accounting/forecast'),
  staleTime: 0,
  retry: retryUnlessClientError,
});

export const useSaveForecast = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (months: ForecastGrid) =>
      authedFetch<{ ok: boolean; months: string[]; removed: string[] }>('/accounting/forecast', { method: 'PUT', body: JSON.stringify({ months }) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [KEY] });
      void qc.invalidateQueries({ queryKey: ['finance-dashboard'] });
    },
  });
};
