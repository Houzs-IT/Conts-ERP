// SKU create / PATCH for the renovation catalog (spec 2026-10-09 section 3).
//
// - A new-group SKU needs a sub-category of that group; a legacy category does not.
// - uom is one of the eight units.
// - Photos are optional (owner, 20 Oct 2026; migration 0130): every new SKU is
//   ACTIVE at once and can be activated or moved between groups with no photo.
//
// Harness: a bare Hono app mounting the exported handlers with a fake scm client,
// like skuCategoryChangeAndImport.test.ts.
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { batchImportMfgProductsHandler, createMfgProductHandler, patchMfgProductHandler, skuCreateBypass, skuEditBypass, skuWriteBypass } from '../src/scm/routes/mfg-products';
import { SUB_CATEGORIES, UOMS } from '../src/scm/shared/renovation-catalog';
import { scmAreaGuard } from '../src/scm/middleware/area-guard';
import { CONTS_AREAS, contsPageAccess, contsPermissions, parseContsAccess } from '../src/conts/access';

// The sub-category table as migration 0061 seeds it; SKU saves and imports check against it.
// The unit table as migration 0118 seeds it.
const UOM_ROWS = () => UOMS.map((u, i) => ({ code: u.code, label: u.label, print_label: u.printLabel, measure: u.measure, builtin: true, sort_order: (i + 1) * 10, active: true }));
const SUB_ROWS = () => SUB_CATEGORIES.map((s) => ({ group_code: s.group, code: s.code, label: s.label, sort_order: s.sort, legacy_categories: [...(s.legacy ?? [])], active: true }));

const CO = 1;
type Row = Record<string, unknown>;

class FakeQuery {
  private preds: Array<(r: Row) => boolean> = [];
  private op: 'select' | 'update' | 'insert' = 'select';
  private patch: Row = {};
  private inserted: Row[] = [];
  private head = false;
  constructor(private rows: Row[], private failRead = false) {}
  select(_cols?: string, opts?: { head?: boolean }) { if (opts?.head) this.head = true; return this; }
  limit() { return this; }
  order() { return this; }
  range() { return this; }
  update(p: Row) { this.op = 'update'; this.patch = p; return this; }
  insert(p: Row | Row[]) { this.op = 'insert'; this.inserted = Array.isArray(p) ? p : [p]; return this; }
  eq(col: string, val: unknown) { this.preds.push((r) => String(r[col]) === String(val)); return this; }
  in(col: string, vals: unknown[]) { const s = new Set(vals.map(String)); this.preds.push((r) => s.has(String(r[col]))); return this; }
  neq(col: string, val: unknown) { this.preds.push((r) => String(r[col]) !== String(val)); return this; }
  private run(): Row[] {
    if (this.op === 'insert') { this.rows.push(...this.inserted); return this.inserted; }
    const hit = this.rows.filter((r) => this.preds.every((p) => p(r)));
    if (this.op === 'update') for (const r of hit) Object.assign(r, this.patch);
    return hit.map((row) => ({ ...row }));
  }
  private result() {
    if (this.failRead && this.op === 'select') return { data: null, count: null, error: { message: 'read failed' } };
    const hit = this.run();
    return { data: this.head ? null : hit, count: hit.length, error: null };
  }
  single() { const r = this.result(); return Promise.resolve({ ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data }); }
  maybeSingle() { return this.single(); }
  then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
    return Promise.resolve(this.result()).then(res, rej);
  }
}

