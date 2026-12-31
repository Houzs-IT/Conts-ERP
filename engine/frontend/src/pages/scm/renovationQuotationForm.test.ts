import { describe, expect, test } from 'vitest';
import type { DocHeader, DocLine, DocSection } from '../../lib/renovation/api';
import { lineAmounts } from '../../vendor/shared/renovation-money';
import { headerFromParty } from '../renovation/QuotationCustomerCard';
import { blockFromQuote, discountFields, discountIntoForm, discountLinesToHeader, grossSen, packageIntoForm, partyFromBlock, withoutPackageRows, qtyFields, quotationLines, sectionsFromForm, seedQuoteForm } from './renovationQuotationForm';

const line = (p: Partial<DocLine> = {}): DocLine => ({
  kind: 'ITEM', room: '', itemCode: 'RN-DESIGN', description: 'Design fee', qty: 2, measure: null, measureUom: null, uom: 'UNIT', unitPriceSen: 10000, listPriceSen: 12000,
  discountBp: 1000, amountOverrideSen: null, isFoc: false, supplyByOwner: false, highlight: 'PINK', supplierId: 'sup-1', unitCostSen: 500, stageCode: 'hardware', pageBreakBefore: true, remark: '', variants: {}, ...p,
});
const section = (heading: string, lines: DocLine[], p: Partial<DocSection> = {}): DocSection => ({ heading, bandColor: '#123', lumpSumSen: null, pageBreakBefore: false, lines, ...p });

const seedOf = (sections: DocSection[]) => {
  let n = 0;
  return seedQuoteForm(sections, () => `r${n += 1}`);
};
const saved = (s: ReturnType<typeof seedOf>) => sectionsFromForm(s.rooms, s.lines, s.lineRoom, s.sources);

