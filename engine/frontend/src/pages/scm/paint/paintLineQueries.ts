import { skipToken, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { api } from '../../../api/client';
import { getActiveCompanyId } from '../../../lib/activeCompany';
import type { CalculationSettings } from '../../../vendor/shared/material-formula';
import { authedFetch } from '../../../vendor/scm/lib/authed-fetch';
import { matchAddedLines, type AddedLine, type OrderLineRow } from './matchAddedLines';
import type { PaintCatalog, PaintCatalogs, PaintMeasure, PaintSaveRequest, PaintSuggestion, SavedPaintLines } from './paintLineTypes';

const BETA_PATH = '/api/beta';
const companyKey = (): string => String(getActiveCompanyId() ?? 'default');

const isRefusedRequest = (error: Error): boolean => 'status' in error && error.status === 400;

type PaintListSource = Pick<PaintCatalog, 'itemCode' | 'draftSettings'>;

const sourceQuery = ({ itemCode, draftSettings }: PaintListSource): Record<string, string> => {
  if (draftSettings) return { draft: JSON.stringify(draftSettings) };
  return itemCode ? { item: itemCode } : {};
};

export function usePaintCatalogs(isEnabled: boolean): UseQueryResult<PaintCatalogs> {
  return useQuery({
    queryKey: ['paint-catalog', companyKey(), null],
    queryFn: ({ signal }) => api.get<PaintCatalogs>(`${BETA_PATH}/paints`, { signal }),
    enabled: isEnabled,
  });
}

export function useDraftPaintCatalog(draftSettings: CalculationSettings | null): UseQueryResult<PaintCatalog> {
  return useQuery({
    queryKey: ['paint-catalog', companyKey(), draftSettings],
    queryFn: draftSettings === null ? skipToken : async ({ signal }) => {
      const query = new URLSearchParams(sourceQuery({ draftSettings }));
      const { catalogs: [catalog], canSeeCosts } = await api.get<PaintCatalogs>(`${BETA_PATH}/paints?${query.toString()}`, { signal });
      return { ...catalog, canSeeCosts, draftSettings };
    },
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

type SuggestionSettings = Pick<PaintCatalog, 'settings' | 'itemCode' | 'draftSettings'>;

export function paintSuggestionKey(key: string, measure: PaintMeasure, { settings, itemCode }: SuggestionSettings): readonly unknown[] {
  return ['paint-suggestion', companyKey(), key, measure, settings, itemCode ?? null];
}

export function fetchPaintSuggestion(
  key: string, measure: PaintMeasure, source: SuggestionSettings, signal: AbortSignal,
): Promise<PaintSuggestion> {
  const query = new URLSearchParams({ key, measure: JSON.stringify(measure), ...sourceQuery(source) });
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
