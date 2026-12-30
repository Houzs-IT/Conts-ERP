import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

/* Migration 0579: a known cost is never replaced by 0, and goods shipped before they arrived get their cost when they
   do. Called by parameter name, the way the engine calls them. On the real schema (every file in migrations-pg, a
   throwaway database on a local cluster), never staging or production. SKIPPED without TEST_DATABASE_URL. */

const url = process.env.TEST_DATABASE_URL ?? '';
const describePg = url ? describe : describe.skip;
let sql: Sql;
let staffId = '';
const run = Math.random().toString(36).slice(2, 8);

async function insertRow(table: string, values: Record<string, unknown>): Promise<string> {
  const cols = await sql<{ column_name: string; data_type: string; udt_name: string }[]>`
    select column_name, data_type, udt_name from information_schema.columns
     where table_schema = 'scm' and table_name = ${table} and is_nullable = 'NO' and column_default is null`;
  const row: Record<string, unknown> = { ...values };
  for (const c of cols) {
    if (c.column_name in row) continue;
    if (c.data_type === 'USER-DEFINED') {
      const [e] = await sql<{ v: string }[]>`select enumlabel as v from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = ${c.udt_name} order by e.enumsortorder limit 1`;
      row[c.column_name] = e?.v;
    } else if (/int|numeric|double|real/.test(c.data_type)) row[c.column_name] = 0;
    else if (c.data_type === 'boolean') row[c.column_name] = false;
    else if (c.data_type === 'uuid') row[c.column_name] = staffId && /_by$|staff/.test(c.column_name) ? staffId : crypto.randomUUID();
    else if (/timestamp|date/.test(c.data_type)) row[c.column_name] = '2026-12-30';
    else if (/json/.test(c.data_type)) row[c.column_name] = sql.json({});
    else row[c.column_name] = `${table}-${run}-${Math.random().toString(36).slice(2, 6)}`;
  }
  const [r] = await sql<{ id: string }[]>`insert into ${sql(`scm.${table}`)} ${sql(row)} returning id::text as id`;
  return r!.id;
}

