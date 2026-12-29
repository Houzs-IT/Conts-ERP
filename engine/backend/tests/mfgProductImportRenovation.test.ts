// Import SKUs with the renovation columns (sub category, uom).
// Same create-vs-edit contract as before: a code the system does not hold is a
// NEW SKU, a code it holds is an EDIT, and only filled cells are written.
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { batchImportMfgProductsHandler } from '../src/scm/routes/mfg-products';
import { SUB_CATEGORIES, parseSubCategory, parseUom, UOMS } from '../src/scm/shared/renovation-catalog';

// The sub-category table as migration 0061 seeds it; SKU saves and imports check against it.
// The unit table as migration 0118 seeds it.
const UOM_ROWS = () => UOMS.map((u, i) => ({ code: u.code, label: u.label, print_label: u.printLabel, measure: u.measure, builtin: true, sort_order: (i + 1) * 10, active: true }));
const SUB_ROWS = () => SUB_CATEGORIES.map((s) => ({ group_code: s.group, code: s.code, label: s.label, sort_order: s.sort, legacy_categories: [...(s.legacy ?? [])], active: true }));

type Row = Record<string, unknown>;
class FakeQuery {
  private preds: Array<(r: Row) => boolean> = [];
  private op: 'select' | 'update' | 'insert' = 'select';
  private patch: Row = {};
  private inserted: Row[] = [];
  private head = false;
  constructor(private rows: Row[]) {}
  select(_c?: string, o?: { head?: boolean }) { if (o?.head) this.head = true; return this; }
  limit() { return this; }
  order() { return this; }
  update(p: Row) { this.op = 'update'; this.patch = p; return this; }
  insert(p: Row | Row[]) { this.op = 'insert'; this.inserted = Array.isArray(p) ? p : [p]; return this; }
  eq(col: string, val: unknown) { this.preds.push((r) => String(r[col]) === String(val)); return this; }
  in(col: string, vals: unknown[]) { const s = new Set(vals.map(String)); this.preds.push((r) => s.has(String(r[col]))); return this; }
  neq(col: string, val: unknown) { this.preds.push((r) => String(r[col]) !== String(val)); return this; }
  private run(): Row[] {
    if (this.op === 'insert') { this.rows.push(...this.inserted); return this.inserted; }
    const hit = this.rows.filter((r) => this.preds.every((p) => p(r)));
    if (this.op === 'update') for (const r of hit) Object.assign(r, this.patch);
    return hit;
  }
  private result() { const hit = this.run(); return { data: this.head ? null : hit, count: hit.length, error: null }; }
  maybeSingle() { const r = this.result(); return Promise.resolve({ ...r, data: (r.data as Row[] | null)?.[0] ?? null }); }
  single() { return this.maybeSingle(); }
  then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) { return Promise.resolve(this.result()).then(res, rej); }
}

function harness() {
  const tables: Record<string, Row[]> = {
    product_sub_categories: SUB_ROWS(),
    product_uoms: UOM_ROWS(),
    mfg_products: [
      { id: 'p-hk', company_id: 1, code: 'HK-1', name: 'Hacking', category: 'WORKS', sub_category: 'HACKING', uom: 'LOT', status: 'ACTIVE', model_id: null },
      { id: 'p-wr', company_id: 1, code: 'WR-1', name: 'Wardrobe', category: 'BUILTIN', sub_category: 'WARDROBE', uom: 'UNIT', status: 'INACTIVE', model_id: null },
      { id: 'p-m1', company_id: 1, code: 'SV-A', name: 'Service A', category: 'SERVICE', sub_category: null, uom: 'UNIT', status: 'ACTIVE', model_id: 'm-1' },
      { id: 'p-m2', company_id: 1, code: 'SV-B', name: 'Service B', category: 'SERVICE', sub_category: null, uom: 'UNIT', status: 'ACTIVE', model_id: 'm-1' },
      { id: 'p-ply', company_id: 1, code: 'PLY-1', name: 'Plywood', category: 'RAW', sub_category: 'TIMBER', uom: 'UNIT', status: 'ACTIVE', model_id: null },
    ],
    product_models: [{ id: 'm-1', company_id: 1, model_code: 'SV', name: 'Service', category: 'SERVICE' }],
    mfg_product_photos: [],
  };
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, { rpc: async () => ({ data: true, error: null }), from: (table: string) => new FakeQuery((tables[table] ||= [])) } as never);
    c.set('companyId' as never, 1 as never);
    c.set('user' as never, { id: 'u1' } as never);
    c.set('houzsUser' as never, { id: 9, name: 'T', permissions_set: new Set(['*']) } as never);
    await next();
  });
  app.post('/import', batchImportMfgProductsHandler as never);
  const run = async (rows: Row[], extra: Row = {}) => {
    const res = await app.request('/import', { method: 'POST', body: JSON.stringify({ rows, ...extra }), headers: { 'content-type': 'application/json' } });
    return (await res.json()) as {
      upserted: number; unchanged?: number; failures: Array<{ code: string; reason: string }>;
      counts?: { new: number; changed: number; unchanged: number };
      plan?: Array<{ code: string; status: string; changes: Array<{ field: string; from: unknown; to: unknown }> }>;
      modelsToMove?: Array<{ modelCode: string }>;
    };
  };
  const sku = (code: string) => tables.mfg_products.find((r) => r.code === code);
  return { run, sku, tables };
}

