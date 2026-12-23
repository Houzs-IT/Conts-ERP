import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

let sb = fakeSb({});

vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));

const { soAmendments } = await import('./so-amendments');

const AMENDMENTS = (): Row[] => [
  { id: 'a1', so_doc_no: 'SO-1', amendment_no: 'SO-1/A1', status: 'REQUESTED', lane: 'LINES', created_at: '2026-09-14T06:58:00Z', company_id: 1 },
  { id: 'a2', so_doc_no: 'SO-1', amendment_no: 'SO-1/A2', status: 'SO_APPROVED', lane: 'DELIVERY', created_at: '2026-09-13T06:58:00Z', company_id: 1 },
  { id: 'a3', so_doc_no: 'SO-2', amendment_no: 'SO-2/A1', status: 'REQUESTED', lane: 'LINES', created_at: '2026-09-12T06:58:00Z', company_id: 1 },
];

function app() {
  const testApp = new Hono<{ Bindings: Env; Variables: Variables }>();
  testApp.use('*', async (c, next) => {
    c.set('companyId', 1);
    c.set('user', { id: 7, email: 'desk@houzs.test', name: 'Desk', permissions: ['*'] } as unknown as User);
    await next();
  });
  testApp.route('/', soAmendments);
  return testApp;
}

async function listIds(query: string): Promise<string[]> {
  const res = await app().request(`/${query}`);
  expect(res.status).toBe(200);
  return ((await res.json()) as { amendments: Array<{ id: string }> }).amendments.map((amendment) => amendment.id);
}

beforeEach(() => {
  sb = fakeSb({ so_amendments: AMENDMENTS(), mfg_sales_orders: [] });
});

describe('GET /so-amendments?soDocNo=', () => {
  it('returns only the amendments of that order', async () => {
    expect(await listIds('?soDocNo=SO-1')).toEqual(['a1', 'a2']);
  });

  it('returns every order when the param is absent or blank', async () => {
    expect(await listIds('')).toEqual(['a1', 'a2', 'a3']);
    expect(await listIds('?soDocNo=%20')).toEqual(['a1', 'a2', 'a3']);
  });
});
