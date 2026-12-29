import { skipToken, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { api } from '../../../api/client';
import { getActiveCompanyId } from '../../../lib/activeCompany';
import type { CalculationSettings } from '../../../vendor/shared/material-formula';
import { authedFetch } from '../../../vendor/scm/lib/authed-fetch';
import { matchAddedLines, type AddedLine, type OrderLineRow } from './matchAddedLines';
import type { PaintCatalog, PaintMeasure, PaintSaveRequest, PaintSuggestion, SavedPaintLines } from './paintLineTypes';

const BETA_PATH = '/api/beta';
const companyKey = (): string => String(getActiveCompanyId() ?? 'default');

const isRefusedRequest = (error: Error): boolean => 'status' in error && error.status === 400;

const draftQuery = (draftSettings: CalculationSettings | undefined): Record<string, string> =>
  draftSettings ? { draft: JSON.stringify(draftSettings) } : {};

export function usePaintCatalog(isEnabled: boolean, draftSettings?: CalculationSettings): UseQueryResult<PaintCatalog> {
  return useQuery({
    queryKey: ['paint-catalog', companyKey(), draftSettings ?? null],
    queryFn: async ({ signal }) => {
      const search = new URLSearchParams(draftQuery(draftSettings)).toString();
      const catalog = await api.get<PaintCatalog>(`${BETA_PATH}/paints${search ? `?${search}` : ''}`, { signal });
      return { ...catalog, draftSettings };
    },
    enabled: isEnabled,
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === companyKey() ? previous : undefined),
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

type SuggestionSettings = Pick<PaintCatalog, 'settings' | 'draftSettings'>;

export function paintSuggestionKey(key: string, measure: PaintMeasure, { settings }: SuggestionSettings): readonly unknown[] {
  return ['paint-suggestion', companyKey(), key, measure, settings];
}

export function fetchPaintSuggestion(
  key: string, measure: PaintMeasure, { draftSettings }: SuggestionSettings, signal: AbortSignal,
): Promise<PaintSuggestion> {
  const query = new URLSearchParams({ key, measure: JSON.stringify(measure), ...draftQuery(draftSettings) });
  return api.get<PaintSuggestion>(`${BETA_PATH}/paint-suggestion?${query.toString()}`, { signal });
}

export function usePaintSuggestion(key: string, measure: PaintMeasure | null, catalog: SuggestionSettings): UseQueryResult<PaintSuggestion> {
  return useQuery({
    queryKey: measure ? paintSuggestionKey(key, measure, catalog) : ['paint-suggestion', companyKey(), key, null],
    queryFn: measure ? ({ signal }) => fetchPaintSuggestion(key, measure, catalog, signal) : skipToken,
    placeholderData: (previous, previousQuery) => (measure && previousQuery?.queryKey[2] === key ? previous : undefined),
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
