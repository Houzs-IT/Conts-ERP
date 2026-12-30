/* A project order may be saved without a phone (finance, 30 Dec 2026): its customer account comes from the project. Any
   other order finds its customer by name and phone, so it still needs one. Pinned on the REAL routes: what the form's
   "Can't save" list is told, and what the save itself refuses. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { mfgSalesOrders } from '../src/scm/routes/mfg-sales-orders';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { fakeSb } from '../src/scm/lib/fake-postgrest';

const DOC = 'TC-SO-2611-901';

async function call(method: string, path: string, body: unknown, isForProject: boolean): Promise<{ status: number; body: Record<string, unknown> }> {
  const sb = fakeSb({ mfg_sales_orders: [{ doc_no: DOC, company_id: 1, status: 'CONFIRMED', version: 1, debtor_name: 'Ada', phone: '+60123456789', project_id: 7, open_to_all: true, on_hold: false }] });
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, { from: (t: string) => sb.from(t), rpc: async () => ({ data: [{ applied: true, current_version: 2 }], error: null }) } as never);
    c.set('companyId' as never, 1 as never);
    c.set('companyCode' as never, 'TC' as never);
    c.set('user' as never, { id: SCM_SYSTEM_STAFF_ID, user_metadata: { name: 'Tester' } } as never);
    c.set('houzsUser' as never, { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as never);
    await next();
  });
  app.route('/mfg-sales-orders', mfgSalesOrders as never);
  const answer = (sql: string) => { const st = { bind: () => st, all: async () => ({ results: [] }), first: async () => (isForProject && sql.includes("project_kind = 'renovation'") ? { one: 1 } : null) }; return st; };
  const res = await app.request(`/mfg-sales-orders${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    { DB: { prepare: answer } } as never, { waitUntil: () => undefined, passThroughOnException: () => undefined } as never);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const edit = { docNo: DOC, isEdit: true, debtorName: 'Ada', phone: '', origPhone: '+60123456789', hasVenue: true, hasSalesperson: true, items: [{ itemCode: 'RN-1', qty: 1, itemGroup: 'others' }], payments: [] };
const fieldsMissing = async (body: unknown, isForProject: boolean) => ((await call('POST', '/validate', body, isForProject)).body.problems as Array<{ field: string }>).map((p) => p.field);

describe('a sales order without a phone', () => {
  test('an edit that takes the phone off is listed as a problem only when the order has no project', async () => {
    expect(await fieldsMissing(edit, true)).not.toContain('Phone number');
    expect(await fieldsMissing(edit, false)).toContain('Phone number');
  });

  test('the save takes the phone off a project order, and refuses it on any other', async () => {
    expect((await call('PATCH', `/${DOC}`, { version: 1, phone: '' }, false))).toMatchObject({ status: 400, body: { error: 'phone_required' } });
    expect((await call('PATCH', `/${DOC}`, { version: 1, phone: '' }, true))).toMatchObject({ status: 200, body: { ok: true } });
  });

  test('a new order without a project still needs a phone', async () => {
    const r = await call('POST', '', { debtorName: 'Ada', phone: '', items: [] }, false);
    expect(r).toMatchObject({ status: 400, body: { error: 'phone_required' } });
  });
});
