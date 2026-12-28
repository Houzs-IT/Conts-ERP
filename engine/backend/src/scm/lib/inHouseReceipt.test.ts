/* In-house work closes by Complete; a Built-in PO to In-house has no production order and is received by hand. */
import { describe, expect, it } from 'vitest';
import { inHouseReceiptRefused, poIdsReceivedByProduction } from './grn-from-po-core';
import { takesOnSiteDefault } from './po-grouping';

const INHOUSE = 'in-house';
const sb = (orderPos: string[]) => ({
  from: (table: string) => ({
    select: () => (table === 'suppliers'
      ? { eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: INHOUSE } }) }), maybeSingle: async () => ({ data: { id: INHOUSE } }) }) }
      : { in: async (_c: string, ids: string[]) => ({ data: ids.filter((i) => orderPos.includes(i)).map((source_po_id) => ({ source_po_id })), error: null }) }),
  }),
});
const c = { get: () => 1 };

describe('inHouseReceiptRefused', () => {
  it('lets an outside supplier through', async () => {
    expect(await inHouseReceiptRefused(sb([]), c, 'acme', [])).toBe(false);
  });
  it('refuses a blank receipt to our own team', async () => {
    expect(await inHouseReceiptRefused(sb([]), c, INHOUSE, [])).toBe(true);
  });
  it('refuses a PO with a production order', async () => {
    expect(await inHouseReceiptRefused(sb(['po1']), c, INHOUSE, ['po1'])).toBe(true);
  });
  it('lets a Built-in PO with no production order through', async () => {
    expect(await inHouseReceiptRefused(sb(['other']), c, INHOUSE, ['po1'])).toBe(false);
  });
});

describe('takesOnSiteDefault', () => {
  const bound = (code: string) => code === 'WORK';
  it('a Works PO to In-house with no location goes On-site, so its order is made', () => {
    expect(takesOnSiteDefault({ warehouseId: null, supplierId: INHOUSE, itemCodes: ['WORK'] }, INHOUSE, bound)).toBe(true);
  });
  it('keeps a chosen location, an outside supplier and ordinary goods as they were', () => {
    expect(takesOnSiteDefault({ warehouseId: 'blk', supplierId: INHOUSE, itemCodes: ['WORK'] }, INHOUSE, bound)).toBe(false);
    expect(takesOnSiteDefault({ warehouseId: null, supplierId: 'acme', itemCodes: ['WORK'] }, INHOUSE, bound)).toBe(false);
    expect(takesOnSiteDefault({ warehouseId: null, supplierId: INHOUSE, itemCodes: ['SOFA'] }, INHOUSE, bound)).toBe(false);
  });
});

/* Experience walk W3-21: the goods-receipt picker offered an in-house PO whose receipt is then refused. Its lines are
   left out: only POs to INHOUSE that have a production order. */
describe('poIdsReceivedByProduction', () => {
  const row = (po: string, code: string | null) => ({ purchase_order_id: po, po: { supplier: code === null ? null : { code } } });
  it('names the in-house POs that have a production order, and no other', async () => {
    const got = await poIdsReceivedByProduction(sb(['po1', 'po3']), [row('po1', 'INHOUSE'), row('po1', 'INHOUSE'), row('po2', 'INHOUSE'), row('po3', 'ACME'), row('po4', null)]);
    expect([...got]).toEqual(['po1']);
  });
  it('asks nothing when no row is in-house', async () => {
    const got = await poIdsReceivedByProduction({ from: () => { throw new Error('no read expected'); } }, [row('po3', 'ACME')]);
    expect(got.size).toBe(0);
  });
  it('a failed read leaves every line in (the create paths still refuse)', async () => {
    const failing = { from: () => ({ select: () => ({ in: async () => ({ data: null, error: { message: 'boom' } }) }) }) };
    const got = await poIdsReceivedByProduction(failing, [row('po1', 'INHOUSE')]);
    expect(got.size).toBe(0);
  });
});