describePg('the cost of goods that left before they were received', () => {
  let wh = '';
  let item = '';
  let doId = '';

  const receive = (qty: number, cost: number, code = item, batch: string | null = null) => insertRow('inventory_movements', {
    company_id: 1, warehouse_id: wh, item_code: code, variant_key: '', movement_type: 'IN', qty, unit_cost_sen: cost, batch_no: batch,
    source_doc_type: 'GRN', source_doc_id: crypto.randomUUID(),
  });
  const ship = (qty: number, code = item, batch: string | null = null) => insertRow('inventory_movements', {
    company_id: 1, warehouse_id: wh, item_code: code, variant_key: '', movement_type: 'OUT', qty, batch_no: batch,
    source_doc_type: 'DO', source_doc_id: doId, created_at: '2026-12-29T00:00:00Z',
  });
  const reconcileOne = (code = item) => sql<{ n: number }[]>`select scm.fn_reconcile_uncosted_out(p_warehouse_id => ${wh}::uuid,
    p_item_code => ${code}, p_variant_key => '', p_before_ts => now(), p_created_by => ${staffId}::uuid) as n`.then((r) => r[0]!.n);
  const reconcileMany = (codes: string[]) => sql<{ n: number }[]>`select scm.fn_reconcile_uncosted_outs(
    ${sql.json(codes.map((c) => ({ warehouse_id: wh, item_code: c, variant_key: '' })))}, now(), ${staffId}::uuid) as n`.then((r) => r[0]!.n);
  const giveBack = (qty: number, seq: number) => sql`select * from scm.fn_return_do_units_at_cost(p_do_id => ${doId}::uuid,
    p_warehouse_id => ${wh}::uuid, p_item_code => ${item}, p_variant_key => '', p_batch_no => null, p_qty => ${qty},
    p_correction_seq => ${seq}, p_performed_by => ${staffId}::uuid, p_notes => 'test')`;
  const state = async (code = item) => {
    const [r] = await sql<{ lots: number; balance: number; cost: number }[]>`
      select (select coalesce(sum(qty_remaining), 0)::int from scm.inventory_lots where warehouse_id = ${wh} and item_code = ${code}) as lots,
             (select coalesce(sum(case when movement_type = 'OUT' then -qty else qty end), 0)::int from scm.inventory_movements where warehouse_id = ${wh} and item_code = ${code}) as balance,
             (select coalesce(sum(total_cost_sen), 0)::int from scm.inventory_movements where warehouse_id = ${wh} and item_code = ${code} and movement_type = 'OUT') as cost`;
    return { ...r! };
  };

  beforeAll(async () => {
    sql = postgres(url, { max: 1, onnotice: () => {} });
    staffId = await insertRow('staff', {});
    wh = await insertRow('warehouses', { company_id: 1, code: `WHC-${run}`, name: `WHC ${run}` });
  });
  afterAll(async () => { await sql?.end(); });
  beforeEach(async () => {
    item = `COST-${run}-${Math.random().toString(36).slice(2, 7)}`;
    doId = await insertRow('delivery_orders', { company_id: 1 });
  });

  test('one item received later: the delivery order gets its cost', async () => {
    await ship(2);
    expect(await state()).toEqual({ lots: 0, balance: -2, cost: 0 });
    await receive(5, 1000);
    expect(await reconcileOne()).toBe(2);
    expect(await state()).toEqual({ lots: 3, balance: 3, cost: 2000 });
    expect(await reconcileOne()).toBe(0);
    expect(await state()).toEqual({ lots: 3, balance: 3, cost: 2000 });
  });

  test('two items saved together: a cost already known stays when no lot is free', async () => {
    const other = `${item}-B`;
    const out = await ship(2);
    await sql`update scm.inventory_movements set total_cost_sen = 5000, unit_cost_sen = 2500 where id = ${out}`;
    await receive(1, 800, other);
    await reconcileMany([item, other]);
    expect((await state()).cost).toBe(5000);
  });

  test('part taken, rest later: the later cost is added to the first', async () => {
    await receive(1, 1000);
    await ship(3);
    expect(await state()).toEqual({ lots: 0, balance: -2, cost: 1000 });
    await receive(5, 1200);
    expect(await reconcileOne()).toBe(2);
    expect(await state()).toEqual({ lots: 3, balance: 3, cost: 3400 });
  });

  test('a delivered line lowered: the unit goes back to its own lot and is not taken again', async () => {
    await receive(5, 1000);
    await ship(2);
    const [lots] = await sql<{ n: number }[]>`select count(*)::int as n from scm.inventory_lots where item_code = ${item}`;
    await giveBack(1, 1);
    expect(await state()).toEqual({ lots: 4, balance: 4, cost: 1000 });
    const [open] = await sql<{ n: number }[]>`select count(*)::int as n from scm.inventory_lots where item_code = ${item} and qty_remaining > 0`;
    expect(open!.n).toBe(lots!.n);
    expect(await reconcileOne()).toBe(0);
    await receive(3, 1200);
    expect(await reconcileOne()).toBe(0);
    expect(await state()).toEqual({ lots: 7, balance: 7, cost: 1000 });
  });

  test('goods sent straight from the supplier: the receipt of that order costs them', async () => {
    await sql`update scm.delivery_orders set is_dropship = true where id = ${doId}`;
    await ship(2, item, 'PO-X');
    await receive(2, 1500, item, 'PO-X');
    const [r] = await sql<{ n: number }[]>`select scm.fn_reconcile_dropship_batch(p_warehouse_id => ${wh}::uuid, p_item_code => ${item},
      p_variant_key => '', p_batch_no => 'PO-X', p_created_by => ${staffId}::uuid) as n`;
    expect(r!.n).toBe(2);
    expect(await state()).toEqual({ lots: 0, balance: 0, cost: 3000 });
  });

  test('a cancelled delivery order takes nothing', async () => {
    await ship(2);
    await sql`update scm.delivery_orders set status = 'CANCELLED' where id = ${doId}`;
    await receive(5, 1000);
    expect(await reconcileOne()).toBe(0);
    expect((await state()).lots).toBe(5);
  });
});
