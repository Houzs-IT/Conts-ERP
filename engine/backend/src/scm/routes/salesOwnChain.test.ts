/* Decision 2, option A (owner, 26 Dec 2026): a salesperson sees their own whole chain. Quotations, VOs (with their
 * amounts, which are selling prices) and the delivery orders of their own orders; a manager sees their reports' as
 * well; nothing of anyone else's, and no cost. Management, finance and the other view-all callers see what they saw.
 *
 * Each person reads through the real routes on the fake PostgREST. The people are Conts accounts: Property OS signs
 * them on with no engine manager, so the reporting line (Jin reports to Meng Keat) lives only in Property OS's
 * Reports to (public.conts_staff.manager_id), which the fake D1 below answers. Quotations and VOs are read with SQL,
 * so their row reads are stood in for (the scope itself, the part under test, runs on the fake PostgREST). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';

import { fakeSb, publicTablesOnly, type Row } from '../lib/fake-postgrest';
import { PRODUCT_FINANCE_KEYS } from '../lib/finance-keys';
import type { Env, Variables } from '../env';

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

interface Person { id: number; email: string; name: string; perms: string[]; staffId: string; posId: string; reportsTo: string | null; side: string }

const SALES = ['scm.access', 'scm.renovation.quote', 'scm.renovation.vo.apply', 'scm.amendment.create'];
const MANAGEMENT: Person = { id: 1, email: 'management@conts.test', name: 'Management', perms: ['*'], staffId: uuid(901), posId: 'pos-mgmt', reportsTo: null, side: 'both' };
const JIN: Person = { id: 11, email: 'jin@conts.test', name: 'Jin', perms: SALES, staffId: uuid(911), posId: 'pos-jin', reportsTo: 'pos-mk', side: 'dream_crafter' };
const MENG_KEAT: Person = { id: 12, email: 'mk@conts.test', name: 'Meng Keat', perms: SALES, staffId: uuid(912), posId: 'pos-mk', reportsTo: null, side: 'dream_crafter' };
const MICHELL: Person = { id: 13, email: 'michell@conts.test', name: 'Michell', perms: SALES, staffId: uuid(913), posId: 'pos-michell', reportsTo: null, side: 'conts' };
/* Finance as the Permissions chart makes it: Invoices at Full gives "See every salesperson's orders" (scm.so.view_all),
   Project finances below Full gives no finance view of project money. */
const FINANCE: Person = { id: 14, email: 'finance@conts.test', name: 'Finance', perms: ['scm.access', 'scm.so.view_all', 'scm.renovation.bill'], staffId: uuid(914), posId: 'pos-fin', reportsTo: null, side: 'both' };
const PEOPLE = [MANAGEMENT, JIN, MENG_KEAT, MICHELL, FINANCE];

/* ── Fake D1 (env.DB): the reporting lines and each person's company side ─────────────────────────────────────── */
function fakeDb() {
  const teamOf = (userId: number): Person[] => {
    const me = PEOPLE.find((p) => p.id === userId);
    if (!me) return [];
    const team = [me];
    for (let i = 0; i < team.length; i++) team.push(...PEOPLE.filter((p) => p.reportsTo === team[i].posId && !team.includes(p)));
    return team;
  };
  return {
    prepare(sql: string) {
      let args: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) { args = values; return statement; },
        all<T>(): Promise<{ results: T[] }> {
          // The engine's own users.manager_id: never filled for an account Property OS signs on.
          if (/FROM users WHERE manager_id IN/.test(sql)) return Promise.resolve({ results: [] });
          if (/WITH RECURSIVE team/.test(sql) && /conts_staff/.test(sql)) {
            return Promise.resolve({ results: teamOf(Number(args[0])).map((p) => ({ id: p.id })) as T[] });
          }
          return Promise.reject(new Error(`fake D1: unexpected statement ${sql.slice(0, 80)}`));
        },
        first<T>(): Promise<T | null> {
          if (/FROM conts_staff s WHERE lower\(s\.email\)/.test(sql)) {
            const p = PEOPLE.find((x) => x.email === String(args[0]).toLowerCase());
            return Promise.resolve((p ? { side: p.side } : null) as T | null);
          }
          return Promise.reject(new Error(`fake D1: unexpected statement ${sql.slice(0, 80)}`));
        },
      };
      return statement;
    },
  };
}