describe('a saved quotation on the sales order form', () => {
  test('opening and saving changes nothing the row does not show', () => {
    const sections = [
      section('LIVING', [line(), line({ kind: 'TEXT', itemCode: null, description: 'Notes for the customer', qty: 0, unitPriceSen: 0, discountBp: 0 })], { lumpSumSen: 99900 }),
      section('', [line({ amountOverrideSen: 15000, discountBp: 0 })]),
    ];
    const out = saved(seedOf(sections));
    expect(out).toEqual([
      { ...sections[0], lines: sections[0].lines.map((l) => ({ ...l, room: 'LIVING' })) },
      { ...sections[1], lines: sections[1].lines.map((l) => ({ ...l, room: '' })) },
    ]);
  });

  test('repeated headings stay two sections with their own lump sums', () => {
    const s = seedOf([section('ADD ON :', [line()], { lumpSumSen: 100 }), section('ADD ON :', [line({ itemCode: 'RN-X' })], { lumpSumSen: 200 })]);
    expect(s.rooms).toEqual(['ADD ON :', 'ADD ON : (2)']);
    const out = saved(s);
    expect(out.map((x) => [x.heading, x.lumpSumSen, x.lines[0].itemCode])).toEqual([['ADD ON :', 100, 'RN-DESIGN'], ['ADD ON :', 200, 'RN-X']]);
  });

  test('a decimal qty saves as the measure and opens as the same qty (CONTS-0060)', () => {
    const s = seedOf([section('A', [line({ discountBp: 0, uom: 'FT' })])]);
    const first = sectionsFromForm(s.rooms, [{ ...s.lines[0], qty: 5.5 }], s.lineRoom, s.sources)[0].lines[0];
    expect([first.qty, first.measure, first.measureUom]).toEqual([1, '5.5', 'FT']);
    const back = seedOf([section('A', [first])]);
    expect(back.lines[0].qty).toBe(5.5);
    expect(sectionsFromForm(back.rooms, back.lines, back.lineRoom, back.sources)[0].lines[0]).toEqual(first);
    const whole = sectionsFromForm(back.rooms, [{ ...back.lines[0], qty: 6 }], back.lineRoom, back.sources)[0].lines[0];
    expect([whole.qty, whole.measure]).toEqual([1, '6']);
    expect(qtyFields(6, 'FT')).toEqual({ qty: 6, measure: null, measureUom: null });
    expect(grossSen(7.25, 10001)).toBe(72507);
  });

  test('changed money drops the old override and keeps the RM discount to the sen', () => {
    const s = seedOf([section('A', [line({ amountOverrideSen: 15000, discountBp: 0 })])]);
    expect(s.lines[0].discountSen).toBe(5000);
    const out = sectionsFromForm(s.rooms, [{ ...s.lines[0], qty: 3 }], s.lineRoom, s.sources);
    expect(out[0].lines[0]).toMatchObject({ qty: 3, amountOverrideSen: 25000, discountBp: 1667, highlight: 'PINK', supplierId: 'sup-1' });
  });

  test('a row with no product and nothing saved behind it is left out', () => {
    const s = seedOf([section('A', [line()])]);
    const blank = { rid: 'new', itemCode: '', description: '', uom: 'UNIT', qty: 1, unitPriceSen: 0, discountSen: 0, unitCostSen: 0, remark: '', variants: {} };
    expect(sectionsFromForm(s.rooms, [...s.lines, blank], { ...s.lineRoom, new: 'A' }, s.sources)[0].lines).toHaveLength(1);
  });

  test('a remark saves in its own field and reopens in the remark box, leaving the item untouched', () => {
    const s = seedOf([section('A', [line()])]);
    const first = sectionsFromForm(s.rooms, [{ ...s.lines[0], remark: ' Soft close hinge ' }], s.lineRoom, s.sources)[0].lines[0];
    expect([first.description, first.remark]).toEqual(['Design fee', 'Soft close hinge']);
    const reopened = seedOf([section('A', [first])]).lines[0];
    expect([reopened.description, reopened.remark]).toEqual(['Design fee', 'Soft close hinge']);
  });

  test("a line's photos open on the row, save back, and a removed photo leaves the line", () => {
    const keys = ['reno-lines/1/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jpg', 'reno-lines/1/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jpg'];
    const seed = seedOf([section('A', [line({ photoUrls: keys })])]);
    expect(seed.lines[0].photoUrls).toEqual(keys);
    expect(saved(seed)[0].lines[0].photoUrls).toEqual(keys);
    const withoutFirst = sectionsFromForm(seed.rooms, [{ ...seed.lines[0], photoUrls: [keys[1]] }], seed.lineRoom, seed.sources)[0].lines[0];
    expect(withoutFirst.photoUrls).toEqual([keys[1]]);
    const none = sectionsFromForm(seed.rooms, [{ ...seed.lines[0], photoUrls: [] }], seed.lineRoom, seed.sources)[0].lines[0];
    expect(none.photoUrls).toEqual([]);
    expect(quotationLines(saved(seed)).rows[0].photo_urls).toEqual(keys);
  });

  test('the site address and property come back as they went in', () => {
    const b = blockFromQuote({ customerName: 'A', siteAddress: 'Line 1\nLine 2\nLine 3', building: 'B', unitNo: 'U', bedrooms: 3, builtUpSqft: 1100 } as never, 5);
    expect(b).toMatchObject({ projectId: 5, address1: 'Line 1', address2: 'Line 2\nLine 3', bedrooms: '3', builtUpSqft: '1100' });
    expect(partyFromBlock(b).siteAddress).toBe('Line 1\nLine 2\nLine 3');
  });

  test('a quotation keeps 1+1 bedrooms when it is opened and saved', () => {
    const block = blockFromQuote({ customerName: 'A', building: 'B', unitNo: 'U', bedrooms: 1, bedroomsText: '1+1', bathrooms: 1 } as DocHeader, 5);
    expect(block.bedrooms).toBe('1+1');
    const { patch, problems } = headerFromParty(partyFromBlock(block));
    expect(problems).toEqual([]);
    expect(patch).toMatchObject({ bedrooms: 1, bedroomsText: '1+1' });
  });
});

describe('a saved quotation on the sales order detail page', () => {
  test('a lump sum is its own line and the lines under it show no amount', () => {
    const { rows, rooms } = quotationLines([section('PACKAGE', [line({ id: 'a' })], { lumpSumSen: 500000 }), section('', [line({ id: 'b', netSen: 18000 })])]);
    expect(rows.map((r) => [r.item_code, r.total_sen])).toEqual([['RENO-ADJUST', 500000], ['RN-DESIGN', 0], ['RN-DESIGN', 18000]]);
    expect(rooms.order).toEqual(['PACKAGE', 'Common area']);
    expect(rows[2].discount_sen).toBe(2000);
  });
});

