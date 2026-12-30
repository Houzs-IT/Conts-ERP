// GET /mfg-products as the pickers ask it (27 Dec 2026): what matches the typed text, the SKUs a document already
// holds, one supplier's SKUs, and a page of the phone list. None of them reads the whole master. Made-up data.
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { CODE_LOOKUP_MAX, listMfgProductsHandler } from '../src/scm/routes/mfg-products';
import { parsePgrestInList } from '../src/scm/lib/pgrest-in-list';

type Row = Record<string, unknown>;

/** Splits a PostgREST or-list at its top-level commas (a quoted value or an in-list keeps its own). */
function arms(expr: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let quoted = false;
  for (const ch of expr) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === '(') depth += 1;
    if (!quoted && ch === ')') depth -= 1;
    if (!quoted && depth === 0 && ch === ',') { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function armMatches(arm: string, r: Row): boolean {
  const [col, op, ...rest] = arm.split('.');
  const value = rest.join('.');
  const cell = r[col!];
  if (op === 'is') return value === 'null' && cell == null;
  if (op === 'eq') return String(cell) === value;
  if (op === 'ilike') return String(cell ?? '').toLowerCase().includes(value.replace(/%/g, '').toLowerCase());
  if (op === 'in') return parsePgrestInList(value).includes(String(cell));
  throw new Error(`unread or-arm: ${arm}`);
}

/** Every or-list the route sent, per table, so a test can read what reached the database. */
const sentOrs: Record<string, string[]> = {};
let reads = 0;

class FakeQuery {
  private preds: Array<(r: Row) => boolean> = [];
  private window: [number, number] | null = null;
  private max: number | null = null;
  private sorts: Array<{ col: string; ascending: boolean }> = [];
  private wantCount = false;
  constructor(private table: string, private rows: Row[]) {}
  select(_cols?: string, opts?: { count?: string }) { this.wantCount = opts?.count === 'exact'; return this; }
  order(col: string, opts?: { ascending?: boolean }) { this.sorts.push({ col, ascending: opts?.ascending !== false }); return this; }
  or(expr: string) {
    (sentOrs[this.table] ??= []).push(expr);
    const list = arms(expr);
    this.preds.push((r) => list.some((arm) => armMatches(arm, r)));
    return this;
  }
  eq(col: string, val: unknown) { this.preds.push((r) => String(r[col]) === String(val)); return this; }
  is(col: string, val: unknown) { this.preds.push((r) => (r[col] ?? null) === val); return this; }
  ilike(col: string, pattern: string) { this.preds.push((r) => armMatches(`${col}.ilike.${pattern}`, r)); return this; }
  in(col: string, vals: unknown[]) { const wanted = new Set(vals.map(String)); this.preds.push((r) => wanted.has(String(r[col]))); return this; }
  filter(col: string, op: string, val: string) { this.preds.push((r) => armMatches(`${col}.${op}.${val}`, r)); return this; }
  limit(n: number) { this.max = n; return this; }
  range(from: number, to: number) { this.window = [from, to]; return this; }
  then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
    reads += 1;
    let out = this.rows.filter((r) => this.preds.every((p) => p(r)));
    for (const { col, ascending } of [...this.sorts].reverse()) {
      out = [...out].sort((a, b) => {
        const [x, y] = [a[col], b[col]];
        if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1; // nulls last
        const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        return ascending ? order : -order;
      });
    }
    const count = this.wantCount ? out.length : null;
    if (this.window) out = out.slice(this.window[0], this.window[1] + 1);
    if (this.max != null) out = out.slice(0, this.max);
    return Promise.resolve({ data: out, error: null, count }).then(res, rej);
  }
}