/* ── The book ─────────────────────────────────────────────────────────────────────────────────────────────────── */
const so = (docNo: string, salesperson: string | null, access: string[]): Row => ({
  doc_no: docNo, company_id: 1, salesperson_id: salesperson, access_staff_ids: access, open_to_all: false, status: 'RENO_CONFIRMED',
  revision: 1, ref: null, customer_so_no: null, project_id: null,
});

const Q = { JIN: uuid(1), MICHELL: uuid(2), MK: uuid(3), BY_PROJECT: uuid(4), NOBODY: uuid(5), BECAME_SHARED: uuid(6), REVISED_AWAY: uuid(7) };
const quote = (id: string, quoteNo: string, more: Partial<Row> = {}): Row => ({
  id, quote_no: quoteNo, company_id: 1, current_rev: 1, project_id: null, converted_so_doc_no: null, created_at: `2026-12-${quoteNo.slice(-2)}`, ...more,
});
const revision = (quotationId: string, revNo: number, salesperson: string | null): Row => ({
  id: `${quotationId}-r${revNo}`, quotation_id: quotationId, rev_no: revNo, salesperson_id: salesperson, company_id: 1,
});

const VO = { JIN: uuid(101), MICHELL: uuid(102), NOBODY: uuid(103) };
const amendment = (id: string, soDocNo: string, createdAt: string): Row => ({
  id, so_doc_no: soDocNo, amendment_no: `${soDocNo}/A1`, status: 'SENT', lane: null, reason: 'VO', lane_flag_note: null, requested_by: null,
  resolution: 'RENOVATION_VO', created_at: createdAt, updated_at: null, company_id: 1,
});
const vo = (id: string, amendmentId: string, soDocNo: string, netSen: number): Row => ({
  id, vo_no: `VO-${soDocNo}`, amendment_id: amendmentId, so_doc_no: soDocNo, net_sen: netSen, signed_name: null, signed_at: null, company_id: 1,
});

const DO = { JIN: uuid(201), HANDED: uuid(202), MICHELL: uuid(203), NOBODY: uuid(204), LOOSE: uuid(205), MK: uuid(206) };
const deliveryOrder = (id: string, doNumber: string, soDocNo: string | null, salesperson: string | null): Row => ({
  id, do_number: doNumber, so_doc_no: soDocNo, salesperson_id: salesperson, company_id: 1, status: 'DELIVERED', do_date: `2026-12-${id.slice(-2)}`,
  debtor_name: `Customer of ${doNumber}`, debtor_code: null, on_hold: false,
});

const product = (id: string, code: string, name: string, side: string | null): Row => ({
  id, code, name, category: 'WORKS', category_group: 'WORKS', sub_category: 'FLOORING', status: 'ACTIVE', company_id: 1, company_side: side,
  base_price_sen: 4000, sell_price_sen: 4500, cost_price_sen: 1500, description: null, barcode: null, uom: 'SQFT',
});