function harness(opts: { failPhotoRead?: boolean; isAuditDown?: boolean; perms?: string[]; contsBoxes?: Record<string, string> } = {}) {
  const contsAccess = opts.contsBoxes ? parseContsAccess({ ...Object.fromEntries(CONTS_AREAS.map((area) => [area, 'none'])), ...opts.contsBoxes }) : null;
  const contsKeys = contsAccess ? contsPermissions(contsAccess) : null;
  const tables: Record<string, Row[]> = {
    product_sub_categories: SUB_ROWS(),
    product_uoms: UOM_ROWS(),
    mfg_products: [
      { id: 'p-sofa', company_id: CO, code: 'SOFA-1', name: 'SOFA ONE', category: 'SOFA', sub_category: 'SOFA', model_id: null, status: 'ACTIVE', uom: 'UNIT' },
      { id: 'p-ward', company_id: CO, code: 'WR-1', name: 'Wardrobe 8ft', category: 'BUILTIN', sub_category: 'WARDROBE', model_id: null, status: 'INACTIVE', uom: 'UNIT' },
      { id: 'p-tv', company_id: CO, code: 'TV-55', name: 'TV 55', category: 'APPLIANCE', sub_category: 'TV', model_id: null, status: 'INACTIVE', uom: 'UNIT' },
      { id: 'p-hack', company_id: CO, code: 'HK-1', name: 'Hacking wall', category: 'WORKS', sub_category: 'HACKING', model_id: null, status: 'ACTIVE', uom: 'LOT' },
      { id: 'p-ply', company_id: CO, code: 'PLY-1', name: 'Plywood', category: 'RAW', sub_category: 'TIMBER', model_id: null, status: 'ACTIVE', uom: 'UNIT' },
    ],
    product_models: [],
    mfg_product_photos: [
      { id: 'ph-1', company_id: CO, product_id: 'p-tv', r2_key: 'mfg-product-photos/p-tv/a.jpg', is_primary: true, sort_order: 0 },
    ],
    master_price_history: [],
  };
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, {
      rpc: async () => ({ data: !opts.isAuditDown, error: null }),
      from: (t: string) => new FakeQuery((tables[t] ||= []), t === 'mfg_product_photos' && !!opts.failPhotoRead),
    } as never);
    c.set('companyId' as never, CO as never);
    c.set('user' as never, (contsAccess && contsKeys ? { id: 'u1', scm_l2_configured: true, permissions: contsKeys, permissions_set: new Set(contsKeys), page_access: contsPageAccess(contsAccess) } : { id: 'u1' }) as never);
    c.set('houzsUser' as never, { id: 9, name: 'Tester', permissions_set: new Set(contsKeys ?? opts.perms ?? ['*']) } as never);
    await next();
  });
  if (contsAccess) app.use('/mfg-products/*', scmAreaGuard('scm.procurement.products', { openRead: true, writeBypass: skuWriteBypass }) as never);
  app.post('/mfg-products', createMfgProductHandler as never);
  app.post('/mfg-products/batch-import', batchImportMfgProductsHandler as never);
  app.patch('/mfg-products/:id', patchMfgProductHandler as never);
  const send = async (method: string, path: string, body: unknown) => {
    const res = await app.request(path, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const sku = (code: string) => tables.mfg_products.find((r) => r.code === code)!;
  return { send, sku, tables };
}

describe('POST /mfg-products — renovation categories', () => {
  test('a Works SKU with its trade is created ACTIVE with its unit', async () => {
    const { send, sku } = harness();
    const r = await send('POST', '/mfg-products', { code: 'EL-PT', name: 'Lighting point', category: 'WORKS', subCategory: 'electrical', uom: 'point' });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('ACTIVE');
    expect(sku('EL-PT')).toMatchObject({ category: 'WORKS', sub_category: 'ELECTRICAL', uom: 'POINT', status: 'ACTIVE' });
  });

  test('a Built-in SKU with no photo is created ACTIVE', async () => {
    const { send, sku } = harness();
    const r = await send('POST', '/mfg-products', { code: 'KC-1', name: 'Kitchen cabinet 10ft', category: 'BUILTIN', subCategory: 'KITCHEN_CABINET' });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('ACTIVE');
    expect(r.body.needsPhoto).toBeUndefined();
    expect(sku('KC-1').status).toBe('ACTIVE');
  });

  test('a new group without a sub-category, or with another group\'s, is refused', async () => {
    const { send, tables } = harness();
    const before = tables.mfg_products.length;
    const a = await send('POST', '/mfg-products', { code: 'X1', name: 'x', category: 'WORKS' });
    expect(a.status).toBe(400);
    expect(a.body.error).toBe('sub_category_required');
    const b = await send('POST', '/mfg-products', { code: 'X2', name: 'x', category: 'WORKS', subCategory: 'WARDROBE' });
    expect(b.status).toBe(400);
    expect(b.body.error).toBe('sub_category_mismatch');
    expect(tables.mfg_products.length).toBe(before);
  });

  test('an unknown unit is refused', async () => {
    const { send } = harness();
    const r = await send('POST', '/mfg-products', { code: 'X3', name: 'x', category: 'WORKS', subCategory: 'PAINTING', uom: 'TIN' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('invalid_uom');
  });

  test('a legacy category still needs no sub-category and is ACTIVE (no photo rule)', async () => {
    const { send, sku } = harness();
    const r = await send('POST', '/mfg-products', { code: 'MAT-1', name: 'Mattress Q', category: 'MATTRESS' });
    expect(r.status).toBe(201);
    expect(sku('MAT-1').status).toBe('ACTIVE');
  });
});

describe('SKU status history', () => {
  const statusRows = (tables: Record<string, Row[]>) => (tables.entity_audit_log ?? []).map((entry) => ({
    id: entry.entity_id, action: entry.action, who: entry.actor_name_snapshot, changes: entry.field_changes, source: entry.source,
  }));

  test('a create and a deactivation each record who, from what, to what', async () => {
    const { send, sku, tables } = harness();
    await send('POST', '/mfg-products', { code: 'EL-9', name: 'Point', category: 'WORKS', subCategory: 'ELECTRICAL' });
    const id = String(sku('EL-9').id);
    expect((await send('PATCH', `/mfg-products/${id}`, { status: 'INACTIVE' })).status).toBe(200);
    expect(statusRows(tables)).toEqual([
      { id, action: 'CREATE', who: 'Tester', changes: [{ field: 'status', from: null, to: 'ACTIVE' }], source: 'web' },
      { id, action: 'UPDATE', who: 'Tester', changes: [{ field: 'status', from: 'ACTIVE', to: 'INACTIVE' }], source: 'web' },
    ]);
  });

  test('saving the status a SKU already has, or only its name, records nothing', async () => {
    const { send, tables } = harness();
    await send('PATCH', '/mfg-products/p-hack', { status: 'ACTIVE' });
    await send('PATCH', '/mfg-products/p-hack', { name: 'Hacking' });
    expect(statusRows(tables)).toEqual([]);
  });

  test('an import records only the rows whose status moved', async () => {
    const { send, tables } = harness();
    await send('POST', '/mfg-products/batch-import', { rows: [
      { code: 'HK-1', status: 'Inactive' },
      { code: 'TV-55', status: 'Inactive', name: 'TV 55 inch' },
    ] });
    expect(statusRows(tables)).toEqual([
      { id: 'p-hack', action: 'UPDATE', who: 'Tester', changes: [{ field: 'status', from: 'ACTIVE', to: 'INACTIVE' }], source: 'import' },
    ]);
  });

  test('a status change is refused, and nothing is saved, when the history cannot be written', async () => {
    const { send, sku } = harness({ isAuditDown: true });
    const refused = await send('PATCH', '/mfg-products/p-hack', { status: 'INACTIVE' });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe('audit_trail_unavailable');
    expect(sku('HK-1').status).toBe('ACTIVE');
  });
});

describe('PATCH /mfg-products/:id — renovation fields', () => {
  test('activating a Built-in SKU with no photo works', async () => {
    const { send, sku } = harness();
    const r = await send('PATCH', '/mfg-products/p-ward', { status: 'ACTIVE' });
    expect(r.status).toBe(200);
    expect(sku('WR-1').status).toBe('ACTIVE');
  });

  test('activating a photo-group SKU that has a photo works', async () => {
    const { send, sku } = harness();
    const r = await send('PATCH', '/mfg-products/p-tv', { status: 'ACTIVE' });
    expect(r.status).toBe(200);
    expect(sku('TV-55').status).toBe('ACTIVE');
  });

  test('activation does not read photos, so a failing photo read cannot block it', async () => {
    const { send, sku } = harness({ failPhotoRead: true });
    const r = await send('PATCH', '/mfg-products/p-tv', { status: 'ACTIVE' });
    expect(r.status).toBe(200);
    expect(sku('TV-55').status).toBe('ACTIVE');
  });

  test('sub-category and unit change; a sub from another group is refused', async () => {
    const { send, sku } = harness();
    expect((await send('PATCH', '/mfg-products/p-hack', { subCategory: 'PLUMBING', uom: 'FT' })).status).toBe(200);
    expect(sku('HK-1')).toMatchObject({ sub_category: 'PLUMBING', uom: 'FT' });
    const bad = await send('PATCH', '/mfg-products/p-hack', { subCategory: 'SOFA' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('sub_category_mismatch');
    expect(sku('HK-1').sub_category).toBe('PLUMBING');
    expect((await send('PATCH', '/mfg-products/p-hack', { uom: 'BAG' })).body.error).toBe('invalid_uom');
  });

  test('moving into a new group needs the sub-category in the same request', async () => {
    const { send, sku } = harness();
    const r = await send('PATCH', '/mfg-products/p-hack', { category: 'LIGHTING' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('sub_category_required');
    expect(sku('HK-1').category).toBe('WORKS');
  });

  test('moving an ACTIVE Works SKU into Lighting without a photo works and stays ACTIVE', async () => {
    const { send, sku } = harness();
    const r = await send('PATCH', '/mfg-products/p-hack', { category: 'LIGHTING', subCategory: 'DOWNLIGHT' });
    expect(r.status).toBe(200);
    expect(sku('HK-1')).toMatchObject({ category: 'LIGHTING', status: 'ACTIVE' });
  });

  test('a legacy SKU still moves between legacy categories without a sub-category', async () => {
    const { send, sku } = harness();
    expect((await send('PATCH', '/mfg-products/p-sofa', { category: 'MATTRESS' })).status).toBe(200);
    expect(sku('SOFA-1').category).toBe('MATTRESS');
  });
});

describe('Create SKUs power', () => {
  test('a holder of scm.products.create_sku creates a SKU without scm.config.write', async () => {
    const { send, sku } = harness({ perms: ['scm.products.create_sku'] });
    const created = await send('POST', '/mfg-products', { code: 'GLS-1', name: 'Fiber tape', category: 'WORKS', subCategory: 'ELECTRICAL', uom: 'UNIT' });
    expect(created.status).toBe(201);
    expect(sku('GLS-1')).toMatchObject({ category: 'WORKS', status: 'ACTIVE' });
  });

  test('the power cannot set prices or cost on the new SKU', async () => {
    const { send, tables } = harness({ perms: ['scm.products.create_sku'] });
    const refused = await send('POST', '/mfg-products', { code: 'GLS-2', name: 'Fiber tape', category: 'WORKS', subCategory: 'ELECTRICAL', costPriceSen: 500 });
    expect(refused.status).toBe(403);
    expect(tables.mfg_products.some((row) => row.code === 'GLS-2')).toBe(false);
  });

  test('without the power or scm.config.write the create is refused', async () => {
    const { send } = harness({ perms: ['scm.access'] });
    expect((await send('POST', '/mfg-products', { code: 'GLS-3', name: 'x', category: 'WORKS', subCategory: 'ELECTRICAL' })).status).toBe(403);
  });

  test('the power does not open SKU edits', async () => {
    const { send } = harness({ perms: ['scm.products.create_sku'] });
    expect((await send('PATCH', '/mfg-products/p-hack', { name: 'renamed' })).status).toBe(403);
  });

  test('the area guard bypass admits only POST /mfg-products for a holder', () => {
    const requestFor = (method: string, path: string, perms: string[]) =>
      ({ req: { method, path }, get: () => ({ permissions_set: new Set(perms) }) }) as unknown as Parameters<typeof skuCreateBypass>[0];
    expect(skuCreateBypass(requestFor('POST', '/api/scm/mfg-products', ['scm.products.create_sku']))).toBe(true);
    expect(skuCreateBypass(requestFor('POST', '/api/scm/mfg-products/batch-import', ['scm.products.create_sku']))).toBe(false);
    expect(skuCreateBypass(requestFor('PATCH', '/api/scm/mfg-products/p-1', ['scm.products.create_sku']))).toBe(false);
    expect(skuCreateBypass(requestFor('POST', '/api/scm/mfg-products', ['scm.access']))).toBe(false);
  });

  test('a Property OS sign-on with Procurement at view and Create SKUs ticked gets past the area guard to create', async () => {
    const { send } = harness({ contsBoxes: { scProcurement: 'view', skuCreate: 'edit' } });
    expect((await send('POST', '/mfg-products', { code: 'GLS-4', name: 'Fiber tape', category: 'WORKS', subCategory: 'ELECTRICAL' })).status).toBe(201);
    expect((await send('PATCH', '/mfg-products/p-hack', { name: 'renamed' })).status).toBe(403);
  });

  test('the same sign-on without Create SKUs is stopped at the area guard', async () => {
    const { send } = harness({ contsBoxes: { scProcurement: 'view' } });
    expect((await send('POST', '/mfg-products', { code: 'GLS-5', name: 'Fiber tape', category: 'WORKS', subCategory: 'ELECTRICAL' })).status).toBe(403);
  });
});

describe('Edit SKUs power', () => {
  test('a holder of scm.products.edit_sku changes SKU details without scm.config.write', async () => {
    const { send, sku } = harness({ perms: ['scm.products.edit_sku'] });
    const changed = await send('PATCH', '/mfg-products/p-hack', { name: 'Hacking wall (brick)', uom: 'FT' });
    expect(changed.status).toBe(200);
    expect(sku('HK-1')).toMatchObject({ name: 'Hacking wall (brick)', uom: 'FT' });
  });

  test('the power cannot change prices, cost, add-ons or free gifts', async () => {
    const { send, sku } = harness({ perms: ['scm.products.edit_sku'] });
    expect((await send('PATCH', '/mfg-products/p-hack', { basePriceSen: 900 })).status).toBe(403);
    expect((await send('PATCH', '/mfg-products/p-hack', { costPriceSen: 400 })).status).toBe(403);
    expect((await send('PATCH', '/mfg-products/p-hack', { includedAddons: [] })).status).toBe(403);
    expect((await send('PATCH', '/mfg-products/p-hack', { defaultFreeGifts: [] })).status).toBe(403);
    expect(sku('HK-1').base_price_sen).toBeUndefined();
  });

  test('an import with a price cell is refused for the power', async () => {
    const { send, sku } = harness({ perms: ['scm.products.edit_sku'] });
    const refused = await send('POST', '/mfg-products/batch-import', { rows: [{ code: 'HK-1', description: 'x', price1_sen: 100 }] });
    expect(refused.status).toBe(403);
    expect(refused.body.reason).toBe('sku_price_needs_scm_config_write');
    expect(sku('HK-1').price1_sen).toBeUndefined();
  });

  test('without the power or scm.config.write the edit is refused', async () => {
    const { send } = harness({ perms: ['scm.products.create_sku'] });
    expect((await send('PATCH', '/mfg-products/p-hack', { name: 'renamed' })).status).toBe(403);
  });

  test('the area guard bypass admits only detail, import and photo writes for a holder', () => {
    const requestFor = (method: string, path: string, perms: string[]) =>
      ({ req: { method, path }, get: () => ({ permissions_set: new Set(perms) }) }) as unknown as Parameters<typeof skuEditBypass>[0];
    const holder = ['scm.products.edit_sku'];
    expect(skuEditBypass(requestFor('PATCH', '/api/scm/mfg-products/p-1', holder))).toBe(true);
    expect(skuEditBypass(requestFor('POST', '/api/scm/mfg-products/batch-import', holder))).toBe(true);
    expect(skuEditBypass(requestFor('POST', '/api/scm/mfg-products/p-1/photos', holder))).toBe(true);
    expect(skuEditBypass(requestFor('DELETE', '/api/scm/mfg-products/p-1/photos/ph-1', holder))).toBe(true);
    expect(skuEditBypass(requestFor('DELETE', '/api/scm/mfg-products/p-1', holder))).toBe(false);
    expect(skuEditBypass(requestFor('POST', '/api/scm/mfg-products/p-1/price-changes', holder))).toBe(false);
    expect(skuEditBypass(requestFor('POST', '/api/scm/mfg-products/p-1/activate-one-shot', holder))).toBe(false);
    expect(skuEditBypass(requestFor('POST', '/api/scm/mfg-products', holder))).toBe(false);
    expect(skuEditBypass(requestFor('PATCH', '/api/scm/mfg-products/p-1', ['scm.access']))).toBe(false);
  });

  test('a Property OS sign-on with Procurement at view and Edit SKUs ticked gets past the area guard to edit', async () => {
    const { send, sku } = harness({ contsBoxes: { scProcurement: 'view', skuEdit: 'edit' } });
    expect((await send('PATCH', '/mfg-products/p-hack', { name: 'renamed' })).status).toBe(200);
    expect(sku('HK-1').name).toBe('renamed');
    expect((await send('POST', '/mfg-products', { code: 'GLS-6', name: 'x', category: 'WORKS', subCategory: 'ELECTRICAL' })).status).toBe(403);
  });
});

describe('one piece covers', () => {
  test('a create writes both columns', async () => {
    const { send, sku } = harness();
    const created = await send('POST', '/mfg-products', { code: 'PLY-2', name: 'Plywood 18mm', category: 'RAW', subCategory: 'TIMBER', pieceCoverage: { amount: 24, unit: 'sqft' } });
    expect(created.status).toBe(201);
    expect(sku('PLY-2')).toMatchObject({ piece_covers: 24, piece_covers_unit: 'sqft' });
  });

  test('a PATCH with null clears both columns', async () => {
    const { send, sku } = harness();
    Object.assign(sku('PLY-1'), { piece_covers: 24, piece_covers_unit: 'sqft' });
    expect((await send('PATCH', '/mfg-products/p-ply', { pieceCoverage: null })).status).toBe(200);
    expect(sku('PLY-1')).toMatchObject({ piece_covers: null, piece_covers_unit: null });
  });

  test('a zero amount, or a SKU that is not a raw material, is refused', async () => {
    const { send, sku } = harness();
    const zeroAmount = await send('PATCH', '/mfg-products/p-ply', { pieceCoverage: { amount: 0, unit: 'sqft' } });
    expect(zeroAmount.status).toBe(400);
    expect(zeroAmount.body.error).toBe('invalid_piece_coverage');
    const notRaw = await send('PATCH', '/mfg-products/p-hack', { pieceCoverage: { amount: 24, unit: 'sqft' } });
    expect(notRaw.status).toBe(400);
    expect(notRaw.body.error).toBe('piece_coverage_not_raw');
    expect(sku('PLY-1')).not.toHaveProperty('piece_covers');
    expect(sku('HK-1')).not.toHaveProperty('piece_covers');
  });
});
