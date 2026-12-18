import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const sb = fakeSb({ po_amendments: [] });

vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));

const { poAmendments } = await import('./po-amendments');

const AMENDMENTS = (): Row[] => [
  { id: 'p1', po_id: 'po-1', amendment_no: 'PO-1/A1', status: 'REQUESTED', created_at: '2026-09-14T06:58:00Z', company_id: 1 },
  { id: 'p2', po_id: 'po-1', amendment_no: 'PO-1/A2', status: 'APPROVED', created_at: '2026-09-13T06:58:00Z', company_id: 1 },
  { id: 'p3', po_id: 'po-2', amendment_no: 'PO-2/A1', status: 'REQUESTED', created_at: '2026-09-12T06:58:00Z', company_id: 1 },
];

function app() {
  const testApp = new Hono<{ Bindings: Env; Variables: Variables }>();
  testApp.use('*', async (c, next) => {
    c.set('companyId', 1);
    c.set('user', { id: 9, email: 'buyer@houzs.test', name: 'Buyer', permissions: ['*'] } as unknown as User);
    await next();
  });
  testApp.route('/', poAmendments);
  return testApp;
}

async function listIds(query: string): Promise<string[]> {
  const res = await app().request(`/${query}`);
  expect(res.status).toBe(200);
  return ((await res.json()) as { amendments: Array<{ id: string }> }).amendments.map((amendment) => amendment.id);
}

beforeEach(() => { sb.tables.po_amendments = AMENDMENTS(); });

describe('GET /po-amendments?poId=', () => {
  it('returns only the amendments of that purchase order', async () => {
    expect(await listIds('?poId=po-1')).toEqual(['p1', 'p2']);
  });

  it('returns every purchase order when the param is absent or blank', async () => {
    expect(await listIds('')).toEqual(['p1', 'p2', 'p3']);
    expect(await listIds('?poId=%20')).toEqual(['p1', 'p2', 'p3']);
  });
});
