import { expect, test, vi } from 'vitest';
import { fakeSb, type Row } from './fake-postgrest';
import { takeOffRacks } from './rack-take-off';

const placed = (o: Row): Row => ({ id: 'p1', company_id: 1, rack_id: 'r1', item_code: 'BED', variant_key: '', qty: 5, stocked_in_date: '2026-12-01', ...o });
const want = (o: Partial<{ variantKey: string; qty: number }> = {}) => [{ itemCode: 'BED', variantKey: '', qty: 2, rackIds: ['r1', 'r2'], ...o }];
const onRacks = (sb: ReturnType<typeof fakeSb>) => sb.tables.warehouse_rack_items!.map((r) => [r.id, r.qty]);

test('oldest row first, an emptied row goes', async () => {
  const sb = fakeSb({ warehouse_rack_items: [placed({ id: 'new', rack_id: 'r2', stocked_in_date: '2026-12-05' }), placed({ id: 'old', qty: 1 })] });
  const [out] = await takeOffRacks(sb, 1, want());
  expect([...out!]).toEqual([['r1', 1], ['r2', 1]]);
  expect(onRacks(sb)).toEqual([['new', 4]]);
});

test('the same variant first, then a row with none recorded, never another variant', async () => {
  const sb = fakeSb({ warehouse_rack_items: [placed({ id: 'red', variant_key: 'fabric=red', stocked_in_date: '2026-11-01' }), placed({ id: 'plain', stocked_in_date: '2026-11-02' }), placed({ id: 'blue', variant_key: 'fabric=blue', qty: 1 })] });
  await takeOffRacks(sb, 1, want({ variantKey: 'fabric=blue' }));
  expect(onRacks(sb)).toEqual([['red', 5], ['plain', 4]]);
});

test('another delivery takes from the row in between: both take-offs count', async () => {
  const sb = fakeSb({ warehouse_rack_items: [placed({})] });
  const real = sb.from.bind(sb);
  let other = 1;
  vi.spyOn(sb, 'from').mockImplementation((t: string) => {
    const q = real(t);
    const update = q.update.bind(q);
    q.update = ((patch: Row) => {
      if (other-- > 0) sb.tables.warehouse_rack_items![0]!.qty = 3; // the other delivery took 2 after our read
      return update(patch);
    }) as typeof q.update;
    return q;
  });
  const [out] = await takeOffRacks(sb, 1, want());
  expect([...out!]).toEqual([['r1', 2]]);
  expect(onRacks(sb)).toEqual([['p1', 1]]);
});
