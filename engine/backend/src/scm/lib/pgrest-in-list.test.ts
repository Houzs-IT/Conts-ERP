import { describe, expect, test } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { pgrestInList, parsePgrestInList, pgrestIn } from './pgrest-in-list';

function libraryFilter(values: readonly string[]): string {
  let seen = '';
  const sb = createClient('http://postgrest.test', 'k', {
    global: {
      fetch: (async (input: RequestInfo | URL) => {
        seen = new URL(String(input)).searchParams.get('item_code') ?? '';
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch,
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return sb.from('t').select('item_code').in('item_code', values as string[])
    .then(() => seen) as unknown as string;
}

function ourFilter(values: readonly string[]): string {
  let seen = '';
  const sb = createClient('http://postgrest.test', 'k', {
    global: {
      fetch: (async (input: RequestInfo | URL) => {
        seen = new URL(String(input)).searchParams.get('item_code') ?? '';
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch,
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return sb.from('t').select('item_code').filter('item_code', 'in', pgrestInList(values))
    .then(() => seen) as unknown as string;
}

const UNAFFECTED = [
  '9058-1NA',
  '9058-1A(RHF)',
  'LONG PILLOW',
  'DUNLOPILLO COOLSILK 2.0 NANO-G WINTER FLOW MATT (Q)',
  'TRION (A) (HB STR)-(Q)',
  'A,B',
];

describe('pgrestInList — parity with the library where the library is correct', () => {
  test('byte-identical to .in() for a list with no double quote and no backslash', async () => {
    const theirs = await libraryFilter(UNAFFECTED);
    const ours = await ourFilter(UNAFFECTED);
    expect(ours).toBe(theirs);
  });

  test('de-duplicates the same way .in() does, preserving first appearance', async () => {
    const dupes = ['9058-1NA', 'LONG PILLOW', '9058-1NA'];
    expect(await ourFilter(dupes)).toBe(await libraryFilter(dupes));
  });

  test('the library and this module DISAGREE only where the library is unusable', async () => {
    const withQuote = ['9058-1NA', 'DUNLOPILLO GENERASI 5" MATT (S)', '9058-1S'];
    const theirs = await libraryFilter(withQuote);
    const ours = await ourFilter(withQuote);
    expect(ours).not.toBe(theirs);
    expect(parsePgrestInList(theirs.slice('in.'.length)))
      .toEqual(['9058-1NA', 'DUNLOPILLO GENERASI 5 MATT (S']);
    expect(parsePgrestInList(ours.slice('in.'.length))).toEqual(withQuote);
  });
});

describe('pgrestInList / parsePgrestInList — the grammar round-trips', () => {
  test.each([
    [['plain', 'two']],
    [['has,comma']],
    [['has(paren)']],
    [['has"quote']],
    [['has\\backslash']],
    [['has"quote,and(paren)\\too']],
    [['', 'after empty']],
  ])('%j survives a write and a read', (values) => {
    expect(parsePgrestInList(pgrestInList(values))).toEqual(values);
  });

  test('an empty list is an empty list, not a list holding one empty string', () => {
    expect(pgrestInList([])).toBe('()');
    expect(parsePgrestInList('()')).toEqual([]);
  });

  test('numbers pass through unquoted, as the library sends them', () => {
    expect(pgrestInList([1, 2, 3])).toBe('(1,2,3)');
  });
});

function pgrestInFilter(values: readonly string[]): string {
  let seen = '';
  const sb = createClient('http://postgrest.test', 'k', {
    global: {
      fetch: (async (input: RequestInfo | URL) => {
        seen = new URL(String(input)).searchParams.get('item_code') ?? '';
        return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch,
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return pgrestIn(sb.from('t').select('item_code'), 'item_code', values)
    .then(() => seen) as unknown as string;
}

describe('pgrestIn — the escape-when-needed applicator', () => {
  test('byte-identical to .in() for a clean list (the ~50-site no-op guarantee)', async () => {
    expect(await pgrestInFilter(UNAFFECTED)).toBe(await libraryFilter(UNAFFECTED));
  });

  test('an inch-mark code takes the escaped path and every code survives', async () => {
    const withQuote = ['9058-1NA', 'DUNLOPILLO GENERASI 5" MATT (S)', '9058-1S'];
    const via = await pgrestInFilter(withQuote);
    expect(via).toBe(await ourFilter(withQuote));
    expect(via).not.toBe(await libraryFilter(withQuote));
    expect(parsePgrestInList(via.slice('in.'.length))).toEqual(withQuote);
  });

  test('returns the builder so predicates still chain after it', async () => {
    let seenCode = '';
    let seenCompany = '';
    const sb = createClient('http://postgrest.test', 'k', {
      global: {
        fetch: (async (input: RequestInfo | URL) => {
          const u = new URL(String(input));
          seenCode = u.searchParams.get('code') ?? '';
          seenCompany = u.searchParams.get('company_id') ?? '';
          return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
        }) as typeof fetch,
      },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await pgrestIn(sb.from('mfg_products').select('code'), 'code', ['A', 'B']).eq('company_id', 1);
    expect(seenCode).toBe('in.(A,B)');
    expect(seenCompany).toBe('eq.1');
  });
});