describe('parsers', () => {
  test('sub-category by code or label, any case', () => {
    expect(parseSubCategory('Plaster ceiling')).toBe('PLASTER_CEILING');
    expect(parseSubCategory('plaster_ceiling')).toBe('PLASTER_CEILING');
    expect(parseSubCategory('Kitchen cabinet')).toBe('KITCHEN_CABINET');
    expect(parseSubCategory('nope')).toBeNull();
    expect(parseSubCategory('')).toBeNull();
  });
  test('uom by code, label or print label', () => {
    expect(parseUom('sqft')).toBe('SQFT');
    expect(parseUom('LS')).toBe('LOT');
    expect(parseUom('Lump sum')).toBe('LOT');
    expect(parseUom('full unit')).toBe('FULL');
    expect(parseUom('tin')).toBeNull();
  });
});

describe('POST /mfg-products/batch-import — renovation columns', () => {
  test('a new Works SKU takes its trade and unit and is ACTIVE', async () => {
    const { run, sku } = harness();
    const out = await run([{ code: 'EL-1', name: 'Lighting point', category: 'Works', sub_category: 'Electrical', uom: 'point' }]);
    expect(out.failures).toEqual([]);
    expect(sku('EL-1')).toMatchObject({ category: 'WORKS', sub_category: 'ELECTRICAL', uom: 'POINT' });
    expect(sku('EL-1')!.status).not.toBe('INACTIVE');
  });

  test('a new Built-in SKU with no photo is created ACTIVE when the sheet says ACTIVE', async () => {
    const { run, sku } = harness();
    const out = await run([{ code: 'KC-1', name: 'Kitchen 10ft', category: 'BUILTIN', subCategory: 'KITCHEN_CABINET', status: 'ACTIVE' }]);
    expect(out.upserted).toBe(1);
    expect(sku('KC-1')!.status).toBe('ACTIVE');
  });

  test('a new-group SKU without a sub-category is reported, not created', async () => {
    const { run, sku } = harness();
    const out = await run([{ code: 'X-1', name: 'x', category: 'WORKS' }]);
    expect(out.upserted).toBe(0);
    expect(out.failures[0].reason).toMatch(/sub-category/i);
    expect(sku('X-1')).toBeUndefined();
  });

  test('a sub-category from another group, or an unreadable one, is reported', async () => {
    const { run } = harness();
    const out = await run([
      { code: 'HK-1', sub_category: 'Wardrobe' },
      { code: 'HK-1', sub_category: 'Bricks' },
      { code: 'HK-1', uom: 'tin' },
    ]);
    expect(out.upserted).toBe(0);
    expect(out.failures.map((f) => f.reason)).toEqual([
      expect.stringMatching(/does not belong/i),
      expect.stringMatching(/not a sub-category/i),
      expect.stringMatching(/not a unit/i),
    ]);
  });

  test('an existing SKU changes only the filled renovation cells', async () => {
    const { run, sku } = harness();
    const out = await run([{ code: 'HK-1', sub_category: 'Plumbing' }, { code: 'WR-1', uom: 'set' }]);
    expect(out.failures).toEqual([]);
    expect(sku('HK-1')).toMatchObject({ sub_category: 'PLUMBING', uom: 'LOT', name: 'Hacking' });
    expect(sku('WR-1')).toMatchObject({ uom: 'SET', sub_category: 'WARDROBE' });
  });

  test('moving a modelled SKU into a new group moves the model and every SKU with the given sub-category', async () => {
    const { run, sku } = harness();
    const out = await run([{ code: 'SV-A', category: 'WORKS', sub_category: 'Painting' }]);
    expect(out.failures).toEqual([]);
    expect(sku('SV-A')).toMatchObject({ category: 'WORKS', sub_category: 'PAINTING' });
    expect(sku('SV-B')).toMatchObject({ category: 'WORKS', sub_category: 'PAINTING' });
  });

  test('activating a Built-in SKU with no photo is accepted', async () => {
    const { run, sku } = harness();
    const out = await run([{ code: 'WR-1', status: 'ACTIVE' }]);
    expect(out.failures).toEqual([]);
    expect(sku('WR-1')!.status).toBe('ACTIVE');
  });

  test('the page export goes back in unchanged, even on a hidden unit', async () => {
    const { run, sku, tables } = harness();
    tables.product_uoms.find((u) => u.code === 'LOT')!.active = false;
    const out = await run([
      { code: 'HK-1', name: 'Hacking', category: 'WORKS', sub_category: 'HACKING', uom: 'LOT', status: 'active' },
      { code: 'WR-1', name: 'Wardrobe', category: 'BUILTIN', sub_category: 'WARDROBE', uom: 'UNIT', status: 'INACTIVE' },
    ]);
    expect(out.failures).toEqual([]);
    expect(sku('HK-1')).toMatchObject({ uom: 'LOT', status: 'ACTIVE' });
    // A hidden unit is still refused as a change.
    const moved = await run([{ code: 'WR-1', uom: 'LOT' }]);
    expect(moved.failures[0].reason).toMatch(/not a unit/i);
  });

  test('a status other than Active or Inactive is reported', async () => {
    const { run, sku } = harness();
    const out = await run([{ code: 'HK-1', status: 'Pending' }]);
    expect(out.failures[0].reason).toMatch(/Active or Inactive/);
    expect(sku('HK-1')!.status).toBe('ACTIVE');
  });
});

