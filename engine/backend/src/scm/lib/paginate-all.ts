import { mapBounded } from './concurrency';

export const PAGE = 1000;
const MAX_PAGES = 50;

export type PageResult<T> = { data: T[] | null; error: { message: string; code?: string } | null };

export async function paginateAll<T = Record<string, unknown>>(
  makeQuery: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<PageResult<T>> {
  const all: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE;
    const { data, error } = await makeQuery(from, from + PAGE - 1);
    if (error) return { data: null, error };
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < PAGE) break;
  }
  return { data: all, error: null };
}

const PAGES_AHEAD = 4;

export async function paginateAhead<T = Record<string, unknown>>(
  makeQuery: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<PageResult<T>> {
  const firstPageResult = await makeQuery(0, PAGE - 1);
  if (firstPageResult.error) return { data: null, error: firstPageResult.error };
  const all: T[] = [...(firstPageResult.data ?? [])];
  if (all.length < PAGE) return { data: all, error: null };
  for (let firstPage = 1; firstPage < MAX_PAGES; firstPage += PAGES_AHEAD) {
    const pageNumbers: number[] = [];
    for (let pageNumber = firstPage; pageNumber < Math.min(firstPage + PAGES_AHEAD, MAX_PAGES); pageNumber++) pageNumbers.push(pageNumber);
    const pageResults = await Promise.all(pageNumbers.map((pageNumber) => makeQuery(pageNumber * PAGE, pageNumber * PAGE + PAGE - 1)));
    for (const { data, error } of pageResults) {
      if (error) return { data: null, error };
      const rows = data ?? [];
      all.push(...rows);
      if (rows.length < PAGE) return { data: all, error: null };
    }
  }
  return { data: all, error: null };
}

export type IdWindow = { fromId: string | null; afterId: string | null; beforeId: string | null };

type IdRow = { id: string };

async function readOneIdRange<T extends IdRow>(
  lowerId: string | null,
  upperId: string | null,
  makeQuery: (window: IdWindow) => PromiseLike<PageResult<T>>,
): Promise<T[] | null> {
  const rangeRows: T[] = [];
  let afterId: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await makeQuery({ fromId: afterId == null ? lowerId : null, afterId, beforeId: upperId });
    if (error || !data || data.length > PAGE) return null;
    const isOutsideWindow = (row: T): boolean =>
      (lowerId != null && row.id < lowerId) || (upperId != null && row.id >= upperId) || (afterId != null && row.id <= afterId);
    if (data.some(isOutsideWindow)) return null;
    rangeRows.push(...data);
    const lastRow = data.at(-1);
    if (data.length < PAGE || !lastRow) return rangeRows;
    afterId = lastRow.id;
  }
  return null;
}

export async function readIdRangesInParallel<T extends IdRow>(
  splitIds: readonly string[],
  makeQuery: (window: IdWindow) => PromiseLike<PageResult<T>>,
): Promise<PageResult<T> | null> {
  const bounds = [null, ...splitIds, null];
  const ranges = bounds.slice(0, -1).map((lowerId, rangeIndex) => ({ lowerId, upperId: bounds[rangeIndex + 1] ?? null }));
  try {
    const rowsByRange = await Promise.all(ranges.map(({ lowerId, upperId }) => readOneIdRange(lowerId, upperId, makeQuery)));
    const allRows: T[] = [];
    for (const rangeRows of rowsByRange) {
      if (rangeRows == null) return null;
      allRows.push(...rangeRows);
    }
    const isStrictlyAscending = allRows.every((row, rowIndex) => rowIndex === 0 || (allRows[rowIndex - 1]?.id ?? '') < row.id);
    return allRows.length > 0 && isStrictlyAscending ? { data: allRows, error: null } : null;
  } catch {
    return null;
  }
}

export const URL_QUERY_BUDGET = 4000;

export type InValue = string | number;

const URL_OVERHEAD_ALLOWANCE = 1000;
const SEPARATOR_BYTES = '%2C'.length;

export function chunkSizeForUrl(values: readonly InValue[]): number {
  let widest = 0;
  for (const v of values) { const n = String(v).length; if (n > widest) widest = n; }
  const perValue = widest + SEPARATOR_BYTES;
  if (perValue <= 0) return 200;
  return Math.max(1, Math.min(200, Math.floor((URL_QUERY_BUDGET - URL_OVERHEAD_ALLOWANCE) / perValue)));
}

export const UUID_CHUNK = chunkSizeForUrl(['00000000-0000-4000-8000-000000000000']);

export const CHUNK_CONCURRENCY = 6;

export async function chunkIn<T = Record<string, unknown>, V extends InValue = string>(
  codes: readonly V[],
  makeQuery: (batch: V[], from: number, to: number) => PromiseLike<PageResult<T>>,
  size = chunkSizeForUrl(codes),
  paginate: typeof paginateAll = paginateAll,
): Promise<{ data: T[]; error: { message: string; code?: string } | null }> {
  const batches: V[][] = [];
  for (let i = 0; i < codes.length; i += size) batches.push(codes.slice(i, i + size));
  if (batches.length === 0) return { data: [], error: null };

  const results = await mapBounded(batches, CHUNK_CONCURRENCY, (batch) =>
    paginate<T>((from, to) => makeQuery(batch, from, to)),
  );

  const merged: T[] = [];
  for (const { data, error } of results) {
    if (error) return { data: merged, error };
    merged.push(...(data ?? []));
  }
  return { data: merged, error: null };
}