describe('a package or kit added on the sales order form', () => {
  const add = (sections: DocSection[], rooms: string[], fallbackRoom: string) => {
    let ridCount = 0;
    return packageIntoForm(sections, rooms, fallbackRoom, () => `p${ridCount += 1}`);
  };

  test('an area named like an existing room joins that room, a new area becomes a new room', () => {
    const out = add([section('living', [line()]), section('Master bedroom', [line({ itemCode: 'RN-BED' })])], ['LIVING'], '');
    expect(out.rooms).toEqual(['LIVING', 'Master bedroom']);
    expect(out.lineRoom).toEqual({ p1: 'LIVING', p2: 'Master bedroom' });
  });

  test('a kit with no area goes to the fallback room, or Common area when there is none', () => {
    expect(add([section('', [line()])], ['Kitchen'], 'Kitchen').lineRoom).toEqual({ p1: 'Kitchen' });
    expect(add([section('', [line()])], [], '').rooms).toEqual(['Common area']);
  });

  test('each line keeps its package link and SLA days, drops the VO flag and lines with no product', () => {
    const out = add([section('A', [
      line({ fromPackageId: 'pkg-1', processingAfterDays: 3, deliveryAfterDays: 7, voChange: 'ADD' }),
      line({ kind: 'TEXT', itemCode: null, description: 'Note' }),
    ])], [], '');
    expect(out.lines).toHaveLength(1);
    expect(out.sourceLines.p1).toMatchObject({ fromPackageId: 'pkg-1', processingAfterDays: 3, deliveryAfterDays: 7, supplierId: 'sup-1', voChange: null });
    const saved = sectionsFromForm(out.rooms, out.lines, out.lineRoom, { lines: out.sourceLines, openedDiscountSen: {}, rooms: {} });
    expect(saved[0].lines[0]).toMatchObject({ fromPackageId: 'pkg-1', processingAfterDays: 3, voChange: null, discountBp: 0 });
  });
  test('a package line remark and options open on the row, save from the row, and print as "item - remark" with the options', () => {
    const out = add([section('A', [line({ remark: 'Deliver after 6pm', variants: { gap: '4"' } })])], [], '');
    expect(out.lines[0]).toMatchObject({ remark: 'Deliver after 6pm', variants: { gap: '4"' } });
    const picked = { ...out.lines[0], remark: 'Call first', variants: { gap: '6"' } };
    const saved = sectionsFromForm(out.rooms, [picked], out.lineRoom, { lines: out.sourceLines, openedDiscountSen: {}, rooms: {} });
    expect(saved[0].lines[0]).toMatchObject({ description: 'Design fee', remark: 'Call first', variants: { gap: '6"' } });
    expect(seedOf(saved).lines[0]).toMatchObject({ remark: 'Call first', variants: { gap: '6"' } });
    expect(quotationLines(saved).rows[0]).toMatchObject({ description: 'Design fee - Call first', variants: { gap: '6"' } });
  });
});

describe('removing a package from the sales order form', () => {
  const packageOf: Record<string, string> = { p1: 'pkg-a', p2: 'pkg-a', p3: 'pkg-b' };
  const form = {
    rooms: ['Common area', 'Room 2', 'Master bedroom'],
    lineRoom: { p1: 'Master bedroom', p2: 'Common area', p3: 'Common area', typed: 'Common area' },
    lines: [{ rid: 'p1' }, { rid: 'p2' }, { rid: 'p3' }, { rid: 'typed' }],
  };
  const remove = (packageId: string) => withoutPackageRows(form, packageId, (rid) => packageOf[rid] ?? null);

  test('takes out only that package lines, and a room it leaves empty', () => {
    const out = remove('pkg-a');
    expect(out.lines.map((row) => row.rid)).toEqual(['p3', 'typed']);
    expect(out.rooms).toEqual(['Common area', 'Room 2']);
    expect(out.lineRoom).toEqual({ p3: 'Common area', typed: 'Common area' });
  });

  test('keeps a room that still has other lines, and an empty room the package never used', () => {
    expect(remove('pkg-b').rooms).toEqual(['Common area', 'Room 2', 'Master bedroom']);
  });
});

