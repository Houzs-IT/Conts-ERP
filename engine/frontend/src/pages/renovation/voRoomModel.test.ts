import { describe, expect, it } from 'vitest';
import type { DocLine, DocSection } from '../../lib/renovation/api';
import { isPreRoomDraft, setLineOptions, setLineRemark } from './voRoomModel';
import { addLine, dropAdd, EMPTY_EDITS, packageAdds, removeLine, roomsOf, setAddQty, setLinePrice, setLineQty, swapLine, totalsOf, undoLine } from './voRoomModel';

const line = (id: string, room: string, qty: number, priceSen: number, extra: Partial<DocLine> = {}): DocLine => ({
  id: `l-${id}`, soItemId: `so-${id}`, kind: 'ITEM', room, itemCode: id.toUpperCase(), description: `Item ${id}`, qty, measure: null, measureMilli: null,
  measureUom: null, uom: 'UNIT', unitPriceSen: priceSen, listPriceSen: null, discountBp: 0, amountOverrideSen: null, isFoc: false, supplyByOwner: false,
  highlight: 'NONE', supplierId: null, unitCostSen: 0, stageCode: null, pageBreakBefore: false, ...extra,
});

const sections: DocSection[] = [
  { heading: 'WORKS', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [line('fan', 'Common area', 3, 14500), line('socket', 'Common area', 2, 15000)] },
  { heading: 'BEDROOM 1', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [line('ward', '', 1, 400000), line('gone', 'Bedroom 1', 1, 100, { omittedByVoId: 'vo-0' })] },
  { heading: 'LUMP', bandColor: null, lumpSumSen: 50000, pageBreakBefore: false, lines: [line('lump', 'Store', 1, 100)] },
];
const L = (id: string): DocLine => sections.flatMap((s) => s.lines).find((l) => l.soItemId === `so-${id}`)!;

