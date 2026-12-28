import { describe, test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { mrpViews, mrpCategoryOf, mrpGroupViews, rowBelongsToView, stockChipWord } from './mrp-views';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const SCHEMA_SQL = path.join(repoRoot, 'backend/scripts/scm-schema/2990s-full-schema.sql');
const MIGRATIONS_PG = path.join(repoRoot, 'backend/src/db/migrations-pg');

const NEVER_A_TAB = new Set(['SERVICE']);

const CREATE_TYPE =
  /CREATE\s+TYPE\s+(?:"?(?:public|scm)"?\s*\.\s*)?"?(\w+)"?\s+AS\s+ENUM\s*\(([^)]*)\)/gi;
const ADD_VALUE =
  /ALTER\s+TYPE\s+(?:"?(?:public|scm)"?\s*\.\s*)?"?(\w+)"?\s+ADD\s+VALUE\s+(?:IF\s+NOT\s+EXISTS\s+)?'([^']+)'/gi;

function enumMembers(typeName: string): string[] {
  const members = new Set<string>();
  const files = [SCHEMA_SQL];
  for (const name of fs.readdirSync(MIGRATIONS_PG).sort()) {
    if (name.endsWith('.sql')) files.push(path.join(MIGRATIONS_PG, name));
  }
  for (const file of files) {
    const sql = fs.readFileSync(file, 'utf8');
    for (const m of sql.matchAll(CREATE_TYPE)) {
      if (m[1] !== typeName) continue;
      for (const v of [...m[2]!.matchAll(/'([^']*)'/g)]) members.add(v[1]!);
    }
    for (const m of sql.matchAll(ADD_VALUE)) {
      if (m[1] === typeName) members.add(m[2]!);
    }
  }
  return [...members];
}

describe('the checker itself', () => {
  test('the SQL scan finds the real mfg_product_category vocabulary', () => {
    const members = enumMembers('mfg_product_category');
    expect(fs.existsSync(SCHEMA_SQL)).toBe(true);
    for (const baseline of ['SOFA', 'BEDFRAME', 'ACCESSORY', 'MATTRESS', 'SERVICE']) {
      expect(members).toContain(baseline);
    }
    expect(members).toContain('DINING');
    expect(members.length).toBeGreaterThanOrEqual(9);
  });
});

describe('every category a product can carry is reachable from an MRP tab', () => {
  test('the mfg_product_category enum', () => {
    const members = enumMembers('mfg_product_category');
    const views = mrpViews(members);
    const unreachable = members.filter(
      (m) => !NEVER_A_TAB.has(m) && !views.some((v) => rowBelongsToView(v, m)),
    );
    expect(
      unreachable,
      `mfg_product_category has ${unreachable.join(', ')} but the MRP page has no tab for it. `
      + `A sales-order line on such a product is planned by computeMrp and rendered on NO tab: `
      + `the server drops it at the category filter (mrp.ts section 6, no tally) and the page `
      + `filters it out again at s.category === VIEW_CATEGORY[view]. Nothing warns.`,
    ).toEqual([]);
  });
});

describe('what the tab list does and does not invent', () => {
  test('the five tabs stand even when the server says nothing', () => {
    expect(mrpViews(undefined).map((v) => v.value))
      .toEqual(['sofa', 'bedframe', 'mattress', 'accessory', 'others']);
  });

  test('SERVICE never becomes a tab', () => {
    expect(mrpViews(['SOFA', 'SERVICE']).map((v) => v.category)).not.toContain('SERVICE');
  });

  test('four extra categories produce ONE Others tab, not four', () => {
    const values = mrpViews(['ACCESSORY', 'SOFA', 'DINING', 'BEDLINES', 'DIFFUSER', 'CARPET'])
      .map((v) => v.value);
    expect(values).toEqual(['sofa', 'bedframe', 'mattress', 'accessory', 'others']);
    expect(values.filter((v) => v === 'others')).toHaveLength(1);
  });

  test('the tab a click selects asks the server for the tab it displays', () => {
    const views = mrpViews(enumMembers('mfg_product_category'));
    expect(views.length).toBe(5);
    for (const v of views) expect(mrpCategoryOf(v.value)).toBe(v.category);
    expect(mrpCategoryOf('others')).toBeNull();
  });

  test('an unrecognised category lands in Others rather than growing a tab', () => {
    const views = mrpViews(['SOFA', 'WALLPAPER']);
    expect(views.map((v) => v.value)).toEqual(['sofa', 'bedframe', 'mattress', 'accessory', 'others']);
    const others = views.find((v) => v.value === 'others')!;
    expect(rowBelongsToView(others, 'WALLPAPER')).toBe(true);
  });

  test('Others is a permanent tab even when the catalogue has only the four', () => {
    expect(mrpViews(['SOFA', 'BEDFRAME', 'MATTRESS', 'ACCESSORY', 'SERVICE']).map((v) => v.value))
      .toEqual(['sofa', 'bedframe', 'mattress', 'accessory', 'others']);
  });

  test('Others claims by EXCLUSION, so no row can be homeless', () => {
    const others = mrpViews(['DINING']).find((v) => v.value === 'others')!;
    expect(rowBelongsToView(others, 'CARPET')).toBe(true);
    expect(rowBelongsToView(others, 'NEVER-SEEN-BEFORE')).toBe(true);
    expect(rowBelongsToView(others, 'SOFA')).toBe(false);
    expect(rowBelongsToView(others, 'SERVICE')).toBe(false);
    expect(rowBelongsToView(others, null)).toBe(false);
  });
});

describe('Conts group tabs (owner, 28 Nov 2026)', () => {
  const views = mrpGroupViews([{ code: 'WORKS', label: 'Works' }, { code: 'SERVICE', label: 'Service' }]);
  test('has a Service tab, and a SERVICE row lands on it', () => {
    const service = views.find((v) => v.group === 'SERVICE');
    expect(service?.label).toBe('Service');
    expect(rowBelongsToView(service!, 'SERVICE')).toBe(true);
    expect(rowBelongsToView(views.find((v) => v.group === '')!, 'SERVICE')).toBe(false);
  });
});

describe('the green chip on an SO line (walk W3-16)', () => {
  test('Done for Works or a service received on its own PO; stock for on-hand stock; nothing otherwise', () => {
    expect(stockChipWord({ source: 'stock', done: true })).toBe('Done');
    expect(stockChipWord({ source: 'stock' })).toBe('stock');
    expect(stockChipWord({ source: 'po' })).toBeNull();
    expect(stockChipWord({ source: 'shortage' })).toBeNull();
  });
});