function book(): Record<string, Row[]> {
  return {
    staff: PEOPLE.map((p) => ({ id: p.staffId, user_id: p.id, name: p.name })),
    mfg_sales_orders: [
      so('SO-JIN', JIN.staffId, [JIN.staffId]),
      so('SO-MK', MENG_KEAT.staffId, [MENG_KEAT.staffId]),
      so('SO-MICHELL', MICHELL.staffId, [MICHELL.staffId]),
      // Michell's, shared with Jin.
      so('SO-SHARED', MICHELL.staffId, [MICHELL.staffId, JIN.staffId]),
      // Handed over from Michell to Jin; its DO below still carries Michell's name.
      so('SO-HANDED', JIN.staffId, [JIN.staffId]),
      // Sold by no one: open to everyone (owner, 25 Nov 2026).
      so('SO-NOBODY', null, []),
    ],
    reno_quotations: [
      quote(Q.JIN, 'QT-2612-001'),
      quote(Q.MICHELL, 'QT-2612-002'),
      quote(Q.MK, 'QT-2612-003'),
      quote(Q.BY_PROJECT, 'QT-2612-004', { project_id: 70 }),
      quote(Q.NOBODY, 'QT-2612-005'),
      quote(Q.BECAME_SHARED, 'QT-2612-006', { converted_so_doc_no: 'SO-SHARED' }),
      quote(Q.REVISED_AWAY, 'QT-2612-007', { current_rev: 2 }),
    ],
    reno_quotation_revisions: [
      revision(Q.JIN, 1, JIN.staffId),
      revision(Q.MICHELL, 1, MICHELL.staffId),
      revision(Q.MK, 1, MENG_KEAT.staffId),
      revision(Q.BY_PROJECT, 1, null),
      revision(Q.NOBODY, 1, null),
      revision(Q.BECAME_SHARED, 1, MICHELL.staffId),
      revision(Q.REVISED_AWAY, 1, JIN.staffId),
      revision(Q.REVISED_AWAY, 2, MICHELL.staffId),
    ],
    projects: [{ id: 70, company_id: 1, salesperson_staff_id: JIN.staffId }],
    so_amendments: [
      amendment('amd-jin', 'SO-JIN', '2026-12-20T00:00:00Z'),
      amendment('amd-michell', 'SO-MICHELL', '2026-12-21T00:00:00Z'),
      amendment('amd-nobody', 'SO-NOBODY', '2026-12-22T00:00:00Z'),
    ],
    reno_variation_orders: [vo(VO.JIN, 'amd-jin', 'SO-JIN', 50000), vo(VO.MICHELL, 'amd-michell', 'SO-MICHELL', 30000), vo(VO.NOBODY, 'amd-nobody', 'SO-NOBODY', 10000)],
    so_amendment_lines: [],
    delivery_orders: [
      deliveryOrder(DO.JIN, 'DO-JIN', 'SO-JIN', JIN.staffId),
      deliveryOrder(DO.HANDED, 'DO-HANDED', 'SO-HANDED', MICHELL.staffId),
      deliveryOrder(DO.MICHELL, 'DO-MICHELL', 'SO-MICHELL', MICHELL.staffId),
      deliveryOrder(DO.NOBODY, 'DO-NOBODY', 'SO-NOBODY', null),
      // No order behind it: no one's chain.
      deliveryOrder(DO.LOOSE, 'DO-LOOSE', null, JIN.staffId),
      deliveryOrder(DO.MK, 'DO-MK', 'SO-MK', MENG_KEAT.staffId),
    ],
    mfg_products: [
      product('p1', 'RN-FLOORING', 'Works - Flooring', null),
      product('p2', 'RN-PAINTING', 'Works - Painting', null),
      product('p3', 'DC-TILE', 'Works - Dream Crafter tile', 'dream_crafter'),
      product('p4', 'TC-TILE', 'Works - The Conts tile', 'conts'),
    ],
    supplier_material_bindings: [{ id: 'b1', item_code: 'RN-FLOORING', supplier_id: 'sup-1', is_main_supplier: true, unit_price_sen: 1500, company_id: 1, material_kind: 'mfg_product' }],
    suppliers: [{ id: 'sup-1', name: 'Tiler Sdn Bhd', company_id: 1 }],
  };
}

/* PostgREST answers with the columns a read selects; the fake hands back whole rows. Product reads are projected here,
   so the product search tests see what a browser receives (each stored product carries a cost on purpose). */
