import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { SupabaseClient, User } from '@supabase/supabase-js';

import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

vi.mock('../middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next() }));

const { mrpSupplierLeadTimes } = await import('./mrp-supplier-lead-times');

const CO = 1;
const SUPPLIER = '11111111-1111-4111-8111-111111111111';
const CALLER = { id: 'staff-uuid', email: 'x@houzs.test', app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '' } as unknown as User;

type Who = { perms: string[] };
const SALES: Who = { perms: ['scm.access', 'scm.so.view_all'] };
const CONFIG_WRITER: Who = { perms: ['scm.access', 'scm.config.write'] };
const OWNER: Who = { perms: ['*'] };

let sb: ReturnType<typeof fakeSb>;
let tables: Record<string, Array<Record<string, unknown>>>;

function app(who: Who) {
  const a = new Hono<{ Bindings: Env; Variables: Variables }>();
  a.use('*', async (c, next) => {
    c.set('user', CALLER);
    c.set('companyId', CO);
    c.set('supabase', sb as unknown as SupabaseClient);
    c.set('houzsUser', { id: 1, name: 'Tester', permissions_set: new Set(who.perms), permissions: who.perms });
    await next();
  });
  a.route('/mrp-supplier-lead-times', mrpSupplierLeadTimes);
  return a;
}

const ENV = {} as Env;
const json = (body: unknown) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const put = (who: Who, body: unknown) => app(who).request('/mrp-supplier-lead-times', { method: 'PUT', ...json(body) }, ENV);
const del = (who: Who, body: unknown) => app(who).request('/mrp-supplier-lead-times', { method: 'DELETE', ...json(body) }, ENV);
const get = (who: Who) => app(who).request(`/mrp-supplier-lead-times?supplierId=${SUPPLIER}`, undefined, ENV);

const PUT_BODY = { supplierId: SUPPLIER, category: 'sofa', leadDays: 7 };
const DEL_BODY = { supplierId: SUPPLIER, category: 'sofa' };
const seededRow = () => ({ company_id: CO, supplier_id: SUPPLIER, category: 'sofa', lead_days: 3 });

beforeEach(() => {
  tables = { mrp_supplier_category_lead_times: [] };
  sb = fakeSb(tables);
});

describe('PUT /mrp-supplier-lead-times — config-write gated', () => {
  it('refuses a non-config-write SCM caller and writes nothing', async () => {
    const res = await put(SALES, PUT_BODY);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body).toMatchObject({ error: 'forbidden', reason: 'missing_scm_config_write' });
    expect(body.reason.length).toBeLessThan(200);
    expect(tables.mrp_supplier_category_lead_times).toHaveLength(0);
  });

  it('accepts a flat scm.config.write caller and upserts the row', async () => {
    const res = await put(CONFIG_WRITER, PUT_BODY);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, supplierId: SUPPLIER, category: 'sofa', leadDays: 7 });
    expect(tables.mrp_supplier_category_lead_times).toHaveLength(1);
    expect(tables.mrp_supplier_category_lead_times[0]).toMatchObject({
      company_id: CO, supplier_id: SUPPLIER, category: 'sofa', lead_days: 7,
    });
  });

  it('accepts an Owner / IT wildcard caller', async () => {
    const res = await put(OWNER, PUT_BODY);
    expect(res.status).toBe(200);
    expect(tables.mrp_supplier_category_lead_times).toHaveLength(1);
  });
});

describe('DELETE /mrp-supplier-lead-times — config-write gated', () => {
  it('refuses a non-config-write SCM caller and removes nothing', async () => {
    tables.mrp_supplier_category_lead_times.push(seededRow());
    const res = await del(SALES, DEL_BODY);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string; reason: string };
    expect(body).toMatchObject({ error: 'forbidden', reason: 'missing_scm_config_write' });
    expect(body.reason.length).toBeLessThan(200);
    expect(tables.mrp_supplier_category_lead_times).toHaveLength(1);
  });

  it('accepts a flat scm.config.write caller and removes the override', async () => {
    tables.mrp_supplier_category_lead_times.push(seededRow());
    const res = await del(CONFIG_WRITER, DEL_BODY);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, supplierId: SUPPLIER, category: 'sofa' });
    expect(tables.mrp_supplier_category_lead_times).toHaveLength(0);
  });
});

describe('GET /mrp-supplier-lead-times — stays open (the supplier-page read)', () => {
  it('serves a non-config-write caller', async () => {
    tables.mrp_supplier_category_lead_times.push(seededRow());
    const res = await get(SALES);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { leadTimes: Record<string, number | null> };
    expect(body.leadTimes.sofa).toBe(3);
    expect(body.leadTimes.bedframe).toBeNull();
  });
});