describe('POST /mfg-products/batch-import — preview (dryRun) and unchanged rows', () => {
  test('the preview says new / changed / unchanged per row and writes nothing', async () => {
    const { run, sku, tables } = harness();
    tables.mfg_products[0].base_price_sen = 10000;
    const before = JSON.stringify(tables.mfg_products);
    const out = await run([
      { code: 'EL-9', name: 'Lighting point', category: 'Works', sub_category: 'Electrical', uom: 'point' },
      { code: 'HK-1', name: 'Hacking', base_price_sen: 12500, uom: 'LOT' },
      { code: 'WR-1', name: 'Wardrobe', status: 'inactive' },
    ], { dryRun: true });
    expect(out.counts).toEqual({ new: 1, changed: 1, unchanged: 1 });
    expect(out.plan!.map((p) => [p.code, p.status])).toEqual([['EL-9', 'new'], ['HK-1', 'changed'], ['WR-1', 'unchanged']]);
    expect(out.plan![1].changes).toEqual([{ field: 'base_price_sen', from: 10000, to: 12500 }]);
    expect(JSON.stringify(tables.mfg_products)).toBe(before);
    expect(sku('EL-9')).toBeUndefined();
  });

  test('the preview still reports a row the import would refuse', async () => {
    const { run } = harness();
    const out = await run([{ code: 'X-1', name: 'x', category: 'WORKS' }], { dryRun: true });
    expect(out.counts).toEqual({ new: 0, changed: 0, unchanged: 0 });
    expect(out.failures[0].reason).toMatch(/sub-category/i);
  });

  test('the preview names a model that a category change would move', async () => {
    const { run, sku } = harness();
    const out = await run([{ code: 'SV-A', category: 'WORKS', sub_category: 'Painting' }], { dryRun: true });
    expect(out.modelsToMove!.map((m) => m.modelCode)).toEqual(['SV']);
    expect(sku('SV-A')!.category).toBe('SERVICE');
  });

  test('a code twice in one file previews the way apply runs it: new once, then changed or unchanged', async () => {
    const rows = [
      { code: 'EL-7', name: 'Lighting point', category: 'Works', sub_category: 'Electrical', uom: 'point' },
      { code: 'EL-7', uom: 'unit' },
      { code: 'EL-7', uom: 'unit' },
    ];
    const preview = harness();
    const out = await preview.run(rows, { dryRun: true });
    expect(out.plan!.map((p) => p.status)).toEqual(['new', 'changed', 'unchanged']);
    expect(out.plan![1].changes).toEqual([{ field: 'uom', from: 'POINT', to: 'UNIT' }]);
    expect(out.counts).toEqual({ new: 1, changed: 1, unchanged: 1 });
    expect(preview.sku('EL-7')).toBeUndefined();

    const applied = harness();
    const done = await applied.run(rows);
    expect(done).toMatchObject({ upserted: 2, unchanged: 1, failures: [] });
    expect(applied.sku('EL-7')).toMatchObject({ uom: 'UNIT', name: 'Lighting point' });
  });

  test('a blank cell is never a change, and an unchanged row is not written', async () => {
    const { run, sku } = harness();
    const out = await run([{ code: 'HK-1', name: '', category: '', sub_category: '', uom: '', status: '', description: '' }]);
    expect(out.failures).toEqual([]);
    expect(out.upserted).toBe(0);
    expect(out.unchanged).toBe(1);
    expect(sku('HK-1')).toMatchObject({ name: 'Hacking', category: 'WORKS', sub_category: 'HACKING', uom: 'LOT' });
  });
});

