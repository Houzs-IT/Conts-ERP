import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Env, Variables } from '../../env';
import { scmAreaGuard } from '../../middleware/area-guard';
import { soReceiptPrintBypass } from './payment-receipts';

/* finance, 7 Dec 2026: Anson (Finance, Sales Orders at `view`) could not print a sales order receipt: the Sales Orders
   guard read the print's POST as an edit and refused "needs edit access to scm.sales.orders". */
const appFor = (level: string) => {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('user', { scm_l2_configured: true, permissions: [], page_access: { 'scm.sales.orders': level } } as unknown as Variables['user']);
    await next();
  });
  app.use('/mfg-sales-orders/*', scmAreaGuard('scm.sales.orders', { writeBypass: soReceiptPrintBypass }));
  app.post('/mfg-sales-orders/:docNo/payments/:id/receipt', (c) => c.json({ ok: true }));
  app.post('/mfg-sales-orders/:docNo/payments', (c) => c.json({ ok: true }));
  return app;
};

describe('printing a sales order receipt', () => {
  it('view access on Sales Orders prints the receipt', async () => {
    const res = await appFor('view').request('/mfg-sales-orders/TC-SO-2611-044/payments/p1/receipt', { method: 'POST' });
    expect(res.status).toBe(200);
  });
  it('view access still cannot record a payment', async () => {
    const res = await appFor('view').request('/mfg-sales-orders/TC-SO-2611-044/payments', { method: 'POST' });
    expect(res.status).toBe(403);
  });
  it('no access to Sales Orders prints nothing', async () => {
    const res = await appFor('none').request('/mfg-sales-orders/TC-SO-2611-044/payments/p1/receipt', { method: 'POST' });
    expect(res.status).toBe(403);
  });
});