interface ProjectableBuilder {
  select: (cols: string, opts?: unknown) => ProjectableBuilder;
  then: (resolve: (v: { data: unknown }) => unknown) => Promise<unknown>;
}
const productSelects: string[] = [];
function projectProducts<T extends { from: (t: string) => unknown }>(base: T): T {
  return {
    ...base,
    from: (t: string) => {
      const b = base.from(t) as ProjectableBuilder;
      if (t !== 'mfg_products') return b;
      let columns: string[] | null = null;
      const select = b.select.bind(b);
      b.select = (cols, opts) => {
        productSelects.push(cols);
        columns = cols.split(/,(?![^()]*\))/).map((c) => c.trim()).filter((c) => /^\w+$/.test(c));
        return select(cols, opts);
      };
      const then = b.then.bind(b);
      b.then = (resolve) => then((v) => {
        const keep = columns;
        return resolve(keep && Array.isArray(v.data) ? { ...v, data: (v.data as Row[]).map((row) => Object.fromEntries(keep.map((k) => [k, row[k]]))) } : v);
      });
      return b;
    },
  };
}

const freshSb = (book: Record<string, Row[]>) =>
  projectProducts(publicTablesOnly(fakeSb(book, {}, [], [], null, { 'delivery_orders.so_doc_no': 'mfg_sales_orders.doc_no' }), ['projects']));

let tables = book();
let sb = freshSb(tables);

vi.mock('../../db/supabase', () => ({ getSupabaseService: () => sb }));

/* The SQL reads behind the quotation and VO routes, over the same book. The list honours the ids it is handed, which
   is the whole of the list's scope (renovation-quotation.ts appends `q.id = any(ids)`). */
vi.mock('../lib/renovation-db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/renovation-db')>()),
  sqlFor: () => ({ unsafe: () => Promise.reject(new Error('no SQL in this test')) }),
}));
vi.mock('../lib/renovation-quotation', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/renovation-quotation')>();
  const { RenoError } = await import('../lib/renovation-db');
  return {
    ...real,
    listQuotations: (_db: unknown, _companyId: number, f: { ids?: readonly string[] | null }) =>
      Promise.resolve(tables.reno_quotations.filter((q) => f.ids == null || f.ids.includes(String(q.id))).map((q) => ({ id: q.id, quoteNo: q.quote_no }))),
    getQuotation: (_db: unknown, idOrQuoteNo: string) => {
      const q = tables.reno_quotations.find((x) => x.id === idOrQuoteNo || x.quote_no === idOrQuoteNo);
      if (!q) return Promise.reject(new RenoError(404, 'quotation_not_found', 'That quotation does not exist.'));
      return Promise.resolve({
        quotation: { id: q.id, quoteNo: q.quote_no },
        revision: { sections: [{ lines: [{ kind: 'ITEM', itemCode: 'RN-FLOORING', unitPriceSen: 4500, unitCostSen: 1500, supplierId: 'sup-1' }] }] },
      });
    },
  };
});
vi.mock('../lib/renovation-vo', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/renovation-vo')>();
  return {
    ...real,
    readVo: (_db: unknown, id: string) => {
      const v = tables.reno_variation_orders.find((x) => x.id === id);
      return Promise.resolve({ id, voNo: v?.vo_no, soDocNo: v?.so_doc_no, totals: { netSen: v?.net_sen }, sections: [{ lines: [{ kind: 'ITEM', unitPriceSen: 5000, unitCostSen: 2000, supplierId: 'sup-1' }] }] });
    },
  };
});

const { renovation } = await import('./renovation');
const { soAmendments } = await import('./so-amendments');
const { deliveryOrdersMfg } = await import('./delivery-orders-mfg');
const { deliveryOrderExports } = await import('./delivery-order-exports');
const { mfgProducts } = await import('./mfg-products');

const env = { DB: fakeDb() } as unknown as Env;

