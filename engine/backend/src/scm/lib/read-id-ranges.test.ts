import { describe, expect, test } from 'vitest';

import { PAGE, paginateAhead, readIdRangesInParallel, type IdWindow } from './paginate-all';

const MIDDLE_UUID = '80000000-0000-0000-0000-000000000000';
const SPREAD_STEP = 2654435761;
const UINT32_RANGE = 2 ** 32;

const uuidsOf = (count: number): string[] =>
  Array.from({ length: count }, (_unused, index) =>
    `${((index * SPREAD_STEP) % UINT32_RANGE).toString(16).padStart(8, '0')}-0000-4000-8000-${index.toString(16).padStart(12, '0')}`)
    .sort();

const rowsOf = (count: number) => uuidsOf(count).map((id, index) => ({ id, lineNo: index }));

const idFilteredTable = (rows: Array<{ id: string }>, requestedWindows: IdWindow[] = []) => (window: IdWindow) => {
  requestedWindows.push(window);
  const windowRows = rows.filter((row) =>
    (window.fromId == null || row.id >= window.fromId)
    && (window.afterId == null || row.id > window.afterId)
    && (window.beforeId == null || row.id < window.beforeId));
  return Promise.resolve({ data: windowRows.slice(0, PAGE), error: null });
};

const offsetTable = (rows: Array<{ id: string }>) => (from: number, to: number) =>
  Promise.resolve({ data: rows.slice(from, to + 1), error: null });

describe('readIdRangesInParallel', () => {
  test.each([1, 999, PAGE, 2500, 6135])('returns the same %i rows, in id order, as paging by offset', async (rowCount) => {
    const rows = rowsOf(rowCount);
    const byRanges = await readIdRangesInParallel([MIDDLE_UUID], idFilteredTable(rows));
    const byOffset = await paginateAhead(offsetTable(rows));
    expect(byRanges).toEqual(byOffset);
    expect(byRanges?.data).toHaveLength(rowCount);
  });

  test('each range starts at its lower id and continues after the last id it read', async () => {
    const requestedWindows: IdWindow[] = [];
    const rows = rowsOf(2500);
    const lowerRangeRows = rows.filter((row) => row.id < MIDDLE_UUID);
    await readIdRangesInParallel([MIDDLE_UUID], idFilteredTable(rows, requestedWindows));
    expect(requestedWindows).toContainEqual({ fromId: null, afterId: null, beforeId: MIDDLE_UUID });
    expect(requestedWindows).toContainEqual({ fromId: MIDDLE_UUID, afterId: null, beforeId: null });
    expect(requestedWindows).toContainEqual({ fromId: null, afterId: lowerRangeRows[PAGE - 1]?.id ?? null, beforeId: MIDDLE_UUID });
  });

  test('a table that ignores the id filters is not trusted', async () => {
    const rows = rowsOf(300);
    const ignoresFilters = () => Promise.resolve({ data: rows, error: null });
    expect(await readIdRangesInParallel([MIDDLE_UUID], ignoresFilters)).toBeNull();
  });

  test('an empty read is not trusted', async () => {
    expect(await readIdRangesInParallel([MIDDLE_UUID], idFilteredTable([]))).toBeNull();
  });

  test('a failing page is not trusted', async () => {
    const failing = () => Promise.resolve({ data: null, error: { message: 'timeout' } });
    expect(await readIdRangesInParallel([MIDDLE_UUID], failing)).toBeNull();
  });

  test('a query builder that throws is not trusted', async () => {
    const throwing = (): PromiseLike<{ data: Array<{ id: string }> | null; error: null }> => {
      throw new TypeError('gte is not a function');
    };
    expect(await readIdRangesInParallel([MIDDLE_UUID], throwing)).toBeNull();
  });
});
