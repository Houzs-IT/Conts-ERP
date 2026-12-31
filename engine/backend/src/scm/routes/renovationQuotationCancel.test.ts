/* The status route takes Cancelled and an optional reason (owner, 26 Dec 2026: a quotation is cancelled, not
 * deleted, unless it is a draft with no project), and a restore route brings a cancelled one back (owner, 27 Dec 2026). The real routes run; what they
 * hand the quotation library is captured, and the library's own rules are pinned in
 * lib/renovation-quotation-cancel.test.ts. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb } from '../lib/fake-postgrest';
import type { Env, Variables } from '../env';

const h = vi.hoisted(() => ({ calls: [] as unknown[][], restores: [] as unknown[][], deletes: [] as unknown[][] }));

vi.mock('../../db/supabase', () => ({ getSupabaseService: () => fakeSb({}) }));
vi.mock('../lib/renovation-db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/renovation-db')>()),
  sqlFor: () => ({ unsafe: () => Promise.reject(new Error('no SQL in this test')) }),
  inRenoTx: (_sql: unknown, fn: (db: { q: () => Promise<unknown[]> }) => Promise<unknown>) => fn({ q: () => Promise.resolve([]) }),
}));
vi.mock('../lib/renovation-quotation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/renovation-quotation')>()),
  setQuotationStatus: (...args: unknown[]) => {
    h.calls.push(args.slice(2));
    return Promise.resolve({ status: args[3], version: 4 });
  },
  deleteQuotation: (...args: unknown[]) => {
    h.deletes.push(args.slice(2));
    return Promise.resolve({ deleted: true, quoteNo: 'QT-2612-005' });
  },
  restoreQuotation: (...args: unknown[]) => {
    h.restores.push(args.slice(2));
    return Promise.resolve({ status: 'SENT', version: 4 });
  },
}));

const { renovation } = await import('./renovation');

function send(perms: string[], method: 'POST' | 'DELETE', path: '' | '/status' | '/restore') {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('companyId', 1);
    c.set('user', { id: 1, email: 'management@conts.test', name: 'Management', permissions: perms, permissions_set: new Set(perms) } as unknown as User);
    await next();
  });
  app.route('/renovation', renovation);
  return (json: unknown) => app.request(`/renovation/quotations/QT-2612-005${path}`, {
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(json),
  }, { DB: {} } as unknown as Env);
}

const as = (perms: string[]) => send(perms, 'POST', '/status');
const restoring = (perms: string[]) => send(perms, 'POST', '/restore');
const deleting = (perms: string[]) => send(perms, 'DELETE', '');

beforeEach(() => { h.calls.length = 0; h.restores.length = 0; h.deletes.length = 0; });

describe('POST /quotations/:id/status with Cancelled', () => {
  it('hands the library the cancel, the version and the reason, trimmed', async () => {
    const res = await as(['*'])({ status: 'CANCELLED', version: 3, reason: '  Customer went with another contractor ' });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ status: 'CANCELLED', version: 4 });
    expect(h.calls).toEqual([['QT-2612-005', 'CANCELLED', 3, 'Customer went with another contractor']]);
  });

  it('no reason, or a blank one, is kept as none', async () => {
    await as(['*'])({ status: 'CANCELLED', version: 3 });
    await as(['*'])({ status: 'CANCELLED', version: 3, reason: '   ' });
    await as(['*'])({ status: 'CANCELLED', version: 3, reason: null });
    expect(h.calls.map((c) => c[3])).toEqual([null, null, null]);
  });

  it('a reason over 500 characters, or not text, is refused before anything is written', async () => {
    for (const reason of ['x'.repeat(501), 42]) {
      const res = await as(['*'])({ status: 'CANCELLED', version: 3, reason });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'invalid_reason' });
    }
    expect(h.calls).toEqual([]);
  });

  it('a word that is not a quotation status is still refused; the other moves pass no reason', async () => {
    const res = await as(['*'])({ status: 'DELETED', version: 3 });
    expect(await res.json()).toMatchObject({ error: 'invalid_status' });
    await as(['*'])({ status: 'SENT', version: 3 });
    expect(h.calls).toEqual([['QT-2612-005', 'SENT', 3, null]]);
  });

  it('needs the quotation permission, as every quotation write does', async () => {
    const res = await as(['scm.access'])({ status: 'CANCELLED', version: 3 });
    expect(res.status).toBe(403);
    expect(h.calls).toEqual([]);
  });
});

describe('POST /quotations/:id/restore', () => {
  it('hands the library the quotation and the version; the status it goes back to is the library\'s to decide', async () => {
    const res = await restoring(['*'])({ version: 3 });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ status: 'SENT', version: 4 });
    expect(h.restores).toEqual([['QT-2612-005', 3]]);
    expect(h.calls).toEqual([]);
  });

  it('a missing version is refused before anything is written', async () => {
    const res = await restoring(['*'])({});
    expect(res.status).toBe(400);
    expect(h.restores).toEqual([]);
  });

  it('needs the same quotation permission as the cancel it undoes', async () => {
    const res = await restoring(['scm.access'])({ version: 3 });
    expect(res.status).toBe(403);
    expect(h.restores).toEqual([]);
  });
});

describe('DELETE /quotations/:id', () => {
  it('hands the library the quotation and the version', async () => {
    const res = await deleting(['*'])({ version: 3 });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(h.deletes).toEqual([['QT-2612-005', 3]]);
  });

  it('needs the quotation permission and a version', async () => {
    expect((await deleting(['scm.access'])({ version: 3 })).status).toBe(403);
    expect((await deleting(['*'])({})).status).toBe(400);
    expect(h.deletes).toEqual([]);
  });
});
