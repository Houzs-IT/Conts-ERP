import { describe, expect, test, beforeEach } from 'vitest';
import {
  enqueueAcOp,
  enqueueSoCreate,
  enqueuePoCreate,
  enqueueCancel,
  enqueueEdit,
} from './autocount-outbox';
import { resetWritebackFlagCache } from './autocount-writeback-flag';
import { markRepairClient, isRepairClient } from './ac-repair-suppression';
import { fakeSb, type Row } from './fake-postgrest';

const SALESPERSON = { id: 'staff-1', name: 'Nurul Hidayah' };
const ERP_A = 'AKEMI APEX MATT (SP)';

const so = {
  doc_no: 'HC-SO-9', so_date: '2026-08-10', debtor_name: 'ACME', agent: 'KRIS',
  salesperson_id: 'staff-1',
  sales_location: 'KL WAREHOUSE', branding: 'AKEMI', venue: 'SUTERA MALL',
  address1: 'A1', address2: null, address3: null, address4: null,
  phone: '012', ref: 'R', linked_ac_docno: null,
};
const soItem = { doc_no: 'HC-SO-9', item_code: ERP_A, description: 'Mattress', qty: 2, unit_price_sen: 12345 };
const po = {
  id: 'po-1', po_number: 'HC-PO-9', po_date: '2026-08-10',
  supplier_id: 'sup-1', notes: 'a note', linked_ac_docno: null,
};
const supplier = { id: 'sup-1', code: '400-H004', name: 'Supplier' };

const onFor1 = (extra: Record<string, Row[]> = {}) =>
  fakeSb({
    app_config: [{ key: 'scm.autocount_writeback', value: '1' }],
    autocount_outbox: [],
    staff: [{ ...SALESPERSON }],
    ...extra,
  });

const outbox = (sb: { tables: Record<string, Row[]> }) => sb.tables.autocount_outbox ?? [];

beforeEach(() => resetWritebackFlagCache());

describe('a repair client queues nothing', () => {
  test('enqueueAcOp — the one insert every other path funnels through', async () => {
    const sb = markRepairClient(onFor1());
    expect(await enqueueAcOp(sb as never, {
      companyId: 1, op: 'create_so', docType: 'SO', docNo: 'HC-SO-1', payload: { body: {} },
    })).toBe(false);
    expect(outbox(sb)).toHaveLength(0);
  });

  test('enqueueSoCreate', async () => {
    const sb = markRepairClient(onFor1({
      mfg_sales_orders: [{ ...so }], mfg_sales_order_items: [{ ...soItem }],
    }));
    expect((await enqueueSoCreate(sb as never, { companyId: 1, docNo: 'HC-SO-9' })).queued).toBe(false);
    expect(outbox(sb)).toHaveLength(0);
  });

  test('enqueuePoCreate', async () => {
    const sb = markRepairClient(onFor1({
      purchase_orders: [{ ...po }], purchase_order_items: [], suppliers: [{ ...supplier }],
    }));
    expect((await enqueuePoCreate(sb as never, { companyId: 1, poId: 'po-1' })).queued).toBe(false);
    expect(outbox(sb)).toHaveLength(0);
  });

  test('enqueueEdit — the op the repairs actually produced', async () => {
    const sb = markRepairClient(onFor1({
      mfg_sales_orders: [{ ...so, linked_ac_docno: 'SO-000021' }],
      mfg_sales_order_items: [{ ...soItem, linked_ac_dtlkey: '55' }],
    }));
    expect(await enqueueEdit(sb as never, { companyId: 1, docType: 'SO', docNo: 'HC-SO-9' })).toBe(false);
    expect(outbox(sb)).toHaveLength(0);
  });

  test('enqueueCancel', async () => {
    const sb = markRepairClient(onFor1({
      mfg_sales_orders: [{ ...so, linked_ac_docno: 'SO-000021' }],
    }));
    expect(await enqueueCancel(sb as never, {
      companyId: 1, docType: 'SO', docNo: 'HC-SO-9',
      self: { table: 'mfg_sales_orders', keyCol: 'doc_no', key: 'HC-SO-9' },
    })).toBe(false);
    expect(outbox(sb)).toHaveLength(0);
  });

  test('it writes no `skipped` row either — a repair leaves NO trace in the queue', async () => {
    const sb = markRepairClient(onFor1({
      mfg_sales_orders: [], mfg_sales_order_items: [],
    }));
    await enqueueSoCreate(sb as never, { companyId: 1, docNo: 'HC-SO-DOES-NOT-EXIST' });
    expect(outbox(sb)).toHaveLength(0);
  });
});

describe('a request client is untouched — the write-back keeps working', () => {
  test('enqueueSoCreate still queues for a salesperson', async () => {
    const sb = onFor1({ mfg_sales_orders: [{ ...so }], mfg_sales_order_items: [{ ...soItem }] });
    expect((await enqueueSoCreate(sb as never, { companyId: 1, docNo: 'HC-SO-9' })).queued).toBe(true);
    expect(outbox(sb)).toHaveLength(1);
    expect(outbox(sb)[0].op).toBe('create_so');
  });

  test('enqueueAcOp still queues', async () => {
    const sb = onFor1();
    expect(await enqueueAcOp(sb as never, {
      companyId: 1, op: 'create_so', docType: 'SO', docNo: 'HC-SO-1', payload: { body: {} },
    })).toBe(true);
    expect(outbox(sb)).toHaveLength(1);
  });
});

describe('the marker cannot arrive from a request', () => {
  test('a plain object — anything JSON could carry — is not a repair client', () => {
    expect(isRepairClient({})).toBe(false);
    expect(isRepairClient(null)).toBe(false);
    expect(isRepairClient(undefined)).toBe(false);
  });

  test('a body that spells the marker as a STRING key does not set it', () => {
    const hostile = JSON.parse(JSON.stringify({
      'Symbol(houzs.ac.repairClient)': true,
      __repairClient: true,
      repairClient: true,
    }));
    expect(isRepairClient(hostile)).toBe(false);
  });

  test('the mark is not enumerable, so it does not survive a spread or JSON round-trip', () => {
    const sb = markRepairClient({ from: () => ({}) });
    expect(isRepairClient(sb)).toBe(true);
    expect(Object.keys(sb)).not.toContain('repairClient');
    expect(isRepairClient(JSON.parse(JSON.stringify(sb)))).toBe(false);
  });
});
