import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { fakeSb, type Row } from '../lib/fake-postgrest';
import { rawSkusHandler } from './production-orders';

const rawProduct = (code: string, name: string): Row => ({ code, name, uom: 'PCS', category: 'RAW', status: 'ACTIVE', company_id: 1 });

const catalog = (): Row[] => [
  ...Array.from({ length: 120 }, (_, index) => rawProduct(`PLY-${String(index).padStart(3, '0')}`, `Plywood ${index}`)),
  rawProduct('GLUE-1', 'Wood Glue'),
  rawProduct('NAIL-1', 'Steel Nail'),
  { ...rawProduct('SOFA-1', 'Sofa'), category: 'FINISHED' },
  { ...rawProduct('PLY-OLD', 'Plywood retired'), status: 'INACTIVE' },
  { ...rawProduct('PLY-OTHER', 'Plywood elsewhere'), company_id: 2 },
];

const callRawSkus = async (query: string) => {
  const sb = fakeSb({
    mfg_products: catalog(),
    suppliers: [{ id: 's1', code: 'ACME', name: 'Acme Hardware', company_id: 1 }],
    supplier_material_bindings: [
      { id: 'b1', item_code: 'NAIL-1', supplier_id: 's1', supplier_sku: 'AC-NAIL', material_kind: 'mfg_product', is_main_supplier: true, company_id: 1 },
    ],
  });
  type RawSkusContext = Parameters<typeof rawSkusHandler>[0];
  const app = new Hono<{ Variables: { supabase: unknown; companyId: number } }>();
  app.use('*', async (c, next) => {
    c.set('companyId', 1);
    c.set('supabase', sb);
    await next();
  });
  app.get('/raw-skus', (c) => rawSkusHandler(c as unknown as RawSkusContext));
  const response = await app.request(`/raw-skus${query}`);
  return { status: response.status, body: (await response.json()) as { skus: Array<{ code: string; suppliers: Array<{ code: string }> }>; total: number; more: boolean } };
};

describe('GET /raw-skus', () => {
  it('caps the page at the limit and reports the full total', async () => {
    const { status, body } = await callRawSkus('?limit=10');
    expect(status).toBe(200);
    expect(body.skus).toHaveLength(10);
    expect(body.total).toBe(122);
    expect(body.more).toBe(true);
    expect(body.skus[0]?.code).toBe('GLUE-1');
  });

  it('filters by name in the database and leaves out other categories, statuses and companies', async () => {
    const { body } = await callRawSkus('?q=glue');
    expect(body.skus.map((sku) => sku.code)).toEqual(['GLUE-1']);
    expect(body.total).toBe(1);
    expect(body.more).toBe(false);
  });

  it('finds an item through its supplier name or supplier SKU', async () => {
    const bySupplier = await callRawSkus('?q=acme');
    expect(bySupplier.body.skus.map((sku) => sku.code)).toEqual(['NAIL-1']);
    expect(bySupplier.body.skus[0]?.suppliers[0]?.code).toBe('ACME');
    const bySupplierSku = await callRawSkus('?q=AC-NAIL');
    expect(bySupplierSku.body.skus.map((sku) => sku.code)).toEqual(['NAIL-1']);
  });

  it('returns exactly the requested codes', async () => {
    const { body } = await callRawSkus('?codes=NAIL-1&codes=GLUE-1&codes=SOFA-1');
    expect(body.skus.map((sku) => sku.code)).toEqual(['GLUE-1', 'NAIL-1']);
  });
});