describe('VO room model', () => {
  it("lists a room's lines in the sales order's line order, across the sections VOs add (owner, 1 Dec 2026)", () => {
    const voSections: DocSection[] = [
      { heading: 'WORKS', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [line('paint', 'Common area', 1, 100, { soLineNo: 1 }), line('aircon', 'Common area', 1, 100, { soLineNo: 3 })] },
      { heading: 'VO-02', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [line('clean', 'Common area', 1, 100, { soLineNo: 2 })] },
    ];
    expect(roomsOf(voSections, EMPTY_EDITS)[0]?.rows.map((r) => r.sku)).toEqual(['PAINT', 'CLEAN', 'AIRCON']);
  });
  it('groups live lines by room, falling back to the section heading, and skips omitted and lump-sum lines', () => {
    const rooms = roomsOf(sections, EMPTY_EDITS);
    expect(rooms.map((r) => [r.name, r.rows.length])).toEqual([['Common area', 2], ['BEDROOM 1', 1]]);
    expect(totalsOf(rooms).netSen).toBe(0);
  });

  it('qty up and down changes the line and the net', () => {
    let e = setLineQty(EMPTY_EDITS, L('fan'), 4);
    let row = roomsOf(sections, e)[0].rows[0];
    expect(row).toMatchObject({ kind: 'changed', qty: 4, oldQty: 3, deltaSen: 14500 });
    e = setLineQty(e, L('fan'), 3);
    expect(e.lines).toEqual([]);
    e = setLineQty(e, L('socket'), 1);
    row = roomsOf(sections, e)[0].rows[1];
    expect(row).toMatchObject({ kind: 'changed', deltaSen: -15000 });
  });

  it('qty to 0 removes, and undo brings the line back', () => {
    let e = setLineQty(EMPTY_EDITS, L('socket'), 0);
    expect(e.lines).toEqual([{ soItemId: 'so-socket', remove: true }]);
    expect(totalsOf(roomsOf(sections, e))).toMatchObject({ omitSen: -30000, removed: 1 });
    e = undoLine(e, 'so-socket');
    expect(e.lines).toEqual([]);
  });

  it('swap takes the new SKU at the line\'s own price; swapping back clears the edit', () => {
    let e = swapLine(EMPTY_EDITS, L('ward'), { code: 'WARD-SLIDE', name: 'Sliding wardrobe' });
    const row = roomsOf(sections, e)[1].rows[0];
    expect(row).toMatchObject({ kind: 'changed', sku: 'WARD-SLIDE', oldSku: 'WARD', name: 'Sliding wardrobe', oldName: 'Item ward', unitPriceSen: 400000, deltaSen: 0 });
    e = swapLine(e, L('ward'), { code: 'WARD', name: 'Item ward' });
    expect(e.lines).toEqual([]);
  });

  it('swap sends the line\'s remark along when its spec is known, and drops it again on swapping back', () => {
    const spec = { variants: {}, remark: 'Soft close', optionsText: null, group: 'others' };
    let e = swapLine(EMPTY_EDITS, L('ward'), { code: 'WARD-SLIDE', name: 'Sliding wardrobe' }, spec);
    expect(e.lines).toEqual([{ soItemId: 'so-ward', itemCode: 'WARD-SLIDE', label: 'Sliding wardrobe', remark: 'Soft close' }]);
    e = swapLine(e, L('ward'), { code: 'WARD', name: 'Item ward' }, spec);
    expect(e.lines).toEqual([]);
  });

  it('price change keeps the qty', () => {
    const e = setLinePrice(EMPTY_EDITS, L('fan'), 16000);
    expect(e.lines).toEqual([{ soItemId: 'so-fan', unitPriceSen: 16000 }]);
    expect(roomsOf(sections, e)[0].rows[0].deltaSen).toBe(4500);
  });

  it('removing after a qty change keeps only the removal', () => {
    const e = removeLine(setLineQty(EMPTY_EDITS, L('fan'), 5), L('fan'));
    expect(e.lines).toEqual([{ soItemId: 'so-fan', remove: true }]);
  });

  it('adds a line in a room, a new room goes last, its qty stops at 1, and take out drops it', () => {
    let e = addLine(EMPTY_EDITS, 'BEDROOM 1', { code: 'LED', name: 'LED strip', sellPriceSen: 12000 });
    e = addLine(e, 'Kitchen', { code: 'TAP', name: 'Tap', sellPriceSen: 5000 });
    e = setAddQty(e, 0, 2);
    const rooms = roomsOf(sections, e);
    expect(rooms.map((r) => r.name)).toEqual(['Common area', 'BEDROOM 1', 'Kitchen']);
    expect(rooms[1].rows[1]).toMatchObject({ kind: 'added', qty: 2, deltaSen: 24000 });
    expect(totalsOf(rooms)).toMatchObject({ addSen: 29000, added: 2 });
    expect(setAddQty(e, 1, 0).adds[1].qty).toBe(1);
    expect(dropAdd(e, 1).adds.map((a) => a.itemCode)).toEqual(['LED']);
  });

  it('an edit to a line another VO took out shows as a gone row that undo clears', () => {
    const e = { lines: [{ soItemId: 'so-gone', qty: 3, label: 'Old cabinet' }], adds: [] };
    const rooms = roomsOf(sections, e);
    expect(rooms[rooms.length - 1]).toMatchObject({ name: 'No longer on the contract', rows: [{ kind: 'gone', name: 'Old cabinet', deltaSen: 0 }] });
    expect(undoLine(e, 'so-gone').lines).toEqual([]);
  });

  it('options and remark changes mark the line changed with no money moved, and picking the old options back clears it', () => {
    const spec = { variants: { colorCode: 'WHITE', size: 'Q' }, remark: 'Old note', optionsText: 'White, Queen', group: 'bedframe' };
    const specs = { 'so-ward': spec };
    let e = setLineOptions(EMPTY_EDITS, L('ward'), spec, { colorCode: 'GREY' });
    let row = roomsOf(sections, e, specs)[1].rows[0];
    expect(row).toMatchObject({ kind: 'changed', optionsChanged: true, deltaSen: 0, variants: { colorCode: 'GREY', size: 'Q' } });
    e = setLineRemark(e, L('ward'), spec, 'Grey handles');
    row = roomsOf(sections, e, specs)[1].rows[0];
    expect(row).toMatchObject({ remark: 'Grey handles', oldRemark: 'Old note' });
    e = setLineOptions(e, L('ward'), spec, { colorCode: 'WHITE' });
    e = setLineRemark(e, L('ward'), spec, 'Old note');
    expect(e.lines).toEqual([]);
  });

  it('a qty change keeps options already picked on the line', () => {
    const spec = { variants: { colorCode: 'WHITE' }, remark: null, optionsText: null, group: 'sofa' };
    let e = setLineOptions(EMPTY_EDITS, L('fan'), spec, { colorCode: 'GREY' });
    e = setLineQty(e, L('fan'), 5);
    expect(e.lines).toEqual([{ soItemId: 'so-fan', variants: { colorCode: 'GREY' }, qty: 5 }]);
  });

  it('a package skips free and discounted lines', () => {
    const pkg: DocSection[] = [{ heading: 'Kitchen', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [line('foc', '', 1, 100, { isFoc: true }), line('disc', '', 1, 100, { discountBp: 1000 })] }];
    expect(packageAdds(EMPTY_EDITS, pkg, 'p2', '', false)).toMatchObject({ skipped: 2, edits: { adds: [] } });
  });

  it('a package adds its SKU lines by area; lines with no SKU are counted as skipped; replace swaps them', () => {
    const pkg: DocSection[] = [{ heading: 'Kitchen', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [line('cab', '', 2, 10000), line('note', '', 1, 0, { itemCode: null })] }];
    let r = packageAdds(EMPTY_EDITS, pkg, 'p1', 'Common area', false);
    expect(r.skipped).toBe(1);
    expect(r.edits.adds).toEqual([{ room: 'Kitchen', itemCode: 'CAB', label: 'Item cab', qty: 2, unitPriceSen: 10000, fromPackageId: 'p1' }]);
    r = packageAdds(r.edits, [{ ...pkg[0], lines: [line('cab', '', 5, 10000)] }], 'p1', '', true);
    expect(r.edits.adds.map((a) => a.qty)).toEqual([5]);
  });
});

describe('isPreRoomDraft', () => {
  const blankAdd: DocSection = { heading: 'ADD ON :', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [line('x', '', 1, 0, { itemCode: null, description: '  ' })] };
  const filledAdd: DocSection = { ...blankAdd, lines: [line('fan', '', 1, 14500)] };

  it('flags an old draft with omit lines', () => {
    expect(isPreRoomDraft({ omits: [{ lineId: 'l-fan', omitQty: 1 }], adds: [] })).toBe(true);
  });

  it('flags an old draft with a filled add line', () => {
    expect(isPreRoomDraft({ omits: [], adds: [filledAdd] })).toBe(true);
  });

  it('lets an old draft through when its add section is only a blank line', () => {
    expect(isPreRoomDraft({ omits: [], adds: [blankAdd] })).toBe(false);
  });

  it('lets a room-editor draft through even with old add and omit lines', () => {
    expect(isPreRoomDraft({ edits: EMPTY_EDITS, omits: [{ lineId: 'l-fan', omitQty: 1 }], adds: [filledAdd] })).toBe(false);
  });
});
