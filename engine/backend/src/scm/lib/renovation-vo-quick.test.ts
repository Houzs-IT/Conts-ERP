import { describe, expect, it } from 'vitest';
import { buildEditSections, carryToAddedLine, discountChangeOf, discountNetSen, poLineTargets, quickVoLines, requestedDiscountSen } from './renovation-vo';
import type { RenoDb } from './renovation-db';
import type { DocLineOut } from './renovation-doc-lines';

const t = {
  id: 'L1', parentId: null, kind: 'ITEM', sortOrder: 1, room: 'Living', itemCode: 'SOF-1', description: 'Sofa', qty: 2, measureMilli: null,
  measureUom: null, uom: 'UNIT', unitPriceSen: 100000, listPriceSen: null, discountBp: 0, amountOverrideSen: null, isFoc: false, supplyByOwner: false,
  highlight: 'NONE', supplierId: 'S1', unitCostSen: 50000, stageCode: null, pageBreakBefore: false, voChange: null, omitTargetLineId: null, omitQty: null,
  measure: null, baseSen: 200000, netSen: 200000, overridden: false, soItemId: 'I1', voId: null, omittedByVoId: null,
} as DocLineOut;
const prod = { name: 'Sofa 2', costSen: 60000, supplierId: 'S2', uom: 'UNIT' };

describe('quickVoLines', () => {
  it('a size (owner, 2 Dec 2026): the line is omitted whole and added back as one measured piece', () => {
    const curtain = { ...t, itemCode: 'CUR-1', uom: 'FT', qty: 20, unitPriceSen: 1000 } as DocLineOut;
    const r = quickVoLines(curtain, { soItemId: 'I1', measure: 20.5 }, false, null)!;
    expect(r.omit?.omitQty).toBeNull();
    expect(r.add).toMatchObject({ qty: 1, measureMilli: 20500, measureUom: 'FT', unitPriceSen: 1000 });
  });
  it('the same size again changes nothing; null turns a measured line back into a count', () => {
    const sized = { ...t, itemCode: 'CUR-1', uom: 'FT', qty: 1, measureMilli: 20500, measureUom: 'FT', unitPriceSen: 1000 } as DocLineOut;
    expect(quickVoLines(sized, { soItemId: 'I1', measure: 20.5 }, false, null)).toBeNull();
    expect(quickVoLines(sized, { soItemId: 'I1', measure: null, qty: 21 }, false, null)!.add).toMatchObject({ qty: 21, measureMilli: null });
  });
  it('nothing changed: no VO lines', () => {
    expect(quickVoLines(t, { soItemId: 'I1', qty: 2 }, false, null)).toBeNull();
  });
  it('fewer of the same: omits the difference only', () => {
    const r = quickVoLines(t, { soItemId: 'I1', qty: 1 }, true, null)!;
    expect(r.add).toBeNull();
    expect(r.omit).toMatchObject({ voChange: 'OMIT', omitTargetLineId: 'L1', omitQty: 1 });
  });
  it('more of the same on a line a PO buys: adds the difference, keeps the line', () => {
    const r = quickVoLines(t, { soItemId: 'I1', qty: 5 }, true, null)!;
    expect(r.omit).toBeNull();
    expect(r.add).toMatchObject({ voChange: 'ADD', itemCode: 'SOF-1', qty: 3, room: 'Living', unitPriceSen: 100000 });
  });
  it('more of the same with no PO: replaces the line at the new qty', () => {
    const r = quickVoLines(t, { soItemId: 'I1', qty: 5 }, false, null)!;
    expect(r.omit).toMatchObject({ omitQty: null });
    expect(r.add).toMatchObject({ qty: 5, itemCode: 'SOF-1' });
  });
  it('another SKU: omits whole, adds the new product at the old price', () => {
    const r = quickVoLines(t, { soItemId: 'I1', itemCode: 'SOF-2' }, false, prod)!;
    expect(r.sameSku).toBe(false);
    expect(r.omit).toMatchObject({ omitQty: null });
    expect(r.add).toMatchObject({ itemCode: 'SOF-2', description: 'Sofa 2', qty: 2, unitPriceSen: 100000, supplierId: 'S2', unitCostSen: 60000 });
  });
  it('another price: replaces the line', () => {
    const r = quickVoLines(t, { soItemId: 'I1', unitPriceSen: 120000 }, true, null)!;
    expect(r.omit).toMatchObject({ omitQty: null });
    expect(r.add).toMatchObject({ qty: 2, unitPriceSen: 120000 });
  });
  it('a measured line is replaced whole, never partly omitted', () => {
    const r = quickVoLines({ ...t, measureMilli: 5000 }, { soItemId: 'I1', qty: 1 }, false, null)!;
    expect(r.omit).toMatchObject({ omitQty: null });
    expect(r.add).toMatchObject({ qty: 1, measureMilli: 5000 });
  });
  it('same SKU with new options (a PO line re-specified): omits whole, adds it again at the same qty and price', () => {
    const r = quickVoLines(t, { soItemId: 'I1', variants: { fabricCode: 'Client fabric 7' } }, true, null)!;
    expect(r.sameSku).toBe(true);
    expect(r.omit).toMatchObject({ voChange: 'OMIT', omitTargetLineId: 'L1', omitQty: null });
    expect(r.add).toMatchObject({ voChange: 'ADD', itemCode: 'SOF-1', qty: 2, unitPriceSen: 100000, room: 'Living', supplierId: 'S1' });
  });
  it('same SKU, new options and fewer: still one whole replacement at the new qty, never a partial omit', () => {
    const r = quickVoLines(t, { soItemId: 'I1', qty: 1, variants: { fabricCode: 'X' } }, true, null)!;
    expect(r.omit).toMatchObject({ omitQty: null });
    expect(r.add).toMatchObject({ qty: 1 });
  });
});

