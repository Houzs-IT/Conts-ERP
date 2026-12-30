// A change request waiting on a Sales Order that has since been cancelled cannot be approved: it would rewrite lines and
// money on a dead order. It stays open, so it can be rejected.
import { beforeEach, expect, test, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const applied: string[] = [];
vi.mock('../lib/so-revision', async (orig) => ({
  ...(await orig<typeof import('../lib/so-revision')>()),
  applySoAmendment: async (_sb: unknown, id: string) => { applied.push(id); throw new Error('stop after the gate'); },
  reviseBoundPo: async (_sb: unknown, id: string) => { applied.push(id); throw new Error('stop after the gate'); },
}));
const { approvePoCommandHandler, approveSoCommandHandler } = await import('./so-amendments');

const sb = fakeSb({ so_amendments: [], so_amendment_lines: [], mfg_sales_orders: [], mfg_sales_order_items: [] });
const app = new Hono<{ Bindings: Env; Variables: Variables }>();
app.use('*', async (c, next) => {
  c.set('user', { id: 'staff-1' } as unknown as User);
  c.set('houzsUser', { id: 1, name: 'Approver', permissions_set: new Set(['*']) } as unknown as Variables['houzsUser']);
  c.set('companyId', 1);
  await next();
});
app.patch('/:id/approve-so', (c) => approveSoCommandHandler(c, sb));
app.patch('/:id/approve-po', (c) => approvePoCommandHandler(c, sb));

const given = (soStatus: string, amendmentStatus: string) => {
  sb.tables.so_amendments = [{ id: 'a1', so_doc_no: 'SO-1', amendment_no: 'SO-1/A1', lane: amendmentStatus === 'REQUESTED' ? 'DELIVERY' : null, status: amendmentStatus, version: 1, company_id: 1, header_changes: null, apply_lease_token: null, apply_lease_expires_at: null }];
  sb.tables.mfg_sales_orders = [{ doc_no: 'SO-1', company_id: 1, status: soStatus, version: 1, edit_lease_token: null, edit_lease_expires_at: null }];
};
const press = (what: string) => app.request(`/a1/${what}`, { method: 'PATCH' }, {} as Env);
beforeEach(() => { applied.length = 0; });

test.each([['approve-so', 'REQUESTED'], ['approve-po', 'SO_APPROVED']])('%s on a cancelled order is refused and changes nothing', async (what, status) => {
  given('CANCELLED', status);
  const res = await press(what);
  expect(res.status).toBe(409);
  expect(((await res.json()) as { error: string }).error).toBe('so_cancelled');
  expect(applied).toEqual([]);
  expect(sb.tables.so_amendments![0]).toMatchObject({ status, apply_lease_token: null });
});

test.each([['approve-so', 'REQUESTED'], ['approve-po', 'SO_APPROVED']])('%s on a live order still goes on to the change', async (what, status) => {
  given('CONFIRMED', status);
  await press(what);
  expect(applied).toEqual(['a1']);
});
