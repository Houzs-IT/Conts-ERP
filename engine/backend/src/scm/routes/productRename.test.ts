// Renaming a product code also renames it on production orders, compositions and quotation lines, in one database step (0586).
import { describe, expect, test } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';
import { patchMfgProductHandler } from './mfg-products';

const setup = (renameProduction: (args: Record<string, unknown>) => unknown) => {
  const sb = fakeSb({
    mfg_products: [{ id: 'p1', company_id: 1, code: 'OLD-1', name: 'Board', category: 'RAW_MATERIAL', sub_category: null, model_id: null, status: 'ACTIVE', uom: 'UNIT' }],
    inventory_lots: [{ id: 'k1', company_id: 1, item_code: 'OLD-1' }, { id: 'k2', company_id: 2, item_code: 'OLD-1' }],
  });
  sb.rpcHandlers.rename_production_code = renameProduction;
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('supabase', sb as unknown as Variables['supabase']);
    c.set('companyId', 1);
    c.set('user', { id: 'u1' } as unknown as User);
    c.set('houzsUser', { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as unknown as Variables['houzsUser']);
    await next();
  });
  app.patch('/:id', patchMfgProductHandler);
  const rename = (code: string) => app.request('/p1', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }, {} as Env);
  return { sb, rename };
};

describe('renaming a product code', () => {
  test('production is renamed for this company, and the product last', async () => {
    const { sb, rename } = setup(() => ({ 'production_order_materials.item_code': 2 }));
    const res = await rename('NEW-1');
    expect(res.status).toBe(200);
    expect(sb.rpcCalls.filter((r) => r.fn === 'rename_production_code').map((r) => r.args)).toEqual([{ p_company: 1, p_old: 'OLD-1', p_new: 'NEW-1' }]);
    expect(sb.tables.mfg_products![0]!.code).toBe('NEW-1');
    expect(sb.tables.inventory_lots!.map((l) => l.item_code)).toEqual(['NEW-1', 'OLD-1']);
  });

  test('production could not be renamed: the product keeps its old code and says so', async () => {
    const { sb, rename } = setup(() => { throw new Error('lock timeout'); });
    const res = await rename('NEW-1');
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: 'rename_cascade_failed' });
    expect(sb.tables.mfg_products![0]!.code).toBe('OLD-1');
  });

  test('another field alone renames nothing', async () => {
    const { sb, rename } = setup(() => ({}));
    expect((await rename('OLD-1')).status).toBeLessThan(300);
    expect(sb.rpcCalls.some((r) => r.fn === 'rename_production_code')).toBe(false);
  });
});
