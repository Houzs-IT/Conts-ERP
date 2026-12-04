import { describe, expect, it } from 'vitest';
import { CONTRACT_HAS_DISCOUNT_MESSAGE, STRAY_DISCOUNT_LINE_MESSAGE, contractDiscountSen, contractLineEdits, parseDiscountInputSen } from './contractLineEdits';

const items = [{ id: 'a', item_code: 'X', qty: 2, unit_price_sen: 1000 }];

describe('the phone edits a contract through its VO route', () => {
  it('a qty change', () => {
    expect(contractLineEdits([{ salesOrderItemId: 'a', changeType: 'QTY', newQty: 3 }], items).edits).toEqual([{ soItemId: 'a', qty: 3 }]);
  });
  it('a removal', () => {
    expect(contractLineEdits([{ salesOrderItemId: 'a', changeType: 'REMOVE' }], items).edits).toEqual([{ soItemId: 'a', remove: true }]);
  });
  it('a new line, with no room on the phone', () => {
    expect(contractLineEdits([{ changeType: 'ADD', newItemCode: 'Y', newQty: 2, newUnitPriceSen: 500 }], items).adds[0]).toMatchObject({ room: '', itemCode: 'Y', qty: 2, unitPriceSen: 500 });
  });
  it('a changed SKU carries its options', () => {
    const out = contractLineEdits([{ salesOrderItemId: 'a', changeType: 'SPEC', newItemCode: 'Z', newVariants: { c: 1 } }], items);
    expect(out.edits).toEqual([{ soItemId: 'a', itemCode: 'Z', variants: { c: 1 }, remark: undefined }]);
  });
  it('options alone are no edit: they save on the line', () => {
    expect(contractLineEdits([{ salesOrderItemId: 'a', changeType: 'SPEC', newVariants: { c: 1 } }], items)).toEqual({ edits: [], adds: [] });
  });
});

describe('the contract discount row', () => {
  const withDiscount = [...items, { id: 'd', item_code: 'RENO-DISCOUNT', qty: 1, unit_price_sen: -897900 }];
  it('the bin removes the discount and sends no line edit', () => {
    expect(contractLineEdits([{ salesOrderItemId: 'd', changeType: 'REMOVE' }], withDiscount)).toEqual({ edits: [], adds: [], discountSen: 0 });
  });
  it('a new negative price is the new discount', () => {
    expect(contractLineEdits([{ salesOrderItemId: 'd', changeType: 'SPEC', newUnitPriceSen: -500000 }], withDiscount).discountSen).toBe(500000);
  });
  it('other lines still go out as edits beside it', () => {
    const out = contractLineEdits([{ salesOrderItemId: 'd', changeType: 'REMOVE' }, { salesOrderItemId: 'a', changeType: 'QTY', newQty: 3 }], withDiscount);
    expect(out).toEqual({ edits: [{ soItemId: 'a', qty: 3 }], adds: [], discountSen: 0 });
  });
  it('a positive price on it is the new discount too', () => {
    expect(contractDiscountSen([{ salesOrderItemId: 'd', changeType: 'SPEC', newUnitPriceSen: 156000 }], withDiscount).discountSen).toBe(156000);
  });
  it('a qty change on it is refused', () => {
    expect(() => contractDiscountSen([{ salesOrderItemId: 'd', changeType: 'QTY', newQty: 2 }], withDiscount)).toThrow(/only takes a new amount/);
  });
  it('a RENO-DISCOUNT line added to a contract with no discount becomes the discount, not a line', () => {
    expect(contractLineEdits([{ changeType: 'ADD', newItemCode: 'RENO-DISCOUNT', newQty: 1, newUnitPriceSen: -156000 }], items)).toEqual({ edits: [], adds: [], discountSen: 156000 });
    expect(contractLineEdits([{ changeType: 'ADD', newItemCode: 'RENO-DISCOUNT', newQty: 1, newUnitPriceSen: 156000 }], items).discountSen).toBe(156000);
  });
  it('a second RENO-DISCOUNT line is refused', () => {
    expect(() => contractDiscountSen([{ changeType: 'ADD', newItemCode: 'RENO-DISCOUNT', newUnitPriceSen: 1000 }], withDiscount)).toThrow(CONTRACT_HAS_DISCOUNT_MESSAGE);
  });
  it('a stray zero RENO-DISCOUNT line is a plain line; the negative one is the discount', () => {
    const withStray = [{ id: 's', item_code: 'RENO-DISCOUNT', qty: 1, unit_price_sen: 0 }, ...withDiscount];
    expect(contractLineEdits([{ salesOrderItemId: 's', changeType: 'REMOVE' }], withStray)).toEqual({ edits: [{ soItemId: 's', remove: true }], adds: [], discountSen: undefined });
  });
  it('a lone stray zero RENO-DISCOUNT line can be binned as a plain line but takes no price', () => {
    const loneStray = [...items, { id: 's', item_code: 'RENO-DISCOUNT', qty: 1, unit_price_sen: 0 }];
    expect(contractLineEdits([{ salesOrderItemId: 's', changeType: 'REMOVE' }], loneStray)).toEqual({ edits: [{ soItemId: 's', remove: true }], adds: [], discountSen: undefined });
    expect(() => contractDiscountSen([{ salesOrderItemId: 's', changeType: 'SPEC', newUnitPriceSen: -156000 }], loneStray)).toThrow(STRAY_DISCOUNT_LINE_MESSAGE);
  });
  it('a RENO-DISCOUNT line added beside a lone stray zero line becomes the discount', () => {
    const loneStray = [...items, { id: 's', item_code: 'RENO-DISCOUNT', qty: 1, unit_price_sen: 0 }];
    expect(contractDiscountSen([{ changeType: 'ADD', newItemCode: 'RENO-DISCOUNT', newUnitPriceSen: 156000 }], loneStray).discountSen).toBe(156000);
  });
  it('a discount row a VO already removed is left alone', () => {
    const removed = [{ id: 'd', item_code: 'RENO-DISCOUNT', qty: 1, unit_price_sen: -897900, cancelled: true }];
    expect(contractDiscountSen([{ salesOrderItemId: 'd', changeType: 'REMOVE' }], removed).discountSen).toBeUndefined();
  });
});

describe('the Discount box', () => {
  it('takes a positive RM amount as sen', () => {
    expect(parseDiscountInputSen('1560')).toBe(156000);
    expect(parseDiscountInputSen(' 1,560.50 ')).toBe(156050);
  });
  it('empty means no discount', () => {
    expect(parseDiscountInputSen('')).toBe(0);
  });
  it('refuses a negative amount, letters and three decimals', () => {
    for (const typed of ['-1560', 'abc', '1.005']) expect(() => parseDiscountInputSen(typed)).toThrow(/positive amount/);
  });
});
