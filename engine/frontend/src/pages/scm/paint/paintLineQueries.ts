import { skipToken, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { api } from '../../../api/client';
import { getActiveCompanyId } from '../../../lib/activeCompany';
import { authedFetch } from '../../../vendor/scm/lib/authed-fetch';
import { matchAddedLines, type AddedLine, type OrderLineRow } from './matchAddedLines';
import type { PaintCatalog, PaintMeasure, PaintSaveRequest, PaintSuggestion, SavedPaintLines } from './paintLineTypes';

const BETA_PATH = '/api/beta';
const companyKey = (): string => String(getActiveCompanyId() ?? 'default');

const isRefusedRequest = (error: Error): boolean => 'status' in error && error.status === 400;

export function usePaintCatalog(isEnabled: boolean): UseQueryResult<PaintCatalog> {
  return useQuery({
    queryKey: ['paint-catalog', companyKey()],
    queryFn: () => api.get<PaintCatalog>(`${BETA_PATH}/paints`),
    enabled: isEnabled,
  });
}

export function linePaintsKey(projectId: number, docNo: string): readonly unknown[] {
  return ['line-paints', companyKey(), projectId, docNo];
}

export function useLinePaints(
  projectId: number | null,
  docNo: string | null,
  isEnabled: boolean,
): UseQueryResult<{ lines: SavedPaintLines }> {
  return useQuery({
    queryKey: ['line-paints', companyKey(), projectId, docNo],
    queryFn: projectId === null || docNo === null
      ? skipToken
      : ({ signal }) => api.get<{ lines: SavedPaintLines }>(
        `${BETA_PATH}/projects/${projectId}/line-paints?docNo=${encodeURIComponent(docNo)}`,
        { signal },
      ),
    enabled: isEnabled,
  });
}

export function paintSuggestionKey(key: string, measure: PaintMeasure): readonly unknown[] {
  const { need, unit, openings, coats, sparePercent } = measure;
  return ['paint-suggestion', companyKey(), key, need, unit, openings, coats, sparePercent];
}

export function fetchPaintSuggestion(key: string, measure: PaintMeasure, signal: AbortSignal): Promise<PaintSuggestion> {
  const query = new URLSearchParams({
    key,
    need: String(measure.need),
    unit: measure.unit,
    openings: String(measure.openings ?? 0),
    coats: String(measure.coats),
    sparePercent: String(measure.sparePercent),
  });
  return api.get<PaintSuggestion>(`${BETA_PATH}/paint-suggestion?${query.toString()}`, { signal });
}

export function usePaintSuggestion(key: string, measure: PaintMeasure | null): UseQueryResult<PaintSuggestion> {
  return useQuery({
    queryKey: measure ? paintSuggestionKey(key, measure) : ['paint-suggestion', companyKey(), key, null],
    queryFn: measure?.need ? ({ signal }) => fetchPaintSuggestion(key, measure, signal) : skipToken,
    placeholderData: (previous, previousQuery) =>
      measure?.need && previousQuery?.queryKey[2] === key ? previous : undefined,
    retry: (failureCount, error) => !isRefusedRequest(error) && failureCount < 1,
  });
}

export async function findAddedLineIds(
  docNo: string,
  addedLines: readonly AddedLine[],
  knownIds: ReadonlySet<string> = new Set(),
): Promise<Map<string, string | null>> {
  try {
    const saved = await authedFetch<{ items: OrderLineRow[] }>(`/mfg-sales-orders/${encodeURIComponent(docNo)}`);
    return matchAddedLines(addedLines, saved.items.filter((line) => !knownIds.has(line.id)));
  } catch {
    return new Map();
  }
}

export function savePaintLine(projectId: number, itemId: string, request: PaintSaveRequest): Promise<{ ok: true }> {
  return api.put<{ ok: true }>(
    `${BETA_PATH}/projects/${projectId}/lines/${encodeURIComponent(itemId)}/materials`,
    { paint: request },
  );
}
