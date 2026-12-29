import { describe, expect, test } from 'vitest';
import { catalogueCategories } from './mrp';

const table = (rows: Array<string | null>, reads: string[]) => ({
  from: () => {
    let left: string[] = [];
    let known = '';
    const query = {
      select: () => query,
      not: (_column: string, operator: string, value: string | null) => {
        if (operator === 'is') left = rows.flatMap((category) => (category ? [category] : []));
        else { known = value ?? ''; const out = known.slice(1, -1).split(','); left = left.filter((category) => !out.includes(category)); }
        return query;
      },
      order: () => query,
      range: async (from: number, to: number) => { reads.push(known); return { data: left.slice(from, to + 1).map((category) => ({ category })), error: null }; },
    };
    return query;
  },
});
const unscoped = <Q>(q: Q): Q => q;

describe('catalogueCategories', () => {
  test('finds a category only the last product has, in a few reads', async () => {
    const reads: string[] = [];
    const rows = [...Array<string>(6000).fill('SOFA'), null, ...Array<string>(3000).fill('BEDFRAME'), 'RAW_MATERIAL'];
    const found = await catalogueCategories(table(rows, reads), unscoped);
    expect(found).toEqual({ data: ['SOFA', 'BEDFRAME', 'RAW_MATERIAL'], error: null });
    expect(reads).toEqual(['', '(SOFA)', '(SOFA,BEDFRAME)', '(SOFA,BEDFRAME,RAW_MATERIAL)']);
  });

  test('a company with no products has none', async () => {
    expect(await catalogueCategories(table([], []), unscoped)).toEqual({ data: [], error: null });
  });

  test('a failed read is handed on, not shown as fewer categories', async () => {
    const query: Record<string, unknown> = { range: async () => ({ data: null, error: { message: 'timeout' } }) };
    for (const step of ['select', 'not', 'order']) query[step] = () => query;
    expect(await catalogueCategories({ from: () => query }, unscoped)).toEqual({ data: null, error: { message: 'timeout' } });
  });
});