function as(person: Person) {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('companyId', 1);
    c.set('user', { id: person.id, email: person.email, name: person.name, permissions: person.perms, permissions_set: new Set(person.perms) } as unknown as User);
    await next();
  });
  app.route('/renovation', renovation);
  app.route('/so-amendments', soAmendments);
  app.route('/delivery-orders-mfg', deliveryOrderExports);
  app.route('/delivery-orders-mfg', deliveryOrdersMfg);
  app.route('/mfg-products', mfgProducts);
  return {
    get: (path: string) => app.request(path, {}, env),
    post: (path: string, json: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }, env),
  };
}

async function body<T>(res: Response, status = 200): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(status);
  return (await res.json()) as T;
}

beforeEach(() => {
  tables = book();
  sb = freshSb(tables);
  productSelects.length = 0;
});

const quoteNos = async (person: Person) =>
  (await body<{ quotations: Array<{ quoteNo: string }> }>(await as(person).get('/renovation/quotations'))).quotations.map((q) => q.quoteNo).sort();

describe('quotations: each person sees the quotations of their own chain', () => {
  it('management sees every quotation', async () => {
    expect(await quoteNos(MANAGEMENT)).toEqual(['QT-2612-001', 'QT-2612-002', 'QT-2612-003', 'QT-2612-004', 'QT-2612-005', 'QT-2612-006', 'QT-2612-007']);
  });

  it('a salesperson: their own, their project\'s, one that became an order shared with them, and one no one sells', async () => {
    expect(await quoteNos(JIN)).toEqual(['QT-2612-001', 'QT-2612-004', 'QT-2612-005', 'QT-2612-006']);
  });

  it('their manager: their own and everything of the people who report to them', async () => {
    expect(await quoteNos(MENG_KEAT)).toEqual(['QT-2612-001', 'QT-2612-003', 'QT-2612-004', 'QT-2612-005', 'QT-2612-006']);
  });

  it('another salesperson: their own, including one revised over to them, and none of Jin\'s', async () => {
    expect(await quoteNos(MICHELL)).toEqual(['QT-2612-002', 'QT-2612-005', 'QT-2612-006', 'QT-2612-007']);
  });

  it('finance with "see every salesperson\'s orders" sees every quotation, as before', async () => {
    expect(await quoteNos(FINANCE)).toEqual(['QT-2612-001', 'QT-2612-002', 'QT-2612-003', 'QT-2612-004', 'QT-2612-005', 'QT-2612-006', 'QT-2612-007']);
  });

  it('a quotation outside the scope answers 404 by address, by id or by number, and to a write', async () => {
    await body(await as(JIN).get(`/renovation/quotations/${Q.MICHELL}`), 404);
    await body(await as(JIN).get('/renovation/quotations/QT-2612-007'), 404);
    await body(await as(MICHELL).get(`/renovation/quotations/${Q.JIN}`), 404);
    const write = await as(JIN).post(`/renovation/quotations/${Q.MICHELL}/status`, { status: 'SENT', version: 1 });
    expect(await body(write, 404)).toMatchObject({ error: 'quotation_not_found' });
  });

  it('a quotation inside the scope opens, with no cost or supplier on its lines for a salesperson', async () => {
    const own = await body<{ revision: { sections: Array<{ lines: Array<Record<string, unknown>> }> } }>(await as(JIN).get(`/renovation/quotations/${Q.JIN}`));
    expect(own.revision.sections[0]?.lines[0]).toMatchObject({ unitPriceSen: 4500, unitCostSen: 0, supplierId: null });
    await body(await as(MENG_KEAT).get(`/renovation/quotations/${Q.JIN}`));
    await body(await as(MANAGEMENT).get(`/renovation/quotations/${Q.MICHELL}`));
  });
});

interface VoRow { id: string; vo: { netSen: number | null } | null }
const vos = async (person: Person) =>
  Object.fromEntries((await body<{ amendments: VoRow[] }>(await as(person).get('/so-amendments'))).amendments.map((a) => [a.id, a.vo?.netSen ?? null]));