/** Records every statement, answers none. */
function recordingDb(): RenoDb & { calls: Array<{ text: string; params: readonly unknown[] }> } {
  const calls: Array<{ text: string; params: readonly unknown[] }> = [];
  return { calls, q: async (text: string, params: readonly unknown[] = []) => { calls.push({ text, params }); return []; } } as never;
}

describe('carryToAddedLine (quickVo, the line a VO adds)', () => {
  it('a brand-new line stands in the room it was added to', async () => {
    const db = recordingDb();
    await carryToAddedLine(db, { lineId: 'V', fromSoItemId: null, sameSku: false, respec: false, itemCode: 'LMP-1', room: 'Common area' }, 'NEW', 'other');
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0].params).toEqual(['NEW', 'Common area']);
  });

  const base = { lineId: 'V1', fromSoItemId: 'OLD', sameSku: true, itemCode: 'BED-1' };
  it('same SKU with new options: the new line takes the options given, not the old line options', async () => {
    const db = recordingDb();
    await carryToAddedLine(db, { ...base, respec: true, variants: { fabricCode: 'PC1461-03', colourId: 'PC1461-03', fabricId: 'PC1461', divanHeight: '6"', legHeight: '1"', gap: '4"', totalHeight: '11"', remark: 'x' } }, 'NEW', 'bedframe');
    const [upd, room, plan] = db.calls;
    expect(db.calls).toHaveLength(3);
    expect(room.text).toMatch(/set room = coalesce/);
    expect(room.params).toEqual(['NEW', 'OLD']);
    expect(upd.text).toMatch(/set variants = \$2::text::jsonb, description2 = \$3/);
    expect(upd.text).not.toMatch(/variants = o\.variants/);
    expect(JSON.parse(String(upd.params[1]))).toEqual({ fabricCode: 'PC1461-03', colourId: 'PC1461-03', fabricId: 'PC1461', divanHeight: '6"', legHeight: '1"', gap: '4"', totalHeight: '11"' });
    expect(upd.params[2]).toBe('PC1461-03 / DIVAN 6" + LEG 1" / GAP 4" / T.Heights 11"');
    expect(upd.params[3]).toBeNull();
    expect(upd.params[4]).toBe('OLD');
    expect(plan.text).toMatch(/reno_beta_line_plans/);
  });
  it('same SKU with new options and a remark: the remark given is written', async () => {
    const db = recordingDb();
    await carryToAddedLine(db, { ...base, respec: true, variants: { seatHeight: '28' }, remark: ' Fit by 5 Nov ' }, 'NEW', 'sofa');
    expect(db.calls[0].params[2]).toBe('SEAT 28');
    expect(db.calls[0].params[3]).toBe('Fit by 5 Nov');
  });
  it('same SKU, no new options: copies the old line as before', async () => {
    const db = recordingDb();
    await carryToAddedLine(db, { ...base, respec: false }, 'NEW', 'bedframe');
    expect(db.calls.map((c) => c.text).join('\n')).toMatch(/variants = o\.variants/);
    expect(db.calls.map((c) => c.text).join('\n')).toMatch(/set room = coalesce/);
  });
});

