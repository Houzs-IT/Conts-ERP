import { Hono } from 'hono';
import { expect, test, vi } from 'vitest';
import { fakeSb } from '../lib/fake-postgrest';
import { mytDayWindow } from '../lib/my-time';

vi.mock('../middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => next() }));
import { inventory } from './inventory';

test('a from-to filter runs from Malaysian midnight to Malaysian midnight', () => {
  expect(mytDayWindow('2026-12-30', '2026-12-31')).toEqual({ startUtc: '2026-12-29T16:00:00.000Z', endUtc: '2026-12-31T16:00:00.000Z' });
  expect(mytDayWindow(undefined, '')).toEqual({ startUtc: null, endUtc: null });
  expect(mytDayWindow('30/12/2026', null)).toBeNull();
});

test('stock moved at 7:30 in the morning is listed on its own day', async () => {
  const row = (id: string, created_at: string) => ({ id, company_id: 1, created_at, item_code: 'BED', qty: 1 });
  const sb = fakeSb({ inventory_movements: [row('early', '2026-12-29T23:30:00.000Z'), row('next-day', '2026-12-30T16:10:00.000Z')] });
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, sb as never); c.set('companyId' as never, 1 as never);
    c.set('houzsUser' as never, { id: 9, name: 'T', permissions_set: new Set(['*']) } as never);
    await next();
  });
  app.route('/', inventory);
  const day = async (d: string) => {
    const body: { movements: Array<{ id: string }> } = await (await app.request(`/movements?dateFrom=${d}&dateTo=${d}`)).json();
    return body.movements.map((m) => m.id);
  };
  expect(await day('2026-12-30')).toEqual(['early']);
  expect(await day('2026-12-29')).toEqual([]);
  expect((await app.request('/movements?dateFrom=yesterday')).status).toBe(400);
});
