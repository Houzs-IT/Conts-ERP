import { describe, expect, test } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { readMfgProductBindings } from './supplier-bindings';
import { parsePgrestInList } from './pgrest-in-list';

const INCH_CODE = 'DUNLOPILLO GENERASI 5" MATT (S)';

const CODES = [
  '9058-1A(RHF)',
  '9058-L(LHF)',
  INCH_CODE,
  '9058-1NA',
  '9058-1S',
  'LONG PILLOW',
] as const;

type Row = { item_code: string; is_main_supplier: boolean; supplier_id: string };

const ROWS: Row[] = CODES.map((code) => ({
  item_code: code,
  is_main_supplier: true,
  supplier_id: 'sup-h004',
}));

function clientThatHonoursPostgrestGrammar(seen: string[]) {
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : String(input));
    const raw = url.searchParams.get('item_code') ?? '';
    seen.push(raw);
    const wanted = new Set(
      raw.startsWith('in.') ? parsePgrestInList(raw.slice('in.'.length)) : [],
    );
    const body = ROWS.filter((r) => wanted.has(r.item_code));
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return createClient('http://postgrest.test', 'test-service-key', {
    global: { fetch: fetchImpl },
    db: { schema: 'scm' },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

describe('readMfgProductBindings — the reader asks for every code it was given', () => {
  test('an item code carrying a double quote does not silently drop the codes after it', async () => {
    const seen: string[] = [];
    const sb = clientThatHonoursPostgrestGrammar(seen);

    const { data, error } = await readMfgProductBindings<Row>(sb, {
      codes: [...CODES],
      companyId: 1,
      select: 'item_code, is_main_supplier, supplier_id',
    });

    expect(error).toBeNull();
    expect([...data].map((r) => r.item_code).sort()).toEqual([...CODES].sort());
  });

  test('the filter it emits parses back to exactly the codes asked for', async () => {
    const seen: string[] = [];
    const sb = clientThatHonoursPostgrestGrammar(seen);
    await readMfgProductBindings<Row>(sb, {
      codes: [...CODES],
      companyId: 1,
      select: 'item_code',
    });
    expect(seen).toHaveLength(1);
    const emitted = seen[0]!;
    expect(emitted.startsWith('in.(')).toBe(true);
    expect(parsePgrestInList(emitted.slice('in.'.length))).toEqual([...CODES]);
  });

  test('an empty code list still reads nothing and asks nothing', async () => {
    const seen: string[] = [];
    const sb = clientThatHonoursPostgrestGrammar(seen);
    const { data, error } = await readMfgProductBindings<Row>(sb, {
      codes: [],
      companyId: 1,
      select: 'item_code',
    });
    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(seen).toEqual([]);
  });
});