const sku = (code: string, name: string, more: Row = {}): Row => ({
  id: `id-${code}`, code, name, description: null, barcode: null, branding: null, category: 'WORKS', category_group: 'WORKS',
  sub_category: 'HACKING', uom: 'LOT', status: 'ACTIVE', company_side: null, base_price_sen: null, company_id: 1, ...more,
});
const tables: Record<string, Row[]> = {
  mfg_products: [
    sku('HK-1', 'Hacking wall', { base_price_sen: 500 }),
    sku('HK-2', 'Hacking floor', { base_price_sen: 900 }),
    sku('EL-1', 'Lighting point', { category: 'LIGHTING', category_group: 'LIGHTING', branding: 'PHILIPS', base_price_sen: 100 }),
    sku('OLD-1', 'Hacking, retired', { status: 'INACTIVE' }),
    sku('CT-1', 'Conts only cabinet', { company_side: 'conts' }),
    sku('DC-1', 'Dream Crafter only cabinet', { company_side: 'dream_crafter' }),
    sku('OTHER-CO', 'Hacking of another company', { company_id: 2 }),
  ],
  supplier_material_bindings: [
    { id: 'b1', material_kind: 'mfg_product', item_code: 'HK-1', supplier_id: 's1', supplier_sku: 'AHS-900', is_main_supplier: true, unit_price_sen: 400, company_id: 1 },
    { id: 'b2', material_kind: 'mfg_product', item_code: 'OLD-1', supplier_id: 's1', supplier_sku: 'AHS-OLD', is_main_supplier: true, unit_price_sen: 400, company_id: 1 },
    { id: 'b3', material_kind: 'mfg_product', item_code: 'DC-1', supplier_id: 's1', supplier_sku: 'AHS-DC', is_main_supplier: true, unit_price_sen: 400, company_id: 1 },
    { id: 'b4', material_kind: 'mfg_product', item_code: 'EL-1', supplier_id: 's2', supplier_sku: 'BR-77', is_main_supplier: true, unit_price_sen: 80, company_id: 1 },
  ],
  suppliers: [{ id: 's1', name: 'Ah Seng', company_id: 1 }, { id: 's2', name: 'Bright', company_id: 1 }],
};

/** `side`: the caller is on that one company; without it they see every SKU. */
async function get(path: string, side?: 'conts' | 'dream_crafter') {
  for (const k of Object.keys(sentOrs)) delete sentOrs[k];
  reads = 0;
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('supabase' as never, { from: (t: string) => new FakeQuery(t, tables[t] ?? []) } as never);
    c.set('companyId' as never, 1 as never);
    c.set('houzsUser' as never, { id: 9, name: 'T', email: 'sales@example.test', permissions_set: new Set(['scm.read']) } as never);
    await next();
  });
  app.get('/mfg-products', listMfgProductsHandler as never);
  const env = side ? { DB: { prepare: () => ({ bind: () => ({ first: async () => ({ side }) }) }) } } : {};
  const res = await app.request(path, {}, env);
  const body = (await res.json()) as { products?: Row[]; more?: boolean; total?: number; page?: number; pageSize?: number; error?: string };
  return { res, body, codes: (body.products ?? []).map((p) => String(p.code)) };
}

describe('GET /mfg-products for a picker: the typed text is searched on the server', () => {
  test('the text reaches the query, and the first matches come back with "more"', async () => {
    const { codes, body } = await get('/mfg-products?search=hack&limit=1');
    expect(sentOrs.mfg_products?.some((expr) => expr.includes('name.ilike.%hack%') && expr.includes('code.ilike.%hack%'))).toBe(true);
    expect(codes).toEqual(['HK-1']);
    expect(body.more).toBe(true);
    // One read of two rows: not a walk through the master a thousand rows at a time.
    expect(reads).toBe(1);
  });

  test('part of a code or part of a name finds the SKU; an inactive one is never offered', async () => {
    expect((await get('/mfg-products?search=K-2&limit=50')).codes).toEqual(['HK-2']);
    expect((await get('/mfg-products?search=floor&limit=50')).codes).toEqual(['HK-2']);
    expect((await get('/mfg-products?search=retired&limit=50')).codes).toEqual([]);
  });

  test('nothing typed answers the first page in code order', async () => {
    const { codes, body } = await get('/mfg-products?limit=3');
    expect(codes).toEqual(['CT-1', 'DC-1', 'EL-1']);
    expect(body.more).toBe(true);
  });

  test('?bySupplierSku=1 also finds a SKU by a supplier\'s own code; without it that code finds nothing', async () => {
    expect((await get('/mfg-products?search=AHS-9&limit=50&bySupplierSku=1')).codes).toEqual(['HK-1']);
    expect((await get('/mfg-products?search=AHS-9&limit=50')).codes).toEqual([]);
    // The supplier's code for an inactive SKU does not bring it back.
    expect((await get('/mfg-products?search=AHS-OLD&limit=50&bySupplierSku=1')).codes).toEqual([]);
  });
});

