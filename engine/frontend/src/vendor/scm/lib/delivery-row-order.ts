import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { writeFailed } from './mutation-error';

export function orderComparator(orderedKeys: readonly string[]): (a: string, b: string) => number {
  const idx = new Map(orderedKeys.map((k, i) => [k, i] as const));
  return (a, b) => {
    const ia = idx.get(a) ?? Infinity;
    const ib = idx.get(b) ?? Infinity;
    return ia === ib ? 0 : ia - ib;
  };
}

type OrderResponse = { orderedKeys: string[] };

export function useDeliveryRowOrder() {
  return useQuery({
    queryKey: ['delivery-row-order'],
    queryFn: () => authedFetch<OrderResponse>('/delivery-planning-row-order').then((r) => r.orderedKeys),
    staleTime: 30_000,
  });
}

export function useSetRowOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderedKeys: string[]) =>
      authedFetch<{ ok: true }>('/delivery-planning-row-order', { method: 'PUT', body: JSON.stringify({ orderedKeys }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['delivery-row-order'] }),
    onError: writeFailed,
  });
}
