import { describe, expect, it } from 'vitest';
import { inArm, poIdsByLineText, poIdsForSoDocNos, projectTextBySoDocNo, soDocNosByProject, soDocNosByRef, soDocNosByRefOrProject, SO_REF_MATCH_CAP, withSoRefPoIds } from './so-ref-search';
import { filterDoList, type DoListParams } from './do-list-read';
import { filterSiList, type SiListFilters } from './si-list-read';
import { filterPoList, type PoListFilters } from './po-list-read';

// Owner 2026-09-25: every search finds a record by its SO's reference number.
// DO / SI copies of the ref are often empty and POs carry none, so the lists
// match the SO link (so_doc_no / PO id) resolved from the SO's own ref.

const ctx = { get: (k: string) => (k === 'companyId' ? 1 : undefined) } as { get(key: string): unknown };

function recorder() {
  const calls: Array<{ m: string; col: string; vals: unknown }> = [];
  const self: Record<string, unknown> = {};
  for (const m of ['in', 'eq', 'or', 'gte', 'lte', 'order'] as const) {
    self[m] = (col: string, vals?: unknown) => {
      calls.push({ m, col, vals });
      return self;
    };
  }
  return { self, calls };
}
const orString = (calls: Array<{ m: string; col: string }>) => calls.find((c) => c.m === 'or')?.col ?? '';

describe('inArm', () => {
  it('quotes each value so grammar characters in a doc number cannot break the filter', () => {
    expect(inArm('so_doc_no', ['HC-SO-2609-001', 'A,B'])).toEqual(['so_doc_no.in.("HC-SO-2609-001","A,B")']);
  });
  it('adds nothing when there are no matches', () => {
    expect(inArm('id', [])).toEqual([]);
  });
});

describe('list searches match the SO link resolved from the SO reference', () => {
  it('DO list', () => {
    const { self, calls } = recorder();
    const p: DoListParams = { status: null, type: null, q: 'PO-778', sort: null, from: null, to: null, debtorNames: null, currencies: null, soRefDocNos: ['HC-SO-2609-001'] };
    filterDoList(self, p, ctx, null);
    expect(orString(calls)).toContain('so_doc_no.in.("HC-SO-2609-001")');
    expect(orString(calls)).toContain('ref.ilike.%PO-778%');
  });
  it('SI list', () => {
    const { self, calls } = recorder();
    const f: SiListFilters = { status: null, q: 'PO-778', from: null, to: null, sort: null, debtorNames: null, currencies: null, soRefDocNos: ['HC-SO-2609-001'] };
    filterSiList(self, f, ctx, null);
    expect(orString(calls)).toContain('so_doc_no.in.("HC-SO-2609-001")');
  });
  it('PO list', () => {
    const { self, calls } = recorder();
    const f: PoListFilters = {
      status: null, supplierId: null, q: 'PO-778', from: null, to: null, sort: null,
      creditorNames: null, creditorCodes: null, currencies: null, docDates: null, soRefPoIds: ['po-1'],
    };
    filterPoList(self, f, ctx, new Set());
    expect(orString(calls)).toBe('po_number.ilike.%PO-778%,notes.ilike.%PO-778%,id.in.("po-1")');
  });
  it('no SO matched -> the search is exactly what it was', () => {
    const { self, calls } = recorder();
    const f: PoListFilters = {
      status: null, supplierId: null, q: 'x1', from: null, to: null, sort: null,
      creditorNames: null, creditorCodes: null, currencies: null, docDates: null, soRefPoIds: [],
    };
    filterPoList(self, f, ctx, new Set());
    expect(orString(calls)).toBe('po_number.ilike.%x1%,notes.ilike.%x1%');
  });
});

/** A fake PostgREST client: each (table, filter column) answers from `rows`. */
function fakeSb(rows: Record<string, Record<string, unknown>[]>) {
  const log: string[] = [];
  const sb = {
    schema() { return sb; },
    from(table: string) {
      const st: { table: string; col?: string; vals?: unknown } = { table };
      const q: Record<string, unknown> = {
        select: () => q,
        or: (expr: string) => { log.push(`${table}.or(${expr})`); return q; },
        eq: (col: string, v: unknown) => { log.push(`${table}.eq(${col},${v})`); return q; },
        in: (col: string, vals: unknown) => { st.col = col; st.vals = vals; return q; },
        order: () => q,
        limit: (n: number) => { log.push(`${table}.limit(${n})`); return Promise.resolve({ data: rows[table] ?? [], error: null }); },
        range: () => Promise.resolve({ data: rows[`${table}:${st.col}`] ?? [], error: null }),
      };
      return q;
    },
  };
  return { sb: sb as unknown as Parameters<typeof soDocNosByRef>[0], log };
}

describe('soDocNosByRef', () => {
  it('searches ref and customer_so_no, company-scoped and capped', async () => {
    const { sb, log } = fakeSb({ mfg_sales_orders: [{ doc_no: 'HC-SO-1' }, { doc_no: 'HC-SO-1' }, { doc_no: 'HC-SO-2' }] });
    expect(await soDocNosByRef(sb, ctx, ' PO-778 ')).toEqual(['HC-SO-1', 'HC-SO-2']);
    expect(log).toContain('mfg_sales_orders.or(ref.ilike.%PO-778%,customer_so_no.ilike.%PO-778%)');
    expect(log).toContain('mfg_sales_orders.eq(company_id,1)');
    expect(log).toContain(`mfg_sales_orders.limit(${SO_REF_MATCH_CAP})`);
  });
  it('a blank term reads nothing', async () => {
    const { sb, log } = fakeSb({});
    expect(await soDocNosByRef(sb, ctx, '   ')).toEqual([]);
    expect(await soDocNosByRef(sb, ctx, null)).toEqual([]);
    expect(log).toEqual([]);
  });
});

