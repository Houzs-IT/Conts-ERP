import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { poLineProjectRows } from '../src/scm/lib/fake-po-line-projects';

/* Migration 0491 run for real: which project a PO line is for is decided by a view, so only a database can show it. The
   suites that read it in memory use fake-po-line-projects.ts, held here to the SQL on the same rows. Tables are reduced
   to the columns it reads. SKIPPED without TEST_DATABASE_URL, which must be a throwaway database: this drops schema scm. */

const url = process.env.TEST_DATABASE_URL ?? '';
const describePg = url ? describe : describe.skip;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PO = id(1); const BLANK_PO = id(2);
let sql: Sql;

const rows = {
  purchase_orders: [{ id: PO, company_id: 1, project_id: 1 }, { id: BLANK_PO, company_id: 1, project_id: null }],
  mfg_sales_orders: [{ doc_no: 'SO-2', project_id: 2 }, { doc_no: 'SO-N', project_id: null }],
  mfg_sales_order_items: [{ id: id(21), doc_no: 'SO-2' }, { id: id(22), doc_no: 'SO-N' }],
  production_orders: [{ id: id(31), project_id: 3 }, { id: id(33), project_id: null }],
  production_order_materials: [{ id: id(32), production_order_id: id(31) }, { id: id(34), production_order_id: id(33) }],
  purchase_order_items: [
    [PO, null, null, null], [PO, null, null, 4], [PO, id(21), null, null], [PO, id(21), null, 4], [PO, id(22), null, null], [PO, id(22), null, 4],
    [PO, null, id(32), null], [PO, null, id(32), 4], [PO, null, id(34), 4], [PO, null, id(34), null], [PO, id(21), id(32), 4],
    [BLANK_PO, null, null, null], [BLANK_PO, null, null, 4], [BLANK_PO, id(21), null, null],
  ].map(([purchase_order_id, so_item_id, production_material_id, project_id], i) =>
    ({ id: id(101 + i), purchase_order_id, so_item_id, production_material_id, project_id, line_no: i + 1, line_total_sen: (i + 1) * 100 })),
};

describePg('the project each PO line is for', () => {
  beforeAll(async () => {
    sql = postgres(url, { max: 1, onnotice: () => {} });
    await sql.unsafe(`
      do $$ declare r text; begin
        foreach r in array array['scm_engine', 'pos_app', 'service_role', 'anon', 'authenticated'] loop
          if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if;
        end loop;
      end $$;
      drop schema if exists scm cascade; create schema scm; create schema if not exists extensions;
      create table if not exists public.projects (id bigint primary key);
      create table scm.purchase_orders (id uuid primary key, company_id bigint, project_id bigint);
      create table scm.mfg_sales_orders (doc_no text primary key, project_id bigint);
      create table scm.mfg_sales_order_items (id uuid primary key, doc_no text);
      create table scm.production_orders (id uuid primary key, project_id bigint);
      create table scm.production_order_materials (id uuid primary key, production_order_id uuid);
      create table scm.purchase_order_items (id uuid primary key, purchase_order_id uuid, so_item_id uuid, production_material_id uuid, line_no int, line_total_sen int);
      create table scm.staff_receipt_lines (id uuid primary key);
      grant usage on schema scm to scm_engine;
      grant select on all tables in schema scm to scm_engine; -- the view's owner; it owns these tables on production
    `);
    await sql.begin((tx) => tx.unsafe(readFileSync(resolve(__dirname, '../../../migrations-pg/0491_po_line_projects.sql'), 'utf8')));
    /* The projects themselves are not what is tested: no row of theirs is needed. */
    await sql.unsafe('alter table scm.purchase_order_items drop constraint purchase_order_items_project_id_fkey');
    for (const [table, list] of Object.entries(rows)) await sql`insert into ${sql(`scm.${table}`)} ${sql(list)}`;
  });
  afterAll(async () => { await sql?.end(); });

  test('its sales order’s, else its production order’s, else the one named on it, else the PO’s', async () => {
    const found = await sql`select line_no, project_id::int as project_id, project_from from scm.v_po_line_projects order by line_no`;
    expect(found.map((r) => `${r.line_no} ${r.project_id} ${r.project_from}`)).toEqual([
      '1 1 po', '2 4 line', '3 2 sales order', '4 2 sales order', '5 1 po', '6 4 line',
      '7 3 production order', '8 3 production order', '9 4 line', '10 1 po', '11 2 sales order',
      '12 null null', '13 4 line', '14 2 sales order',
    ]);
  });

  test('the copy the in-memory suites read says the same', async () => {
    const found = await sql`select po_item_id, purchase_order_id, company_id::int as company_id, line_no, line_total_sen, project_id::int as project_id, project_from from scm.v_po_line_projects order by line_no`;
    expect(poLineProjectRows(rows)).toEqual(found.map((r) => ({ ...r })));
  });
});
