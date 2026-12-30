/* The first ship of a delivery order writes its status and its stock OUT together or not at all. */
import { describe, expect, test, vi } from 'vitest';
import { fakeSb } from './fake-postgrest';
import { doShipRefusal, keepCreatedDoAsDraft, shipDoAtomically, type DoShipPlanned } from './do-ship-atomic';
import { STOCK_TX_ROLLED_BACK, type StockTx } from './stock-post-tx';

type Tables = Parameters<typeof fakeSb>[0];

const line = { id: 'l1', so_item_id: 'so1', item_code: 'TV-1', qty: 2, variants: { size: '55' } };
const world = (lines = [line]): Tables => ({
  delivery_orders: [{ id: 'do-1', do_number: 'DO-1', status: 'DRAFT' }],
  delivery_order_items: lines.map((l) => ({ ...l, delivery_order_id: 'do-1' })),
  inventory_movements: [],
});
const planned = (over: Partial<DoShipPlanned> = {}): DoShipPlanned => ({
  errors: [],
  plan: {
    deliveryOrderId: 'do-1', doNo: 'DO-1', companyId: 1, items: [line], lineWh: new Map([['l1', 'w1']]),
    movements: [{ movement_type: 'OUT', warehouse_id: 'w1', item_code: 'TV-1', variant_key: '', product_name: 'TV', qty: 2, source_doc_type: 'DO', source_doc_id: 'do-1', source_doc_no: 'DO-1', performed_by: 'u1' }],
  },
  ...over,
});

/** Undoes every write when the work answers `ok: false`, as the real transaction does. */
const undoing = (tables: Tables, breakStock = false): StockTx => async (work) => {
  const before = structuredClone(tables);
  const db = fakeSb(tables);
  const from = db.from.bind(db);
  const tx = { ...db, from: (t: string) => (breakStock && t === 'inventory_movements' ? { insert: async () => { throw new Error('no lots left'); } } : from(t)) };
  const out = await work(tx as unknown as Parameters<typeof work>[0]);
  if (!out.ok) for (const t of Object.keys(tables)) tables[t] = before[t]!;
  return out;
};
const confirm = (expected = 'DRAFT') => (db: Parameters<Parameters<typeof shipDoAtomically>[2]>[0]) =>
  db.from('delivery_orders').update({ status: 'LOADED' }).eq('id', 'do-1').eq('status', expected).select('id, status').maybeSingle();

describe('shipDoAtomically', () => {
  test('the status and the stock are both saved', async () => {
    const t = world();
    expect(await shipDoAtomically(undoing(t), planned(), confirm())).toMatchObject({ ok: true, data: { id: 'do-1', status: 'LOADED' } });
    expect(t.delivery_orders![0]!.status).toBe('LOADED');
    expect(t.inventory_movements).toEqual([expect.objectContaining({ movement_type: 'OUT', qty: 2, company_id: 1 })]);
  });

  test('the stock is refused: the delivery order stays a Draft', async () => {
    const t = world();
    expect(await shipDoAtomically(undoing(t, true), planned(), confirm())).toMatchObject({ ok: false, reason: STOCK_TX_ROLLED_BACK, detail: 'OUT DO-1: no lots left' });
    expect(t.delivery_orders![0]!.status).toBe('DRAFT');
    expect(t.inventory_movements).toEqual([]);
  });

  test('a ship that could not be worked out writes nothing and never opens a transaction', async () => {
    const tx = vi.fn();
    const out = await shipDoAtomically(tx as unknown as StockTx, { plan: null, errors: ['the lines could not be read'] }, confirm());
    expect(out).toMatchObject({ ok: false, detail: 'the lines could not be read' });
    expect(tx).not.toHaveBeenCalled();
  });

  test('someone else confirmed first: no second stock OUT', async () => {
    const t = world();
    t.delivery_orders![0]!.status = 'LOADED';
    expect(await shipDoAtomically(undoing(t), planned(), confirm())).toMatchObject({ ok: false, write: { data: null, error: null } });
    expect(t.inventory_movements).toEqual([]);
  });

  test.each([
    ['a quantity changed', [{ ...line, qty: 1 }]],
    ['a line added', [line, { ...line, id: 'l2' }]],
    ['a colour changed', [{ ...line, variants: { size: '65' } }]],
  ])('%s after the stock was worked out: asks to reload instead of taking out the old figure', async (_name, lines) => {
    const t = world(lines);
    expect(await shipDoAtomically(undoing(t), planned(), confirm())).toMatchObject({ ok: false, write: { data: null, error: null } });
    expect(t.delivery_orders![0]!.status).toBe('DRAFT');
    expect(t.inventory_movements).toEqual([]);
  });

  test('stock already out, or a delivery that keeps no stock: only the status is written', async () => {
    const t = world();
    expect(await shipDoAtomically(undoing(t), planned({ plan: null }), confirm())).toMatchObject({ ok: true });
    expect(t.delivery_orders![0]!.status).toBe('LOADED');
    expect(t.inventory_movements).toEqual([]);
  });

  test('a database refusal of the status keeps its code, so the screen still says why', async () => {
    const t = world();
    const refused = () => Promise.reject(Object.assign(new Error('over'), { code: 'P0409' }));
    expect(await shipDoAtomically(undoing(t), planned(), refused)).toMatchObject({ ok: false, write: { data: null, error: { code: 'P0409' } } });
  });
});

describe('keepCreatedDoAsDraft', () => {
  const sbOf = (status: string) => { const t = world(); t.delivery_orders![0]!.status = status; return { t, sb: fakeSb(t) as unknown as Parameters<typeof keepCreatedDoAsDraft>[0] }; };

  test('puts the new delivery order back to Draft and names it', async () => {
    const { t, sb } = sbOf('LOADED');
    expect(await keepCreatedDoAsDraft(sb, 'do-1', 'DO-1', ['OUT DO-1: x'])).toMatchObject({ id: 'do-1', doNumber: 'DO-1', reason: 'OUT DO-1: x', message: expect.stringContaining('DO-1 was saved as a Draft') });
    expect(t.delivery_orders![0]!.status).toBe('DRAFT');
  });

  test('never moves one that someone already took further', async () => {
    const { t, sb } = sbOf('DELIVERED');
    expect((await keepCreatedDoAsDraft(sb, 'do-1', 'DO-1', ['x'])).message).toContain('could not be put back to Draft');
    expect(t.delivery_orders![0]!.status).toBe('DELIVERED');
  });
});

test('the refusal carries the technical reason beside the words staff read', () => {
  expect(doShipRefusal('fifo')).toMatchObject({ error: STOCK_TX_ROLLED_BACK, reason: 'fifo', message: expect.stringContaining('Nothing was shipped') });
});