describe('POST /mfg-products/batch-import: one piece covers', () => {
  test('the preview lists the change, apply writes both columns, and the same value again is unchanged', async () => {
    const { run, sku } = harness();
    const rows = [{ code: 'PLY-1', one_piece_covers: '24 sqft' }];
    const preview = await run(rows, { dryRun: true });
    expect(preview.plan![0].changes).toEqual([
      { field: 'piece_covers', from: null, to: 24 },
      { field: 'piece_covers_unit', from: null, to: 'sqft' },
    ]);
    expect(sku('PLY-1')).not.toHaveProperty('piece_covers');
    expect(await run(rows)).toMatchObject({ upserted: 1, failures: [] });
    expect(sku('PLY-1')).toMatchObject({ piece_covers: 24, piece_covers_unit: 'sqft' });
    expect(await run(rows)).toMatchObject({ upserted: 0, unchanged: 1, failures: [] });
  });

  test('a blank cell leaves both columns alone', async () => {
    const { run, sku } = harness();
    await run([{ code: 'PLY-1', one_piece_covers: '24 sqft' }]);
    expect(await run([{ code: 'PLY-1', one_piece_covers: '' }])).toMatchObject({ upserted: 0, unchanged: 1, failures: [] });
    expect(sku('PLY-1')).toMatchObject({ piece_covers: 24, piece_covers_unit: 'sqft' });
  });

  test('a number with no unit, or the cell on a SKU that is not a raw material, is reported and nothing is written', async () => {
    const { run, tables } = harness();
    const before = JSON.stringify(tables.mfg_products);
    const out = await run([{ code: 'PLY-1', one_piece_covers: '24' }, { code: 'HK-1', one_piece_covers: '24 sqft' }]);
    expect(out.upserted).toBe(0);
    expect(out.failures.map((failure) => failure.reason)).toEqual([
      expect.stringMatching(/not how much one piece covers/i),
      expect.stringMatching(/raw materials only/i),
    ]);
    expect(JSON.stringify(tables.mfg_products)).toBe(before);
  });
});

describe('POST /mfg-products/batch-import: a model move reaches its other rows', () => {
  const rawModelHarness = () => {
    const world = harness();
    world.tables.product_models.push({ id: 'm-raw', company_id: 1, model_code: 'BRD', name: 'Board', category: 'RAW' });
    for (const code of ['BRD-A', 'BRD-B']) {
      world.tables.mfg_products.push({ id: `p-${code}`, company_id: 1, code, name: 'Board', category: 'RAW', sub_category: 'TIMBER', uom: 'UNIT', status: 'ACTIVE', model_id: 'm-raw' });
    }
    return world;
  };
  const moveRow = { code: 'BRD-A', category: 'WORKS', sub_category: 'Painting' };
  const coverageRow = { code: 'BRD-B', one_piece_covers: '24 sqft' };

  test('a row after the move is refused by the preview as apply refuses it', async () => {
    const preview = await rawModelHarness().run([moveRow, coverageRow], { dryRun: true });
    const applied = await rawModelHarness().run([moveRow, coverageRow]);
    expect(applied.failures).toEqual([{ code: 'BRD-B', reason: expect.stringMatching(/raw materials only/i) }]);
    expect(preview.failures).toEqual(applied.failures);
  });

  test('a later row restating the category without a sub-category saves in both', async () => {
    const rows = [moveRow, { code: 'BRD-B', category: 'WORKS' }];
    const preview = await rawModelHarness().run(rows, { dryRun: true });
    const applied = await rawModelHarness().run(rows);
    expect(applied).toMatchObject({ upserted: 2, failures: [] });
    expect(preview.failures).toEqual([]);
    expect(preview.counts).toEqual({ new: 0, changed: 2, unchanged: 0 });
  });

  test('a row before the move passes the preview and apply', async () => {
    const preview = await rawModelHarness().run([coverageRow, moveRow], { dryRun: true });
    const applied = await rawModelHarness().run([coverageRow, moveRow]);
    expect(applied.failures).toEqual([]);
    expect(preview.failures).toEqual([]);
  });
});