describe('documents are found by their project name or code (owner, 24 Nov 2026)', () => {
  it("resolves the project's orders, company-scoped", async () => {
    const { sb, log } = fakeSb({ projects: [{ id: 7 }], mfg_sales_orders: [{ doc_no: 'TC-SO-2611-039' }] });
    expect(await soDocNosByProject(sb, ctx, 'quaver')).toEqual(['TC-SO-2611-039']);
    expect(log).toContain('projects.or(name.ilike.%quaver%,code.ilike.%quaver%)');
    expect(log).toContain('mfg_sales_orders.eq(company_id,1)');
  });
  it('no project matched: no order read', async () => {
    const { sb, log } = fakeSb({ projects: [] });
    expect(await soDocNosByProject(sb, ctx, 'quaver')).toEqual([]);
    expect(log.some((line) => line.startsWith('mfg_sales_orders'))).toBe(false);
  });
  it('one letter is too generic to look up', async () => {
    const { sb, log } = fakeSb({});
    expect(await soDocNosByProject(sb, ctx, 'q')).toEqual([]);
    expect(log).toEqual([]);
  });
  it('the SO link admits both reference and project matches, once each', async () => {
    const { sb } = fakeSb({ projects: [{ id: 7 }], mfg_sales_orders: [{ doc_no: 'TC-SO-1' }] });
    expect(await soDocNosByRefOrProject(sb, ctx, 'quaver')).toEqual(['TC-SO-1']);
  });
  it('a purchase order raised by hand, with no sales order, is found by the project it names (chew, 16 Dec 2026)', async () => {
    const { sb } = fakeSb({ projects: [{ id: 7 }, { id: 9 }] });
    const filters: PoListFilters = {
      status: null, supplierId: null, q: 'quaver', from: null, to: null, sort: null,
      creditorNames: null, creditorCodes: null, currencies: null, docDates: null, soRefPoIds: [],
    };
    const { self, calls } = recorder();
    filterPoList(self, await withSoRefPoIds(sb, ctx, filters), ctx, new Set());
    expect(orString(calls)).toContain('project_id.in.("7","9")');
  });
  it('a purchase order with one line for the project is found too (chew, 16 Dec 2026: each line can name its own)', async () => {
    const { sb, log } = fakeSb({ projects: [{ id: 7 }], v_po_line_projects: [{ purchase_order_id: 'po-5' }, { purchase_order_id: 'po-5' }] });
    const found = await withSoRefPoIds(sb, ctx, { q: 'quaver', soRefPoIds: [] });
    expect(found.soRefPoIds).toEqual(['po-5']);
    expect(log).toContain('v_po_line_projects.eq(company_id,1)');
  });
  it("labels each order with its project's code and name, and leaves orders without one out", async () => {
    const { sb } = fakeSb({
      'mfg_sales_orders:doc_no': [{ doc_no: 'TC-SO-1', project_id: 7 }, { doc_no: 'TC-SO-2', project_id: null }],
      'projects:id': [{ id: 7, code: 'RN-2611-058', name: 'QUAVER RESIDENCE' }],
    });
    const byOrder = await projectTextBySoDocNo(sb, ctx, ['TC-SO-1', 'TC-SO-2']);
    expect(byOrder.get('TC-SO-1')).toBe('RN-2611-058 QUAVER RESIDENCE');
    expect(byOrder.has('TC-SO-2')).toBe(false);
  });
});

describe('poIdsForSoDocNos', () => {
  it('finds POs through the line link AND through split allocations', async () => {
    const { sb } = fakeSb({
      'mfg_sales_order_items:doc_no': [{ id: 'si-1' }, { id: 'si-2' }],
      'purchase_order_items:so_item_id': [{ purchase_order_id: 'po-1' }, { purchase_order_id: 'po-1' }],
      'purchase_order_item_allocations:so_item_id': [{ purchase_order_item_id: 'poi-9' }],
      'purchase_order_items:id': [{ purchase_order_id: 'po-2' }],
    });
    expect(await poIdsForSoDocNos(sb, ['HC-SO-1'])).toEqual(['po-1', 'po-2']);
  });
  it('no SO -> no read', async () => {
    const { sb } = fakeSb({});
    expect(await poIdsForSoDocNos(sb, [])).toEqual([]);
  });
});



describe('poIdsByLineText (PO list search matches line items)', () => {
  it('searches the line code, name, supplier SKU and description, company-scoped, one id per PO', async () => {
    const { sb, log } = fakeSb({ purchase_order_items: [{ purchase_order_id: 'po-1' }, { purchase_order_id: 'po-1' }, { purchase_order_id: 'po-3' }, { purchase_order_id: null }] });
    expect(await poIdsByLineText(sb, ctx, 'AKEMI')).toEqual(['po-1', 'po-3']);
    expect(log).toContain('purchase_order_items.or(item_code.ilike.%AKEMI%,material_name.ilike.%AKEMI%,supplier_sku.ilike.%AKEMI%,description.ilike.%AKEMI%)');
    expect(log).toContain('purchase_order_items.eq(company_id,1)');
  });
  it('a blank or one-letter term reads nothing', async () => {
    const { sb, log } = fakeSb({});
    expect(await poIdsByLineText(sb, ctx, ' ')).toEqual([]);
    expect(await poIdsByLineText(sb, ctx, 'a')).toEqual([]);
    expect(log).toEqual([]);
  });
});