describe('VOs: the VOs of their own orders, with the amounts', () => {
  it('management sees every VO with its amount', async () => {
    expect(await vos(MANAGEMENT)).toEqual({ 'amd-jin': 50000, 'amd-michell': 30000, 'amd-nobody': 10000 });
  });

  it('a salesperson sees the amounts on their own orders; an order sold by no one lists without them', async () => {
    expect(await vos(JIN)).toEqual({ 'amd-jin': 50000, 'amd-nobody': null });
  });

  it('their manager sees the amounts on their reports\' orders', async () => {
    expect(await vos(MENG_KEAT)).toEqual({ 'amd-jin': 50000, 'amd-nobody': null });
  });

  it('another salesperson sees only their own', async () => {
    expect(await vos(MICHELL)).toEqual({ 'amd-michell': 30000, 'amd-nobody': null });
  });

  it('finance sees every VO and, without Project finances at Full, no amounts: as before', async () => {
    expect(await vos(FINANCE)).toEqual({ 'amd-jin': null, 'amd-michell': null, 'amd-nobody': null });
  });

  it('a VO opens by address only on an order the caller may see', async () => {
    await body(await as(JIN).get(`/renovation/variation-orders/${VO.JIN}`));
    await body(await as(JIN).get(`/renovation/variation-orders/${VO.NOBODY}`));
    await body(await as(MENG_KEAT).get(`/renovation/variation-orders/${VO.JIN}`));
    await body(await as(MANAGEMENT).get(`/renovation/variation-orders/${VO.MICHELL}`));
    expect(await body(await as(JIN).get(`/renovation/variation-orders/${VO.MICHELL}`), 404)).toMatchObject({ error: 'vo_not_found' });
    await body(await as(MICHELL).get(`/renovation/variation-orders/${VO.JIN}`), 404);
  });

  it('a VO read by a salesperson carries its selling price and no cost or supplier', async () => {
    const v = await body<{ sections: Array<{ lines: Array<Record<string, unknown>> }> }>(await as(JIN).get(`/renovation/variation-orders/${VO.JIN}`));
    expect(v.sections[0]?.lines[0]).toMatchObject({ unitPriceSen: 5000, unitCostSen: 0, supplierId: null });
  });
});

const doNumbers = async (person: Person, query = '?page=0&pageSize=50') =>
  (await body<{ deliveryOrders: Array<{ do_number: string }> }>(await as(person).get(`/delivery-orders-mfg${query}`))).deliveryOrders.map((d) => d.do_number).sort();

