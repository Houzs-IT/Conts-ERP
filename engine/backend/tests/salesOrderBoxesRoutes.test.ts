import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Env, Variables } from '../src/scm/env';
import { scmAreaGuard } from '../src/scm/middleware/area-guard';
import { hasHouzsPerm } from '../src/scm/lib/houzs-perms';
import { pageEditRefusal } from '../src/scm/routes/renovation';
import { CONTS_AREAS, contsPageAccess, contsPermissions, parseContsAccess } from '../src/conts/access';

type AppContext = Parameters<typeof hasHouzsPerm>[0] & Parameters<typeof pageEditRefusal>[0];

const appFor = (boxes: Record<string, string>) => {
  const access = parseContsAccess({ ...Object.fromEntries(CONTS_AREAS.map((area) => [area, 'none'])), ...boxes });
  if (!access) throw new Error('levels did not parse');
  const permissions = contsPermissions(access);
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (context, next) => {
    context.set('user', { scm_l2_configured: true, permissions, page_access: contsPageAccess(access) } as unknown as Variables['user']);
    context.set('houzsUser', { permissions, permissions_set: new Set(permissions) } as unknown as Variables['houzsUser']);
    await next();
  });
  app.use('/renovation/quotations/*', scmAreaGuard('scm.sales.quotations', { readInheritsFrom: 'scm.sales.orders' }));
  app.use('/renovation/packages/*', scmAreaGuard('scm.sales.packages', { readInheritsFrom: 'scm.sales.orders' }));
  app.use('/renovation/variation-orders/*', scmAreaGuard('scm.sales.amendments', { readInheritsFrom: 'scm.sales.orders' }));
  app.use('/renovation/*', scmAreaGuard('scm.sales.orders', { writeLevel: 'view' }));
  const keyed = (key: string, page?: string) => (context: AppContext & { json: (body: unknown, status?: number) => Response }) => {
    if (!hasHouzsPerm(context, key)) return context.json({ error: 'forbidden' }, 403);
    return (page ? pageEditRefusal(context, page) : null) ?? context.json({ ok: true });
  };
  app.post('/renovation/quotations', (context) => keyed('scm.renovation.quote')(context));
  app.get('/renovation/packages', (context) => context.json({ ok: true }));
  app.post('/renovation/packages', (context) => keyed('scm.renovation.quote')(context));
  app.get('/renovation/variation-orders/:id', (context) => context.json({ ok: true }));
  app.put('/renovation/variation-orders/:id', (context) => keyed('scm.renovation.quote')(context));
  app.patch('/renovation/sales-orders/:docNo', (context) => keyed('scm.renovation.quote', 'scm.sales.orders')(context));
  app.post('/renovation/sales-orders/:docNo/variation-orders', (context) => keyed('scm.renovation.quote', 'scm.sales.amendments')(context));
  return app;
};

const statusOf = async (boxes: Record<string, string>, method: string, path: string) =>
  (await appFor(boxes).request(path, { method })).status;

describe('Sales order boxes at the routes', () => {
  it('Sales orders at edit with Quotations at none saves a renovation order but no quotation', async () => {
    const boxes = { scSales: 'edit', scQuotations: 'none', scPackages: 'none', scVariationOrders: 'none' };
    expect(await statusOf(boxes, 'PATCH', '/renovation/sales-orders/SO-1')).toBe(200);
    expect(await statusOf(boxes, 'POST', '/renovation/quotations')).toBe(403);
  });

  it('Quotations at edit with Sales orders at view writes quotations but not the order', async () => {
    const boxes = { scSales: 'view', scQuotations: 'edit', scPackages: 'none', scVariationOrders: 'none' };
    expect(await statusOf(boxes, 'POST', '/renovation/quotations')).toBe(200);
    expect(await statusOf(boxes, 'PATCH', '/renovation/sales-orders/SO-1')).toBe(403);
  });

  it('VO at edit with Sales orders at view drafts and edits VOs but not the order', async () => {
    const boxes = { scSales: 'view', scQuotations: 'none', scPackages: 'none', scVariationOrders: 'edit' };
    expect(await statusOf(boxes, 'POST', '/renovation/sales-orders/SO-1/variation-orders')).toBe(200);
    expect(await statusOf(boxes, 'PUT', '/renovation/variation-orders/7')).toBe(200);
    expect(await statusOf(boxes, 'PATCH', '/renovation/sales-orders/SO-1')).toBe(403);
  });

  it('Sales orders at edit with VO at none reads VOs but cannot draft or change one', async () => {
    const boxes = { scSales: 'edit', scQuotations: 'none', scPackages: 'none', scVariationOrders: 'none' };
    expect(await statusOf(boxes, 'GET', '/renovation/variation-orders/7')).toBe(200);
    expect(await statusOf(boxes, 'POST', '/renovation/sales-orders/SO-1/variation-orders')).toBe(403);
    expect(await statusOf(boxes, 'PUT', '/renovation/variation-orders/7')).toBe(403);
  });

  it('Packages at none still lets the order screen read packages, but not change them', async () => {
    const boxes = { scSales: 'edit', scQuotations: 'edit', scPackages: 'none', scVariationOrders: 'none' };
    expect(await statusOf(boxes, 'GET', '/renovation/packages')).toBe(200);
    expect(await statusOf(boxes, 'POST', '/renovation/packages')).toBe(403);
  });
});
