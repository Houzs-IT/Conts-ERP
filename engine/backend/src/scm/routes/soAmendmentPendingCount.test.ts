import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb, type Row } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const sb = fakeSb({ so_amendments: [] });

vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));

const { soAmendments } = await import('./so-amendments');

const ROWS = (): Row[] => [
  { id: 'a1', lane: 'LINES',    status: 'REQUESTED',   company_id: 1 },
  { id: 'a2', lane: 'LINES',    status: 'REQUESTED',   company_id: 1 },
  { id: 'a3', lane: 'DELIVERY', status: 'REQUESTED',   company_id: 1 },
  { id: 'a4', lane: null,       status: 'REQUESTED',   company_id: 1 },
  { id: 'a5', lane: 'LINES',    status: 'SO_APPROVED', company_id: 1 },
  { id: 'a6', lane: 'DELIVERY', status: 'REJECTED',    company_id: 1 },
];

function appFor(permissions: string[]) {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('companyId', 1);
    c.set('user', {
      id: 7, email: 'desk@houzs.test', name: 'Desk', permissions,
    } as unknown as User);
    await next();
  });
  app.route('/', soAmendments);
  return app;
}

async function countFor(permissions: string[]): Promise<number> {
  const res = await appFor(permissions).request('/pending-count');
  expect(res.status).toBe(200);
  return ((await res.json()) as { count: number }).count;
}

beforeEach(() => { sb.tables.so_amendments = ROWS(); });

describe('GET /so-amendments/pending-count', () => {
  it('counts only the lane the caller can actually sign', async () => {
    expect(await countFor(['scm.amendment.approve_lines'])).toBe(2);
    expect(await countFor(['scm.amendment.approve_delivery'])).toBe(1);
  });

  it('adds both lanes for someone who signs both', async () => {
    expect(
      await countFor(['scm.amendment.approve_lines', 'scm.amendment.approve_delivery']),
    ).toBe(3);
  });

  it('answers 0 for the WILDCARD holder — the Owner account carries no badge', async () => {
    expect(await countFor(['*'])).toBe(0);
    expect(await countFor(['*', 'scm.amendment.approve_lines'])).toBe(2);
  });

  it('answers 0 for someone who cannot approve — the badge never renders', async () => {
    expect(await countFor(['scm.amendment.create'])).toBe(0);
    expect(await countFor([])).toBe(0);
  });

  it('counts the legacy lane-NULL backlog for the legacy key holder', async () => {
    expect(await countFor(['scm.amendment.approve_so'])).toBe(1);
    expect(await countFor(['scm.amendment.approve_lines', 'scm.amendment.approve_so'])).toBe(3);
  });

  it('never counts a resolved amendment', async () => {
    sb.tables.so_amendments = ROWS().filter((r) => r.status !== 'REQUESTED');
    expect(await countFor(['scm.amendment.approve_lines', 'scm.amendment.approve_delivery'])).toBe(0);
  });
});
