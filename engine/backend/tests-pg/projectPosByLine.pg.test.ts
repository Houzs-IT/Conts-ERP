import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { d1Compat } from '../src/db/d1-compat';
import { readPoSchedule } from '../src/scm/lib/renovation-po-schedule';
import type { RenoDb } from '../src/scm/lib/renovation-db';
import { builtinPosOf, poDrawings } from '../src/services/renovation/betaBuiltinPo';
import { loadProjectPoLines } from '../src/services/renovation/betaVoPo';
import { deleteBlockers } from '../src/services/renovation/deleteProject';
import { readProjectDocuments } from '../src/services/renovation/documents';
import { readStatusLines } from '../src/services/renovation/procurementStatus';
import { assertDisposableTestDatabase } from './lib/doc-no-fixture';

/* One purchase order for two projects (chew, 16 Dec 2026): each project's page shows its own lines of it and what they
   cost. On the real schema (every file in migrations-pg), in a throwaway database. SKIPPED without TEST_DATABASE_URL. */

const url = process.env.TEST_DATABASE_URL ?? '';
const describePg = url ? describe : describe.skip;
const CO = 1;
const run = Math.random().toString(36).slice(2, 8);
const builtin = `BI-${run}`;
let sql: Sql;

/* Fill every NOT NULL column that has no default, so the fixture survives columns added later. */
async function insertRow(table: string, values: Record<string, unknown>): Promise<string> {
  const [schema, name] = table.split('.') as [string, string];
  const cols = await sql<{ column_name: string; data_type: string; udt_name: string }[]>`
    select column_name, data_type, udt_name from information_schema.columns
     where table_schema = ${schema} and table_name = ${name} and is_nullable = 'NO' and column_default is null and is_identity = 'NO'`;
  const row: Record<string, unknown> = { ...values };
  for (const c of cols) {
    if (c.column_name in row) continue;
    if (c.data_type === 'USER-DEFINED') {
      const [e] = await sql<{ v: string }[]>`select enumlabel as v from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = ${c.udt_name} order by e.enumsortorder limit 1`;
      row[c.column_name] = e?.v;
    } else if (/int|numeric|double|real/.test(c.data_type)) row[c.column_name] = 0;
    else if (c.data_type === 'boolean') row[c.column_name] = false;
    else if (c.data_type === 'uuid') row[c.column_name] = staffId && /_by$|staff/.test(c.column_name) ? staffId : crypto.randomUUID();
    else if (/timestamp|date/.test(c.data_type)) row[c.column_name] = '2026-12-16';
    else if (/json/.test(c.data_type)) row[c.column_name] = sql.json({});
    else row[c.column_name] = `${name}-${run}-${Math.random().toString(36).slice(2, 6)}`;
  }
  const [r] = await sql<{ id: string }[]>`insert into ${sql(table)} ${sql(row)} returning id::text as id`;
  return r!.id;
}
let staffId = '';

describePg('a purchase order for two projects', () => {
  let a = 0; let b = 0; let shared = ''; let empty = '';
  const db = () => d1Compat(() => sql) as never;
  const line = (line_no: number, qty: number, line_total_sen: number, more: Record<string, unknown> = {}) =>
    insertRow('scm.purchase_order_items', { company_id: CO, purchase_order_id: shared, line_no, qty, received_qty: 0, unit_price_sen: line_total_sen / qty, line_total_sen, item_code: 'WP-1', material_name: 'Fluted panel', ...more });

  beforeAll(async () => {
    assertDisposableTestDatabase(url);
    sql = postgres(url, { max: 1, prepare: false, fetch_types: false, onnotice: () => {} });
    staffId = await insertRow('scm.staff', {});
    const type = Number((await sql`select id from public.project_types where slug = 'full_renovation' and company_id = ${CO}`)[0]!.id);
    const project = async (name: string) => Number(await insertRow('public.projects', { company_id: CO, code: `${name}-${run}`, name, project_kind: 'renovation', project_type_id: type }));
    a = await project('HARMONI'); b = await project('QUAVER');
    const supplier_id = await insertRow('scm.suppliers', { company_id: CO, name: `ENOCH ${run}`, code: `E-${run}` });
    await insertRow('scm.mfg_products', { company_id: CO, code: builtin, name: 'Wardrobe', category: 'BUILTIN', sub_category: 'WARDROBE' });
    const po = (po_number: string, total_sen: number) =>
      insertRow('scm.purchase_orders', { company_id: CO, po_number, supplier_id, status: 'SUBMITTED', project_id: a, total_sen, po_date: '2026-12-16' });
    shared = await po(`PO-${run}`, 100_000);
    empty = await po(`PO-E-${run}`, 0);
    await line(1, 2, 60_000);
    await line(2, 4, 30_000, { project_id: b, received_qty: 4, item_code: builtin });
    await line(3, 1, 10_000, { project_id: b });
  });
  afterAll(async () => { await sql?.end(); });

  test('the project’s documents show what the order buys for it', async () => {
    const onA = (await readProjectDocuments(db(), a, CO)).purchaseOrders;
    const onB = (await readProjectDocuments(db(), b, CO)).purchaseOrders;
    expect(onA.map((p) => [p.id, p.totalSen, p.orderedQty, p.receivedQty, p.receipt])).toEqual(expect.arrayContaining([
      [shared, 60_000, 2, 0, 'none'], [empty, 0, 0, 0, 'none'],
    ]));
    expect(onA).toHaveLength(2);
    expect(onB.map((p) => [p.id, p.totalSen, p.orderedQty, p.receivedQty, p.receipt])).toEqual([[shared, 40_000, 5, 4, 'partial']]);
  });

  test('its PO tab lists its own lines only', async () => {
    const nos = async (project: number) => (await loadProjectPoLines(db(), project, CO)).lines.map((l) => [l.sku, l.qty]);
    expect(await nos(a)).toEqual([['WP-1', 2]]);
    expect(await nos(b)).toEqual([[builtin, 4], ['WP-1', 1]]);
  });

  test('what is ordered for a project counts its own lines only', async () => {
    const ordered = async (project: number) => (await readStatusLines(db(), project, CO)).map((l) => [l.qty, l.orderedQty]).sort();
    expect(await ordered(a)).toEqual([[2, 2]]);
    expect(await ordered(b)).toEqual([[1, 1], [4, 4]]);
  });

  test('a built-in line answers with the drawings of the project it is for', async () => {
    expect(await builtinPosOf(db(), a, CO)).toEqual([]);
    expect((await builtinPosOf(db(), b, CO)).map((p) => p.id)).toEqual([shared]);
    expect((await poDrawings(db(), shared, CO)).projectId).toBe(b);
  });

  test('neither project can be deleted while the order is there, and the order counts once', async () => {
    expect(await deleteBlockers(db(), a)).toEqual([{ label: 'purchase order', count: 2 }]);
    expect(await deleteBlockers(db(), b)).toEqual([{ label: 'purchase order', count: 1 }]);
  });

  test('its instalments still open', async () => {
    const reno = { q: (text: string, params: unknown[] = []) => sql.unsafe(text, params as never[]) } as unknown as RenoDb;
    expect((await readPoSchedule(reno, shared, CO)).po.totalSen).toBe(100_000);
  });
});
