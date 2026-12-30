/* Any sales order may go without a phone (finance, 30 Dec 2026). Taking it off an order of a renovation project takes it
   off the project too: the project puts its own values back on its orders, so the old number used to return after a
   save. Pinned on the REAL routes. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { mfgSalesOrders } from '../src/scm/routes/mfg-sales-orders';
import { SCM_SYSTEM_STAFF_ID } from '../src/scm/middleware/auth';
import { fakeSb } from '../src/scm/lib/fake-postgrest';

const DOC = 'TC-SO-2611-901';

async function call(method: string, path: string, body: unknown, projectId: number | null = null) {
  const sb = fakeSb({ mfg_sales_orders: [{ doc_no: DOC, company_id: 1, status: 'CONFIRMED', version: 1, debtor_name: 'Ada', phone: '+60123456789', project_id: projectId, open_to_all: true, on_hold: false }] });
  const app = new Hono();
  const patches: Array<Record<string, unknown>> = [];
  const statements: string[] = [];
  app.use('*', async (c, next) => {
    c.set('supabase' as never, {
      from: (t: string) => sb.from(t),
      rpc: async (_name: string, args: { p_patch?: Record<string, unknown> }) => { if (args.p_patch) patches.push(args.p_patch); return { data: [{ applied: true, current_version: 2 }], error: null }; },
    } as never);
    c.set('companyId' as never, 1 as never);
    c.set('companyCode' as never, 'TC' as never);
    c.set('user' as never, { id: SCM_SYSTEM_STAFF_ID, user_metadata: { name: 'Tester' } } as never);
    c.set('houzsUser' as never, { id: 9, name: 'Tester', permissions_set: new Set(['*']) } as never);
    await next();
  });
  app.route('/mfg-sales-orders', mfgSalesOrders as never);
  const prepare = (sql: string) => {
    statements.push(sql);
    const st = { bind: () => st, all: async () => ({ results: [] }), run: async () => ({}), first: async () => (projectId !== null && sql.includes("project_kind = 'renovation'") ? { one: 1, project_id: projectId, company_id: 1 } : null) };
    return st;
  };
  const res = await app.request(`/mfg-sales-orders${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    { DB: { prepare } } as never, { waitUntil: () => undefined, passThroughOnException: () => undefined } as never);
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown>, saved: patches[0], clearsProject: statements.some((s) => s.includes('SET customer_phone = NULL')) };
}

describe('a sales order without a phone', () => {
  test('is not listed as a problem, on a new order or an edit', async () => {
    const draft = { debtorName: 'Ada', phone: '', hasVenue: true, hasSalesperson: true, items: [{ itemCode: 'RN-1', qty: 1, itemGroup: 'others' }], payments: [] };
    for (const isEdit of [true, false]) {
      const problems = (await call('POST', '/validate', { ...draft, isEdit })).body.problems as Array<{ field: string }>;
      expect(problems.map((p) => p.field)).not.toContain('Phone number');
    }
  });

  test('a save takes the phone off an ordinary order', async () => {
    expect(await call('PATCH', `/${DOC}`, { version: 1, phone: '' })).toMatchObject({ status: 200, saved: { phone: '' }, clearsProject: false });
  });

  test("a save takes it off a project's order and off the project", async () => {
    expect(await call('PATCH', `/${DOC}`, { version: 1, phone: '' }, 7)).toMatchObject({ status: 200, saved: { phone: '' }, clearsProject: true });
  });

  test("changing something else, or the number itself, never clears the project's phone", async () => {
    expect(await call('PATCH', `/${DOC}`, { version: 1, note: 'call first' }, 7)).toMatchObject({ status: 200, clearsProject: false });
    expect(await call('PATCH', `/${DOC}`, { version: 1, phone: '+60199999999' }, 7)).toMatchObject({ status: 200, clearsProject: false });
  });

  test('a new order is not refused for it', async () => { // the stand-in database gives no order number, so the create stops after the checks
    expect((await call('POST', '', { debtorName: 'Ada', phone: '', items: [] })).body.error).not.toBe('phone_required');
  });
});