describe('GET /mfg-products?code= : the SKUs a document already holds', () => {
  test('answers exactly the codes asked for, in one read', async () => {
    const { codes, body } = await get('/mfg-products?code=HK-2&code=EL-1&code=NOPE');
    expect(codes.sort()).toEqual(['EL-1', 'HK-2']);
    expect(Object.keys(body)).toEqual(['products']);
    expect(reads).toBe(1);
  });

  test('a saved document still resolves a SKU made inactive since (status=all); a new line is not offered it', async () => {
    const saved = await get('/mfg-products?code=OLD-1&code=HK-1&status=all');
    expect(saved.codes.sort()).toEqual(['HK-1', 'OLD-1']);
    expect(saved.body.products?.find((p) => p.code === 'OLD-1')).toMatchObject({ name: 'Hacking, retired', uom: 'LOT', category_group: 'WORKS', status: 'INACTIVE' });
    expect((await get('/mfg-products?code=OLD-1&code=HK-1')).codes).toEqual(['HK-1']);
  });

  test('never another company\'s SKU, and never more than the cap', async () => {
    expect((await get('/mfg-products?code=OTHER-CO&status=all')).codes).toEqual([]);
    const many = Array.from({ length: CODE_LOOKUP_MAX + 1 }, (_, i) => `code=X-${i}`).join('&');
    const refused = await get(`/mfg-products?${many}`);
    expect(refused.res.status).toBe(400);
    expect(refused.body.error).toBe('bad_request');
  });
});

describe('GET /mfg-products?supplierId= : the SKUs one supplier still offers', () => {
  test('the supplier\'s ACTIVE SKUs only', async () => {
    expect((await get('/mfg-products?supplierId=s1')).codes).toEqual(['DC-1', 'HK-1']);
    expect((await get('/mfg-products?supplierId=s2')).codes).toEqual(['EL-1']);
    expect((await get('/mfg-products?supplierId=nobody')).codes).toEqual([]);
  });
});

describe('the company rule holds on every one of these reads', () => {
  test('a person on The Conts is not offered a Dream Crafter SKU; an unbranded SKU is offered to everyone', async () => {
    const searched = await get('/mfg-products?search=cabinet&limit=50', 'conts');
    expect(searched.codes).toEqual(['CT-1']);
    expect((await get('/mfg-products?search=cabinet&limit=50', 'dream_crafter')).codes).toEqual(['DC-1']);
    expect((await get('/mfg-products?search=cabinet&limit=50')).codes).toEqual(['CT-1', 'DC-1']);
    expect((await get('/mfg-products?search=hacking wall&limit=50', 'conts')).codes).toEqual(['HK-1']);
  });

  test('by code, by supplier and by page alike', async () => {
    expect((await get('/mfg-products?code=DC-1&code=CT-1&code=HK-1&status=all', 'conts')).codes.sort()).toEqual(['CT-1', 'HK-1']);
    expect((await get('/mfg-products?supplierId=s1', 'conts')).codes).toEqual(['HK-1']);
    expect((await get('/mfg-products?page=0&pageSize=50', 'conts')).codes).toEqual(['CT-1', 'EL-1', 'HK-1', 'HK-2']);
    expect((await get('/mfg-products?search=AHS-DC&limit=50&bySupplierSku=1', 'conts')).codes).toEqual([]);
  });
});

describe('GET /mfg-products?page= : the phone list reads a page, not the master', () => {
  test('a page with the total, searched by ?q= over the whole table', async () => {
    const first = await get('/mfg-products?page=0&pageSize=2');
    expect(first.codes).toEqual(['CT-1', 'DC-1']);
    expect(first.body).toMatchObject({ total: 5, page: 0, pageSize: 2 });
    expect((await get('/mfg-products?page=2&pageSize=2')).codes).toEqual(['HK-2']);
    const searched = await get('/mfg-products?page=0&pageSize=2&q=hacking');
    expect(searched.codes).toEqual(['HK-1', 'HK-2']);
    expect(searched.body.total).toBe(2);
    // The phone's search box also read the brand.
    expect((await get('/mfg-products?page=0&pageSize=30&q=philips')).codes).toEqual(['EL-1']);
  });

  test('the category chip and the sort are applied by the server, across pages', async () => {
    expect((await get('/mfg-products?page=0&pageSize=30&category=LIGHTING')).codes).toEqual(['EL-1']);
    expect((await get('/mfg-products?page=0&pageSize=3&sort=name:asc')).codes).toEqual(['CT-1', 'DC-1', 'HK-2']);
    // Dearest first; a SKU with no price comes last.
    expect((await get('/mfg-products?page=0&pageSize=3&sort=base_price_sen:desc')).codes).toEqual(['HK-2', 'HK-1', 'EL-1']);
  });

  test('without ?page= or ?limit= the whole list is answered as before', async () => {
    const { body, codes } = await get('/mfg-products');
    expect(Object.keys(body)).toEqual(['products']);
    expect(codes).toEqual(['CT-1', 'DC-1', 'EL-1', 'HK-1', 'HK-2']);
  });
});