describe('delivery orders: the DOs of the orders they may see', () => {
  it('management sees every DO', async () => {
    expect(await doNumbers(MANAGEMENT)).toEqual(['DO-HANDED', 'DO-JIN', 'DO-LOOSE', 'DO-MICHELL', 'DO-MK', 'DO-NOBODY']);
  });

  it('a salesperson: their own order\'s, the one handed over to them, and one sold by no one; never a DO with no order', async () => {
    expect(await doNumbers(JIN)).toEqual(['DO-HANDED', 'DO-JIN', 'DO-NOBODY']);
  });

  it('their manager: their own and their reports\'', async () => {
    expect(await doNumbers(MENG_KEAT)).toEqual(['DO-HANDED', 'DO-JIN', 'DO-MK', 'DO-NOBODY']);
  });

  it('another salesperson: none of Jin\'s, not even the one that still carries their own name', async () => {
    expect(await doNumbers(MICHELL)).toEqual(['DO-MICHELL', 'DO-NOBODY']);
  });

  it('finance sees every DO, as before', async () => {
    expect(await doNumbers(FINANCE)).toEqual(['DO-HANDED', 'DO-JIN', 'DO-LOOSE', 'DO-MICHELL', 'DO-MK', 'DO-NOBODY']);
  });

  it('the list without paging, the tab counts, the customer funnel and the export follow the same rule', async () => {
    expect(await doNumbers(JIN, '')).toEqual(['DO-HANDED', 'DO-JIN', 'DO-NOBODY']);
    const paged = await body<{ total: number; statusCounts: Record<string, number> }>(await as(JIN).get('/delivery-orders-mfg?page=0&pageSize=50'));
    expect(paged.total).toBe(3);
    expect(paged.statusCounts.all).toBe(3);
    const names = await body<{ names: string[] }>(await as(MICHELL).get('/delivery-orders-mfg/customer-names'));
    expect([...names.names].sort()).toEqual(['Customer of DO-MICHELL', 'Customer of DO-NOBODY']);
    const exported = await body<{ deliveryOrders: Array<{ do_number: string }> }>(await as(MENG_KEAT).get('/delivery-orders-mfg/export/rows?offset=0'));
    expect(exported.deliveryOrders.map((d) => d.do_number).sort()).toEqual(['DO-HANDED', 'DO-JIN', 'DO-MK', 'DO-NOBODY']);
  });

  it('a DO opens by address only when its order is in scope', async () => {
    await body(await as(JIN).get(`/delivery-orders-mfg/${DO.HANDED}`));
    await body(await as(MENG_KEAT).get(`/delivery-orders-mfg/${DO.JIN}`));
    await body(await as(MANAGEMENT).get(`/delivery-orders-mfg/${DO.LOOSE}`));
    await body(await as(JIN).get(`/delivery-orders-mfg/${DO.MICHELL}`), 404);
    await body(await as(JIN).get(`/delivery-orders-mfg/${DO.LOOSE}`), 404);
    await body(await as(MICHELL).get(`/delivery-orders-mfg/${DO.HANDED}`), 404);
  });
});

interface ProductRow { code: string; mainCostSen?: number | null }
const productCodes = async (person: Person, query = '?search=Works&limit=50') =>
  (await body<{ products: ProductRow[] }>(await as(person).get(`/mfg-products${query}`))).products;

describe('product search: Works products, without any cost', () => {
  it('a salesperson finds the Works products of every brand and of their own', async () => {
    expect((await productCodes(JIN)).map((p) => p.code)).toEqual(['DC-TILE', 'RN-FLOORING', 'RN-PAINTING']);
    expect((await productCodes(MENG_KEAT)).map((p) => p.code)).toEqual(['DC-TILE', 'RN-FLOORING', 'RN-PAINTING']);
    expect((await productCodes(MICHELL)).map((p) => p.code)).toEqual(['RN-FLOORING', 'RN-PAINTING', 'TC-TILE']);
    expect((await productCodes(MANAGEMENT)).map((p) => p.code)).toEqual(['DC-TILE', 'RN-FLOORING', 'RN-PAINTING', 'TC-TILE']);
  });

  it('a Works product marked for the other brand is not offered (the brand rule, owner 24 Dec 2026), whatever its category', async () => {
    tables.mfg_products[0].company_side = 'conts';
    expect((await productCodes(JIN, '?search=Flooring&limit=50')).map((p) => p.code)).toEqual([]);
    expect((await productCodes(MICHELL, '?search=Flooring&limit=50')).map((p) => p.code)).toEqual(['RN-FLOORING']);
  });

  it('no cost field reaches a salesperson, also with the main supplier asked for', async () => {
    for (const person of [JIN, MENG_KEAT, MICHELL]) {
      const found = await productCodes(person, '?search=Works&limit=50&withMain=1');
      expect(found.length).toBeGreaterThan(0);
      for (const p of found) {
        for (const key of PRODUCT_FINANCE_KEYS) expect(p).not.toHaveProperty(key);
        expect(p).not.toHaveProperty('mainCostSen');
      }
    }
    const asked = productSelects.join(',').split(',').map((c) => c.trim());
    for (const key of PRODUCT_FINANCE_KEYS) expect(asked).not.toContain(key);
    const asManagement = await productCodes(MANAGEMENT, '?search=Flooring&limit=50&withMain=1');
    expect(asManagement[0]).toMatchObject({ code: 'RN-FLOORING', mainCostSen: 1500 });
  });
});
