import { describe, expect, test } from 'vitest';

import { CHUNK_CONCURRENCY, UUID_CHUNK } from '../src/scm/lib/paginate-all';
import { soLineShippedSources } from '../src/scm/lib/source-po-trace';

type Row = Record<string, unknown>;

const soItemIdOf = (index: number): string => `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
const SO_ITEM_COUNT = UUID_CHUNK * 5 + 3;
const SHIPPED_EVERY = 40;

const shippedIndexes = Array.from({ length: SO_ITEM_COUNT }, (_unused, index) => index).filter((index) => index % SHIPPED_EVERY === 0);

const tables: Record<string, Row[]> = {
  delivery_order_items: shippedIndexes.map((index) => ({
    so_item_id: soItemIdOf(index), delivery_order_id: `do-${index}`, item_code: `MAT-${index}`, item_group: 'mattress', variants: null,
  })),
  inventory_movements: shippedIndexes.map((index) => ({
    source_doc_type: 'DO', movement_type: 'OUT', source_doc_id: `do-${index}`, item_code: `MAT-${index}`, variant_key: '', batch_no: `TC-PO-${index}`,
  })),
  inventory_lot_consumptions: [],
};

const fakeSb = (options: { failingChunkIndex?: number } = {}) => {
  const doItemReads = { inFlight: 0, mostInFlight: 0, count: 0 };
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let chunkIndex = -1;
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { rows = rows.filter((row) => row[column] === value); return query; },
      in: (column: string, values: unknown[]) => {
        if (table === 'delivery_order_items') chunkIndex = Math.floor(Number.parseInt(String(values[0]).slice(-12), 16) / UUID_CHUNK);
        rows = rows.filter((row) => values.includes(row[column]));
        return query;
      },
      not: (column: string) => { rows = rows.filter((row) => row[column] != null); return query; },
      then: async <T>(onFulfilled: (result: { data: Row[] | null; error: { message: string } | null }) => T) => {
        if (table !== 'delivery_order_items') return onFulfilled({ data: rows, error: null });
        doItemReads.count += 1;
        doItemReads.inFlight += 1;
        doItemReads.mostInFlight = Math.max(doItemReads.mostInFlight, doItemReads.inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        doItemReads.inFlight -= 1;
        return onFulfilled(chunkIndex === options.failingChunkIndex ? { data: null, error: { message: 'timeout' } } : { data: rows, error: null });
      },
    };
    return query;
  };
  return { sb: { from }, doItemReads };
};

const allSoItemIds = Array.from({ length: SO_ITEM_COUNT }, (_unused, index) => soItemIdOf(index));

describe('soLineShippedSources across many id chunks', () => {
  test('every shipped line keeps its PO, whichever chunk it is in', async () => {
    const { sb } = fakeSb();
    const traces = await soLineShippedSources(sb, allSoItemIds);
    expect([...traces.keys()].sort()).toEqual(shippedIndexes.map(soItemIdOf).sort());
    for (const index of shippedIndexes) expect(traces.get(soItemIdOf(index))).toEqual({ pos: [`TC-PO-${index}`], adjQty: 0 });
  });

  test('the delivery line reads run side by side, never more than the chunk limit at once', async () => {
    const { sb, doItemReads } = fakeSb();
    await soLineShippedSources(sb, allSoItemIds);
    expect(doItemReads.count).toBe(6);
    expect(doItemReads.mostInFlight).toBeGreaterThan(1);
    expect(doItemReads.mostInFlight).toBeLessThanOrEqual(CHUNK_CONCURRENCY);
  });

  test('a failed chunk is skipped and the other chunks still answer', async () => {
    const { sb } = fakeSb({ failingChunkIndex: 0 });
    const traces = await soLineShippedSources(sb, allSoItemIds);
    const firstChunkIds = new Set(allSoItemIds.slice(0, UUID_CHUNK));
    const expectedIds = shippedIndexes.map(soItemIdOf).filter((id) => !firstChunkIds.has(id));
    expect([...traces.keys()].sort()).toEqual(expectedIds.sort());
  });
});
