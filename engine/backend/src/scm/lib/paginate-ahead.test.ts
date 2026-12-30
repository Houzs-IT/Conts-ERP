import { describe, expect, test } from 'vitest';

import { PAGE, chunkIn, paginateAhead, paginateAll } from './paginate-all';

const rowsOf = (count: number) => Array.from({ length: count }, (_unused, index) => ({ id: index }));

const pagedTable = (rows: Array<{ id: number }>, requestedPages: number[], failingPage?: number) =>
  (from: number, to: number) => {
    const pageNumber = from / PAGE;
    requestedPages.push(pageNumber);
    return Promise.resolve(pageNumber === failingPage
      ? { data: null, error: { message: 'timeout' } }
      : { data: rows.slice(from, to + 1), error: null });
  };

describe('paginateAhead', () => {
  test.each([0, 999, PAGE, 3419, 4 * PAGE, 9 * PAGE + 1])('returns the same %i rows, in order, as paging one at a time', async (rowCount) => {
    const rows = rowsOf(rowCount);
    const ahead = await paginateAhead(pagedTable(rows, []));
    const oneAtATime = await paginateAll(pagedTable(rows, []));
    expect(ahead).toEqual(oneAtATime);
    expect(ahead.data).toHaveLength(rowCount);
  });

  test('a read that fits one page costs one request', async () => {
    const requestedPages: number[] = [];
    await paginateAhead(pagedTable(rowsOf(420), requestedPages));
    expect(requestedPages).toEqual([0]);
  });

  test('after a full first page the rest is asked for four pages at a time', async () => {
    const requestedPages: number[] = [];
    await paginateAhead(pagedTable(rowsOf(3419), requestedPages));
    expect(requestedPages).toEqual([0, 1, 2, 3, 4]);
  });

  test('the first failing page in order wins, as with paging one at a time', async () => {
    const result = await paginateAhead(pagedTable(rowsOf(5000), [], 2));
    expect(result).toEqual({ data: null, error: { message: 'timeout' } });
  });

  test('a read with no end is refused, never handed over short', async () => {
    const endless = (from: number, to: number) => Promise.resolve({ data: rowsOf(to - from + 1), error: null });
    for (const read of [paginateAll, paginateAhead]) {
      const result = await read(endless);
      expect(result.data).toBeNull();
      expect(result.error?.message).toMatch(/more than 200000 rows/);
    }
  });

  test('chunkIn can page each batch ahead', async () => {
    const rows = rowsOf(2500);
    const result = await chunkIn(['RN-ELECTRICAL'], (_batch, from, to) => Promise.resolve({ data: rows.slice(from, to + 1), error: null }), undefined, paginateAhead);
    expect(result.data).toHaveLength(2500);
  });
});
