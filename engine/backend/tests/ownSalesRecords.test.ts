/* Owner, 29 Dec 2026: a person sees only their own records. Every address that names a sales document by its id or
   number answers like the document's own screen: a salesperson their own and their team's, finance and whoever may
   see every order all of them, and the crew or warehouse their deliveries. */
import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';

vi.mock('../src/scm/middleware/auth', () => ({ supabaseAuth: async (_c: unknown, next: () => Promise<void>) => { await next(); } }));

import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { salesRecordHidden, visibleSalesRecords } from '../src/scm/lib/sales-doc-scope';
import { entityAuditLogHandler } from '../src/scm/routes/entity-audit-log';
import { registerHistoryRoutes } from '../src/scm/routes/mfg-sales-orders/history';
import { registerSlipRoutes } from '../src/scm/routes/mfg-sales-orders/slip';
import { registerPaymentsListRoutes } from '../src/scm/routes/mfg-sales-orders/payments-list';
import { registerDebtorSearchRoutes } from '../src/scm/routes/mfg-sales-orders/debtor-search';
import { documentFlow } from '../src/scm/routes/document-flow';
import * as files from '../src/scm/routes/doc-attachments';
import { pickerScope, soSourceScope } from '../src/scm/middleware/convert-source-scope';
import { renovationSoInfo } from '../src/scm/routes/renovation-so-info';

const MINE = 'staff-7';
const THEIRS = 'staff-9';

const tables = (): Record<string, Row[]> => ({
  staff: [{ id: MINE, user_id: 7 }, { id: THEIRS, user_id: 9 }],
  drivers: [{ id: 'drv-5', user_id: 5 }],
  helpers: [],
  mfg_sales_orders: [
    { doc_no: 'SO-MINE', company_id: 1, status: 'CONFIRMED', salesperson_id: MINE, access_staff_ids: [MINE], open_to_all: false, debtor_name: 'Alpha', phone: '1' },
    { doc_no: 'SO-THEIRS', company_id: 1, status: 'CONFIRMED', salesperson_id: THEIRS, access_staff_ids: [THEIRS], open_to_all: false, debtor_name: 'Beta', phone: '2' },
  ],
  delivery_orders: [{ id: 'do-theirs', company_id: 1, so_doc_no: 'SO-THEIRS', driver_id: 'drv-5' }],
  delivery_order_crew: [],
  sales_invoices: [{ id: 'si-theirs', company_id: 1, salesperson_id: THEIRS }],
  mfg_so_status_changes: [], mfg_so_audit_log: [], entity_audit_log: [],
});

/* The reporting-line reads answer with the caller alone. */
const db = { prepare: () => { let id: unknown; const q = { bind: (a: unknown) => { id = a; return q; }, all: async () => ({ results: [{ id }] }), first: async () => null }; return q; } };

type Who = { userId: number; perms?: string[]; position?: string };
const as = (who: Who, mount: (a: Hono) => void, data = tables()) => {
  const a = new Hono();
  a.use('*', async (c, next) => {
    c.set('supabase' as never, fakeSb(data) as never);
    c.set('companyId' as never, 1 as never);
    c.set('allowedCompanyIds' as never, [1] as never);
    c.set('houzsUser' as never, { id: who.userId, permissions_set: new Set(who.perms ?? []), position_name: who.position ?? null } as never);
    await next();
  });
  mount(a);
  return (path: string) => a.request(path, undefined, { DB: db } as never);
};

const seller: Who = { userId: 7 };
const boss: Who = { userId: 1, perms: ['scm.so.view_all'] };

describe('one sales order, by its number', () => {
  const blocked = async (c: any, docNo: string) => salesRecordHidden(c, 'sales_order', docNo);
  const mount = (a: Hono) => {
    registerHistoryRoutes(a as never, blocked);
    registerSlipRoutes(a as never, blocked);
    registerPaymentsListRoutes(a as never, blocked);
  };
  for (const path of ['audit-log', 'status-changes', 'revisions', 'price-overrides', 'related-audit-log', 'slip-url', 'payments']) {
    test(`${path}: another salesperson's order answers as missing`, async () => {
      expect((await as(seller, mount)(`/SO-THEIRS/${path}`)).status).toBe(404);
    });
  }
  test('the seller reads their own, and whoever sees every order reads any', async () => {
    expect((await as(seller, mount)('/SO-MINE/status-changes')).status).toBe(200);
    expect((await as(boss, mount)('/SO-THEIRS/status-changes')).status).toBe(200);
  });
});

describe('customer search', () => {
  const mount = (a: Hono) => { registerDebtorSearchRoutes(a as never); };
  const names = async (who: Who) => JSON.stringify(await (await as(who, mount)('/debtors/search?q=a')).json());
  test('a salesperson finds their own customers only', async () => {
    const mine = await names(seller);
    expect(mine).toContain('Alpha');
    expect(mine).not.toContain('Beta');
    expect(await names(boss)).toContain('Beta');
  });
});

