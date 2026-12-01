import { describe, expect, test } from 'vitest';

import { CHUNK_CONCURRENCY, UUID_CHUNK } from '../src/scm/lib/paginate-all';
import { soLineShippedSources } from '../src/scm/lib/source-po-trace';

type Row = Record<string, unknown>;

const soItemIdOf = (index: number): string => `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
const SO_ITEM_COUNT = UUID_CHUNK * 5 + 3;
const SHIPPED_EVERY = 40;
const LINES_PER_ORDER = 25;
const CANCELLED_INDEX = SHIPPED_EVERY * 2;

const orderOf = (index: number): string => `TC-SO-${Math.floor(index / LINES_PER_ORDER)}`;
const shippedIndexes = Array.from({ length: SO_ITEM_COUNT }, (_unused, index) => index).filter((index) => index % SHIPPED_EVERY === 0);

const tables: Record<string, Row[]> = {
  mfg_sales_order_items: Array.from({ length: SO_ITEM_COUNT }, (_unused, index) => ({
    id: soItemIdOf(index), doc_no: orderOf(index), cancelled: index === CANCELLED_INDEX,
  })),
  delivery_order_items: shippedIndexes.map((index) => ({
    id: `doi-${String(index).padStart(5, '0')}`, so_item_id: soItemIdOf(index), delivery_order_id: `do-${index}`,
    item_code: `MAT-${index}`, item_group: 'mattress', variants: null,
  })),
  inventory_movements: shippedIndexes.map((index) => ({
    source_doc_type: 'DO', movement_type: 'OUT', source_doc_id: `do-${index}`, item_code: `MAT-${index}`, variant_key: '', batch_no: `TC-PO-${index}`,
  })),
  inventory_lot_consumptions: [],
};

const soLineById = new Map(tables.mfg_sales_order_items?.map((soLine) => [soLine.id, soLine]));

type FakeOptions = { failingChunkIndex?: number; isOrderReadFailing?: boolean; doesIgnoreEmbeddedFilters?: boolean };

const fakeSb = (options: FakeOptions = {}) => {
  const doItemReads = { inFlight: 0, mostInFlight: 0, count: 0, byOrderCount: 0 };
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let chunkIndex = -1;
    let isByOrder = false;
    let pageWindow: [number, number] | null = null;
    const soLineOf = (row: Row): Row | undefined => soLineById.get(row.so_item_id);
    const query = {
      select: () => query,
      order: () => query,
      range: (fromIndex: number, toIndex: number) => { pageWindow = [fromIndex, toIndex]; return query; },
      eq: (column: string, value: unknown) => {
        if (column === 'so_line.cancelled') {
          if (!options.doesIgnoreEmbeddedFilters) rows = rows.filter((row) => soLineOf(row)?.cancelled === value);
          return query;
        }
        rows = rows.filter((row) => row[column] === value);
        return query;
      },
      in: (column: string, values: unknown[]) => {
        if (column === 'so_line.doc_no') {
          isByOrder = true;
          if (!options.doesIgnoreEmbeddedFilters) rows = rows.filter((row) => values.includes(soLineOf(row)?.doc_no));
          return query;
        }
        if (table === 'delivery_order_items') chunkIndex = Math.floor(Number.parseInt(String(values[0]).slice(-12), 16) / UUID_CHUNK);
        rows = rows.filter((row) => values.includes(row[column]));
        return query;
      },
      not: (column: string) => { rows = rows.filter((row) => row[column] != null); return query; },
      then: async <T>(onFulfilled: (result: { data: Row[] | null; error: { message: string } | null }) => T) => {
        const windowed = pageWindow ? rows.slice(pageWindow[0], pageWindow[1] + 1) : rows;
        if (table !== 'delivery_order_items') return onFulfilled({ data: windowed, error: null });
        doItemReads.count += 1;
        if (isByOrder) doItemReads.byOrderCount += 1;
        doItemReads.inFlight += 1;
        doItemReads.mostInFlight = Math.max(doItemReads.mostInFlight, doItemReads.inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        doItemReads.inFlight -= 1;
        const isFailing = isByOrder ? options.isOrderReadFailing === true : chunkIndex === options.failingChunkIndex;
        return onFulfilled(isFailing ? { data: null, error: { message: 'timeout' } } : { data: windowed, error: null });
      },
    };
    return query;
  };
  return { sb: { from }, doItemReads };
};

const liveSoItemIds = Array.from({ length: SO_ITEM_COUNT }, (_unused, index) => index).filter((index) => index !== CANCELLED_INDEX).map(soItemIdOf);
const pageOrderDocNos = [...new Set(Array.from({ length: SO_ITEM_COUNT }, (_unused, index) => orderOf(index)))];
const expectedShippedIds = shippedIndexes.filter((index) => index !== CANCELLED_INDEX).map(soItemIdOf).sort();

describe('soLineShippedSources across many id chunks', () => {
  test('every shipped line keeps its PO, whichever chunk it is in', async () => {
    const { sb } = fakeSb();
    const traces = await soLineShippedSources(sb, liveSoItemIds);
    expect([...traces.keys()].sort()).toEqual(expectedShippedIds);
    for (const index of shippedIndexes.filter((shippedIndex) => shippedIndex !== CANCELLED_INDEX)) {
      expect(traces.get(soItemIdOf(index))).toEqual({ pos: [`TC-PO-${index}`], adjQty: 0 });
    }
  });

  test('the delivery line reads run side by side, never more than the chunk limit at once', async () => {
    const { sb, doItemReads } = fakeSb();
    await soLineShippedSources(sb, liveSoItemIds);
    expect(doItemReads.count).toBe(6);
    expect(doItemReads.mostInFlight).toBeGreaterThan(1);
    expect(doItemReads.mostInFlight).toBeLessThanOrEqual(CHUNK_CONCURRENCY);
  });

  test('a failed chunk is skipped and the other chunks still answer', async () => {
    const { sb } = fakeSb({ failingChunkIndex: 0 });
    const traces = await soLineShippedSources(sb, liveSoItemIds);
    const firstChunkIds = new Set(liveSoItemIds.slice(0, UUID_CHUNK));
    expect([...traces.keys()].sort()).toEqual(expectedShippedIds.filter((id) => !firstChunkIds.has(id)));
  });
});

describe('soLineShippedSources read by the page orders', () => {
  test('gives the same traces as reading by SO line, cancelled line left out', async () => {
    const byLine = await soLineShippedSources(fakeSb().sb, liveSoItemIds);
    const byOrder = await soLineShippedSources(fakeSb().sb, liveSoItemIds, { orderDocNos: pageOrderDocNos });
    expect(byOrder).toEqual(byLine);
    expect(byOrder.has(soItemIdOf(CANCELLED_INDEX))).toBe(false);
  });

  test('asks for the delivery lines once instead of once per id chunk', async () => {
    const { sb, doItemReads } = fakeSb();
    await soLineShippedSources(sb, liveSoItemIds, { orderDocNos: pageOrderDocNos });
    expect(doItemReads).toMatchObject({ count: 1, byOrderCount: 1 });
  });

  test('a store that ignores the order filter still yields only the page lines', async () => {
    const byLine = await soLineShippedSources(fakeSb().sb, liveSoItemIds);
    const byOrder = await soLineShippedSources(fakeSb({ doesIgnoreEmbeddedFilters: true }).sb, liveSoItemIds, { orderDocNos: pageOrderDocNos });
    expect(byOrder).toEqual(byLine);
  });

  test('a failing order read falls back to reading by SO line', async () => {
    const byLine = await soLineShippedSources(fakeSb().sb, liveSoItemIds);
    const { sb, doItemReads } = fakeSb({ isOrderReadFailing: true });
    const byOrder = await soLineShippedSources(sb, liveSoItemIds, { orderDocNos: pageOrderDocNos });
    expect(byOrder).toEqual(byLine);
    expect(doItemReads.byOrderCount).toBe(1);
    expect(doItemReads.count).toBe(7);
  });
});
