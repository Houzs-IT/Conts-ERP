import { describe, expect, test, vi } from 'vitest';
import { callAcRead, AC_READ_ROUTE } from './autocount-host-read';
import { REQUEUE_DOC_TYPES } from '../scm/lib/autocount-requeue';
import acSyncSrc from '../../scripts/autocount-service/AcSyncService.cs?raw';
import { AC_ROUTE } from './autocount-writeback';

const env = { AC_SYNC_URL: 'http://ac.local:8900/', AC_SYNC_KEY: 'k' } as never;
const res = (status: number, body: string, type = 'application/json') =>
  new Response(body, { status, headers: { 'content-type': type } });

describe('callAcRead — the read-only host routes', () => {
  test('a read route is NOT an AcOp, and the two vocabularies stay disjoint', () => {
    const write = new Set(Object.keys(AC_ROUTE));
    for (const name of Object.keys(AC_READ_ROUTE)) {
      expect(write.has(name), `${name} is in BOTH AC_ROUTE and AC_READ_ROUTE`).toBe(false);
    }
  });

  test('it posts to the host route with the key and returns the body', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const f = vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return res(200, JSON.stringify({ ok: true, path: 'C:\\Temp\\x.log', exists: true, lines: ['a', 'b'] }));
    }) as never;

    const r = await callAcRead(env, 'last_errors', { Lines: 5 }, f);
    expect(r.ok).toBe(true);
    expect(seen[0].url).toBe('http://ac.local:8900/last-errors');
    expect((seen[0].init.headers as Record<string, string>)['X-API-KEY']).toBe('k');
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ Lines: 5 });
    expect(r.body?.lines).toEqual(['a', 'b']);
  });

  test('a gateway status with a NON-JSON body says the host did not answer', async () => {
    const f = vi.fn(async () => res(502, 'error code: 502', 'text/plain')) as never;
    const r = await callAcRead(env, 'last_errors', {}, f);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('did not answer');
    expect(r.error).toContain('AcSyncService is running');
    expect(r.error).not.toContain('error code: 502');
  });

  test('a gateway status WITH a JSON error keeps the service\'s own words', async () => {
    const f = vi.fn(async () => res(503, JSON.stringify({ ok: false, error: 'book is closed' }))) as never;
    const r = await callAcRead(env, 'last_errors', {}, f);
    expect(r.ok).toBe(false);
    expect(r.error).toBe('book is closed');
  });

  test('no AC_SYNC_URL is reported, not thrown', async () => {
    const r = await callAcRead({} as never, 'last_errors', {});
    expect(r.ok).toBe(false);
    expect(r.error).toContain('AC_SYNC_URL');
  });

  test('a transport failure is reported, not thrown', async () => {
    const f = vi.fn(async () => { throw new Error('fetch failed'); }) as never;
    const r = await callAcRead(env, 'last_errors', {}, f);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('could not be reached');
  });
});

describe('the document types the account book will read', () => {
  test('the ERP list matches AcSyncService.DocTypes exactly, in order', () => {
    const m = acSyncSrc.match(/static readonly string\[\] DocTypes = \{([^}]*)\}/);
    expect(m, 'AcSyncService.DocTypes not found — did the host rename it?').toBeTruthy();
    const theirs = (m as RegExpMatchArray)[1]
      .split(',').map((t) => t.trim().replace(/^"|"$/g, '')).filter(Boolean);
    expect([...REQUEUE_DOC_TYPES]).toEqual(theirs);
  });

  test('every type is a table the host can name', () => {
    for (const t of REQUEUE_DOC_TYPES) expect(t).toMatch(/^[A-Z]{2}$/);
  });
});

describe('/table-columns — can a document detail carry our own column', () => {
  test('asks the host for the detail table and passes the filter through', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: { body?: string }) => {
      const sent = JSON.parse(String(init?.body ?? '{}'));
      expect(sent).toMatchObject({ Table: 'SODTL', Like: 'UDF_' });
      return res(200, JSON.stringify({ ok: true, table: 'SODTL', columns: ['UDF_PDate'] }));
    });

    const r = await callAcRead(env as never, 'table_columns', { Table: 'SODTL', Like: 'UDF_' }, fetchImpl as never);

    expect(r.ok).toBe(true);
    expect(r.body?.columns).toEqual(['UDF_PDate']);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain('/table-columns');
  });
});
