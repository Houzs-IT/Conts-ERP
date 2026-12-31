import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { netTotalsMany, readSectionsMany, totalsOf } from '../src/scm/lib/renovation-doc-lines';
import type { RenoDb } from '../src/scm/lib/renovation-db';

/* The quotation list lets the database add up each quotation (netTotalsMany). It must say what the quotation page says,
   which adds the lines up in code (totalsOf): both are run here on the same lines. SKIPPED without TEST_DATABASE_URL,
   which must be a throwaway database: this drops schema scm. */

const url = process.env.TEST_DATABASE_URL ?? '';
const describePg = url ? describe : describe.skip;
const rev = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
let sql: Sql;
let db: RenoDb;

describePg('a quotation total added up by the database', () => {
  beforeAll(async () => {
    sql = postgres(url, { max: 1, onnotice: () => {} });
    db = { q: (text: string, params: unknown[] = []) => sql.unsafe(text, params as never) } as unknown as RenoDb;
    await sql.unsafe(`
      drop schema if exists scm cascade; create schema scm;
      create table scm.mfg_sales_order_items (id uuid primary key, cancelled boolean not null, line_no int);
      create table scm.reno_doc_sections (id uuid primary key default gen_random_uuid(), template_id uuid, revision_id uuid, so_doc_no text, vo_id uuid, heading text default '',
        band_color text, sort_order int default 0, lump_sum_sen int, page_break_before boolean default false, so_item_id uuid, added_by_vo_id uuid, created_at timestamptz default now());
      create table scm.reno_doc_lines (id uuid primary key default gen_random_uuid(), section_id uuid, parent_line_id uuid, kind text default 'ITEM', sort_order int default 0, room text default '',
        item_code text, description text default '', qty int default 1, measure numeric(12,3), measure_uom text, uom text, unit_price_sen int default 0, list_price_sen int, discount_bp int default 0,
        amount_override_sen int, is_foc boolean default false, supply_by_owner boolean default false, highlight text default 'NONE', supplier_id uuid, unit_cost_sen int default 0, stage_code text,
        processing_after_days int, delivery_after_days int, from_package_id uuid, remark text default '', photo_urls text[] default '{}', variants jsonb default '{}', paint jsonb, page_break_before boolean default false,
        so_item_id uuid, vo_id uuid, vo_change text, omit_target_line_id uuid, omit_qty int, omitted_by_vo_id uuid, created_at timestamptz default now());
      insert into scm.mfg_sales_order_items values ('${rev(8)}', true, 1), ('${rev(9)}', false, 2);
    `);
    const section = async (revision: string, lump: number | null = null) =>
      (await sql`insert into scm.reno_doc_sections (revision_id, lump_sum_sen) values (${revision}, ${lump}) returning id`)[0]!.id as string;
    const line = (s: string, l: Record<string, unknown>) => sql`insert into scm.reno_doc_lines ${sql({ section_id: s, ...l })}`;

    const a = await section(rev(1));
    await line(a, { qty: 3, unit_price_sen: 12345 });
    await line(a, { measure: 42.6, measure_uom: 'FT', unit_price_sen: 3505 });
    await line(a, { measure: 0.005, measure_uom: 'FT', unit_price_sen: 100 }); // half a sen rounds up
    await line(a, { measure: 0.005, measure_uom: 'FT', unit_price_sen: -100 }); // and away from zero below it
    await line(a, { qty: 1, unit_price_sen: 333, discount_bp: 1250 });
    await line(a, { qty: 2, unit_price_sen: 9999, amount_override_sen: 15000 });
    await line(a, { qty: 9, unit_price_sen: 9999, is_foc: true });
    await line(a, { kind: 'TEXT', qty: 1, unit_price_sen: 77 });
    await line(a, { kind: 'CHILD', qty: 1, unit_price_sen: 2000 });
    await line(a, { qty: 1, unit_price_sen: 5000, omitted_by_vo_id: rev(7) });
    await line(a, { qty: 1, unit_price_sen: 6000, so_item_id: rev(8) }); // its order line is cancelled
    await line(a, { qty: 1, unit_price_sen: 7000, so_item_id: rev(9) });
    const b = await section(rev(1), 250000); // a section priced as a whole
    await line(b, { qty: 1, unit_price_sen: 88888 });
    await section(rev(2)); // no lines at all
  });
  afterAll(async () => { await sql?.end(); });

  test('is what the quotation page adds up', async () => {
    const ids = [rev(1), rev(2), rev(3)];
    const net = await netTotalsMany(db, 'revision', ids);
    const pages = await readSectionsMany(db, 'revision', ids);
    expect(net.get(rev(1))).toBe(totalsOf(pages.get(rev(1))!).netSen);
    expect(net.get(rev(1))).toBe(3 * 12345 + 149313 + 1 - 1 + 291 + 15000 + 2000 + 7000 + 250000);
    expect(net.get(rev(2))).toBe(0);
    expect(net.has(rev(3))).toBe(false);
  });
});