describe('a Discount line on the quotation', () => {
  const disc = (p: Partial<DocLine> = {}) => line({ itemCode: 'RENO-DISCOUNT', description: 'Discount', qty: 1, unitPriceSen: -250000, discountBp: 0, ...p });

  test('becomes the document discount and leaves the sections, with its own section when nothing else is in it', () => {
    const out = discountLinesToHeader([section('WORKS', [line()]), section('Special promotion', [disc()])], { docDiscountSen: 0, docDiscountLabel: '' });
    expect(out.docDiscountSen).toBe(250000);
    expect(out.docDiscountLabel).toBe('');
    expect(out.sections.map((s) => [s.heading, s.lines.length])).toEqual([['WORKS', 1]]);
  });

  test('a positive amount counts the same, replaces the old discount, and a typed description becomes the label', () => {
    const out = discountLinesToHeader([section('WORKS', [line(), disc({ unitPriceSen: 100000, description: 'Year end promo' })])], { docDiscountSen: 5000, docDiscountLabel: '' });
    expect([out.docDiscountSen, out.docDiscountLabel]).toEqual([100000, 'Year end promo']);
    expect(out.sections[0].lines.map((l) => l.itemCode)).toEqual(['RN-DESIGN']);
  });

  test('its remark joins the label, and saving again does not repeat it', () => {
    const sections = [section('WORKS', [line(), disc({ remark: 'Showroom offer' })])];
    const first = discountLinesToHeader(sections, { docDiscountSen: 0, docDiscountLabel: 'Year end' });
    expect(first.docDiscountLabel).toBe('Year end - Showroom offer');
    expect(discountLinesToHeader(sections, first).docDiscountLabel).toBe('Year end - Showroom offer');
    expect(discountLinesToHeader(first.sections, first).docDiscountLabel).toBe('Year end - Showroom offer');
  });

  test('a remark with no label follows Discount, and a short remark inside the label is still kept', () => {
    const labelAfter = (remark: string, docDiscountLabel: string) =>
      discountLinesToHeader([section('WORKS', [line(), disc({ remark })])], { docDiscountSen: 0, docDiscountLabel }).docDiscountLabel;
    expect(labelAfter('Showroom offer', '')).toBe('Discount - Showroom offer');
    expect(labelAfter('Show', 'Showroom')).toBe('Showroom - Show');
    expect(labelAfter('x'.repeat(300), 'Year end')).toHaveLength(200);
  });

  test('no Discount line leaves everything as it was', () => {
    const sections = [section('WORKS', [line()]), section('EMPTY', [])];
    const out = discountLinesToHeader(sections, { docDiscountSen: 5000, docDiscountLabel: 'Showroom' });
    expect(out).toEqual({ sections, docDiscountSen: 5000, docDiscountLabel: 'Showroom' });
  });
});

describe('a discount typed in RM on a quotation line (CONTS-0150)', () => {
  const amountsFor = (grossSen: number, discountSen: number) =>
    lineAmounts({ kind: 'ITEM', qty: 1, measureMilli: null, measureUom: null, uom: 'UNIT', unitPriceSen: grossSen, isFoc: false, ...discountFields(grossSen, discountSen) });

  test('RM 175 off 3 x RM 350 stays RM 175.00, not RM 175.03, and is not marked as a typed amount', () => {
    const a = amountsFor(105000, 17500);
    expect(a.discountSen).toBe(17500);
    expect(a.netSen).toBe(87500);
    expect(a.overridden).toBe(false);
  });

  test('a discount the percent gives back exactly keeps no amount of its own', () => {
    expect(discountFields(100000, 25000)).toEqual({ discountBp: 2500, amountOverrideSen: null });
  });

  test('no discount, a full discount and an empty line keep no amount', () => {
    expect(discountFields(105000, 0)).toEqual({ discountBp: 0, amountOverrideSen: null });
    expect(discountFields(105000, 105000)).toEqual({ discountBp: 10000, amountOverrideSen: null });
    expect(discountFields(0, 0)).toEqual({ discountBp: 0, amountOverrideSen: null });
  });

  test('every RM discount from RM 0.01 to RM 50 on RM 333.33 comes back to the sen', () => {
    for (let d = 1; d <= 5000; d += 1) {
      const a = amountsFor(33333, d);
      expect(a.discountSen).toBe(d);
      expect(a.overridden).toBe(false);
    }
  });

  test('an amount typed by hand that is far from the percent is still marked', () => {
    const a = lineAmounts({ kind: 'ITEM', qty: 1, measureMilli: null, measureUom: null, uom: 'UNIT', unitPriceSen: 105000, isFoc: false, discountBp: 0, amountOverrideSen: 90000 });
    expect(a.overridden).toBe(true);
  });
});