describe('a sales document, by its id', () => {
  const ask = (who: Who, type: 'delivery_order' | 'sales_invoice', id: string) =>
    as(who, (a) => { a.get('/x', async (c) => c.json({ hidden: await salesRecordHidden(c as never, type, id) })); })('/x')
      .then(async (r) => ((await r.json()) as { hidden: boolean }).hidden);

  test('another salesperson is refused', async () => {
    expect(await ask(seller, 'sales_invoice', 'si-theirs')).toBe(true);
    expect(await ask(seller, 'delivery_order', 'do-theirs')).toBe(true);
  });
  test('view-all, the crew on the job and the storekeeper keep it', async () => {
    expect(await ask(boss, 'sales_invoice', 'si-theirs')).toBe(false);
    expect(await ask({ userId: 5, position: 'Driver' }, 'delivery_order', 'do-theirs')).toBe(false);
    expect(await ask({ userId: 6, position: 'Storekeeper' }, 'delivery_order', 'do-theirs')).toBe(false);
    expect(await ask({ userId: 6, position: 'Driver' }, 'delivery_order', 'do-theirs')).toBe(true);
  });
});

describe('history of a sales document', () => {
  const mount = (a: Hono) => { a.get('/h/:entityType/:entityId', entityAuditLogHandler as never); };
  test('follows the same scope', async () => {
    expect((await as(seller, mount)('/h/SALES_INVOICE/si-theirs')).status).toBe(404);
    expect((await as(seller, mount)('/h/DELIVERY_ORDER/do-theirs')).status).toBe(404);
    expect((await as(boss, mount)('/h/SALES_INVOICE/si-theirs')).status).toBe(200);
  });
});

describe('the relationship map', () => {
  const mount = (a: Hono) => { a.route('/', documentFlow as never); };
  test('another salesperson\'s order answers as missing; view-all sees it', async () => {
    expect((await as(seller, mount)('/so/SO-THEIRS')).status).toBe(404);
    expect((await as(seller, mount)('/so/SO-MINE')).status).toBe(200);
    expect((await as(boss, mount)('/so/SO-THEIRS')).status).toBe(200);
  });
});

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('files on a sales document', () => {
  const kinds = [
    ['sales order', files.salesOrderAttachments, '', 'SO-THEIRS'],
    ['delivery order', files.deliveryOrderAttachments, '', uuid(1)],
    ['sales invoice', files.salesInvoiceAttachments, '', uuid(2)],
    ['delivery return', files.deliveryReturnAttachments, '', uuid(3)],
    ['variation order', files.variationOrderAttachments, '/variation-orders', uuid(4)],
    ['quotation', files.quotationAttachments, '/quotations', uuid(5)],
  ] as const;
  const data = (): Record<string, Row[]> => ({
    ...tables(),
    delivery_orders: [{ id: uuid(1), company_id: 1, so_doc_no: 'SO-THEIRS' }],
    sales_invoices: [{ id: uuid(2), company_id: 1, salesperson_id: THEIRS }],
    delivery_returns: [{ id: uuid(3), company_id: 1, salesperson_id: THEIRS }],
    reno_variation_orders: [{ id: uuid(4), company_id: 1, so_doc_no: 'SO-THEIRS' }],
    reno_quotations: [{ id: uuid(5), company_id: 1, current_rev: 1, project_id: null, converted_so_doc_no: null, created_by: null }],
    reno_quotation_revisions: [{ id: 'rev-1', quotation_id: uuid(5), rev_no: 1, salesperson_id: THEIRS }],
  });
  /* The document itself is found in this company; its files are not set up further. */
  const found = (id: string) => ({ prepare: (sql: string) => {
    let bound: unknown;
    const q = { bind: (a: unknown) => { bound = a; return q; }, all: async () => ({ results: sql.includes('WITH RECURSIVE') ? [{ id: bound }] : [] }),
      first: async () => (sql.includes('to_regclass') ? { ready: true } : { id, no: id, company_id: 1 }) };
    return q;
  } });
  const list = async (who: Who, router: unknown, prefix: string, id: string) => {
    const a = new Hono();
    a.use('*', async (c, next) => {
      c.set('supabase' as never, fakeSb(data()) as never);
      c.set('companyId' as never, 1 as never);
      c.set('allowedCompanyIds' as never, [1] as never);
      c.set('houzsUser' as never, { id: who.userId, permissions_set: new Set(who.perms ?? []) } as never);
      await next();
    });
    a.route('/', router as never);
    return a.request(`${prefix}/${id}/attachments`, undefined, { DB: found(id) } as never);
  };
  for (const [name, router, prefix, id] of kinds) {
    test(`${name}: refused to another salesperson, open to whoever sees every order`, async () => {
      const refused = await list(seller, router, prefix, id);
      expect(refused.status).toBe(404);
      expect(((await refused.json()) as { error: string }).error).toBe('not_found');
      const allowed = await list(boss, router, prefix, id);
      expect(allowed.status).toBe(200);
    });
  }
});

