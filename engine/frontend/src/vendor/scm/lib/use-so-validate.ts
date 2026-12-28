import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { authedFetch, type SaveProblem } from './authed-fetch';
import { useDebouncedValue } from './hooks';

export type SoValidateDraft = Record<string, unknown>;

export interface SoValidateResult {
  problems: SaveProblem[];
  loading: boolean;
}

export function useSoValidate(
  draft: SoValidateDraft,
  enabled: boolean,
  delayMs = 400,
): SoValidateResult {
  const body = JSON.stringify(draft);
  const debouncedBody = useDebouncedValue(body, delayMs);
  const q = useQuery({
    queryKey: ['so-validate', debouncedBody],
    queryFn: ({ signal }) =>
      authedFetch<{ problems: SaveProblem[] }>('/mfg-sales-orders/validate', {
        method: 'POST',
        body: debouncedBody,
        signal,
      }),
    enabled,
    retry: false,
    placeholderData: keepPreviousData,
  });
  return { problems: q.data?.problems ?? [], loading: q.isFetching };
}