describe('the total discount reopens as its Discount line (staff, 24 Dec 2026)', () => {
  let n = 0;
  const rid = () => `d${++n}`;
  const emptySeed = { rooms: ['Living hall'], lineRoom: {}, lines: [] };

  test('a saved total discount comes back as a Discount line in the last room, and saves back to the same discount', () => {
    const seeded = discountIntoForm(emptySeed, { docDiscountSen: 25000, docDiscountLabel: 'SHOWROOM DISCOUNT' }, rid);
    expect(seeded.lines).toHaveLength(1);
    expect(seeded.lines[0]).toMatchObject({ itemCode: 'RENO-DISCOUNT', description: 'SHOWROOM DISCOUNT', qty: 1, unitPriceSen: -25000 });
    expect(seeded.lineRoom[seeded.lines[0].rid]).toBe('Living hall');
    const sections = sectionsFromForm(seeded.rooms, seeded.lines, seeded.lineRoom, { lines: {}, openedDiscountSen: {}, rooms: {} });
    const back = discountLinesToHeader(sections, { docDiscountSen: 0, docDiscountLabel: '' });
    expect([back.docDiscountSen, back.docDiscountLabel]).toEqual([25000, 'SHOWROOM DISCOUNT']);
  });

  test('removing the Discount line removes the discount', () => {
    const back = discountLinesToHeader([], { docDiscountSen: 0, docDiscountLabel: '' });
    expect(back.docDiscountSen).toBe(0);
  });

  test('no total discount adds no line', () => {
    expect(discountIntoForm(emptySeed, { docDiscountSen: 0, docDiscountLabel: '' }, rid)).toBe(emptySeed);
  });
});

describe('paint on a painting line', () => {
  const paint = { kind: 'paint' as const, isCalculated: true, paints: [{ key: 'easywash', unit: 'sqft' as const, litres: null, numbers: { wall: 540 }, sparePercent: 0, tins: [{ code: 'EW-5L', count: 2 }] }] };
  const openLine = (saved: typeof paint | undefined) => {
    const line: DocLine = {
      kind: 'ITEM', room: 'Living hall', itemCode: 'RN-PAINTING', description: 'Works - Painting', qty: 1, measure: null, measureUom: null, uom: 'LOT', unitPriceSen: 220000,
      listPriceSen: null, discountBp: 0, amountOverrideSen: null, isFoc: false, supplyByOwner: false, highlight: 'NONE', supplierId: null, unitCostSen: 0, stageCode: null,
      pageBreakBefore: false, paint: saved,
    };
    return seedQuoteForm([{ heading: 'Living hall', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [line] }], () => 'p1');
  };

  test('an untouched line saves the paint it opened with, and the price stays', () => {
    const { rooms, lines, lineRoom, sources } = openLine(paint);
    expect(sectionsFromForm(rooms, lines, lineRoom, sources)[0].lines[0]).toMatchObject({ paint, unitPriceSen: 220000 });
  });

  test('paint removed on the form is removed on the save', () => {
    const { rooms, lines, lineRoom, sources } = openLine(paint);
    expect(sectionsFromForm(rooms, lines.map((line) => ({ ...line, paint: null })), lineRoom, sources)[0].lines[0].paint).toBeNull();
  });

  test('the rows that print carry no paint', () => {
    const { rooms, lines, lineRoom, sources } = openLine(paint);
    expect(JSON.stringify(quotationLines(sectionsFromForm(rooms, lines, lineRoom, sources)))).not.toContain('EW-5L');
  });
});
