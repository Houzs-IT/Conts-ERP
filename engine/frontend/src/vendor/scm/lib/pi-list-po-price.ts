import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';

export type PiPoPriceSummary = {
  linesDiffering: number;
  totalDiffSen: number;
  comparableLines: number;
  lines: number;
  poAmountSen: number;
};

export type PoPriceMarker = { label: string; tone: 'differs' | 'matches' | 'none'; diffSen: number };

export const poPriceMarker = (s: PiPoPriceSummary | undefined): PoPriceMarker | null => {
  if (!s) return null;
  if (s.linesDiffering > 0) {
    return { label: `${s.linesDiffering} ${s.linesDiffering === 1 ? 'line differs' : 'lines differ'}`, tone: 'differs', diffSen: s.totalDiffSen };
  }
  if (s.comparableLines === 0) return { label: 'No PO price', tone: 'none', diffSen: 0 };
  return { label: 'Matches PO', tone: 'matches', diffSen: 0 };
};

const CHUNK = 100;

export function usePiListPoPriceMap(piIds: string[], enabled: boolean): Map<string, PiPoPriceSummary> {
  const chunks = useMemo(() => {
    const uniq = [...new Set(piIds.filter(Boolean))].sort();
    const out: string[][] = [];
    for (let i = 0; i < uniq.length; i += CHUNK) out.push(uniq.slice(i, i + CHUNK));
    return out;
  }, [piIds]);

  const results = useQueries({
    queries: chunks.map((chunk) => ({
      enabled: enabled && chunk.length > 0,
      queryKey: ['purchase-invoices-list-po-price', chunk.join(',')],
      queryFn: ({ signal }: { signal?: AbortSignal }) =>
        authedFetch<{ summary: Record<string, PiPoPriceSummary> }>(
          `/purchase-invoices/list-po-price?piIds=${encodeURIComponent(chunk.join(','))}`,
          { signal },
        ),
      staleTime: 30_000,
    })),
  });

  const sig = results.map((r) => r.dataUpdatedAt).join('|');
  return useMemo(() => {
    const map = new Map<string, PiPoPriceSummary>();
    for (const r of results) {
      const s = r.data?.summary;
      if (s) for (const [k, v] of Object.entries(s)) map.set(k, v);
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `results` is read through `sig` (per-chunk dataUpdatedAt); depending on the array itself would rebuild every render.
  }, [sig]);
}
