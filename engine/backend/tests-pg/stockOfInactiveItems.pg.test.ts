import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

/* Migration 0581: an inactive item stays on the Stock page and on stock takes while some of it is in the warehouse. On the
   real schema (every file in migrations-pg, a throwaway database on a local cluster), never staging or production; every
   test is rolled back. SKIPPED without TEST_DATABASE_URL. */

const url = process.env.TEST_DATABASE_URL ?? '';
const describePg = url ? describe : describe.skip;
let sql: Sql;
class Undo extends Error {}

/** One item with `stock` pieces in one of the company's warehouses, made inactive. What the two views then say of it. */
async function inactiveItem(stock: number) {
  let seen: { page: unknown[]; take: unknown[] } | null = null;
  await sql.begin(async (tx) => {
    const [p] = await tx<{ code: string; company_id: number }[]>`select code, company_id from scm.mfg_products p
      where status = 'ACTIVE' and not exists (select 1 from scm.inventory_movements m where m.item_code = p.code) order by code limit 1`;
    const [w] = await tx<{ id: string }[]>`select id from scm.warehouses where company_id = ${p!.company_id} and is_active order by code limit 1`;
    if (stock > 0) {
      await tx`insert into scm.inventory_movements (company_id, warehouse_id, item_code, variant_key, movement_type, qty, unit_cost_sen, source_doc_type)
        values (${p!.company_id}, ${w!.id}, ${p!.code}, '', 'IN', ${stock}, 3667, 'ADJUSTMENT')`;
    }
    await tx`update scm.mfg_products set status = 'INACTIVE' where code = ${p!.code} and company_id = ${p!.company_id}`;
    seen = {
      page: await tx`select total_qty::int as qty, total_value_sen::int as value from scm.v_inventory_product_totals where item_code = ${p!.code}`,
      take: await tx`select warehouse_id = ${w!.id} as here, qty::int as qty from scm.v_inventory_all_skus where item_code = ${p!.code}`,
    };
    throw new Undo();
  }).catch((e) => { if (!(e instanceof Undo)) throw e; });
  return seen!;
}

describePg('an inactive item', () => {
  beforeAll(() => { sql = postgres(url, { max: 1, onnotice: () => {} }); });
  afterAll(() => sql.end());

  test('with stock is still listed, once, in the warehouse that holds it', async () => {
    const seen = await inactiveItem(12);
    expect([...seen.page]).toEqual([{ qty: 12, value: 44_004 }]);
    expect([...seen.take]).toEqual([{ here: true, qty: 12 }]);
  });

  test('without stock is not listed', async () => {
    const seen = await inactiveItem(0);
    expect([...seen.page]).toEqual([]);
    expect([...seen.take]).toEqual([]);
  });
});