describe('one order\'s details and attachments', () => {
  test('refused before anything is read', async () => {
    const res = await as(seller, (a) => { a.route('/', renovationSoInfo as never); })('/SO-THEIRS/attachments');
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe('so_not_found');
  });
});

/* A renovation project belongs to everyone who handles one of its steps (owner, 11 Nov 2026): the project page saves
   line options and site photos on orders they did not sell. */
describe('whoever handles a step of the project', () => {
  const data = () => {
    const t = tables();
    t.mfg_sales_orders[1].project_id = 44;
    return t;
  };
  const team = (handles: boolean) => ({ prepare: (sql: string) => {
    let id: unknown;
    const q = {
      bind: (a: unknown) => { id = a; return q; },
      all: async () => ({ results: sql.includes('project_people') ? [{ id: 70 }] : [{ id }] }),
      first: async () => (sql.includes('FROM projects p') && handles ? { ok: 1 } : null),
    };
    return q;
  } });
  const ask = async (handles: boolean, mount: (a: Hono) => void, path: string, init?: RequestInit) => {
    const a = new Hono();
    a.use('*', async (c, next) => {
      c.set('supabase' as never, fakeSb(data()) as never);
      c.set('companyId' as never, 1 as never);
      c.set('allowedCompanyIds' as never, [1] as never);
      c.set('houzsUser' as never, { id: 7, email: 'site@example.test', permissions_set: new Set() } as never);
      await next();
    });
    mount(a);
    return a.request(path, init, { DB: team(handles) } as never);
  };
  test('adds photos to its deliveries; its invoices stay closed', async () => {
    const mount = (a: Hono) => { a.get('/:type/:id', async (c) => c.json({ hidden: await salesRecordHidden(c as never, c.req.param('type') as never, c.req.param('id')) })); };
    expect(await (await ask(true, mount, '/delivery_order/do-theirs')).json()).toEqual({ hidden: false });
    expect(await (await ask(false, mount, '/delivery_order/do-theirs')).json()).toEqual({ hidden: true });
    expect(await (await ask(true, mount, '/sales_invoice/si-theirs')).json()).toEqual({ hidden: true });
  });
  test('saves the options of its lines, and nothing else on the order', async () => {
    const mount = (a: Hono) => { a.route('/', renovationSoInfo as never); };
    const put = { method: 'PUT', body: '{}', headers: { 'content-type': 'application/json' } };
    const refused = async (r: Response) => r.status === 404 && ((await r.json()) as { error?: string }).error === 'so_not_found';
    expect(await refused(await ask(false, mount, '/SO-THEIRS/lines/x/spec', put))).toBe(true);
    expect(await refused(await ask(true, mount, '/SO-THEIRS/rooms', put))).toBe(true);
    expect((await ask(true, mount, '/SO-THEIRS/lines/x/spec', put)).status).not.toBe(404);
  });
});

describe('many records at once', () => {
  const seen = (who: Who, type: string, ids: string[]) => as(who, (a) => {
    a.get('/x', async (c) => c.json([...(await visibleSalesRecords(c as never, type as never, ids, 1))]));
  })('/x').then((r) => r.json());
  test('gives the answer each record gives alone', async () => {
    expect(await seen(seller, 'sales_order', ['SO-MINE', 'SO-THEIRS'])).toEqual(['SO-MINE']);
    expect(await seen(seller, 'delivery_order', ['do-theirs'])).toEqual([]);
    expect(await seen(seller, 'sales_invoice', ['si-theirs'])).toEqual([]);
    expect(await seen(boss, 'delivery_order', ['do-theirs'])).toEqual(['do-theirs']);
  });
});

describe('the "create from" screens', () => {
  const AREA = 'scm.sales.delivery';
  const ask = (level: string, path: string) => as(seller, (a) => {
    a.use('*', async (c, next) => { c.set('user' as never, { scm_l2_configured: true, page_access: { [AREA]: level } } as never); await next(); });
    a.use('/so-source/:docNo', soSourceScope(AREA) as never);
    a.get('/so-source/:docNo', (c) => c.json({ source: c.req.param('docNo') }));
    a.use('/lines', pickerScope(AREA) as never);
    a.get('/lines', (c) => c.json({ lines: [{ docNo: 'SO-MINE' }, { docNo: 'SO-THEIRS' }, { deliveryOrderId: 'do-theirs' }], nextCursor: 'n' }));
  })(path);
  test('whoever only reads gets their own orders', async () => {
    expect((await ask('view', '/so-source/SO-THEIRS')).status).toBe(404);
    expect((await ask('view', '/so-source/SO-MINE')).status).toBe(200);
    expect(await (await ask('view', '/lines')).json()).toEqual({ lines: [{ docNo: 'SO-MINE' }], nextCursor: 'n' });
  });
  test('whoever creates deliveries keeps every order', async () => {
    expect((await ask('edit', '/so-source/SO-THEIRS')).status).toBe(200);
    expect(((await (await ask('edit', '/lines')).json()) as { lines: unknown[] }).lines).toHaveLength(3);
  });
});