describe('poLineTargets: what each PO line keeps', () => {
  const line = (id: string, qty: number, received_qty = 0) => ({ id, qty, received_qty });
  it('a line split across two POs shares the new total', () => {
    expect(poLineTargets([line('a', 3), line('b', 2)], 4)).toEqual([{ id: 'b', action: 'AMEND', newQty: 1 }]);
  });
  it('the old way told both PO lines to become 4; only the excess moves', () => {
    expect(poLineTargets([line('a', 3), line('b', 2)], 2)).toEqual([{ id: 'a', action: 'AMEND', newQty: 2 }, { id: 'b', action: 'CANCEL', newQty: 0 }]);
  });
  it('what was received stays, even on a full omit', () => {
    expect(poLineTargets([line('a', 5, 2)], 0)).toEqual([{ id: 'a', action: 'AMEND', newQty: 2 }]);
  });
  it('the line holding receipts keeps them first', () => {
    expect(poLineTargets([line('open', 3), line('got', 2, 2)], 2)).toEqual([{ id: 'open', action: 'CANCEL', newQty: 0 }]);
  });
  it('nothing to change, nothing flagged', () => {
    expect(poLineTargets([line('a', 3)], 3)).toEqual([]);
    expect(poLineTargets([line('a', 3, 3)], 0)).toEqual([]);
  });
});

describe('the contract discount in a quick VO', () => {
  const discountRowId = 'D1';
  it('the bin on the discount row removes the discount', () => {
    expect(requestedDiscountSen(discountRowId, [{ soItemId: discountRowId, remove: true }], undefined)).toBe(0);
  });
  it('a new amount sent on its own is taken as it is', () => {
    expect(requestedDiscountSen(discountRowId, [], 500000)).toBe(500000);
  });
  it('untouched: no discount change', () => {
    expect(requestedDiscountSen(discountRowId, [{ soItemId: 'I1', qty: 3 }], undefined)).toBeUndefined();
    expect(requestedDiscountSen(null, [], undefined)).toBeUndefined();
  });
  it('a price on the discount row alone is refused, so an older app cannot clear it by sending 0', () => {
    expect(() => requestedDiscountSen(discountRowId, [{ soItemId: discountRowId, unitPriceSen: 0 }], undefined)).toThrow(/bin to remove it/);
  });
  it('removing RM 8,979 of discount raises the contract by RM 8,979', () => {
    expect(discountNetSen({ fromSen: 897900, toSen: 0, label: 'Discount as per quotation' })).toBe(897900);
    expect(discountNetSen({ fromSen: 0, toSen: 100000, label: 'Discount' })).toBe(-100000);
    expect(discountNetSen(null)).toBe(0);
  });
  it('reads the stored change, and nothing from a malformed one', () => {
    expect(discountChangeOf('{"fromSen":897900,"toSen":0,"label":"Discount as per quotation"}')).toEqual({ fromSen: 897900, toSen: 0, label: 'Discount as per quotation' });
    expect(discountChangeOf('{"fromSen":0,"toSen":100,"label":"Discount","remark":"Showroom offer"}')?.remark).toBe('Showroom offer');
    expect(discountChangeOf(null)).toBeNull();
    expect(discountChangeOf({ fromSen: '1' })).toBeNull();
  });
});

describe('buildEditSections refuses the codes the system writes', () => {
  const emptyContractDb: RenoDb = { q: async () => [] };
  const actor = { companyId: 1, name: 'Tester' } as Parameters<typeof buildEditSections>[1];
  it('a RENO-DISCOUNT line added to the contract', async () => {
    await expect(buildEditSections(emptyContractDb, actor, 'SO-1', [], [{ room: 'Others', itemCode: 'RENO-DISCOUNT', qty: 1, unitPriceSen: 0 }]))
      .rejects.toMatchObject({ code: 'reserved_item_code' });
  });
  it('a line changed to RENO-ADJUST', async () => {
    await expect(buildEditSections(emptyContractDb, actor, 'SO-1', [{ soItemId: 'I1', itemCode: 'RENO-ADJUST' }], []))
      .rejects.toMatchObject({ code: 'reserved_item_code' });
  });
});
